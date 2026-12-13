import express from "express";
import fs from "fs";
import os from "os";
import path from "path";
import multer from "multer";
import auth from "../../modules/auth/authh.js";
import requireAdmin from "../middleware/requireAdmin.js";
import { uploadAndPublishToBothPlatforms } from "../services/dualViralSync.service.js";
import { getYouTubeConfig } from "../../modules/youtube-agent/services/youtubeAgent.service.js";
import { isYouTubeOAuthConfigured } from "../../modules/youtube-agent/services/youtubeApi.service.js";
import {
  accountConfigured as isInstagramConfigured,
  getAccountSnapshot as getInstagramSnapshot,
} from "../../modules/instagram-agent/services/instagramAgent.service.js";

const router = express.Router();
router.use(auth, requireAdmin);

const videoUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, os.tmpdir()),
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname || ".mp4") || ".mp4";
      cb(null, `dual_upload_${Date.now()}${ext}`);
    },
  }),
  limits: { fileSize: 500 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (file.mimetype?.startsWith("video/") || /\.(mp4|mov|webm|mkv|m4v)$/i.test(file.originalname || "")) {
      cb(null, true);
    } else {
      cb(new Error("Only video files (.mp4, .mov, .webm, .mkv) are allowed."), false);
    }
  },
});

router.get("/status", async (_req, res) => {
  try {
    const [ytCfg, igSnap] = await Promise.all([
      getYouTubeConfig(),
      isInstagramConfigured() ? getInstagramSnapshot().catch(() => null) : Promise.resolve(null),
    ]);
    const ytConnected = isYouTubeOAuthConfigured() && Boolean(ytCfg.oauthConnected && ytCfg.oauthRefreshToken);
    const igConnected = isInstagramConfigured();
    res.json({
      success: true,
      youtube: {
        connected: ytConnected,
        channelTitle: ytCfg.channelProfile?.title || "",
        handle: ytCfg.channelProfile?.customUrl || "",
        subscribers: Number(ytCfg.channelProfile?.subscriberCount || 0),
      },
      instagram: {
        connected: igConnected,
        username: igSnap?.username || "",
        followers: Number(igSnap?.followers || 0),
      },
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post("/", videoUpload.single("videoFile"), async (req, res) => {
  try {
    const {
      videoUrl = "",
      title = "",
      caption = "",
      tags = "",
      privacyStatus = "public",
      format = "short",
      publishTarget = "both",
    } = req.body || {};

    const result = await uploadAndPublishToBothPlatforms({
      filePath: req.file?.path || "",
      videoUrl,
      title,
      caption,
      tags,
      privacyStatus,
      format,
      publishTarget,
    });

    const ytRequested = result.youtube?.requested;
    const igRequested = result.instagram?.requested;
    const anyPublishRequested = ytRequested || igRequested;
    const anySucceeded = (ytRequested && result.youtube?.published) || (igRequested && result.instagram?.published);

    if (anyPublishRequested && !anySucceeded) {
      return res.status(400).json({
        ...result,
        success: false,
        error: result.youtube?.error || result.instagram?.error || "Publishing failed on selected platforms.",
      });
    }

    res.json(result);
  } catch (err) {
    if (req.file?.path && fs.existsSync(req.file.path)) {
      fs.unlinkSync(req.file.path);
    }
    res.status(400).json({ success: false, error: err.message });
  }
});

export default router;
