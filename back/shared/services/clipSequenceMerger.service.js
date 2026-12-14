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

function runFfmpeg(args, timeoutMs = 240000) {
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
      else reject(new Error(`FFmpeg clip merge failed (code ${code}): ${errData.slice(-400)}`));
    });
    proc.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

/**
 * Inspects a local video file's duration and whether it contains an audio stream
 * using `ffmpeg -i` stderr so missing-audio clips can receive clean silent audio
 * without crashing FFmpeg's concat filter.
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
      const hasAudio = /Stream\s+#\d+:\d+.*:\s*Audio:/i.test(stderr);
      resolve({
        durationSec: Math.max(0.5, Number.isFinite(durationSec) ? durationSec : 5),
        hasAudio,
      });
    });
    proc.on("error", () => resolve({ durationSec: 5, hasAudio: false }));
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

export async function uploadVideoFileToCloudinary(filePath, folder = "agent-uploads") {
  const uploaded = await cloudinary.uploader.upload(filePath, {
    folder,
    resource_type: "video",
    format: "mp4",
  });
  return {
    videoUrl: uploaded.secure_url,
    publicId: uploaded.public_id,
    duration: Number(uploaded.duration || 0),
  };
}

/**
 * Merges uploaded video clips strictly in the given sequence [0..N-1],
 * normalizing resolution, frame rate, pixel format, and audio channels so
 * clips from any source concatenate smoothly into one .mp4, then uploads to Cloudinary.
 */
export async function mergeClipsInSequence({
  filePaths = [],
  aspectRatio = "9:16",
  folder = "agent-merged",
} = {}) {
  if (!Array.isArray(filePaths) || filePaths.length === 0) {
    throw new Error("Please select at least 1 video clip.");
  }

  const outPath = path.join(os.tmpdir(), `merged_${Date.now()}.mp4`);
  try {
    if (filePaths.length === 1) {
      const up = await uploadVideoFileToCloudinary(filePaths[0], folder);
      return { ...up, clipCount: 1 };
    }

    const isLandscape = aspectRatio === "16:9";
    const width = isLandscape ? 1920 : 1080;
    const height = isLandscape ? 1080 : 1920;

    const infos = await Promise.all(filePaths.map((p) => probeVideoStreamInfo(p)));
    const args = [];
    for (const p of filePaths) {
      args.push("-i", p);
    }

    const filterParts = [];
    const concatInputs = [];

    filePaths.forEach((_, idx) => {
      const info = infos[idx];
      filterParts.push(
        `[${idx}:v]scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:color=#09090b,setsar=1,fps=30,format=yuv420p[v${idx}]`
      );
      if (info.hasAudio) {
        filterParts.push(
          `[${idx}:a]aformat=sample_rates=44100:channel_layouts=stereo,aresample=async=1[a${idx}]`
        );
      } else {
        filterParts.push(
          `anullsrc=channel_layout=stereo:sample_rate=44100,atrim=0:${info.durationSec.toFixed(3)}[a${idx}]`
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
      "-preset",
      "veryfast",
      "-crf",
      "23",
      "-c:a",
      "aac",
      "-b:a",
      "128k",
      "-movflags",
      "+faststart",
      "-y",
      outPath
    );

    await runFfmpeg(args);
    const up = await uploadVideoFileToCloudinary(outPath, folder);
    return { ...up, clipCount: filePaths.length };
  } finally {
    safeUnlinkFiles([...filePaths, outPath]);
  }
}
