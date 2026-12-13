import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import ffmpegStatic from "ffmpeg-static";
import fetch from "node-fetch";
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

function runFfmpeg(args, timeoutMs = 120000) {
  const ffmpegBin = getFfmpegBinary();
  return new Promise((resolve, reject) => {
    const proc = spawn(ffmpegBin, args);
    let errData = "";
    const timer = setTimeout(() => {
      try { proc.kill("SIGKILL"); } catch (_) {}
      reject(new Error("FFmpeg timed out during pro video render."));
    }, timeoutMs);

    proc.stderr.on("data", (d) => {
      errData += d.toString();
    });
    proc.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0) resolve(true);
      else reject(new Error(`FFmpeg render failed (code ${code}): ${errData.slice(-360)}`));
    });
    proc.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

function wrapCaption(text = "", maxChars = 24, maxLines = 4) {
  const words = String(text || "").replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
  const lines = [];
  let line = "";
  for (const w of words) {
    if (line && `${line} ${w}`.length > maxChars) {
      lines.push(line);
      line = w;
    } else {
      line = line ? `${line} ${w}` : w;
    }
  }
  if (line) lines.push(line);
  return lines.slice(0, maxLines).join("\n") || "WATCH TILL THE END";
}

function escapeDrawtextPath(val = "") {
  return val.replace(/\\/g, "/").replace(/:/g, "\\:").replace(/'/g, "\\'");
}

/**
 * Fetches royalty-free Wikimedia Commons photography matching a visual query
 * so multi-scene viral reels use crisp photography without copyright risk.
 */
async function fetchSafeStockImageBuffer(query = "") {
  const q = String(query || "").trim();
  if (!q) return null;
  try {
    const apiUrl = `https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrnamespace=6&gsrsearch=${encodeURIComponent(
      `${q} filetype:bitmap`
    )}&gsrlimit=6&prop=imageinfo&iiprop=url|mime|size&iiurlwidth=1280&format=json`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);
    const res = await fetch(apiUrl, {
      headers: { "User-Agent": "EduPortalCreatorBot/1.0" },
      signal: controller.signal,
    }).finally(() => clearTimeout(timer));
    if (!res.ok) return null;
    const data = await res.json();
    const pages = Object.values(data?.query?.pages || {});
    for (const p of pages) {
      const info = p?.imageinfo?.[0];
      if (!info) continue;
      const mime = String(info.mime || "");
      if (!["image/jpeg", "image/png", "image/webp"].includes(mime)) continue;
      if (Number(info.width || 0) < 400) continue;
      const imgUrl = info.thumburl || info.url;
      if (!imgUrl) continue;
      const imgRes = await fetch(imgUrl, {
        headers: { "User-Agent": "EduPortalCreatorBot/1.0" },
      });
      if (imgRes.ok) {
        const buf = Buffer.from(await imgRes.arrayBuffer());
        if (buf.length > 10_000) return { buffer: buf, url: imgUrl };
      }
    }
  } catch (_) {}
  return null;
}

/**
 * Renders a Pro-Edited 9:16 (1080x1920) Viral MP4:
 * - Multiple visual scenes with smooth Ken Burns zoompan motion
 * - Cinematic contrast & saturation boost (eq filter)
 * - Top animated yellow retention progress bar (0 -> 100%)
 * - Top bold Hook Badge + per-scene kinetic captions timed via between(t,s,e)
 * - Background music loop with fade-in/fade-out and loudness normalization
 */
export async function renderProViralVerticalVideo({
  scenes = [],
  hookBanner = "WATCH THIS",
  overlayQuote = "",
  sourceImageUrl = "",
  audioUrl = "",
  cloudinaryFolder = "viral-sync/reels",
  totalDuration = 16,
} = {}) {
  const duration = Math.min(Math.max(Number(totalDuration) || 16, 8), 45);
  const stamp = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const tmpFiles = [];
  const trackTmp = (file) => {
    tmpFiles.push(file);
    return file;
  };

  try {
    const normalizedScenes =
      Array.isArray(scenes) && scenes.length > 0
        ? scenes.slice(0, 4).map((sc, idx) => {
            const segDur = duration / Math.min(scenes.length, 4);
            return {
              startSec: Number(sc.startSec ?? idx * segDur),
              endSec: Number(sc.endSec ?? (idx + 1) * segDur),
              onScreenText: String(sc.onScreenText || overlayQuote || hookBanner).trim(),
              visualQuery: String(sc.visualQuery || "").trim(),
            };
          })
        : [
            { startSec: 0, endSec: duration / 2, onScreenText: hookBanner || "WAIT FOR IT", visualQuery: "" },
            { startSec: duration / 2, endSec: duration, onScreenText: overlayQuote || "CONSISTENCY WINS", visualQuery: "" },
          ];

    // Resolve scene media inputs (direct image URL OR public stock OR styled gradient fallback)
    const sceneInputs = [];
    let firstResolvedImageUrl = sourceImageUrl || "";
    const palettes = ["#0f172a", "#1e1b4b", "#18181b", "#064e3b"];

    for (let i = 0; i < normalizedScenes.length; i += 1) {
      const sc = normalizedScenes[i];
      const segDur = Math.max(2, sc.endSec - sc.startSec);
      let filePath = "";

      if (i === 0 && sourceImageUrl) {
        try {
          const r = await fetch(sourceImageUrl);
          if (r.ok) {
            const b = Buffer.from(await r.arrayBuffer());
            if (b.length > 5000) {
              filePath = trackTmp(path.join(os.tmpdir(), `pro_sc_${stamp}_${i}.jpg`));
              fs.writeFileSync(filePath, b);
            }
          }
        } catch (_) {}
      }

      if (!filePath && sc.visualQuery) {
        const fetched = await fetchSafeStockImageBuffer(sc.visualQuery);
        if (fetched?.buffer) {
          filePath = trackTmp(path.join(os.tmpdir(), `pro_sc_${stamp}_${i}.jpg`));
          fs.writeFileSync(filePath, fetched.buffer);
          if (!firstResolvedImageUrl) firstResolvedImageUrl = fetched.url;
        }
      }

      sceneInputs.push({
        isImage: Boolean(filePath),
        filePath,
        fallbackColor: palettes[i % palettes.length],
        segDur,
        startSec: sc.startSec,
        endSec: sc.endSec,
        text: sc.onScreenText,
      });
    }

    // Download audio track if provided
    let audioPath = "";
    if (audioUrl) {
      try {
        const audRes = await fetch(audioUrl);
        if (audRes.ok) {
          const buf = Buffer.from(await audRes.arrayBuffer());
          if (buf.length > 500) {
            audioPath = trackTmp(path.join(os.tmpdir(), `pro_aud_${stamp}.mp3`));
            fs.writeFileSync(audioPath, buf);
          }
        }
      } catch (_) {}
    }

    const fontFile =
      process.platform === "win32"
        ? "C:/Windows/Fonts/arial.ttf"
        : "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf";

    const args = ["-y"];
    sceneInputs.forEach((sc) => {
      if (sc.isImage) {
        args.push("-loop", "1", "-t", String(sc.segDur), "-i", sc.filePath);
      } else {
        args.push("-f", "lavfi", "-i", `color=c=${sc.fallbackColor}:s=1080x1920:d=${sc.segDur}:r=24`);
      }
    });

    const audioInputIndex = sceneInputs.length;
    if (audioPath) {
      args.push("-stream_loop", "-1", "-i", audioPath);
    } else {
      args.push("-f", "lavfi", "-i", "anullsrc=r=44100:cl=stereo");
    }

    // Build per-scene animated zoompan + color enhancement chains, then concat
    const filterParts = [];
    sceneInputs.forEach((sc, idx) => {
      const frames = Math.max(24, Math.round(sc.segDur * 24));
      if (sc.isImage) {
        filterParts.push(
          `[${idx}:v]scale=1280:2276:force_original_aspect_ratio=increase,crop=1280:2276,zoompan=z='min(zoom+0.0018,1.16)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${frames}:s=1080x1920:fps=24,eq=contrast=1.08:saturation=1.18:brightness=0.02,setsar=1[v${idx}]`
        );
      } else {
        filterParts.push(`[${idx}:v]fps=24,setsar=1[v${idx}]`);
      }
    });

    const concatInputs = sceneInputs.map((_s, idx) => `[v${idx}]`).join("");
    filterParts.push(`${concatInputs}concat=n=${sceneInputs.length}:v=1:a=0[basev]`);

    // Write Hook banner + per-beat kinetic caption files
    const hookFile = trackTmp(path.join(os.tmpdir(), `pro_hook_${stamp}.txt`));
    fs.writeFileSync(hookFile, wrapCaption(String(hookBanner || "VIRAL INSIGHT").toUpperCase(), 26, 2));

    let currentLabel = "basev";
    // Top amber progress bar (retention cue) + Hook top banner
    filterParts.push(
      `[${currentLabel}]drawbox=x=0:y=0:w=iw:h=12:color=black@0.45:t=fill,drawbox=x=0:y=0:w='iw*t/${duration}':h=12:color=#facc15:t=fill,drawbox=x=90:y=110:w=iw-180:h=130:color=#facc15@0.95:t=fill:enable='between(t,0,3.8)',drawtext=fontfile='${escapeDrawtextPath(
        fontFile
      )}':textfile='${escapeDrawtextPath(
        hookFile
      )}':fontcolor=#09090b:fontsize=44:line_spacing=10:x=(w-text_w)/2:y=142:fix_bounds=1:enable='between(t,0,3.8)'[vhook]`
    );
    currentLabel = "vhook";

    // Kinetic per-beat lower third caption box + bold white text
    sceneInputs.forEach((sc, idx) => {
      const capFile = trackTmp(path.join(os.tmpdir(), `pro_cap_${stamp}_${idx}.txt`));
      fs.writeFileSync(capFile, wrapCaption(String(sc.text || "").toUpperCase(), 22, 3));
      const nextLabel = idx === sceneInputs.length - 1 ? "vout" : `vcap${idx}`;
      const enableExpr = `between(t,${sc.startSec.toFixed(2)},${sc.endSec.toFixed(2)})`;
      filterParts.push(
        `[${currentLabel}]drawbox=x=56:y=ih-460:w=iw-112:h=290:color=black@0.68:t=fill:enable='${enableExpr}',drawtext=fontfile='${escapeDrawtextPath(
          fontFile
        )}':textfile='${escapeDrawtextPath(
          capFile
        )}':fontcolor=white:fontsize=54:line_spacing=16:shadowcolor=black:shadowx=3:shadowy=3:x=(w-text_w)/2:y=h-415:fix_bounds=1:enable='${enableExpr}'[${nextLabel}]`
      );
      currentLabel = nextLabel;
    });

    filterParts.push(`[${currentLabel}]format=yuv420p[vfinal]`);

    // Audio fade-in / fade-out + volume polish
    const fadeOutStart = Math.max(1, duration - 1.2).toFixed(2);
    if (audioPath) {
      filterParts.push(
        `[${audioInputIndex}:a]afade=t=in:st=0:d=0.6,afade=t=out:st=${fadeOutStart}:d=1.1,volume=0.88[afinal]`
      );
    } else {
      filterParts.push(`[${audioInputIndex}:a]acopy[afinal]`);
    }

    const tmpOut = trackTmp(path.join(os.tmpdir(), `pro_out_${stamp}.mp4`));
    args.push(
      "-filter_threads", "2",
      "-filter_complex", filterParts.join(";"),
      "-map", "[vfinal]",
      "-map", "[afinal]",
      "-c:v", "libx264",
      "-profile:v", "main",
      "-level", "4.0",
      "-preset", "veryfast",
      "-crf", "22",
      "-pix_fmt", "yuv420p",
      "-r", "24",
      "-g", "48",
      "-c:a", "aac",
      "-b:a", "128k",
      "-ar", "44100",
      "-ac", "2",
      "-movflags", "+faststart",
      "-t", String(duration),
      tmpOut
    );

    await runFfmpeg(args);

    const uploadResult = await cloudinary.uploader.upload(tmpOut, {
      resource_type: "video",
      folder: cloudinaryFolder,
      format: "mp4",
    });

    let secureUrl = uploadResult.secure_url || uploadResult.url || "";
    if (secureUrl && !secureUrl.endsWith(".mp4")) {
      secureUrl = secureUrl.replace(/\.[^/.]+$/, "") + ".mp4";
    }

    return {
      videoUrl: secureUrl.replace(/^http:/, "https:"),
      sourceImageUrl: firstResolvedImageUrl,
      duration,
    };
  } finally {
    for (const f of tmpFiles) {
      if (f && fs.existsSync(f)) {
        try { fs.unlinkSync(f); } catch (_) {}
      }
    }
  }
}

/**
 * Probes total duration (seconds) and audio/video streams from a local media file via ffmpeg -i.
 */
export function probeMediaMetadata(filePath) {
  const ffmpegBin = getFfmpegBinary();
  return new Promise((resolve, reject) => {
    const proc = spawn(ffmpegBin, ["-i", filePath]);
    let stderr = "";
    proc.stderr.on("data", (d) => { stderr += d.toString(); });
    proc.on("close", () => {
      const m = stderr.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
      if (!m) {
        return reject(new Error("Uploaded link/file is not a valid playable video (could not read duration)."));
      }
      const durationSec = Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
      const hasAudioStream = /Stream #.*Audio:/i.test(stderr);
      const hasVideoStream = /Stream #.*Video:/i.test(stderr);
      if (!hasVideoStream) {
        return reject(new Error("File has no video stream."));
      }
      return resolve({ durationSec, hasAudioStream, hasVideoStream });
    });
    proc.on("error", reject);
  });
}

/**
 * Extracts compact mono 16kHz 24kbps MP3 chunks (under 22 MB per chunk so Groq Whisper handles up to 2h+ videos).
 */
export async function extractAudioChunksForWhisper(sourceVideoPath, durationSec) {
  const chunkSeconds = 2700; // 45 mins @ 24kbps = ~8 MB
  const totalChunks = Math.max(1, Math.ceil((durationSec || 60) / chunkSeconds));
  const chunks = [];
  const stamp = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;

  for (let i = 0; i < totalChunks; i += 1) {
    const startSec = i * chunkSeconds;
    const dur = Math.min(chunkSeconds, Math.max(1, Math.ceil((durationSec || 60) - startSec)));
    const outMp3 = path.join(os.tmpdir(), `wh_aud_${stamp}_${i}.mp3`);
    await runFfmpeg([
      "-y",
      "-ss", String(startSec),
      "-t", String(dur),
      "-i", sourceVideoPath,
      "-vn",
      "-ac", "1",
      "-ar", "16000",
      "-b:a", "24k",
      outMp3,
    ]);
    if (fs.existsSync(outMp3) && fs.statSync(outMp3).size > 200) {
      chunks.push({ filePath: outMp3, offsetSec: startSec });
    }
  }
  return chunks;
}

/**
 * Cuts exact footage [startSec -> endSec] from a source video file and pro-edits it into 9:16:
 * - Preserves exact source footage & speech
 * - Blurred vertical fill backdrop + crisp centered foreground (1080x1920)
 * - Subtle contrast/vibrance polish + top animated amber progress bar
 * - 0-3.5s Hook Banner + timed word-for-word speech captions from transcript
 * - Optional gentle background music ducked underneath speech (-17dB)
 */
export async function cutAndEditVerticalClip({
  sourceVideoPath,
  hasAudioStream = true,
  startSec = 0,
  endSec = 30,
  hookBanner = "WATCH THIS MOMENT",
  timedCaptions = [],
  bgAudioUrl = "",
  cloudinaryFolder = "viral-clips/weekly",
} = {}) {
  const clipDuration = Math.min(Math.max(Number(endSec) - Number(startSec), 8), 58);
  const safeStart = Math.max(0, Number(startSec) || 0);
  const stamp = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const tmpFiles = [];
  const track = (f) => { tmpFiles.push(f); return f; };

  try {
    let bgMusicPath = "";
    if (bgAudioUrl) {
      try {
        const res = await fetch(bgAudioUrl);
        if (res.ok) {
          const buf = Buffer.from(await res.arrayBuffer());
          if (buf.length > 500) {
            bgMusicPath = track(path.join(os.tmpdir(), `clip_bgm_${stamp}.mp3`));
            fs.writeFileSync(bgMusicPath, buf);
          }
        }
      } catch (_) {}
    }

    const fontFile =
      process.platform === "win32"
        ? "C:/Windows/Fonts/arial.ttf"
        : "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf";

    const args = [
      "-y",
      "-ss", safeStart.toFixed(2),
      "-t", clipDuration.toFixed(2),
      "-i", sourceVideoPath,
    ];

    let musicInputIndex = -1;
    let silenceInputIndex = -1;
    if (bgMusicPath) {
      musicInputIndex = 1;
      args.push("-stream_loop", "-1", "-i", bgMusicPath);
    } else if (!hasAudioStream) {
      silenceInputIndex = 1;
      args.push("-f", "lavfi", "-i", "anullsrc=r=44100:cl=stereo");
    }

    const filterParts = [];
    // Blurred vertical backdrop + centered sharp exact footage + subtle polish + progress bar
    filterParts.push(
      `[0:v]split=2[bgraw][fgraw];` +
      `[bgraw]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,boxblur=20:6,eq=brightness=-0.08[bg];` +
      `[fgraw]scale=1080:-2:force_original_aspect_ratio=decrease,eq=contrast=1.06:saturation=1.12[fg];` +
      `[bg][fg]overlay=(W-w)/2:(H-h)/2,drawbox=x=0:y=0:w=iw:h=12:color=black@0.45:t=fill,drawbox=x=0:y=0:w='iw*t/${clipDuration.toFixed(2)}':h=12:color=#facc15:t=fill,setsar=1[vbase]`
    );

    let currentV = "vbase";
    if (hookBanner) {
      const hookFile = track(path.join(os.tmpdir(), `clip_hook_${stamp}.txt`));
      fs.writeFileSync(hookFile, wrapCaption(String(hookBanner).toUpperCase(), 26, 2));
      const hookEnd = Math.min(3.6, clipDuration).toFixed(2);
      filterParts.push(
        `[${currentV}]drawbox=x=90:y=115:w=iw-180:h=126:color=#facc15@0.95:t=fill:enable='between(t,0,${hookEnd})',drawtext=fontfile='${escapeDrawtextPath(
          fontFile
        )}':textfile='${escapeDrawtextPath(
          hookFile
        )}':fontcolor=#09090b:fontsize=42:line_spacing=10:x=(w-text_w)/2:y=145:fix_bounds=1:enable='between(t,0,${hookEnd})'[vhook]`
      );
      currentV = "vhook";
    }

    // Burn exact timed speech captions extracted from Whisper transcript
    const captions = (Array.isArray(timedCaptions) ? timedCaptions : [])
      .filter((c) => c && c.text && Number(c.end) > Number(c.start))
      .slice(0, 18);

    captions.forEach((cap, idx) => {
      const s = Math.max(0, Number(cap.start)).toFixed(2);
      const e = Math.min(clipDuration, Number(cap.end)).toFixed(2);
      const capFile = track(path.join(os.tmpdir(), `clip_cap_${stamp}_${idx}.txt`));
      fs.writeFileSync(capFile, wrapCaption(String(cap.text).toUpperCase(), 24, 2));
      const nextV = `vcap${idx}`;
      filterParts.push(
        `[${currentV}]drawbox=x=70:y=ih-390:w=iw-140:h=170:color=black@0.65:t=fill:enable='between(t,${s},${e})',drawtext=fontfile='${escapeDrawtextPath(
          fontFile
        )}':textfile='${escapeDrawtextPath(
          capFile
        )}':fontcolor=white:fontsize=46:line_spacing=12:shadowcolor=black:shadowx=2:shadowy=2:x=(w-text_w)/2:y=h-355:fix_bounds=1:enable='between(t,${s},${e})'[${nextV}]`
      );
      currentV = nextV;
    });

    filterParts.push(`[${currentV}]format=yuv420p[vfinal]`);

    // Audio chain keeping original clip speech intact (optional soft music underneath)
    const fadeOut = Math.max(0.5, clipDuration - 0.8).toFixed(2);
    if (hasAudioStream && musicInputIndex !== -1) {
      filterParts.push(
        `[0:a]afade=t=in:st=0:d=0.25,afade=t=out:st=${fadeOut}:d=0.5,volume=1.0[aspeech];` +
        `[${musicInputIndex}:a]afade=t=in:st=0:d=0.5,afade=t=out:st=${fadeOut}:d=0.7,volume=0.14[abgm];` +
        `[aspeech][abgm]amix=inputs=2:duration=first:dropout_transition=2[afinal]`
      );
    } else if (hasAudioStream) {
      filterParts.push(`[0:a]afade=t=in:st=0:d=0.2,afade=t=out:st=${fadeOut}:d=0.4[afinal]`);
    } else if (musicInputIndex !== -1) {
      filterParts.push(`[${musicInputIndex}:a]afade=t=in:st=0:d=0.5,afade=t=out:st=${fadeOut}:d=0.7,volume=0.88[afinal]`);
    } else {
      filterParts.push(`[${silenceInputIndex}:a]acopy[afinal]`);
    }

    const tmpOut = track(path.join(os.tmpdir(), `clip_out_${stamp}.mp4`));
    args.push(
      "-filter_threads", "2",
      "-filter_complex", filterParts.join(";"),
      "-map", "[vfinal]",
      "-map", "[afinal]",
      "-c:v", "libx264",
      "-profile:v", "main",
      "-level", "4.0",
      "-preset", "veryfast",
      "-crf", "22",
      "-pix_fmt", "yuv420p",
      "-r", "24",
      "-g", "48",
      "-c:a", "aac",
      "-b:a", "128k",
      "-ar", "44100",
      "-ac", "2",
      "-movflags", "+faststart",
      "-t", clipDuration.toFixed(2),
      tmpOut
    );

    await runFfmpeg(args, 150000);

    const uploadResult = await cloudinary.uploader.upload(tmpOut, {
      resource_type: "video",
      folder: cloudinaryFolder,
      format: "mp4",
    });

    let secureUrl = uploadResult.secure_url || uploadResult.url || "";
    if (secureUrl && !secureUrl.endsWith(".mp4")) {
      secureUrl = secureUrl.replace(/\.[^/.]+$/, "") + ".mp4";
    }

    return {
      videoUrl: secureUrl.replace(/^http:/, "https:"),
      duration: clipDuration,
    };
  } finally {
    for (const f of tmpFiles) {
      if (f && fs.existsSync(f)) {
        try { fs.unlinkSync(f); } catch (_) {}
      }
    }
  }
}
