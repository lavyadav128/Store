import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import express from "express";
import multer from "multer";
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
  destroyStagedCloudinaryClips,
  downloadRemoteClipToTemp,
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
    console.log("[YT Upload] cloudinary-sign requested");
    res.json({ success: true, ...getSignedCloudinaryUploadParams("agent-staging") });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

const YT_STAGE_PREFIX = "yt_stage_";
const YT_STAGE_TTL_MS = 45 * 60 * 1000;

function sanitizeStageUploadId(raw = "") {
  const clean = String(raw || "").trim();
  if (!/^[a-zA-Z0-9_-]{8,80}$/.test(clean)) return "";
  return clean;
}

function getStageDirForId(uploadId) {
  return path.join(os.tmpdir(), `${YT_STAGE_PREFIX}${uploadId}`);
}

async function pruneOldYouTubeStageDirs() {
  try {
    const entries = await fs.promises.readdir(os.tmpdir(), { withFileTypes: true });
    const cutoff = Date.now() - YT_STAGE_TTL_MS;
    await Promise.all(
      entries
        .filter((e) => e.isDirectory() && e.name.startsWith(YT_STAGE_PREFIX))
        .map(async (e) => {
          const full = path.join(os.tmpdir(), e.name);
          const st = await fs.promises.stat(full).catch(() => null);
          if (st && st.mtimeMs < cutoff) {
            await fs.promises.rm(full, { recursive: true, force: true }).catch(() => {});
          }
        })
    );
  } catch (_) {}
}

function parseStagedUploadIds(body = {}) {
  let raw = body?.stagedUploadIds;
  if (typeof raw === "string" && raw.trim()) {
    try {
      raw = JSON.parse(raw);
    } catch (_) {
      raw = [];
    }
  }
  if (!Array.isArray(raw)) return [];
  return raw
    .map((item) => {
      if (!item || typeof item !== "object") return null;
      const uploadId = sanitizeStageUploadId(item.uploadId);
      const totalChunks = Number(item.totalChunks);
      if (!uploadId || !Number.isInteger(totalChunks) || totalChunks < 1 || totalChunks > 2000) {
        return null;
      }
      return {
        uploadId,
        totalChunks,
        filename: String(item.filename || "clip.mp4").replace(/[^a-zA-Z0-9._-]/g, "_"),
      };
    })
    .filter(Boolean);
}

async function assembleSingleStagedUpload(entry, idx = 0) {
  const dir = getStageDirForId(entry.uploadId);
  const extMatch = entry.filename.match(/\.(mp4|mov|webm|mkv|m4v|3gp|avi|mpeg|mpg)$/i);
  const ext = extMatch ? `.${extMatch[1].toLowerCase()}` : ".mp4";
  const outPath = path.join(os.tmpdir(), `yt_staged_${Date.now()}_${idx}_${entry.uploadId.slice(-6)}${ext}`);

  const handle = await fs.promises.open(outPath, "w");
  try {
    for (let c = 0; c < entry.totalChunks; c += 1) {
      const partPath = path.join(dir, `part_${String(c).padStart(5, "0")}.bin`);
      if (!fs.existsSync(partPath)) {
        throw new Error(`Missing uploaded video chunk #${c + 1}/${entry.totalChunks} for "${entry.filename}". Please retry.`);
      }
      const chunkBuf = await fs.promises.readFile(partPath);
      await handle.write(chunkBuf, 0, chunkBuf.length);
    }
  } catch (err) {
    await handle.close().catch(() => {});
    safeUnlinkFiles([outPath]);
    throw err;
  }
  await handle.close();
  await fs.promises.rm(dir, { recursive: true, force: true }).catch(() => {});
  return outPath;
}

async function assembleStagedUploads(entries = []) {
  const outPaths = [];
  try {
    for (let i = 0; i < entries.length; i += 1) {
      const assembled = await assembleSingleStagedUpload(entries[i], i);
      outPaths.push(assembled);
    }
    return outPaths;
  } catch (err) {
    safeUnlinkFiles(outPaths);
    throw err;
  }
}

async function cleanupStagedUploadDirs(entries = []) {
  await Promise.all(
    entries
      .filter((e) => e && e.uploadId)
      .map((e) => fs.promises.rm(getStageDirForId(e.uploadId), { recursive: true, force: true }).catch(() => {}))
  );
}

function parseClipSources(body = {}) {
  let raw = body?.clipSources;
  if (typeof raw === "string" && raw.trim()) {
    try {
      raw = JSON.parse(raw);
    } catch (_) {
      raw = [];
    }
  }
  if (!Array.isArray(raw)) return [];
  return raw
    .map((item) => {
      if (!item || typeof item !== "object") return null;
      if (typeof item.url === "string" && /^https?:\/\//i.test(item.url.trim())) {
        return {
          kind: "url",
          url: item.url.trim(),
          filename: String(item.filename || "clip.mp4").replace(/[^a-zA-Z0-9._-]/g, "_"),
        };
      }
      const uploadId = sanitizeStageUploadId(item.uploadId);
      const totalChunks = Number(item.totalChunks);
      if (uploadId && Number.isInteger(totalChunks) && totalChunks >= 1 && totalChunks <= 2000) {
        return {
          kind: "staged",
          uploadId,
          totalChunks,
          filename: String(item.filename || "clip.mp4").replace(/[^a-zA-Z0-9._-]/g, "_"),
        };
      }
      return null;
    })
    .filter(Boolean);
}

async function resolveClipSourcesToLocalPaths(sources = []) {
  const assembledPaths = [];
  const stagedUrlsToDestroy = [];
  try {
    for (let i = 0; i < sources.length; i += 1) {
      const s = sources[i];
      if (s.kind === "url") {
        const tmp = await downloadRemoteClipToTemp(s.url, i);
        assembledPaths.push(tmp);
        stagedUrlsToDestroy.push(s.url);
      } else if (s.kind === "staged") {
        const tmp = await assembleSingleStagedUpload(s, i);
        assembledPaths.push(tmp);
      }
    }
    return { assembledPaths, stagedUrlsToDestroy };
  } catch (err) {
    safeUnlinkFiles(assembledPaths);
    throw err;
  }
}

async function saveValidatedYouTubeChunk(rawUploadId, rawChunkIndex, rawTotalChunks, buffer) {
  const uploadId = sanitizeStageUploadId(rawUploadId);
  const chunkIndex = Number(rawChunkIndex);
  const totalChunks = Number(rawTotalChunks);

  if (!uploadId) {
    const err = new Error("Invalid upload session ID.");
    err.statusCode = 400;
    throw err;
  }
  if (
    !Number.isInteger(chunkIndex) ||
    !Number.isInteger(totalChunks) ||
    chunkIndex < 0 ||
    totalChunks < 1 ||
    chunkIndex >= totalChunks ||
    totalChunks > 2000
  ) {
    const err = new Error("Invalid chunk index or total chunk count.");
    err.statusCode = 400;
    throw err;
  }
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    const err = new Error("Empty video chunk received.");
    err.statusCode = 400;
    throw err;
  }

  if (chunkIndex === 0) {
    pruneOldYouTubeStageDirs().catch(() => {});
  }

  const stageDir = getStageDirForId(uploadId);
  await fs.promises.mkdir(stageDir, { recursive: true });
  const partPath = path.join(stageDir, `part_${String(chunkIndex).padStart(5, "0")}.bin`);
  await fs.promises.writeFile(partPath, buffer);

  return {
    success: true,
    uploadId,
    chunkIndex,
    totalChunks,
    bytes: buffer.length,
  };
}

const chunkFormUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024 },
}).single("chunk");

/**
 * Resilient YouTube-only binary micro-chunk receiver.
 */
router.post(
  "/upload-chunk",
  express.raw({ type: "application/octet-stream", limit: "2mb" }),
  async (req, res) => {
    try {
      const result = await saveValidatedYouTubeChunk(
        req.query.uploadId,
        req.query.chunkIndex,
        req.query.totalChunks,
        req.body
      );
      return res.json(result);
    } catch (err) {
      return res.status(err.statusCode || 500).json({ error: err.message || "Failed saving video chunk." });
    }
  }
);

/**
 * Standard FormData micro-chunk receiver (avoids mobile proxy/carrier drops on raw octet-stream).
 */
router.post(
  "/upload-chunk-form",
  (req, res, next) => {
    chunkFormUpload(req, res, (err) => {
      if (err) {
        return res.status(400).json({ error: err.message || "Chunk upload error." });
      }
      return next();
    });
  },
  async (req, res) => {
    try {
      const result = await saveValidatedYouTubeChunk(
        req.query.uploadId || req.body?.uploadId,
        req.query.chunkIndex ?? req.body?.chunkIndex,
        req.query.totalChunks || req.body?.totalChunks,
        req.file?.buffer
      );
      if (result.chunkIndex === 0) {
        console.log(`[YT Upload] form chunk 0/${result.totalChunks} saved (${result.bytes}B)`);
      }
      return res.json(result);
    } catch (err) {
      return res.status(err.statusCode || 500).json({ error: err.message || "Failed saving video chunk." });
    }
  }
);

/**
 * Pure JSON base64 micro-chunk receiver (exact same application/json transport as normal API calls).
 */
router.post("/upload-chunk-json", async (req, res) => {
  try {
    const rawB64 = String(req.body?.dataB64 || "").trim();
    if (!rawB64) {
      return res.status(400).json({ error: "Missing base64 chunk payload." });
    }
    const buf = Buffer.from(rawB64, "base64");
    const result = await saveValidatedYouTubeChunk(
      req.body?.uploadId || req.query.uploadId,
      req.body?.chunkIndex ?? req.query.chunkIndex,
      req.body?.totalChunks || req.query.totalChunks,
      buf
    );
    if (result.chunkIndex === 0) {
      console.log(`[YT Upload] json chunk 0/${result.totalChunks} saved (${result.bytes}B)`);
    }
    return res.json(result);
  } catch (err) {
    return res.status(err.statusCode || 500).json({ error: err.message || "Failed saving JSON video chunk." });
  }
});

/**
 * 1) Multi-Clip Merger: uploads multiple clips in sequence -> merges via FFmpeg -> publish now OR add to queue.
 */
router.post("/upload-merged", handleVideoUpload, async (req, res) => {
  const filePaths = (req.files || []).map((f) => f.path);
  const stagedUploads = parseStagedUploadIds(req.body);
  const clipSources = parseClipSources(req.body);
  const allStageCleanup = [...stagedUploads, ...clipSources.filter((s) => s.kind === "staged")];
  try {
    const clipUrls = parseClipUrls(req.body);
    if (!filePaths.length && !clipUrls.length && !stagedUploads.length && !clipSources.length && !req.body.videoUrl) {
      return res.status(400).json({ error: "Please select video clips to merge in sequence." });
    }

    const runMerged = async () => {
      let assembledPaths = [];
      let stagedUrlsToDestroy = [];
      if (!filePaths.length && clipSources.length) {
        const resolved = await resolveClipSourcesToLocalPaths(clipSources);
        assembledPaths = resolved.assembledPaths;
        stagedUrlsToDestroy = resolved.stagedUrlsToDestroy;
      } else if (!filePaths.length && stagedUploads.length) {
        assembledPaths = await assembleStagedUploads(stagedUploads);
      }

      const payload = {
        filePaths: filePaths.length ? filePaths : assembledPaths,
        clipUrls: clipSources.length ? [] : clipUrls,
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
      try {
        const result = await createOrPublishYouTubeUpload(payload);
        return { ...result, queue: await getQueuedItems(YouTubeContent) };
      } catch (err) {
        safeUnlinkFiles(assembledPaths);
        throw err;
      } finally {
        await cleanupStagedUploadDirs(allStageCleanup);
        if (stagedUrlsToDestroy.length) {
          await destroyStagedCloudinaryClips(stagedUrlsToDestroy).catch(() => {});
        }
      }
    };

    if (req.body.asyncMerge === "1" || req.body.asyncMerge === true || req.query.async === "1") {
      const job = startBackgroundMergeJob(async () => {
        try {
          return await runMerged();
        } catch (err) {
          safeUnlinkFiles(filePaths);
          await cleanupStagedUploadDirs(allStageCleanup);
          throw err;
        }
      });
      return res.status(202).json({ success: true, async: true, jobId: job.jobId });
    }

    const result = await runMerged();
    res.json({
      success: true,
      ...result,
    });
  } catch (err) {
    safeUnlinkFiles(filePaths);
    await cleanupStagedUploadDirs(allStageCleanup);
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
  const stagedUploads = parseStagedUploadIds(req.body);
  const clipSources = parseClipSources(req.body);
  const allStageCleanup = [...stagedUploads, ...clipSources.filter((s) => s.kind === "staged")];
  try {
    const clipUrls = parseClipUrls(req.body);
    const mode = req.body.mode === "publish_now" ? "publish_now" : "queue";
    const totalCount = filePaths.length || clipSources.length || clipUrls.length || stagedUploads.length;

    // Batch mode: each uploaded clip becomes its own queued item in order (#1, #2, #3...)
    if (totalCount > 1) {
      if (mode === "publish_now") {
        safeUnlinkFiles(filePaths);
        await cleanupStagedUploadDirs(allStageCleanup);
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
        try {
          for (let i = 0; i < totalCount; i += 1) {
            const src = clipSources[i];
            const stagedEntry = src?.kind === "staged" ? src : stagedUploads[i];
            const stagedPath =
              !filePaths[i] && stagedEntry
                ? await assembleSingleStagedUpload(stagedEntry, i)
                : "";
            const origName = (
              req.files?.[i]?.originalname ||
              src?.filename ||
              stagedUploads[i]?.filename ||
              `Clip ${i + 1}`
            )
              .replace(/\.[^/.]+$/, "")
              .replace(/[_-]+/g, " ")
              .trim();
            const itemTitle =
              String(baseTitles[i] || "").trim() ||
              (req.body.title ? `${req.body.title} #${i + 1}` : origName);
            const resItem = await createOrPublishYouTubeUpload({
              filePaths: filePaths[i] ? [filePaths[i]] : stagedPath ? [stagedPath] : [],
              videoUrl: src?.kind === "url" ? src.url : clipUrls[i] || "",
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
        } finally {
          await cleanupStagedUploadDirs(allStageCleanup);
        }
      };

      if (req.body.asyncMerge === "1" || req.body.asyncMerge === true || req.query.async === "1") {
        const job = startBackgroundMergeJob(async () => {
          try {
            return await runBatch();
          } catch (err) {
            safeUnlinkFiles(filePaths);
            await cleanupStagedUploadDirs(allStageCleanup);
            throw err;
          }
        });
        return res.status(202).json({ success: true, async: true, jobId: job.jobId });
      }

      const batchResult = await runBatch();
      return res.json({ success: true, ...batchResult });
    }

    const runSingle = async () => {
      const firstSource = clipSources[0];
      const stagedList = firstSource?.kind === "staged" ? [firstSource] : stagedUploads;
      const assembledPaths =
        !filePaths.length && stagedList.length ? await assembleStagedUploads(stagedList) : [];
      const singlePayload = {
        filePaths: filePaths.length ? filePaths : assembledPaths,
        videoUrl: req.body.videoUrl || (firstSource?.kind === "url" ? firstSource.url : clipUrls[0] || ""),
        title:
          req.body.title ||
          req.files?.[0]?.originalname?.replace(/\.[^/.]+$/, "") ||
          firstSource?.filename?.replace(/\.[^/.]+$/, "") ||
          stagedUploads[0]?.filename?.replace(/\.[^/.]+$/, "") ||
          "Single Clip",
        description: req.body.description || "",
        tags: req.body.tags || "",
        format: req.body.format || "short",
        privacyStatus: req.body.privacyStatus || "public",
        uploadType: "single",
        mode,
        queuePosition: req.body.queuePosition ? Number(req.body.queuePosition) : null,
      };
      try {
        const result = await createOrPublishYouTubeUpload(singlePayload);
        return { ...result, queue: await getQueuedItems(YouTubeContent) };
      } catch (err) {
        safeUnlinkFiles(assembledPaths);
        throw err;
      } finally {
        await cleanupStagedUploadDirs(allStageCleanup);
      }
    };

    if (req.body.asyncMerge === "1" || req.body.asyncMerge === true || req.query.async === "1") {
      const job = startBackgroundMergeJob(async () => {
        try {
          return await runSingle();
        } catch (err) {
          safeUnlinkFiles(filePaths);
          await cleanupStagedUploadDirs(allStageCleanup);
          throw err;
        }
      });
      return res.status(202).json({ success: true, async: true, jobId: job.jobId });
    }

    const result = await runSingle();
    res.json({
      success: true,
      ...result,
    });
  } catch (err) {
    safeUnlinkFiles(filePaths);
    await cleanupStagedUploadDirs(allStageCleanup);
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
