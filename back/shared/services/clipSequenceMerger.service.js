import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import ffmpegStatic from "ffmpeg-static";
import { cloudinary } from "../../config/cloudinary.js";

function getFfmpegBinary() {
  const staticBin =
    typeof ffmpegStatic === "string" ? ffmpegStatic : ffmpegStatic?.default || "";
  if (staticBin && fs.existsSync(staticBin)) {
    try {
      fs.chmodSync(staticBin, 0o755);
    } catch (_) {}
    return staticBin;
  }
  return "ffmpeg";
}

function runFfmpeg(args, timeoutMs = 300000) {
  const ffmpegBin = getFfmpegBinary();
  return new Promise((resolve, reject) => {
    const proc = spawn(ffmpegBin, args);
    let errData = "";
    const timer = setTimeout(() => {
      try {
        proc.kill("SIGKILL");
      } catch (_) {}
      reject(new Error("FFmpeg timed out while merging video clips."));
    }, timeoutMs);

    proc.stderr.on("data", (d) => {
      errData += d.toString();
    });
    proc.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0) resolve(errData);
      else reject(new Error(`FFmpeg clip merge failed (code ${code}): ${errData.slice(-420)}`));
    });
    proc.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

/**
 * Inspects a local video file or remote media URL's duration, dimensions, codecs, and audio stream.
 */
export function probeVideoStreamInfo(filePath) {
  const ffmpegBin = getFfmpegBinary();
  return new Promise((resolve) => {
    const proc = spawn(ffmpegBin, ["-i", filePath]);
    let stderr = "";
    proc.stderr.on("data", (d) => {
      stderr += d.toString();
    });
    proc.on("close", () => {
      const durMatch = stderr.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
      let durationSec = 5;
      if (durMatch) {
        durationSec =
          Number(durMatch[1]) * 3600 +
          Number(durMatch[2]) * 60 +
          Number(durMatch[3]);
      }

      const vLine = stderr.match(/Stream\s+#\d+:\d+.*:\s*Video:\s*([^\r\n]+)/i)?.[1] || "";
      const vCodec = vLine.split(/[\s,]+/)[0]?.toLowerCase() || "";
      const dimMatch = vLine.match(/,\s*(\d{2,5})x(\d{2,5})(?:[\s,]|$)/);
      const width = dimMatch ? Number(dimMatch[1]) : 1080;
      const height = dimMatch ? Number(dimMatch[2]) : 1920;
      const fpsMatch = vLine.match(/(\d+(?:\.\d+)?)\s*(?:fps|tbr)/i);
      const fps = fpsMatch ? Number(fpsMatch[1]) : 30;

      const aLine = stderr.match(/Stream\s+#\d+:\d+.*:\s*Audio:\s*([^\r\n]+)/i)?.[1] || "";
      const hasAudio = Boolean(aLine);
      const aCodec = aLine.split(/[\s,]+/)[0]?.toLowerCase() || "";

      resolve({
        durationSec: Math.max(0.5, Number.isFinite(durationSec) ? durationSec : 5),
        width: width % 2 === 0 ? width : width - 1,
        height: height % 2 === 0 ? height : height - 1,
        fps: Number.isFinite(fps) && fps > 0 ? fps : 30,
        vCodec,
        hasAudio,
        aCodec,
      });
    });
    proc.on("error", () =>
      resolve({
        durationSec: 5,
        width: 1080,
        height: 1920,
        fps: 30,
        vCodec: "",
        hasAudio: false,
        aCodec: "",
      })
    );
  });
}

export function parseTagsAndHashtags(rawTags = "") {
  let parts = [];
  if (Array.isArray(rawTags)) {
    parts = rawTags.map(String);
  } else {
    const str = String(rawTags || "").trim();
    if (str.includes(",")) {
      parts = str.split(/[\n,]+/);
    } else if (str.includes("#")) {
      parts = str.split(/\s+/);
    } else if (str) {
      parts = str.split(/[\n,]+/);
    }
  }

  const seen = new Set();
  const tags = [];
  for (const raw of parts) {
    const cleaned = String(raw || "").trim().replace(/^#+/, "").trim();
    const key = cleaned.toLowerCase();
    if (!cleaned || seen.has(key)) continue;
    seen.add(key);
    tags.push(cleaned.slice(0, 40));
    if (tags.length >= 15) break;
  }

  const hashtags = tags
    .map((t) => `#${t.replace(/[^a-zA-Z0-9_]/g, "")}`)
    .filter((h) => h.length > 1);
  return { tags, hashtags };
}

export function safeUnlinkFiles(paths = []) {
  for (const p of paths) {
    if (p && fs.existsSync(p)) {
      try {
        fs.unlinkSync(p);
      } catch (_) {}
    }
  }
}

export function getCloudinaryPublicId(url = "") {
  if (!url || !url.includes("res.cloudinary.com")) return null;
  const uploadSplit = url.split("/upload/");
  if (uploadSplit.length < 2) return null;
  let rel = uploadSplit[1].replace(/^v\d+\//, "");
  rel = rel.replace(/\.[^/.]+$/, "");
  return rel || null;
}

/**
 * Uploads the raw video without forcing Cloudinary format re-transcode when already .mp4,
 * preserving 100% of the source file's bitrate and resolution.
 */
export async function uploadVideoFileToCloudinary(filePath, folder = "agent-uploads") {
  const isAlreadyMp4 = /\.mp4$/i.test(filePath);
  const uploaded = await cloudinary.uploader.upload(filePath, {
    folder,
    resource_type: "video",
    chunk_size: 20_000_000,
    ...(isAlreadyMp4 ? {} : { format: "mp4" }),
  });
  return {
    videoUrl: uploaded.secure_url,
    publicId: uploaded.public_id,
    duration: Number(uploaded.duration || 0),
  };
}

function clipsHaveUniformStream(infos) {
  if (!infos.length) return false;
  const base = infos[0];
  if (!base.vCodec) return false;
  return infos.every(
    (inf) =>
      inf.width === base.width &&
      inf.height === base.height &&
      inf.vCodec === base.vCodec &&
      inf.hasAudio === base.hasAudio &&
      (!inf.hasAudio || inf.aCodec === base.aCodec) &&
      Math.abs(inf.fps - base.fps) < 0.25
  );
}

/**
 * Merges uploaded video clips strictly in sequence [0..N-1] while maintaining source quality:
 * 1) Single clip -> direct untouched upload (zero quality loss)
 * 2) Matching clips -> FFmpeg concat demuxer with `-c copy` (100% lossless bit-for-bit merge)
 * 3) Mixed resolutions/codecs -> lanczos scaling matched to primary clip dimensions + High-Profile CRF 14
 */
export async function mergeClipsInSequence({
  filePaths = [],
  aspectRatio = "auto",
  folder = "agent-merged",
} = {}) {
  if (!Array.isArray(filePaths) || filePaths.length === 0) {
    throw new Error("Please select at least 1 video clip.");
  }

  const outPath = path.join(os.tmpdir(), `merged_${Date.now()}.mp4`);
  const listPath = path.join(os.tmpdir(), `concat_list_${Date.now()}.txt`);
  try {
    if (filePaths.length === 1) {
      const up = await uploadVideoFileToCloudinary(filePaths[0], folder);
      return { ...up, clipCount: 1 };
    }

    const infos = await Promise.all(filePaths.map((p) => probeVideoStreamInfo(p)));

    // Fast lossless stream-copy path when all clips match dimensions, codec & audio layout
    if (clipsHaveUniformStream(infos)) {
      try {
        const listLines = filePaths
          .map((p) => `file '${path.resolve(p).replace(/\\/g, "/").replace(/'/g, "'\\''")}'`)
          .join("\n");
        fs.writeFileSync(listPath, listLines, "utf8");
        await runFfmpeg([
          "-f",
          "concat",
          "-safe",
          "0",
          "-i",
          listPath,
          "-c",
          "copy",
          "-movflags",
          "+faststart",
          "-y",
          outPath,
        ]);
        if (fs.existsSync(outPath) && fs.statSync(outPath).size > 1000) {
          const up = await uploadVideoFileToCloudinary(outPath, folder);
          return { ...up, clipCount: filePaths.length };
        }
      } catch (copyErr) {
        console.warn("[Merge Stream-Copy fallback to high-quality encode]:", copyErr.message);
      }
    }

    // Preserve natural highest/first clip resolution so we never downscale sharp footage
    let targetW = infos[0].width || 1080;
    let targetH = infos[0].height || 1920;
    if (aspectRatio === "9:16") {
      targetW = Math.max(1080, Math.min(1080, infos[0].width || 1080));
      targetH = 1920;
    } else if (aspectRatio === "16:9") {
      targetW = 1920;
      targetH = 1080;
    } else {
      const isFirstPortrait = targetH >= targetW;
      for (const inf of infos) {
        if ((inf.height >= inf.width) === isFirstPortrait && inf.width > targetW) {
          targetW = Math.min(1920, inf.width);
          targetH = Math.min(1920, inf.height);
        }
      }
    }
    if (targetW % 2 !== 0) targetW -= 1;
    if (targetH % 2 !== 0) targetH -= 1;

    const targetFps = Math.max(24, Math.min(60, Math.round(infos[0].fps || 30)));
    const args = [];
    for (const p of filePaths) {
      args.push("-i", p);
    }

    const filterParts = [];
    const concatInputs = [];

    filePaths.forEach((_, idx) => {
      const info = infos[idx];
      filterParts.push(
        `[${idx}:v]scale=${targetW}:${targetH}:flags=lanczos:force_original_aspect_ratio=decrease,pad=${targetW}:${targetH}:(ow-iw)/2:(oh-ih)/2:color=#000000,setsar=1,fps=${targetFps},format=yuv420p[v${idx}]`
      );
      if (info.hasAudio) {
        filterParts.push(
          `[${idx}:a]aformat=sample_rates=48000:channel_layouts=stereo,aresample=async=1[a${idx}]`
        );
      } else {
        filterParts.push(
          `anullsrc=channel_layout=stereo:sample_rate=48000,atrim=0:${info.durationSec.toFixed(3)}[a${idx}]`
        );
      }
      concatInputs.push(`[v${idx}][a${idx}]`);
    });

    filterParts.push(
      `${concatInputs.join("")}concat=n=${filePaths.length}:v=1:a=1[outv][outa]`
    );

    args.push(
      "-filter_complex",
      filterParts.join(";"),
      "-map",
      "[outv]",
      "-map",
      "[outa]",
      "-c:v",
      "libx264",
      "-profile:v",
      "high",
      "-level",
      "4.1",
      "-preset",
      "medium",
      "-crf",
      "14",
      "-c:a",
      "aac",
      "-b:a",
      "192k",
      "-movflags",
      "+faststart",
      "-y",
      outPath
    );

    await runFfmpeg(args);
    const up = await uploadVideoFileToCloudinary(outPath, folder);
    return { ...up, clipCount: filePaths.length };
  } finally {
    safeUnlinkFiles([...filePaths, outPath, listPath]);
  }
}
