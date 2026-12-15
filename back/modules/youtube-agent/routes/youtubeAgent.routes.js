import express from "express";
import auth from "../../auth/authh.js";
import requireAdmin from "../../../shared/middleware/requireAdmin.js";
import YouTubeContent from "../schema/YouTubeContent.model.js";
import {
  buildYouTubeOAuthUrl,
  exchangeYouTubeOAuthCode,
  syncChannelSnapshot,
  verifySignedState,
} from "../services/youtubeApi.service.js";
import {
  createOrPublishYouTubeUpload,
  deleteYouTubeContentItem,
  getYouTubeConfig,
  getYouTubeOverviewPayload,
  logYouTubeActivity,
  publishYouTubeContent,
  startYouTubeAgent,
  stopYouTubeAgent,
} from "../services/youtubeAgent.service.js";
import {
  createVideoUploadMiddleware,
  getBackgroundMergeJob,
  getSignedCloudinaryUploadParams,
  parseClipUrls,
  parseTagsAndHashtags,
  safeUnlinkFiles,
  startBackgroundMergeJob,
} from "../../../shared/services/clipSequenceMerger.service.js";
import {
  getQueuedItems,
  moveQueueItem,
  reorderQueueByIds,
} from "../../../shared/services/queueManager.service.js";

const router = express.Router();
export const youtubeOAuthCallbackRouter = express.Router();

const handleVideoUpload = createVideoUploadMiddleware("yt_clip", 20);

// Public Google OAuth redirect callback
youtubeOAuthCallbackRouter.get("/oauth/callback", async (req, res) => {
  const { code, state, error } = req.query;
  const decodedState = verifySignedState(state);
  const frontendUrl =
    decodedState?.returnOrigin || process.env.FRONTEND_URL || "http://localhost:3000";
  try {
    if (error) {
      return res.redirect(`${frontendUrl}/admin-dashboard?yt_oauth=error&reason=${encodeURIComponent(String(error))}`);
    }
    if (!code || !decodedState) {
      return res.redirect(`${frontendUrl}/admin-dashboard?yt_oauth=error&reason=invalid_state`);
    }
    await exchangeYouTubeOAuthCode(String(code));
    return res.redirect(`${frontendUrl}/admin-dashboard?yt_oauth=connected`);
  } catch (err) {
    return res.redirect(`${frontendUrl}/admin-dashboard?yt_oauth=error&reason=${encodeURIComponent(err.message)}`);
  }
});

router.use(auth, requireAdmin);

router.get("/overview", async (req, res) => {
  try {
    const forceRefresh = req.query.refresh === "1" || req.query.refresh === "true";
    const data = await getYouTubeOverviewPayload(forceRefresh);
    res.json({ success: true, ...data });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.put("/config", async (req, res) => {
  try {
    const config = await getYouTubeConfig();
    if (req.body.dailyPostTime !== undefined) {
      config.dailyPostTime = String(req.body.dailyPostTime || "12:00").trim();
    }
    if (["public", "unlisted", "private"].includes(req.body.defaultPrivacyStatus)) {
      config.defaultPrivacyStatus = req.body.defaultPrivacyStatus;
    }
    if (req.body.running !== undefined) {
      config.running = Boolean(req.body.running);
    }
    await config.save();
    res.json({ success: true, overview: await getYouTubeOverviewPayload() });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.post("/start", async (_req, res) => {
  try {
    await startYouTubeAgent();
    res.json({ success: true, overview: await getYouTubeOverviewPayload() });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post("/stop", async (_req, res) => {
  try {
    await stopYouTubeAgent();
    res.json({ success: true, overview: await getYouTubeOverviewPayload() });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get("/oauth/url", (req, res) => {
  try {
    const originHeader = req.get("origin");
    const url = buildYouTubeOAuthUrl({
      returnOrigin: originHeader || process.env.FRONTEND_URL || "http://localhost:3000",
    });
    res.json({ success: true, url });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.post("/oauth/disconnect", async (_req, res) => {
  try {
    const config = await getYouTubeConfig();
    config.oauthTokens = { accessToken: "", refreshToken: "", expiryDate: 0, scope: "", connectedAt: null };
    config.running = false;
    await config.save();
    await logYouTubeActivity("oauth_disconnected", "YouTube channel OAuth disconnected.");
    res.json({ success: true, overview: await getYouTubeOverviewPayload() });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post("/sync-channel", async (_req, res) => {
  try {
    const profile = await syncChannelSnapshot();
    res.json({ success: true, profile });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.get("/cloudinary-sign", (_req, res) => {
  try {
    res.json({ success: true, ...getSignedCloudinaryUploadParams("agent-staging") });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

/**
 * 1) Multi-Clip Merger: uploads multiple clips in sequence -> merges via FFmpeg -> publish now OR add to queue.
 */
router.post("/upload-merged", handleVideoUpload, async (req, res) => {
  const filePaths = (req.files || []).map((f) => f.path);
  try {
    const clipUrls = parseClipUrls(req.body);
    if (!filePaths.length && !clipUrls.length && !req.body.videoUrl) {
      return res.status(400).json({ error: "Please select video clips to merge in sequence." });
    }
    const payload = {
      filePaths,
      clipUrls,
      videoUrl: req.body.videoUrl || "",
      title: req.body.title || "Merged Story Video",
      description: req.body.description || "",
      tags: req.body.tags || "",
      format: req.body.format || "short",
      privacyStatus: req.body.privacyStatus || "public",
      uploadType: "merged_story",
      mode: req.body.mode === "publish_now" ? "publish_now" : "queue",
      queuePosition: req.body.queuePosition ? Number(req.body.queuePosition) : null,
    };

    if (req.body.asyncMerge === "1" || req.body.asyncMerge === true || req.query.async === "1") {
      const job = startBackgroundMergeJob(async () => {
        try {
          const result = await createOrPublishYouTubeUpload(payload);
          return { ...result, queue: await getQueuedItems(YouTubeContent) };
        } catch (err) {
          safeUnlinkFiles(filePaths);
          throw err;
        }
      });
      return res.status(202).json({ success: true, async: true, jobId: job.jobId });
    }

    const result = await createOrPublishYouTubeUpload(payload);
    res.json({
      success: true,
      ...result,
      queue: await getQueuedItems(YouTubeContent),
    });
  } catch (err) {
    safeUnlinkFiles(filePaths);
    res.status(400).json({ error: err.message });
  }
});

router.get("/merge-jobs/:jobId", (req, res) => {
  const job = getBackgroundMergeJob(req.params.jobId);
  if (!job) {
    return res.status(404).json({ error: "Merge job not found or expired." });
  }
  if (job.status === "completed") {
    return res.json({ success: true, status: "completed", ...(job.result || {}) });
  }
  if (job.status === "failed") {
    return res.json({ success: false, status: "failed", error: job.error || "Merge failed." });
  }
  return res.json({ success: true, status: "processing", jobId: job.jobId });
});

/**
 * 2) Single Clip Upload (or batch multiple separate single clips directly into numbered queue positions).
 */
router.post("/upload-single", handleVideoUpload, async (req, res) => {
  const filePaths = (req.files || []).map((f) => f.path);
  try {
    const clipUrls = parseClipUrls(req.body);
    const mode = req.body.mode === "publish_now" ? "publish_now" : "queue";
    const totalCount = filePaths.length || clipUrls.length;

    // Batch mode: each uploaded clip becomes its own queued item in order (#1, #2, #3...)
    if (totalCount > 1) {
      if (mode === "publish_now") {
        safeUnlinkFiles(filePaths);
        return res.status(400).json({
          error: "Select 1 clip to publish now, or switch action to Add to Queue to batch-queue multiple single clips.",
        });
      }
      const startPos = req.body.queuePosition ? Number(req.body.queuePosition) : null;
      const created = [];
      let baseTitles = [];
      if (req.body.clipTitlesJson) {
        try {
          baseTitles = JSON.parse(req.body.clipTitlesJson);
        } catch (_) {}
      }

      const runBatch = async () => {
        for (let i = 0; i < totalCount; i += 1) {
          const origName = (req.files?.[i]?.originalname || `Clip ${i + 1}`)
            .replace(/\.[^/.]+$/, "")
            .replace(/[_-]+/g, " ")
            .trim();
          const itemTitle =
            String(baseTitles[i] || "").trim() ||
            (req.body.title ? `${req.body.title} #${i + 1}` : origName);
          const resItem = await createOrPublishYouTubeUpload({
            filePaths: filePaths[i] ? [filePaths[i]] : [],
            videoUrl: clipUrls[i] || "",
            title: itemTitle,
            description: req.body.description || itemTitle,
            tags: req.body.tags || "",
            format: req.body.format || "short",
            privacyStatus: req.body.privacyStatus || "public",
            uploadType: "single",
            mode: "queue",
            queuePosition: startPos ? startPos + i : null,
          });
          created.push(resItem.content);
        }
        return {
          items: created,
          published: false,
          queue: await getQueuedItems(YouTubeContent),
        };
      };

      if (req.body.asyncMerge === "1" || req.body.asyncMerge === true || req.query.async === "1") {
        const job = startBackgroundMergeJob(async () => {
          try {
            return await runBatch();
          } catch (err) {
            safeUnlinkFiles(filePaths);
            throw err;
          }
        });
        return res.status(202).json({ success: true, async: true, jobId: job.jobId });
      }

      const batchResult = await runBatch();
      return res.json({ success: true, ...batchResult });
    }

    const singlePayload = {
      filePaths,
      videoUrl: req.body.videoUrl || clipUrls[0] || "",
      title: req.body.title || req.files?.[0]?.originalname?.replace(/\.[^/.]+$/, "") || "Single Clip",
      description: req.body.description || "",
      tags: req.body.tags || "",
      format: req.body.format || "short",
      privacyStatus: req.body.privacyStatus || "public",
      uploadType: "single",
      mode,
      queuePosition: req.body.queuePosition ? Number(req.body.queuePosition) : null,
    };

    if (req.body.asyncMerge === "1" || req.body.asyncMerge === true || req.query.async === "1") {
      const job = startBackgroundMergeJob(async () => {
        try {
          const result = await createOrPublishYouTubeUpload(singlePayload);
          return { ...result, queue: await getQueuedItems(YouTubeContent) };
        } catch (err) {
          safeUnlinkFiles(filePaths);
          throw err;
        }
      });
      return res.status(202).json({ success: true, async: true, jobId: job.jobId });
    }

    const result = await createOrPublishYouTubeUpload(singlePayload);
    res.json({
      success: true,
      ...result,
      queue: await getQueuedItems(YouTubeContent),
    });
  } catch (err) {
    safeUnlinkFiles(filePaths);
    res.status(400).json({ error: err.message });
  }
});

/**
 * Edit queue item metadata or fixed position.
 */
router.patch("/queue/:id", async (req, res) => {
  try {
    const doc = await YouTubeContent.findById(req.params.id);
    if (!doc) return res.status(404).json({ error: "Queue item not found." });

    if (req.body.title !== undefined) doc.title = String(req.body.title).trim().slice(0, 95);
    if (req.body.description !== undefined) doc.description = String(req.body.description).trim();
    if (req.body.tags !== undefined) {
      const { tags, hashtags } = parseTagsAndHashtags(req.body.tags);
      doc.tags = tags;
      doc.hashtags = hashtags;
    }
    if (["public", "unlisted", "private"].includes(req.body.privacyStatus)) {
      doc.privacyStatus = req.body.privacyStatus;
    }
    if (["short", "long"].includes(req.body.format)) {
      doc.format = req.body.format;
      doc.aspectRatio = req.body.format === "long" ? "16:9" : "9:16";
    }
    await doc.save();

    if (req.body.queuePosition !== undefined && req.body.queuePosition !== null) {
      await moveQueueItem(YouTubeContent, doc._id, Number(req.body.queuePosition));
    }

    res.json({ success: true, queue: await getQueuedItems(YouTubeContent) });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

/**
 * Reorder fixed queue positions (`{ orderedIds }` or `{ id, targetPosition }`).
 */
router.post("/queue/reorder", async (req, res) => {
  try {
    let queue;
    if (Array.isArray(req.body.orderedIds)) {
      queue = await reorderQueueByIds(YouTubeContent, req.body.orderedIds);
    } else if (req.body.id && req.body.targetPosition) {
      queue = await moveQueueItem(YouTubeContent, req.body.id, Number(req.body.targetPosition));
    } else {
      return res.status(400).json({ error: "Provide orderedIds or id + targetPosition." });
    }
    res.json({ success: true, queue });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.post("/content/:id/publish", async (req, res) => {
  try {
    const doc = await YouTubeContent.findById(req.params.id);
    if (!doc) return res.status(404).json({ error: "Video not found." });
    if (req.body?.asyncMerge === "1" || req.body?.asyncMerge === true || req.query.async === "1") {
      const job = startBackgroundMergeJob(async () => {
        const published = await publishYouTubeContent(doc);
        return { content: published, queue: await getQueuedItems(YouTubeContent) };
      });
      return res.status(202).json({ success: true, async: true, jobId: job.jobId });
    }
    const published = await publishYouTubeContent(doc);
    res.json({
      success: true,
      content: published,
      queue: await getQueuedItems(YouTubeContent),
    });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.delete("/content/:id", async (req, res) => {
  try {
    await deleteYouTubeContentItem(req.params.id);
    res.json({ success: true, queue: await getQueuedItems(YouTubeContent) });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

export default router;
