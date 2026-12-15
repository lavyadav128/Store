import YouTubeAgentConfig from "../schema/YouTubeAgentConfig.model.js";
import YouTubeContent from "../schema/YouTubeContent.model.js";
import YouTubeActivity from "../schema/YouTubeActivity.model.js";
import { cloudinary } from "../../../config/cloudinary.js";
import {
  isYouTubeOAuthConfigured,
  syncChannelSnapshot,
  uploadVideoToYouTube,
} from "./youtubeApi.service.js";
import {
  getCloudinaryPublicId,
  mergeClipsInSequence,
  parseTagsAndHashtags,
  safeUnlinkFiles,
  uploadVideoFileToCloudinary,
} from "../../../shared/services/clipSequenceMerger.service.js";
import {
  getQueuedItems,
  insertIntoQueue,
  normalizeQueuePositions,
} from "../../../shared/services/queueManager.service.js";

export async function getYouTubeConfig() {
  let config = await YouTubeAgentConfig.findOne({ key: "default" });
  if (!config) {
    config = await YouTubeAgentConfig.create({
      key: "default",
      dailyPostTime: "12:00",
      defaultPrivacyStatus: "public",
    });
  } else if (!config.dailyPostTime) {
    config.dailyPostTime = "12:00";
    await config.save();
  }
  return config;
}

export function sanitizeYouTubeConfig(configDoc) {
  const obj = configDoc?.toObject ? configDoc.toObject() : { ...(configDoc || {}) };
  const hasOAuth = Boolean(obj.oauthTokens?.refreshToken || obj.oauthTokens?.accessToken);
  delete obj.oauthTokens;
  return {
    ...obj,
    youtubeConnected: hasOAuth,
    oauthAppConfigured: isYouTubeOAuthConfigured(),
  };
}

export async function logYouTubeActivity(type, message, metadata = {}) {
  try {
    return await YouTubeActivity.create({ type, message, metadata });
  } catch (_) {
    return null;
  }
}

export async function startYouTubeAgent() {
  const config = await getYouTubeConfig();
  config.running = true;
  config.lastStartedAt = new Date();
  config.lastError = "";
  await config.save();
  await logYouTubeActivity("agent_started", "YouTube daily queue auto-poster started.");
  return config;
}

export async function stopYouTubeAgent() {
  const config = await getYouTubeConfig();
  config.running = false;
  config.lastStoppedAt = new Date();
  await config.save();
  await logYouTubeActivity("agent_stopped", "YouTube daily queue auto-poster paused.");
  return config;
}

/**
 * Publishes a YouTubeContent item to the connected YouTube channel via OAuth2.
 */
export async function publishYouTubeContent(contentDoc) {
  const id = typeof contentDoc === "string" ? contentDoc : contentDoc?._id;
  const claimed = await YouTubeContent.findOneAndUpdate(
    { _id: id, status: { $in: ["idea", "scripted", "ready", "scheduled", "failed"] } },
    { $set: { status: "publishing", error: "" }, $inc: { publishAttempts: 1 } },
    { new: true }
  );

  if (!claimed) {
    throw new Error("This video is already publishing or has already been published.");
  }

  if (!claimed.assetUrl) {
    claimed.status = "failed";
    claimed.error = "No uploaded video URL found.";
    await claimed.save();
    throw new Error("No uploaded video URL found.");
  }

  try {
    const hashStr = (claimed.hashtags || []).join(" ").trim();
    const fullDescription = [claimed.description || claimed.title, hashStr]
      .filter(Boolean)
      .join("\n\n");

    const uploaded = await uploadVideoToYouTube({
      assetUrl: claimed.assetUrl,
      title: claimed.title,
      description: fullDescription,
      tags: claimed.tags || [],
      privacyStatus: claimed.privacyStatus || "public",
    });

    if (claimed.assetUrl.includes("res.cloudinary.com")) {
      const publicId = getCloudinaryPublicId(claimed.assetUrl);
      if (publicId) {
        await cloudinary.uploader
          .destroy(publicId, { resource_type: "video" })
          .catch(() => {});
      }
    }

    claimed.status = "published";
    claimed.queuePosition = null;
    claimed.youtubeVideoId = uploaded.videoId;
    claimed.youtubeUrl = uploaded.url;
    claimed.publishedAt = new Date();
    claimed.error = "";
    await claimed.save();

    await YouTubeAgentConfig.updateOne({ key: "default" }, { $set: { lastError: "" } }).catch(() => {});
    await logYouTubeActivity(
      "video_published",
      `Published "${claimed.title}" to YouTube (${uploaded.url}).`,
      { contentId: String(claimed._id), youtubeVideoId: uploaded.videoId }
    );

    return claimed;
  } catch (err) {
    claimed.status = "failed";
    claimed.error = err.message;
    await claimed.save();
    await YouTubeAgentConfig.updateOne(
      { key: "default" },
      { $set: { lastError: String(err.message || "YouTube publish failed").slice(0, 1000) } }
    ).catch(() => {});
    await logYouTubeActivity("publish_failed", `YouTube publish failed: ${err.message}`, {
      contentId: String(claimed._id),
    });
    throw err;
  }
}

/**
 * Handles both upload workflows:
 * - merged_story: uploads & merges clips [0..N-1] in exact sequence
 * - single: uploads a single clip directly
 * Then either publishes right now OR saves into the Fixed-Position Daily Queue.
 */
export async function createOrPublishYouTubeUpload({
  filePaths = [],
  clipUrls = [],
  videoUrl = "",
  title = "",
  description = "",
  tags = "",
  format = "short",
  privacyStatus = "public",
  uploadType = "single",
  mode = "queue", // "publish_now" | "queue"
  queuePosition = null,
}) {
  const files = (filePaths || []).filter(Boolean);
  const remoteClips = (clipUrls || []).filter((u) => /^https?:\/\//i.test(String(u || "")));
  let assetUrl = String(videoUrl || "").trim();
  let clipCount = files.length || remoteClips.length || 1;

  try {
    if (
      files.length > 1 ||
      remoteClips.length > 1 ||
      (uploadType === "merged_story" && (files.length >= 1 || remoteClips.length >= 1))
    ) {
      const merged = await mergeClipsInSequence({
        filePaths: files,
        clipUrls: remoteClips,
        aspectRatio: format === "long" ? "16:9" : "9:16",
        folder: "youtube-agent/merged",
      });
      assetUrl = merged.videoUrl;
      clipCount = merged.clipCount;
    } else if (files.length === 1) {
      const up = await uploadVideoFileToCloudinary(files[0], "youtube-agent/singles");
      assetUrl = up.videoUrl;
      clipCount = 1;
    } else if (remoteClips.length === 1 && !assetUrl) {
      assetUrl = remoteClips[0];
      clipCount = 1;
    }
  } finally {
    safeUnlinkFiles(files);
  }

  if (!assetUrl || !/^https?:\/\//i.test(assetUrl)) {
    throw new Error("Please upload a valid video file or paste a video URL.");
  }

  const { tags: parsedTags, hashtags } = parseTagsAndHashtags(tags);
  const cleanTitle = String(title || description || "New Video").trim().slice(0, 95);
  const cleanDescription = String(description || cleanTitle).trim();
  const normalizedFormat = format === "long" ? "long" : "short";
  const normalizedPrivacy = ["public", "unlisted", "private"].includes(privacyStatus)
    ? privacyStatus
    : "public";

  const doc = await YouTubeContent.create({
    format: normalizedFormat,
    aspectRatio: normalizedFormat === "long" ? "16:9" : "9:16",
    uploadType: uploadType === "merged_story" ? "merged_story" : "single",
    clipCount,
    topic: cleanTitle,
    title: cleanTitle,
    description: cleanDescription,
    tags: parsedTags,
    hashtags,
    assetUrl,
    privacyStatus: normalizedPrivacy,
    status: "ready",
    createdBy: "admin",
  });

  if (mode === "publish_now") {
    const published = await publishYouTubeContent(doc);
    return { content: published, published: true };
  }

  await insertIntoQueue(YouTubeContent, doc._id, queuePosition);
  const updated = await YouTubeContent.findById(doc._id).lean();
  await logYouTubeActivity(
    "queued_upload",
    `Queued "${cleanTitle}" at position #${updated?.queuePosition || "-"} (${clipCount > 1 ? `${clipCount} merged clips` : "single clip"}).`,
    { contentId: String(doc._id), queuePosition: updated?.queuePosition }
  );
  return { content: updated, published: false };
}

export async function deleteYouTubeContentItem(id) {
  const doc = await YouTubeContent.findById(id);
  if (!doc) throw new Error("Content item not found.");

  if (doc.assetUrl && doc.assetUrl.includes("res.cloudinary.com")) {
    const publicId = getCloudinaryPublicId(doc.assetUrl);
    if (publicId) {
      await cloudinary.uploader.destroy(publicId, { resource_type: "video" }).catch(() => {});
    }
  }
  await YouTubeContent.deleteOne({ _id: id });
  await normalizeQueuePositions(YouTubeContent);
}

export async function getYouTubeOverviewPayload(forceRefresh = false) {
  let config = await getYouTubeConfig();
  if (config.oauthTokens?.refreshToken && (forceRefresh || !config.channelProfile?.channelId)) {
    await syncChannelSnapshot().catch(() => {});
    config = await getYouTubeConfig();
  }

  const [queue, recentPublished, activities] = await Promise.all([
    getQueuedItems(YouTubeContent),
    YouTubeContent.find({ status: { $in: ["published", "failed"] } })
      .sort({ publishedAt: -1, createdAt: -1 })
      .limit(30)
      .lean(),
    YouTubeActivity.find().sort({ createdAt: -1 }).limit(25).lean(),
  ]);

  return {
    config: sanitizeYouTubeConfig(config),
    queue,
    published: recentPublished,
    activities,
  };
}
