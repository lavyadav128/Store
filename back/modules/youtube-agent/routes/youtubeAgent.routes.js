import express from "express";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import multer from "multer";
import auth from "../../auth/authh.js";
import requireAdmin from "../../../shared/middleware/requireAdmin.js";
import { cloudinary } from "../../../config/cloudinary.js";
import YouTubeContent from "../schema/YouTubeContent.model.js";
import {
  buildYouTubeOAuthUrl,
  exchangeYouTubeOAuthCode,
  syncChannelSnapshot,
  updateYouTubeChannelBranding,
  verifySignedState,
} from "../services/youtubeApi.service.js";
import { runClaudeJson } from "../../../shared/services/claudeGrowthBrain.js";
import {
  createAdminUploadedYouTubeVideo,
  generateClaudeYouTubeDraft,
  getYouTubeConfig,
  getYouTubeOverviewPayload,
  logYouTubeActivity,
  publishYouTubeContent,
  renderShortVideoFromDraft,
  runAutonomousYouTubeCycle,
  runClaudeAudienceAndReachAudit,
  sanitizeYouTubeConfig,
  startYouTubeAgent,
  stopYouTubeAgent,
} from "../services/youtubeAgent.service.js";
import {
  analyzeReferenceViralPatterns,
  runDualViralSyncCycle,
} from "../../../shared/services/dualViralSync.service.js";
import { processWeeklyClipsFromSource } from "../../../shared/services/aiVideoClipper.service.js";

const videoDiskStorage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, os.tmpdir()),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname || ".mp4") || ".mp4";
    cb(null, `yt_upload_${Date.now()}_${Math.random().toString(36).slice(2, 8)}${ext}`);
  },
});

const videoUpload = multer({
  storage: videoDiskStorage,
  limits: { fileSize: 500 * 1024 * 1024 },
});

const audioDiskStorage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, os.tmpdir()),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname || ".mp3") || ".mp3";
    cb(null, `yt_song_${Date.now()}_${Math.random().toString(36).slice(2, 8)}${ext}`);
  },
});

const audioUpload = multer({
  storage: audioDiskStorage,
  limits: { fileSize: 50 * 1024 * 1024 },
});

const router = express.Router();
export const youtubeOAuthCallbackRouter = express.Router();

// Public Google OAuth redirect callback (secured via HMAC-signed state)
youtubeOAuthCallbackRouter.get("/oauth/callback", async (req, res) => {
  const { code, state, error } = req.query;
  const parsedState = verifySignedState(state);
  const baseRedirect =
    parsedState?.returnOrigin || process.env.FRONTEND_ORIGIN || "http://localhost:3000";

  if (!parsedState) {
    return res.redirect(`${baseRedirect}/admin-dashboard?view=youtube-agent&yt_error=invalid_state`);
  }
  if (error) {
    return res.redirect(
      `${baseRedirect}/admin-dashboard?view=youtube-agent&yt_error=${encodeURIComponent(String(error))}`
    );
  }

  try {
    await exchangeYouTubeOAuthCode(String(code || ""));
    await logYouTubeActivity("oauth_connected", "YouTube channel connected via official Google OAuth2.");
    return res.redirect(`${baseRedirect}/admin-dashboard?view=youtube-agent&yt_connected=1`);
  } catch (err) {
    return res.redirect(
      `${baseRedirect}/admin-dashboard?view=youtube-agent&yt_error=${encodeURIComponent(err.message)}`
    );
  }
});

// Protect all management routes
router.use(auth, requireAdmin);

router.get("/overview", async (_req, res) => {
  try {
    res.json({ success: true, ...(await getYouTubeOverviewPayload()) });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

router.get("/oauth/url", async (req, res) => {
  try {
    const returnOrigin =
      req.headers.origin || process.env.FRONTEND_ORIGIN || "http://localhost:3000";
    const url = buildYouTubeOAuthUrl({ returnOrigin });
    res.json({ success: true, url });
  } catch (err) {
    res.status(400).json({ success: false, error: err.message });
  }
});

router.post("/oauth/disconnect", async (_req, res) => {
  try {
    const config = await getYouTubeConfig();
    config.oauthTokens = {
      accessToken: "",
      refreshToken: "",
      expiryDate: 0,
      scope: "",
      connectedAt: null,
    };
    config.channelProfile = {
      channelId: "",
      title: "",
      handle: "",
      thumbnailUrl: "",
      subscriberCount: 0,
      viewCount: 0,
      videoCount: 0,
      lastSyncedAt: null,
    };
    await config.save();
    await logYouTubeActivity("oauth_disconnected", "YouTube channel disconnected by admin.");
    res.json({ success: true, config: sanitizeYouTubeConfig(config) });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

router.post("/sync-channel", async (_req, res) => {
  try {
    const profile = await syncChannelSnapshot();
    res.json({ success: true, profile });
  } catch (err) {
    res.status(400).json({ success: false, error: err.message });
  }
});

router.patch("/channel-branding", async (req, res) => {
  try {
    const config = await getYouTubeConfig();
    let { description, keywords, autoOptimize } = req.body || {};

    if (autoOptimize) {
      const aiRes = await runClaudeJson({
        systemPrompt: "You write high-converting YouTube channel About descriptions and channel SEO keywords.",
        userPrompt: `NICHE: ${config.niche || "Viral Shorts, Experiments & Mindset"}\nTARGET AUDIENCE: ${config.targetAudience || "Daily viewers"}\nVOICE: ${config.channelVoice || "Bold & punchy"}\nReturn ONLY JSON: { "description": "Compelling 3-line YouTube channel bio with subscribe CTA (<=900 chars)", "keywords": "comma,separated,channel,seo,keywords" }`,
        maxTokens: 1024,
        temperature: 0.7,
      });
      if (aiRes?.data?.description) description = aiRes.data.description;
      if (aiRes?.data?.keywords) keywords = aiRes.data.keywords;
    }

    const updated = await updateYouTubeChannelBranding({ description, keywords });
    await logYouTubeActivity("branding_updated", "Updated YouTube channel About description & SEO keywords.");
    res.json({ success: true, ...updated });
  } catch (err) {
    res.status(400).json({ success: false, error: err.message });
  }
});

router.put("/config", async (req, res) => {
  try {
    const allowed = [
      "claudeEnabled",
      "claudeModel",
      "niche",
      "subNiches",
      "targetAudience",
      "channelVoice",
      "contentFormat",
      "postsPerDay",
      "dailyPostTime",
      "defaultPrivacyStatus",
      "autoOptimizeFromAnalytics",
      "autoReplyComments",
      "dualSyncEnabled",
      "referenceChannelUrl",
      "dualSyncPostTime",
    ];
    const config = await getYouTubeConfig();
    for (const key of allowed) {
      if (req.body[key] !== undefined) {
        config[key] = req.body[key];
      }
    }
    config.postsPerDay = Math.min(Math.max(Number(config.postsPerDay) || 1, 1), 3);
    if (config.dailyPostTime && !/^([01]\d|2[0-3]):[0-5]\d$/.test(config.dailyPostTime)) {
      return res.status(400).json({ error: "dailyPostTime must use 24-hour HH:mm format." });
    }
    if (config.dualSyncPostTime && !/^([01]\d|2[0-3]):[0-5]\d$/.test(config.dualSyncPostTime)) {
      return res.status(400).json({ error: "dualSyncPostTime must use 24-hour HH:mm format." });
    }
    await config.save();
    await logYouTubeActivity("config_updated", `YouTube config updated (Niche: "${config.niche || "Unset"}").`);
    res.json({ success: true, config: sanitizeYouTubeConfig(config) });
  } catch (err) {
    res.status(400).json({ success: false, error: err.message });
  }
});

router.post("/start", async (_req, res) => {
  try {
    const config = await startYouTubeAgent();
    res.json({ success: true, config: sanitizeYouTubeConfig(config), message: "YouTube Autonomous Agent started!" });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

router.post("/stop", async (_req, res) => {
  try {
    const config = await stopYouTubeAgent();
    res.json({ success: true, config: sanitizeYouTubeConfig(config), message: "YouTube Autonomous Agent paused." });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Claude Brain: Audience Likes & Reach Intelligence
router.post("/claude/analyze-reach", async (req, res) => {
  try {
    const { niche, goal } = req.body || {};
    const result = await runClaudeAudienceAndReachAudit({
      customNiche: niche,
      customGoal: goal,
    });
    res.json({ success: true, ...result });
  } catch (err) {
    res.status(400).json({ success: false, error: err.message });
  }
});

// Claude Brain: Generate Full A-to-Z Script & Packaging
router.post("/claude/generate-content", async (req, res) => {
  try {
    const { niche, format, topic, customInstructions } = req.body || {};
    const content = await generateClaudeYouTubeDraft({
      niche,
      format,
      topic,
      customInstructions,
      createdBy: "admin",
    });
    res.status(201).json({ success: true, content });
  } catch (err) {
    res.status(400).json({ success: false, error: err.message });
  }
});

// 1-Click Autonomous Cycle (Audit + Draft + Render Short + Publish if connected)
router.post("/auto-run", async (_req, res) => {
  try {
    const result = await runAutonomousYouTubeCycle();
    res.json({
      success: true,
      ...result,
      message: result.published
        ? `Claude drafted, rendered, and published "${result.content?.title}" to YouTube!`
        : `Claude analyzed niche and drafted "${result.content?.title}".`,
    });
  } catch (err) {
    res.status(400).json({ success: false, error: err.message });
  }
});

// Dual-Platform Viral Sync (Analyze Reference Channel Patterns + Pro 9:16 Edit + Simultaneous YT & IG)
router.post("/dual-sync/analyze-reference", async (req, res) => {
  try {
    const result = await analyzeReferenceViralPatterns({
      referenceUrl: req.body?.referenceChannelUrl || "",
    });
    res.json({ success: true, ...result });
  } catch (err) {
    res.status(400).json({ success: false, error: err.message });
  }
});

router.post("/dual-sync/run", async (req, res) => {
  try {
    const result = await runDualViralSyncCycle({
      publishNow: req.body?.publishNow !== false,
      createdBy: "admin",
      customTopic: req.body?.topic || "",
    });
    const ytState = result.publishResults?.youtube?.published ? "Published Live on YT" : "Ready in YT Queue";
    const igState = result.publishResults?.instagram?.published ? "Published Live on IG" : "Ready in IG Queue";
    res.json({
      success: true,
      ...result,
      message: `Pro 9:16 video rendered! ${ytState} · ${igState}`,
    });
  } catch (err) {
    res.status(400).json({ success: false, error: err.message });
  }
});

// 1-Week AI Video Clipper: Direct MP4 Upload OR Cloud MP4 URL -> Groq Whisper + Antigravity -> 7 Daily Pro 9:16 Clips @ 12:00 PM IST
router.post("/clip-weekly", videoUpload.single("video"), async (req, res) => {
  req.setTimeout?.(300000);
  res.setTimeout?.(300000);
  try {
    const result = await processWeeklyClipsFromSource({
      filePath: req.file?.path || "",
      videoUrl: req.body?.videoUrl || "",
      sourceTitle: req.body?.sourceTitle || "",
      niche: req.body?.niche || "",
      clipCount: Number(req.body?.clipCount) || 7,
      publishFirstNow: String(req.body?.publishFirstNow || "false") === "true" || req.body?.publishFirstNow === true,
      mixBackgroundMusic: String(req.body?.mixBackgroundMusic || "true") !== "false",
      dailyTimeIST: req.body?.dailyTimeIST || "12:00",
    });
    res.status(201).json({
      success: true,
      ...result,
      message: `Created ${result.clipsCreated} pro-edited 9:16 clip(s) scheduled 1/day @ ${req.body?.dailyTimeIST || "12:00"} IST for YouTube Shorts & Instagram Reels!`,
    });
  } catch (err) {
    if (req.file?.path && fs.existsSync(req.file.path)) {
      try { fs.unlinkSync(req.file.path); } catch (_) {}
    }
    res.status(400).json({ success: false, error: err.message });
  }
});

// Render 9:16 Short MP4 via FFmpeg from script/hook + optional image + looped song
router.post("/content/:id/render-short", async (req, res) => {
  try {
    const { imageUrl, songId, duration } = req.body || {};
    const content = await renderShortVideoFromDraft(req.params.id, {
      imageUrl,
      songId,
      duration: Number(duration) || 15,
    });
    res.json({ success: true, content });
  } catch (err) {
    res.status(400).json({ success: false, error: err.message });
  }
});

// Direct video upload or URL + Claude SEO packaging
router.post("/content/upload", videoUpload.single("video"), async (req, res) => {
  try {
    const tags = req.body.tags
      ? String(req.body.tags)
          .split(",")
          .map((t) => t.trim())
          .filter(Boolean)
      : [];
    const content = await createAdminUploadedYouTubeVideo({
      filePath: req.file?.path || "",
      fileUrl: req.body.videoUrl || "",
      title: req.body.title || "",
      description: req.body.description || "",
      tags,
      format: req.body.format || "short",
      privacyStatus: req.body.privacyStatus || "public",
      niche: req.body.niche || "",
    });
    res.status(201).json({ success: true, content });
  } catch (err) {
    if (req.file?.path && fs.existsSync(req.file.path)) {
      try { fs.unlinkSync(req.file.path); } catch (_) {}
    }
    res.status(400).json({ success: false, error: err.message });
  }
});

router.patch("/content/:id", async (req, res) => {
  try {
    const allowed = [
      "title",
      "hook",
      "overlayQuote",
      "script",
      "thumbnailConcept",
      "thumbnailText",
      "description",
      "tags",
      "hashtags",
      "pinnedComment",
      "privacyStatus",
      "scheduledFor",
      "status",
    ];
    const updates = Object.fromEntries(
      allowed.filter((k) => req.body[k] !== undefined).map((k) => [k, req.body[k]])
    );
    const updated = await YouTubeContent.findByIdAndUpdate(
      req.params.id,
      { $set: updates },
      { new: true, runValidators: true }
    );
    if (!updated) return res.status(404).json({ error: "Content not found." });
    res.json({ success: true, content: updated });
  } catch (err) {
    res.status(400).json({ success: false, error: err.message });
  }
});

router.post("/content/:id/publish", async (req, res) => {
  try {
    const content = await YouTubeContent.findById(req.params.id);
    if (!content) return res.status(404).json({ error: "Content not found." });
    const published = await publishYouTubeContent(content);
    res.json({ success: true, content: published });
  } catch (err) {
    res.status(400).json({ success: false, error: err.message });
  }
});

router.delete("/content/:id", async (req, res) => {
  try {
    const deleted = await YouTubeContent.findByIdAndDelete(req.params.id);
    if (!deleted) return res.status(404).json({ error: "Content not found." });
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Audio tracks for autonomous Shorts synthesis
router.post("/upload-song", audioUpload.single("audioFile"), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: "Audio file is required." });
    const uploaded = await cloudinary.uploader.upload(req.file.path, {
      resource_type: "video",
      folder: "youtube-agent/songs",
    });
    if (fs.existsSync(req.file.path)) try { fs.unlinkSync(req.file.path); } catch (_) {}

    const config = await getYouTubeConfig();
    const title =
      req.body.title?.trim() ||
      req.file.originalname.replace(/\.[^/.]+$/, "").replace(/[_-]/g, " ");
    config.listedSongs.push({
      title,
      artist: req.body.artist?.trim() || "Creator Track",
      genre: req.body.genre?.trim() || "Viral Beat",
      audioUrl: uploaded.secure_url,
      active: true,
    });
    await config.save();
    res.json({ success: true, songs: config.listedSongs });
  } catch (err) {
    if (req.file?.path && fs.existsSync(req.file.path)) {
      try { fs.unlinkSync(req.file.path); } catch (_) {}
    }
    res.status(400).json({ success: false, error: err.message });
  }
});

router.delete("/listed-songs/:id", async (req, res) => {
  try {
    const config = await getYouTubeConfig();
    config.listedSongs = (config.listedSongs || []).filter(
      (s) => String(s._id) !== String(req.params.id)
    );
    await config.save();
    res.json({ success: true, songs: config.listedSongs });
  } catch (err) {
    res.status(400).json({ success: false, error: err.message });
  }
});

export default router;
