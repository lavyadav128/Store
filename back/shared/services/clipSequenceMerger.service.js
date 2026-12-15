import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import multer from "multer";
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
      if (errData.length > 16000) {
        errData = errData.slice(-12000);
      }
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
 * Inspects a local video file or remote media URL's duration, dimensions, rotation, codecs, and audio stream.
 */
export function probeVideoStreamInfo(filePath) {
  const ffmpegBin = getFfmpegBinary();
  return new Promise((resolve) => {
    const proc = spawn(ffmpegBin, ["-threads", "1", "-i", filePath]);
    let stderr = "";
    const timer = setTimeout(() => {
      try {
        proc.kill("SIGKILL");
      } catch (_) {}
    }, 15000);

    proc.stderr.on("data", (d) => {
      stderr += d.toString();
      if (stderr.length > 16000) {
        stderr = stderr.slice(-12000);
      }
    });
    proc.on("close", () => {
      clearTimeout(timer);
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
      let width = dimMatch ? Number(dimMatch[1]) : 1080;
      let height = dimMatch ? Number(dimMatch[2]) : 1920;

      // Account for 90/270-degree phone rotation side data so portrait clips aren't misread as landscape
      const isRotated =
        /rotation of\s*-?(?:90|270)(?:\.00)?\s*degrees/i.test(stderr) ||
        /rotate\s*:\s*(?:90|270)\b/i.test(stderr);
      if (isRotated) {
        [width, height] = [height, width];
      }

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
    proc.on("error", () => {
      clearTimeout(timer);
      resolve({
        durationSec: 5,
        width: 1080,
        height: 1920,
        fps: 30,
        vCodec: "",
        hasAudio: false,
        aCodec: "",
      });
    });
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
 * Uploads video cleanly to Cloudinary without buffering large binaries into Node RAM.
 * Uses chunked upload_large (>12 MB) on low-memory containers and skips forced re-transcoding for .mp4.
 */
export async function uploadVideoFileToCloudinary(filePath, folder = "agent-uploads") {
  const isAlreadyMp4 = /\.mp4$/i.test(filePath);
  const sizeBytes = fs.existsSync(filePath) ? fs.statSync(filePath).size : 0;
  const opts = {
    folder,
    resource_type: "video",
    chunk_size: 6_000_000,
    ...(isAlreadyMp4 ? {} : { format: "mp4" }),
  };

  const uploaded =
    sizeBytes > 12_000_000 && typeof cloudinary.uploader.upload_large === "function"
      ? await new Promise((resolve, reject) => {
          cloudinary.uploader.upload_large(filePath, opts, (err, result) => {
            if (err) reject(err);
            else resolve(result);
          });
        })
      : await cloudinary.uploader.upload(filePath, opts);

  return {
    videoUrl: uploaded.secure_url,
    publicId: uploaded.public_id,
    duration: Number(uploaded.duration || 0),
  };
}

export function getSignedCloudinaryUploadParams(folder = "agent-staging") {
  const cfg = cloudinary.config();
  if (!cfg.cloud_name || !cfg.api_key || !cfg.api_secret) {
    throw new Error("Cloudinary credentials are not configured on the server.");
  }
  const timestamp = Math.round(Date.now() / 1000);
  const signature = cloudinary.utils.api_sign_request({ timestamp, folder }, cfg.api_secret);
  return {
    cloudName: cfg.cloud_name,
    apiKey: cfg.api_key,
    timestamp,
    signature,
    folder,
  };
}

export async function downloadRemoteClipToTemp(url, idx = 0) {
  const res = await fetch(url);
  if (!res.ok || !res.body) {
    throw new Error(`Failed to fetch staged clip #${idx + 1} (${res.status})`);
  }
  const extMatch = String(url).match(/\.(mp4|mov|webm|mkv|m4v|3gp)(?:\?|$)/i);
  const ext = extMatch ? `.${extMatch[1].toLowerCase()}` : ".mp4";
  const tmpPath = path.join(os.tmpdir(), `remote_clip_${Date.now()}_${idx}${ext}`);
  await pipeline(Readable.fromWeb(res.body), fs.createWriteStream(tmpPath));
  return tmpPath;
}

export async function destroyStagedCloudinaryClips(urls = []) {
  for (const url of urls) {
    if (typeof url === "string" && url.includes("res.cloudinary.com") && url.includes("/agent-staging")) {
      const publicId = getCloudinaryPublicId(url);
      if (publicId) {
        await cloudinary.uploader.destroy(publicId, { resource_type: "video" }).catch(() => {});
      }
    }
  }
}

function clipsHaveUniformStream(infos) {
  if (!infos.length) return false;
  const base = infos[0];
  // Require H.264 + AAC so mobile HEVC / VP9 / 3GP clips are always transcoded to playable MP4
  if (base.vCodec !== "h264") return false;
  if (base.hasAudio && base.aCodec !== "aac") return false;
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

function matchesRequestedAspect(baseInfo, aspectRatio) {
  if (!aspectRatio || aspectRatio === "auto") return true;
  const isPortrait = (baseInfo?.height || 0) >= (baseInfo?.width || 0);
  if (aspectRatio === "9:16") return isPortrait;
  if (aspectRatio === "16:9") return !isPortrait;
  return true;
}

/**
 * Normalizes a single video clip into a uniform MPEG-TS segment using single-threaded FFmpeg
 * (~80 MB peak RAM, safe inside 512 MB Render containers) while preserving crisp CRF 16 quality.
 */
async function normalizeClipToTsSegment({
  clipPath,
  info,
  outSegPath,
  targetW,
  targetH,
  targetFps,
  forceSilent = false,
}) {
  const vf = `scale=${targetW}:${targetH}:flags=bilinear:force_original_aspect_ratio=decrease,pad=${targetW}:${targetH}:(ow-iw)/2:(oh-ih)/2:color=#000000,setsar=1,fps=${targetFps},format=yuv420p`;
  const useAudio = info.hasAudio && !forceSilent;

  const args = ["-threads", "1", "-filter_threads", "1", "-i", clipPath];
  if (!useAudio) {
    args.push("-f", "lavfi", "-i", "anullsrc=channel_layout=stereo:sample_rate=48000");
    args.push("-map", "0:v:0", "-map", "1:a:0", "-shortest");
  } else {
    args.push("-map", "0:v:0", "-map", "0:a:0");
  }

  args.push("-vf", vf);
  if (useAudio) {
    args.push("-af", "aformat=sample_rates=48000:channel_layouts=stereo,aresample=async=1");
  }

  args.push(
    "-max_muxing_queue_size",
    "1024",
    "-c:v",
    "libx264",
    "-profile:v",
    "main",
    "-level",
    "4.0",
    "-preset",
    "superfast",
    "-crf",
    "16",
    "-x264-params",
    "threads=1:lookahead_threads=1:rc-lookahead=4:ref=1:bframes=0:sync-lookahead=0",
    "-c:a",
    "aac",
    "-b:a",
    "160k",
    "-f",
    "mpegts",
    "-y",
    outSegPath
  );

  try {
    await runFfmpeg(args);
  } catch (err) {
    // Fallback cleanly if a phone video reports an audio track whose packets are empty/corrupt
    if (useAudio && !forceSilent) {
      return normalizeClipToTsSegment({
        clipPath,
        info,
        outSegPath,
        targetW,
        targetH,
        targetFps,
        forceSilent: true,
      });
    }
    throw err;
  }
}

/**
 * Merges uploaded video clips strictly in sequence [0..N-1] while keeping RAM < 100 MB on Render:
 * 1) Single clip -> direct untouched upload (zero quality loss)
 * 2) Uniform clips -> FFmpeg concat demuxer with `-c copy` (bit-for-bit lossless, ~15 MB RAM)
 * 3) Mixed clips -> sequential 1-by-1 single-thread normalization to MPEG-TS -> lossless `-c copy` concat into MP4
 */
export async function mergeClipsInSequence({
  filePaths = [],
  clipUrls = [],
  aspectRatio = "auto",
  folder = "agent-merged",
} = {}) {
  const downloadedTempPaths = [];
  const allWorkingPaths = [...(Array.isArray(filePaths) ? filePaths : [])].filter(Boolean);
  const remoteList = Array.isArray(clipUrls) ? clipUrls.filter((u) => /^https?:\/\//i.test(String(u || ""))) : [];

  if (!allWorkingPaths.length && !remoteList.length) {
    throw new Error("Please select at least 1 video clip.");
  }

  const stamp = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const outPath = path.join(os.tmpdir(), `merged_${stamp}.mp4`);
  const listPath = path.join(os.tmpdir(), `concat_list_${stamp}.txt`);
  const segmentPaths = [];

  try {
    if (!allWorkingPaths.length && remoteList.length) {
      for (let i = 0; i < remoteList.length; i += 1) {
        const tmp = await downloadRemoteClipToTemp(remoteList[i], i);
        downloadedTempPaths.push(tmp);
        allWorkingPaths.push(tmp);
      }
    }

    if (allWorkingPaths.length === 1) {
      const up = await uploadVideoFileToCloudinary(allWorkingPaths[0], folder);
      return { ...up, clipCount: 1 };
    }

    // Sequential probe keeps child process memory low
    const infos = [];
    for (const p of allWorkingPaths) {
      infos.push(await probeVideoStreamInfo(p));
    }

    // Fast lossless stream-copy path when all clips are H.264/AAC, share dims/fps & match chosen aspect
    if (clipsHaveUniformStream(infos) && matchesRequestedAspect(infos[0], aspectRatio)) {
      try {
        const listLines = allWorkingPaths
          .map((p) => `file '${path.resolve(p).replace(/\\/g, "/").replace(/'/g, "'\\''")}'`)
          .join("\n");
        fs.writeFileSync(listPath, listLines, "utf8");
        await runFfmpeg([
          "-threads",
          "1",
          "-f",
          "concat",
          "-safe",
          "0",
          "-i",
          listPath,
          "-fflags",
          "+genpts",
          "-c",
          "copy",
          "-movflags",
          "+faststart",
          "-y",
          outPath,
        ]);
        if (fs.existsSync(outPath) && fs.statSync(outPath).size > 1000) {
          const up = await uploadVideoFileToCloudinary(outPath, folder);
          return { ...up, clipCount: allWorkingPaths.length };
        }
      } catch (copyErr) {
        console.warn("[Merge Stream-Copy fallback to sequential encode]:", copyErr.message);
      }
    }

    // Aspect-safe target resolution (caps at 1080x1920 portrait or 1920x1080 landscape without distortion)
    let targetW = infos[0].width || 1080;
    let targetH = infos[0].height || 1920;
    if (aspectRatio === "9:16") {
      targetW = 1080;
      targetH = 1920;
    } else if (aspectRatio === "16:9") {
      targetW = 1920;
      targetH = 1080;
    } else {
      const isFirstPortrait = targetH >= targetW;
      for (const inf of infos) {
        if ((inf.height >= inf.width) === isFirstPortrait && inf.width > targetW) {
          targetW = inf.width;
          targetH = inf.height;
        }
      }
      const maxW = isFirstPortrait ? 1080 : 1920;
      const maxH = isFirstPortrait ? 1920 : 1080;
      if (targetW > maxW || targetH > maxH) {
        const ratio = Math.min(maxW / targetW, maxH / targetH);
        targetW = Math.round(targetW * ratio);
        targetH = Math.round(targetH * ratio);
      }
    }
    if (targetW % 2 !== 0) targetW -= 1;
    if (targetH % 2 !== 0) targetH -= 1;

    const targetFps = Math.max(24, Math.min(60, Math.round(infos[0].fps || 30)));

    // Normalize 1 clip at a time so RAM stays <100 MB regardless of total clip count
    for (let i = 0; i < allWorkingPaths.length; i += 1) {
      const segPath = path.join(os.tmpdir(), `seg_${stamp}_${i}.ts`);
      segmentPaths.push(segPath);
      await normalizeClipToTsSegment({
        clipPath: allWorkingPaths[i],
        info: infos[i],
        outSegPath: segPath,
        targetW,
        targetH,
        targetFps,
      });
      // Free input file immediately once normalized to keep /tmp lean
      safeUnlinkFiles([allWorkingPaths[i]]);
    }

    const segLines = segmentPaths
      .map((p) => `file '${path.resolve(p).replace(/\\/g, "/").replace(/'/g, "'\\''")}'`)
      .join("\n");
    fs.writeFileSync(listPath, segLines, "utf8");

    await runFfmpeg([
      "-threads",
      "1",
      "-f",
      "concat",
      "-safe",
      "0",
      "-i",
      listPath,
      "-c",
      "copy",
      "-bsf:a",
      "aac_adtstoasc",
      "-movflags",
      "+faststart",
      "-y",
      outPath,
    ]);

    const up = await uploadVideoFileToCloudinary(outPath, folder);
    return { ...up, clipCount: allWorkingPaths.length };
  } finally {
    safeUnlinkFiles([...allWorkingPaths, ...downloadedTempPaths, ...segmentPaths, outPath, listPath]);
    if (remoteList.length) {
      await destroyStagedCloudinaryClips(remoteList);
    }
  }
}

// ───────────────────────────────────────────────────────────────────────────
// Async background merge job tracker (prevents 100s Render/Cloudflare proxy timeouts)
// ───────────────────────────────────────────────────────────────────────────
const mergeJobs = new Map();
const MERGE_JOB_TTL_MS = 20 * 60 * 1000;

function pruneExpiredMergeJobs() {
  const now = Date.now();
  for (const [id, job] of mergeJobs.entries()) {
    if (now - job.updatedAt > MERGE_JOB_TTL_MS) {
      mergeJobs.delete(id);
    }
  }
}

export function startBackgroundMergeJob(workerFn) {
  pruneExpiredMergeJobs();
  const jobId = `mj_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const record = {
    jobId,
    status: "processing",
    result: null,
    error: "",
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
  mergeJobs.set(jobId, record);

  Promise.resolve()
    .then(() => workerFn())
    .then((result) => {
      record.status = "completed";
      record.result = result;
      record.updatedAt = Date.now();
    })
    .catch((err) => {
      record.status = "failed";
      record.error = err?.message || "Video merge failed.";
      record.updatedAt = Date.now();
    });

  return record;
}

export function getBackgroundMergeJob(jobId) {
  pruneExpiredMergeJobs();
  return mergeJobs.get(jobId) || null;
}

export function parseClipUrls(body = {}) {
  const raw = body?.clipUrls;
  if (Array.isArray(raw)) {
    return raw.map((u) => String(u || "").trim()).filter((u) => /^https?:\/\//i.test(u));
  }
  if (typeof raw === "string" && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed.map((u) => String(u || "").trim()).filter((u) => /^https?:\/\//i.test(u));
      }
    } catch (_) {}
  }
  return [];
}

/**
 * Shared mobile-safe Multer video middleware: skips when body is JSON (clipUrls),
 * accepts Android/iOS camera & gallery mimetypes, and always responds with JSON on upload errors.
 */
export function createVideoUploadMiddleware(prefix = "clip", maxFiles = 20) {
  const upload = multer({
    storage: multer.diskStorage({
      destination: (_req, _file, cb) => cb(null, os.tmpdir()),
      filename: (_req, file, cb) => {
        const ext = path.extname(file.originalname || ".mp4") || ".mp4";
        cb(null, `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}${ext}`);
      },
    }),
    limits: { fileSize: 500 * 1024 * 1024 },
    fileFilter: (_req, file, cb) => {
      const mime = String(file.mimetype || "").toLowerCase();
      const name = String(file.originalname || "");
      const ext = path.extname(name);
      if (
        mime.startsWith("video/") ||
        mime === "application/octet-stream" ||
        !mime ||
        !ext ||
        /\.(mp4|mov|webm|mkv|m4v|3gp|avi|hevc|mpeg|mpg|ts|mts)$/i.test(name)
      ) {
        cb(null, true);
      } else {
        cb(new Error("Only video files (.mp4, .mov, .webm, .mkv, .3gp) are allowed."), false);
      }
    },
  }).array("clips", maxFiles);

  return (req, res, next) => {
    if (req.is("application/json")) {
      return next();
    }
    upload(req, res, (err) => {
      if (err) {
        return res.status(400).json({ error: err.message || "Video upload failed." });
      }
      return next();
    });
  };
}

