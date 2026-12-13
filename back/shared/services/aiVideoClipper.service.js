import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import fetch from "node-fetch";
import YouTubeContent from "../../modules/youtube-agent/schema/YouTubeContent.model.js";
import InstagramAgentConfig from "../../modules/instagram-agent/schema/InstagramAgentConfig.model.js";
import InstagramContent from "../../modules/instagram-agent/schema/InstagramContent.model.js";
import {
  getNextYouTubeLoopedSong,
  getYouTubeConfig,
  logYouTubeActivity,
  publishYouTubeContent,
} from "../../modules/youtube-agent/services/youtubeAgent.service.js";
import {
  accountConfigured as isInstagramConfigured,
  logInstagramActivity,
  publishContent as publishInstagramContent,
} from "../../modules/instagram-agent/services/instagramAgent.service.js";
import {
  getISTScheduledDate,
  IST_OFFSET_MS,
} from "../../modules/instagram-agent/services/instagramScheduler.service.js";
import { runClaudeJson } from "./claudeGrowthBrain.js";
import {
  cutAndEditVerticalClip,
  extractAudioChunksForWhisper,
  probeMediaMetadata,
} from "./proVideoEditor.service.js";

const BLOCKED_SOCIAL_HOSTS = [
  "youtube.com",
  "youtu.be",
  "instagram.com",
  "tiktok.com",
  "facebook.com",
  "fb.watch",
  "x.com",
  "twitter.com",
];

/**
 * Validates and normalizes direct cloud/video URLs (Cloudinary, S3, Dropbox, Google Drive public files).
 * Rejects third-party social/YouTube URLs cleanly.
 */
export function normalizeAllowedVideoUrl(rawUrl = "") {
  const input = String(rawUrl || "").trim();
  if (!input) return "";
  let parsed;
  try {
    parsed = new URL(input);
  } catch {
    throw new Error("Invalid video URL format.");
  }
  if (!["http:", "https:"].includes(parsed.protocol)) {
    throw new Error("Video URL must use http:// or https://");
  }

  const host = parsed.hostname.toLowerCase();
  if (BLOCKED_SOCIAL_HOSTS.some((b) => host === b || host.endsWith(`.${b}`))) {
    throw new Error(
      "Direct downloading of YouTube/Instagram/TikTok links is blocked due to platform Terms of Service and copyright protections. Instead, upload your MP4 file directly or paste a direct MP4 link (Google Drive, Dropbox, AWS S3, or Cloudinary)."
    );
  }

  // Auto-convert Google Drive viewer URL -> direct download URL
  if (host.includes("drive.google.com")) {
    const m = parsed.pathname.match(/\/file\/d\/([^/]+)/);
    const idParam = parsed.searchParams.get("id") || (m ? m[1] : "");
    if (idParam) {
      return `https://drive.google.com/uc?export=download&id=${encodeURIComponent(idParam)}`;
    }
  }

  // Auto-convert Dropbox ?dl=0 -> ?dl=1
  if (host.includes("dropbox.com")) {
    parsed.searchParams.set("dl", "1");
    return parsed.toString();
  }

  return parsed.toString();
}

async function downloadSourceVideoToTmp(videoUrl) {
  const tmpFile = path.join(os.tmpdir(), `clip_src_${Date.now()}_${Math.random().toString(36).slice(2, 6)}.mp4`);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 180_000);
  try {
    const res = await fetch(videoUrl, {
      headers: { "User-Agent": "EduPortalVideoClipper/1.0" },
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`Failed to download video from URL (HTTP ${res.status}). Make sure link is public/direct MP4.`);
    }
    const ct = String(res.headers.get("content-type") || "").toLowerCase();
    if (ct.includes("text/html")) {
      throw new Error(
        "The provided URL returned an HTML webpage instead of a raw video file. Use a direct MP4 URL or Google Drive/Dropbox public share link."
      );
    }

    await new Promise((resolve, reject) => {
      const fileStream = fs.createWriteStream(tmpFile);
      res.body.pipe(fileStream);
      res.body.on("error", reject);
      fileStream.on("finish", resolve);
      fileStream.on("error", reject);
    });

    const stat = fs.statSync(tmpFile);
    if (stat.size < 10_000) {
      throw new Error("Downloaded file is too small to be a valid video.");
    }
    return tmpFile;
  } catch (err) {
    if (fs.existsSync(tmpFile)) try { fs.unlinkSync(tmpFile); } catch (_) {}
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

async function transcribeWithGroqWhisper(sourceVideoPath, durationSec) {
  const groqKey = String(process.env.GROQ_API_KEY || "").trim();
  if (!groqKey || groqKey.includes("your_")) {
    return { fullText: "", segments: [] };
  }

  let chunks = [];
  const allSegments = [];
  const textParts = [];
  try {
    chunks = await extractAudioChunksForWhisper(sourceVideoPath, durationSec);
    for (const chunk of chunks) {
      const fd = new FormData();
      fd.append("file", new Blob([fs.readFileSync(chunk.filePath)], { type: "audio/mpeg" }), "audio.mp3");
      fd.append("model", "whisper-large-v3-turbo");
      fd.append("response_format", "verbose_json");

      const res = await fetch("https://api.groq.com/openai/v1/audio/transcriptions", {
        method: "POST",
        headers: { Authorization: `Bearer ${groqKey}` },
        body: fd,
      });
      if (res.ok) {
        const json = await res.json();
        if (json.text) textParts.push(json.text.trim());
        for (const seg of json.segments || []) {
          const text = String(seg.text || "").trim();
          if (!text) continue;
          allSegments.push({
            start: Number(seg.start || 0) + chunk.offsetSec,
            end: Number(seg.end || 0) + chunk.offsetSec,
            text,
          });
        }
      }
    }
  } catch (err) {
    console.warn("[AI Video Clipper] Transcription skipped:", err.message);
  } finally {
    for (const c of chunks) {
      if (c.filePath && fs.existsSync(c.filePath)) try { fs.unlinkSync(c.filePath); } catch (_) {}
    }
  }

  return { fullText: textParts.join(" "), segments: allSegments };
}

function buildFallbackClips(durationSec, clipCount) {
  const total = Math.max(12, Number(durationSec) || 60);
  const targetDur = Math.min(35, Math.max(12, Math.floor(total / Math.max(clipCount, 1))));
  const actualCount = Math.min(clipCount, Math.max(1, Math.floor(total / Math.min(targetDur, 15))));
  const step = total / actualCount;
  const clips = [];
  for (let i = 0; i < actualCount; i += 1) {
    const startSec = Number((i * step).toFixed(1));
    const endSec = Number(Math.min(total, startSec + Math.min(40, Math.max(15, targetDur))).toFixed(1));
    clips.push({
      startSec,
      endSec,
      title: `Best Highlight Part ${i + 1} — Watch Till The End #Shorts`,
      hookBanner: `VIRAL CLIP #${i + 1}`,
      hook: "Wait until you hear this exact moment.",
      youtubeDescription: `Highlight clip #${i + 1} from today's full session.\n\nSubscribe for daily viral clips!`,
      youtubeTags: ["viral clip", "shorts", "highlight", "podcast", "motivation", "trending"],
      instagramCaption: `🔥 Part ${i + 1} — Save & share this moment!\n\nDrop a comment below 👇`,
      hashtags: ["#Shorts", "#Reels", "#ViralClips", "#Trending", "#MustWatch"],
      viralScore: 8.8,
      whyItWorks: "Structured highlight pacing",
    });
  }
  return clips;
}

async function pickViralClipsWithAi({
  durationSec,
  segments = [],
  clipCount = 7,
  niche = "",
  sourceTitle = "",
}) {
  if (!segments.length || durationSec < 20) {
    return buildFallbackClips(durationSec, clipCount);
  }

  // Compress transcript cleanly into <= 320 lines so 30-min+ transcripts fit comfortably
  const condensed = [];
  let bucket = null;
  const bucketSize = segments.length > 250 ? 3 : segments.length > 120 ? 2 : 1;
  for (let i = 0; i < segments.length; i += 1) {
    const seg = segments[i];
    if (!bucket) {
      bucket = { start: seg.start, end: seg.end, text: seg.text };
    } else {
      bucket.end = seg.end;
      bucket.text += ` ${seg.text}`;
    }
    if ((i + 1) % bucketSize === 0 || i === segments.length - 1) {
      condensed.push(`[${bucket.start.toFixed(1)}s -> ${bucket.end.toFixed(1)}s] ${bucket.text.trim()}`);
      bucket = null;
    }
  }

  const maxAllowedPerClip =
    durationSec < clipCount * 55
      ? Math.min(52, Math.max(14, Math.floor(durationSec / Math.max(clipCount, 1))))
      : 52;
  const minAllowedPerClip = Math.min(18, Math.max(8, Math.floor(maxAllowedPerClip * 0.65)));

  const systemPrompt = `You are an elite OpusClip / Viral Shorts & Reels Editor.
Given a timestamped transcript of a ${Math.round(durationSec)}-second video, pick EXACTLY ${clipCount} NON-OVERLAPPING standalone viral segments (each ${minAllowedPerClip} to ${maxAllowedPerClip} seconds long) containing the sharpest hooks, emotional insights, surprising stats, or high-energy payoffs.
Every timestamp MUST stay cleanly within [0, ${durationSec.toFixed(1)}]. Do NOT return fewer than ${clipCount} clips when the video is at least ${clipCount * minAllowedPerClip} seconds long.`;

  const userPrompt = `SOURCE TITLE / CONTEXT: ${sourceTitle || niche || "Creator Long-Form Video"}
TARGET NUMBER OF DAILY CLIPS FOR 1-WEEK QUEUE: ${clipCount}
TOTAL VIDEO DURATION SECONDS: ${durationSec.toFixed(1)}

TIMESTAMPED TRANSCRIPT:
${condensed.slice(0, 320).join("\n")}

Return ONLY valid JSON:
{
  "clips": [
    {
      "startSec": 12.5,
      "endSec": 48.0,
      "title": "High-CTR YouTube Shorts Title <= 70 chars #Shorts",
      "hookBanner": "3-5 WORD CAPS TOP BADGE",
      "hook": "Exact opening hook insight",
      "youtubeDescription": "SEO YouTube Shorts description summarizing exact clip content + subscribe CTA",
      "youtubeTags": ["12-15 exact topic SEO tags without #"],
      "instagramCaption": "Scroll-stopping Instagram Reels caption tailored to this exact clip with Save & Share CTA",
      "hashtags": ["#Shorts", "#Reels", "...10-12 relevant tags"],
      "viralScore": 9.3,
      "whyItWorks": "Why this exact moment earns high retention & shares"
    }
  ]
}`;

  const ai = await runClaudeJson({ systemPrompt, userPrompt, maxTokens: 3500, temperature: 0.55 });
  const rawClips = Array.isArray(ai?.data?.clips) ? ai.data.clips : [];

  const validClips = [];
  for (const c of rawClips) {
    let s = Math.max(0, Number(c.startSec) || 0);
    let e = Math.min(durationSec, Number(c.endSec) || 0);
    if (e - s < minAllowedPerClip) e = Math.min(durationSec, s + maxAllowedPerClip);
    if (e - s > maxAllowedPerClip) e = s + maxAllowedPerClip;
    if (e - s >= 8) {
      validClips.push({ ...c, startSec: Number(s.toFixed(2)), endSec: Number(e.toFixed(2)), provider: ai.provider });
    }
    if (validClips.length >= clipCount) break;
  }

  // Supplement if AI returned fewer clips than requested while the video has remaining unused time
  if (validClips.length < clipCount && durationSec >= clipCount * 10) {
    const candidates = buildFallbackClips(durationSec, clipCount);
    for (const cand of candidates) {
      if (validClips.length >= clipCount) break;
      const overlaps = validClips.some(
        (vc) => Math.min(vc.endSec, cand.endSec) - Math.max(vc.startSec, cand.startSec) > 3
      );
      if (!overlaps) validClips.push(cand);
    }
  }

  return validClips.length > 0 ? validClips : buildFallbackClips(durationSec, clipCount);
}

/**
 * Full 1-Week AI Video Clipper:
 * Takes a direct video URL or local uploaded MP4 path, transcribes with Groq Whisper,
 * selects N (default 7) best viral moments via Antigravity/Gemini, pro-edits each exact segment
 * into 9:16 with synced captions + hook + progress bar + optional ducked music,
 * and schedules Days 0..6 @ 12:00 PM IST simultaneously for YouTube Shorts & Instagram Reels!
 */
export async function processWeeklyClipsFromSource({
  filePath = "",
  videoUrl = "",
  sourceTitle = "",
  niche = "",
  clipCount = 7,
  publishFirstNow = false,
  mixBackgroundMusic = true,
  dailyTimeIST = "12:00",
} = {}) {
  let normalizedUrl = "";
  let localVideoPath = filePath;
  let shouldDeleteLocal = Boolean(filePath);

  if (!localVideoPath) {
    normalizedUrl = normalizeAllowedVideoUrl(videoUrl);
    if (!normalizedUrl) {
      throw new Error("Either an uploaded MP4 video file or a valid direct video URL is required.");
    }
    localVideoPath = await downloadSourceVideoToTmp(normalizedUrl);
    shouldDeleteLocal = true;
  }

  try {
    const meta = await probeMediaMetadata(localVideoPath);
    const requestedCount = Math.min(Math.max(Number(clipCount) || 7, 1), 10);
    const ytConfig = await getYouTubeConfig();
    const igConfig = await InstagramAgentConfig.findOne({ key: "default" }).lean();
    const resolvedNiche = niche || ytConfig.niche || igConfig?.niche || "Viral Highlights";

    // 1. Transcribe full source video with Groq Whisper verbose_json timestamps
    const transcript = await transcribeWithGroqWhisper(localVideoPath, meta.durationSec);

    // 2. AI picks up to `requestedCount` best viral moments for 1-week schedule
    const chosenClips = await pickViralClipsWithAi({
      durationSec: meta.durationSec,
      segments: transcript.segments,
      clipCount: requestedCount,
      niche: resolvedNiche,
      sourceTitle,
    });

    // Pick optional subtle music track (ducked underneath speech)
    let song = null;
    if (mixBackgroundMusic) {
      const ytSongs = (ytConfig.listedSongs || []).filter((s) => s.active !== false && s.audioUrl);
      const igSongs = (igConfig?.listedSongs || []).filter((s) => s.active !== false && s.audioUrl);
      const pool = ytSongs.length > 0 ? ytSongs : igSongs;
      if (pool.length > 0) song = await getNextYouTubeLoopedSong(pool);
    }

    // 3. Calculate schedule dates (1 clip per day @ dailyTimeIST e.g. 12:00 PM IST)
    const todayBaseSchedule = getISTScheduledDate(dailyTimeIST || ytConfig.dualSyncPostTime || "12:00");
    const dayZeroIsPast = Date.now() >= todayBaseSchedule.getTime();
    const startOffsetDays = !publishFirstNow && dayZeroIsPast ? 1 : 0;

    const results = [];
    for (let idx = 0; idx < chosenClips.length; idx += 1) {
      const clip = chosenClips[idx];
      const clipSegments = transcript.segments
        .filter((seg) => seg.end > clip.startSec && seg.start < clip.endSec)
        .map((seg) => ({
          start: Math.max(0, seg.start - clip.startSec),
          end: Math.min(clip.endSec - clip.startSec, seg.end - clip.startSec),
          text: seg.text,
        }));

      const rendered = await cutAndEditVerticalClip({
        sourceVideoPath: localVideoPath,
        hasAudioStream: meta.hasAudioStream,
        startSec: clip.startSec,
        endSec: clip.endSec,
        hookBanner: clip.hookBanner || clip.hook || `CLIP #${idx + 1}`,
        timedCaptions: clipSegments,
        bgAudioUrl: song?.audioUrl || "",
        cloudinaryFolder: "viral-clips/weekly",
      });

      const isFirstImmediate = idx === 0 && publishFirstNow;
      const scheduledDate = isFirstImmediate
        ? new Date()
        : new Date(todayBaseSchedule.getTime() + (idx + startOffsetDays) * 24 * 60 * 60 * 1000);

      const soundscape = song ? `${song.title}${song.artist ? ` · ${song.artist}` : ""}` : "Original Clip Audio";
      const hashtags = Array.isArray(clip.hashtags) ? clip.hashtags : ["#Shorts", "#Reels", "#Viral"];
      const tags = Array.isArray(clip.youtubeTags) ? clip.youtubeTags.slice(0, 15) : [];

      const [ytDoc, igDoc] = await Promise.all([
        YouTubeContent.create({
          format: "short",
          status: isFirstImmediate ? "ready" : "scheduled",
          scheduledFor: scheduledDate,
          niche: resolvedNiche,
          topic: `${sourceTitle ? `${sourceTitle} · ` : ""}Day ${idx + 1} Clip (${Math.round(clip.startSec)}s-${Math.round(clip.endSec)}s)`,
          title: String(clip.title || `Viral Highlight Day ${idx + 1} #Shorts`).slice(0, 95),
          hook: clip.hook || "",
          overlayQuote: clip.hookBanner || clip.hook || "",
          script: clipSegments.map((s) => s.text).join(" "),
          thumbnailText: clip.hookBanner || "",
          description: clip.youtubeDescription || "",
          tags,
          hashtags,
          viralScore: Number(clip.viralScore || 9.0),
          audienceTrigger: clip.whyItWorks || "Clipped Highlight",
          generatedByProvider: clip.provider || "ai_clipper",
          aspectRatio: "9:16",
          assetUrl: rendered.videoUrl,
          privacyStatus: ytConfig.defaultPrivacyStatus || "public",
          createdBy: "admin",
        }),
        InstagramContent.create({
          type: "reel",
          topic: `${sourceTitle ? `${sourceTitle} · ` : ""}Day ${idx + 1} Clip`,
          quote: clip.hook || clip.hookBanner || clip.title,
          caption: clip.instagramCaption || clip.youtubeDescription || clip.title,
          hashtags,
          creativeBrief: `AI Weekly Clipper [${Math.round(clip.startSec)}s -> ${Math.round(clip.endSec)}s]`,
          aspectRatio: "9:16",
          assetUrl: rendered.videoUrl,
          assetSource: "ai_video",
          soundscape,
          viralScore: Number(clip.viralScore || 9.0),
          hook: clip.hook || "",
          claudeRationale: clip.whyItWorks || "",
          generatedByProvider: clip.provider || "ai_clipper",
          mediaGenerationStatus: "ready",
          status: isFirstImmediate ? "ready" : "scheduled",
          scheduledFor: scheduledDate,
          createdBy: "admin",
        }),
      ]);

      let ytPublishedUrl = "";
      let igPublishedOk = false;
      if (isFirstImmediate) {
        const ytReady = Boolean(ytConfig.oauthTokens?.refreshToken || ytConfig.oauthTokens?.accessToken);
        const igReady = isInstagramConfigured();
        const [ytOut, igOut] = await Promise.allSettled([
          ytReady ? publishYouTubeContent(ytDoc) : Promise.resolve(null),
          igReady ? publishInstagramContent(igDoc) : Promise.resolve(null),
        ]);
        if (ytOut.status === "fulfilled" && ytOut.value?.youtubeUrl) ytPublishedUrl = ytOut.value.youtubeUrl;
        if (igOut.status === "fulfilled" && igOut.value?.status === "published") igPublishedOk = true;
      }

      results.push({
        dayIndex: idx + 1,
        startSec: clip.startSec,
        endSec: clip.endSec,
        scheduledForIST: new Date(scheduledDate.getTime() + IST_OFFSET_MS).toISOString().replace("Z", " IST"),
        title: ytDoc.title,
        viralScore: ytDoc.viralScore,
        videoUrl: rendered.videoUrl,
        youtubeId: String(ytDoc._id),
        instagramId: String(igDoc._id),
        publishedNow: Boolean(ytPublishedUrl || igPublishedOk),
        youtubeUrl: ytPublishedUrl,
      });
    }

    await Promise.all([
      logYouTubeActivity(
        "weekly_clips_scheduled",
        `AI Video Clipper created ${results.length} pro-edited 9:16 clip(s) scheduled 1/day @ ${dailyTimeIST} IST for YouTube + Instagram.`
      ),
      logInstagramActivity(
        "weekly_clips_scheduled",
        `AI Video Clipper queued ${results.length} daily Pro 9:16 Reels @ ${dailyTimeIST} IST.`
      ),
    ]);

    return {
      success: true,
      sourceDurationSec: Math.round(meta.durationSec),
      transcriptSegmentsCount: transcript.segments.length,
      clipsCreated: results.length,
      clips: results,
    };
  } finally {
    if (shouldDeleteLocal && localVideoPath && fs.existsSync(localVideoPath)) {
      try { fs.unlinkSync(localVideoPath); } catch (_) {}
    }
  }
}
