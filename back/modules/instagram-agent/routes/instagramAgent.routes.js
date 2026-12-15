import express from "express";
import auth from "../../auth/authh.js";
import requireAdmin from "../../../shared/middleware/requireAdmin.js";
import InstagramContent from "../schema/InstagramContent.model.js";
import {
  createOrPublishInstagramUpload,
  deleteInstagramContentItem,
  exchangeLongLivedToken,
  getAccountSnapshot,
  getInstagramConfig,
  getInstagramOverviewPayload,
  publishContent,
  refreshAndSaveMetaToken,
  startInstagramAgent,
  stopInstagramAgent,
} from "../services/instagramAgent.service.js";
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
router.use(auth, requireAdmin);

const handleVideoUpload = createVideoUploadMiddleware("ig_clip", 20);

router.get("/overview", async (req, res) => {
  try {
    const forceRefresh = req.query.refresh === "1" || req.query.refresh === "true";
    const data = await getInstagramOverviewPayload(forceRefresh);
    res.json({ success: true, ...data });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post("/sync-account", async (_req, res) => {
  try {
    const account = await getAccountSnapshot(true);
    res.json({ success: true, account });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.put("/config", async (req, res) => {
  try {
    const config = await getInstagramConfig();
    if (req.body.dailyPostTime !== undefined) {
      config.dailyPostTime = String(req.body.dailyPostTime || "12:00").trim();
    }
    if (req.body.running !== undefined) {
      config.running = Boolean(req.body.running);
    }
    await config.save();
    res.json({ success: true, overview: await getInstagramOverviewPayload() });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.post("/start", async (_req, res) => {
  try {
    await startInstagramAgent();
    res.json({ success: true, overview: await getInstagramOverviewPayload() });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post("/stop", async (_req, res) => {
  try {
    await stopInstagramAgent();
    res.json({ success: true, overview: await getInstagramOverviewPayload() });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post("/refresh-token", async (req, res) => {
  try {
    const result = await refreshAndSaveMetaToken({
      accessToken: req.body?.accessToken || "",
    });
    res.json({
      success: true,
      ...result,
      overview: await getInstagramOverviewPayload(true),
    });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.post("/exchange-token", async (_req, res) => {
  try {
    const result = await exchangeLongLivedToken();
    res.json({ success: true, ...result });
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
    const aspectRatio =
      req.body.aspectRatio === "16:9" || req.body.format === "long" ? "16:9" : "9:16";
    const payload = {
      filePaths,
      clipUrls,
      videoUrl: req.body.videoUrl || "",
      title: req.body.title || "Merged Reel",
      caption: req.body.caption || "",
      tags: req.body.tags || "",
      postType: req.body.postType === "story" ? "story" : "reel",
      aspectRatio,
      uploadType: "merged_story",
      mode: req.body.mode === "publish_now" ? "publish_now" : "queue",
      queuePosition: req.body.queuePosition ? Number(req.body.queuePosition) : null,
    };

    if (req.body.asyncMerge === "1" || req.body.asyncMerge === true || req.query.async === "1") {
      const job = startBackgroundMergeJob(async () => {
        try {
          const result = await createOrPublishInstagramUpload(payload);
          return { ...result, queue: await getQueuedItems(InstagramContent) };
        } catch (err) {
          safeUnlinkFiles(filePaths);
          throw err;
        }
      });
      return res.status(202).json({ success: true, async: true, jobId: job.jobId });
    }

    const result = await createOrPublishInstagramUpload(payload);
    res.json({
      success: true,
      ...result,
      queue: await getQueuedItems(InstagramContent),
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
    const postType = req.body.postType === "story" ? "story" : "reel";
    const aspectRatio =
      req.body.aspectRatio === "16:9" || req.body.format === "long" ? "16:9" : "9:16";
    const totalCount = filePaths.length || clipUrls.length;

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
          const resItem = await createOrPublishInstagramUpload({
            filePaths: filePaths[i] ? [filePaths[i]] : [],
            videoUrl: clipUrls[i] || "",
            title: itemTitle,
            caption: req.body.caption || itemTitle,
            tags: req.body.tags || "",
            postType,
            aspectRatio,
            uploadType: "single",
            mode: "queue",
            queuePosition: startPos ? startPos + i : null,
          });
          created.push(resItem.content);
        }
        return {
          items: created,
          published: false,
          queue: await getQueuedItems(InstagramContent),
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
      title: req.body.title || req.files?.[0]?.originalname?.replace(/\.[^/.]+$/, "") || "Single Reel",
      caption: req.body.caption || "",
      tags: req.body.tags || "",
      postType,
      aspectRatio,
      uploadType: "single",
      mode,
      queuePosition: req.body.queuePosition ? Number(req.body.queuePosition) : null,
    };

    if (req.body.asyncMerge === "1" || req.body.asyncMerge === true || req.query.async === "1") {
      const job = startBackgroundMergeJob(async () => {
        try {
          const result = await createOrPublishInstagramUpload(singlePayload);
          return { ...result, queue: await getQueuedItems(InstagramContent) };
        } catch (err) {
          safeUnlinkFiles(filePaths);
          throw err;
        }
      });
      return res.status(202).json({ success: true, async: true, jobId: job.jobId });
    }

    const result = await createOrPublishInstagramUpload(singlePayload);
    res.json({
      success: true,
      ...result,
      queue: await getQueuedItems(InstagramContent),
    });
  } catch (err) {
    safeUnlinkFiles(filePaths);
    res.status(400).json({ error: err.message });
  }
});

router.patch("/queue/:id", async (req, res) => {
  try {
    const doc = await InstagramContent.findById(req.params.id);
    if (!doc) return res.status(404).json({ error: "Queue item not found." });

    if (req.body.title !== undefined) doc.topic = String(req.body.title).trim().slice(0, 95);
    if (req.body.caption !== undefined) doc.caption = String(req.body.caption).trim();
    if (req.body.tags !== undefined) {
      const { hashtags } = parseTagsAndHashtags(req.body.tags);
      doc.hashtags = hashtags;
    }
    if (["reel", "story", "post"].includes(req.body.postType)) {
      doc.type = req.body.postType;
      doc.themeCategory = req.body.postType === "story" ? "Story" : "Reel";
    }
    if (["9:16", "16:9"].includes(req.body.aspectRatio)) {
      doc.aspectRatio = req.body.aspectRatio;
    }
    await doc.save();

    if (req.body.queuePosition !== undefined && req.body.queuePosition !== null) {
      await moveQueueItem(InstagramContent, doc._id, Number(req.body.queuePosition));
    }

    res.json({ success: true, queue: await getQueuedItems(InstagramContent) });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.post("/queue/reorder", async (req, res) => {
  try {
    let queue;
    if (Array.isArray(req.body.orderedIds)) {
      queue = await reorderQueueByIds(InstagramContent, req.body.orderedIds);
    } else if (req.body.id && req.body.targetPosition) {
      queue = await moveQueueItem(InstagramContent, req.body.id, Number(req.body.targetPosition));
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
    const doc = await InstagramContent.findById(req.params.id);
    if (!doc) return res.status(404).json({ error: "Content not found." });
    if (req.body?.asyncMerge === "1" || req.body?.asyncMerge === true || req.query.async === "1") {
      const job = startBackgroundMergeJob(async () => {
        const published = await publishContent(doc);
        return { content: published, queue: await getQueuedItems(InstagramContent) };
      });
      return res.status(202).json({ success: true, async: true, jobId: job.jobId });
    }
    const published = await publishContent(doc);
    res.json({
      success: true,
      content: published,
      queue: await getQueuedItems(InstagramContent),
    });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.delete("/content/:id", async (req, res) => {
  try {
    await deleteInstagramContentItem(req.params.id);
    res.json({ success: true, queue: await getQueuedItems(InstagramContent) });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

export default router;
