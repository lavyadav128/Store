import fs from "node:fs";
import { cloudinary } from "../../../config/cloudinary.js";
import YouTubeAgentConfig from "../schema/YouTubeAgentConfig.model.js";
import YouTubeContent from "../schema/YouTubeContent.model.js";
import YouTubeActivity from "../schema/YouTubeActivity.model.js";
import {
  analyzeAudienceAndReach,
  generateYouTubeAutonomousPackage,
  getClaudeStatus,
} from "../../../shared/services/claudeGrowthBrain.js";
import { renderProViralVerticalVideo } from "../../../shared/services/proVideoEditor.service.js";
import { accountConfigured as isInstagramConfigured } from "../../instagram-agent/services/instagramAgent.service.js";
import {
  fetchRecentChannelVideos,
  isYouTubeApiKeyConfigured,
  isYouTubeOAuthConfigured,
  searchNicheTrends,
  syncChannelSnapshot,
  uploadVideoToYouTube,
} from "./youtubeApi.service.js";

export async function getYouTubeConfig() {
  let config = await YouTubeAgentConfig.findOne({ key: "default" });
  if (!config) {
    config = await YouTubeAgentConfig.create({ key: "default" });
  }
  return config;
}

export function sanitizeYouTubeConfig(configDoc) {
  const raw = typeof configDoc?.toObject === "function" ? configDoc.toObject() : { ...(configDoc || {}) };
  const youtubeConnected = Boolean(
    raw.oauthTokens?.refreshToken || raw.oauthTokens?.accessToken
  );
  delete raw.oauthTokens;
  return {
    ...raw,
    youtubeConnected,
    oauthConfigured: isYouTubeOAuthConfigured(),
    apiKeyConfigured: isYouTubeApiKeyConfigured(),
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
  await logYouTubeActivity("agent_started", "Autonomous YouTube Growth Agent started by admin.");
  return config;
}

export async function stopYouTubeAgent() {
  const config = await getYouTubeConfig();
  config.running = false;
  config.lastStoppedAt = new Date();
  await config.save();
  await logYouTubeActivity("agent_stopped", "Autonomous YouTube Growth Agent paused by admin.");
  return config;
}

export async function getNextYouTubeLoopedSong(customSongs = null) {
  let songs = customSongs;
  if (!songs) {
    const config = await getYouTubeConfig();
    songs = config.listedSongs || [];
  }
  const active = (songs || []).filter((s) => s.active !== false && s.audioUrl);
  if (!active.length) return null;
  if (active.length === 1) return active[0];

  const pastCount = await YouTubeContent.countDocuments({
    "audioTrack.audioUrl": { $ne: "" },
  });
  return active[pastCount % active.length];
}

/**
 * Runs Claude Audience Likes, Retention & Reach Audit using real channel data + niche trends.
 */
export async function runClaudeAudienceAndReachAudit({ customNiche = "", customGoal = "" } = {}) {
  const config = await getYouTubeConfig();
  const niche = String(customNiche || config.niche || "").trim();

  let channelProfile = config.channelProfile || {};
  let channelVideos = [];
  try {
    const synced = await syncChannelSnapshot();
    if (synced.connected) channelProfile = synced;
    channelVideos = await fetchRecentChannelVideos(15);
  } catch (_) {}

  const localHistory = await YouTubeContent.find()
    .sort({ createdAt: -1 })
    .limit(15)
    .select("title format topic viralScore metrics status publishedAt")
    .lean();

  const mergedHistory = [
    ...channelVideos,
    ...localHistory.map((item) => ({
      title: item.title,
      format: item.format,
      views: item.metrics?.views || 0,
      likes: item.metrics?.likes || 0,
      comments: item.metrics?.comments || 0,
      status: item.status,
    })),
  ];

  const trendSignals = niche ? await searchNicheTrends(niche, 10) : [];

  const playbook = await analyzeAudienceAndReach({
    platform: "youtube",
    niche,
    targetAudience: config.targetAudience,
    channelProfile,
    recentItems: mergedHistory,
    competitorTrends: trendSignals,
    customGoal,
  });

  config.claudePlaybook = {
    ...playbook,
    nicheAnalyzed: niche || "Cross-Niche Viral Discovery",
    trendSampleCount: trendSignals.length,
    updatedAt: new Date(),
  };
  await config.save();

  await logYouTubeActivity(
    "claude_audience_audit",
    `Claude analyzed audience preferences & reach triggers (${playbook.provider}).`,
    { niche: niche || "unassigned", viralScoreBenchmark: playbook.viralScoreBenchmark }
  );

  return { playbook: config.claudePlaybook, trendSignals };
}

/**
 * Uses Claude Brain to research trends and generate a complete A-to-Z YouTube Short or Long-Form package.
 */
export async function generateClaudeYouTubeDraft({
  niche = "",
  format,
  topic = "",
  customInstructions = "",
  createdBy = "claude_agent",
  scheduledFor = null,
} = {}) {
  const config = await getYouTubeConfig();
  const resolvedNiche = String(niche || config.niche || "").trim();
  const resolvedFormat =
    format === "long" || format === "short"
      ? format
      : config.contentFormat === "long"
      ? "long"
      : "short";

  const [recentVideos, trendSignals] = await Promise.all([
    YouTubeContent.find().sort({ createdAt: -1 }).limit(12).select("title topic").lean(),
    resolvedNiche ? searchNicheTrends(resolvedNiche, 8) : Promise.resolve([]),
  ]);

  const pkg = await generateYouTubeAutonomousPackage({
    niche: resolvedNiche,
    format: resolvedFormat,
    topic,
    channelVoice: config.channelVoice,
    targetAudience: config.targetAudience,
    recentVideos,
    trendSignals,
    playbook: config.claudePlaybook,
    customInstructions,
  });

  const content = await YouTubeContent.create({
    format: resolvedFormat,
    status: scheduledFor ? "scheduled" : "scripted",
    niche: resolvedNiche,
    topic: pkg.topic || topic || "Autonomous Viral Concept",
    title: pkg.title || "Untitled Viral Video",
    alternateTitles: Array.isArray(pkg.alternateTitles) ? pkg.alternateTitles : [],
    hook: pkg.hook || "",
    overlayQuote: pkg.overlayQuote || pkg.hook || pkg.title || "",
    script: pkg.script || "",
    storyboard: Array.isArray(pkg.storyboard) ? pkg.storyboard : [],
    thumbnailConcept: pkg.thumbnailConcept || "",
    thumbnailText: pkg.thumbnailText || "",
    description: pkg.description || "",
    tags: Array.isArray(pkg.tags) ? pkg.tags : [],
    hashtags: Array.isArray(pkg.hashtags) ? pkg.hashtags : [],
    pinnedComment: pkg.pinnedComment || "",
    viralScore: Number(pkg.viralScore || 8.8),
    audienceTrigger: pkg.audienceTrigger || "",
    claudeRationale: pkg.claudeRationale || "",
    generatedByProvider: pkg.provider || "claude",
    aspectRatio: resolvedFormat === "short" ? "9:16" : "16:9",
    privacyStatus: config.defaultPrivacyStatus || "public",
    scheduledFor,
    createdBy,
  });

  await logYouTubeActivity(
    "content_scripted",
    `Claude drafted ${resolvedFormat === "short" ? "9:16 Short" : "16:9 Video"}: "${content.title}" (Viral Score: ${content.viralScore}/10).`,
    { contentId: String(content._id), provider: pkg.provider }
  );

  return content;
}

/**
 * Renders a 9:16 (1080x1920) YouTube Short MP4 via FFmpeg from an image (or solid gradient backdrop),
 * bold hook/quote text overlay, and an optional looped audio track, then uploads to Cloudinary.
 */
export async function renderShortVideoFromDraft(contentId, { imageUrl = "", songId = "", duration = 15 } = {}) {
  const content = await YouTubeContent.findById(contentId);
  if (!content) throw new Error("YouTube content draft not found.");

  const config = await getYouTubeConfig();
  let chosenSong = null;
  if (songId) {
    chosenSong = (config.listedSongs || []).find((s) => String(s._id) === String(songId)) || null;
  }
  if (!chosenSong) {
    chosenSong = await getNextYouTubeLoopedSong(config.listedSongs);
  }

  content.status = "rendering";
  await content.save();

  try {
    const resolvedImage = imageUrl || content.sourceImageUrl || "";
    const storyScenes = Array.isArray(content.storyboard) && content.storyboard.length > 0
      ? content.storyboard.slice(0, 4).map((b, i) => {
          const seg = Math.max(2, Number(duration || 16) / Math.min(content.storyboard.length, 4));
          return {
            startSec: i * seg,
            endSec: (i + 1) * seg,
            onScreenText: b.onScreenText || content.overlayQuote || content.hook || content.title,
            visualQuery: i === 0 && resolvedImage ? "" : (b.visual || content.topic || content.niche || "cinematic dark neon"),
          };
        })
      : [
          { startSec: 0, endSec: Number(duration || 16) / 2, onScreenText: content.hook || content.overlayQuote || content.title, visualQuery: resolvedImage ? "" : (content.niche || "dramatic lighting") },
          { startSec: Number(duration || 16) / 2, endSec: Number(duration || 16), onScreenText: content.overlayQuote || "SUBSCRIBE FOR MORE", visualQuery: content.topic || content.niche || "success spotlight" },
        ];

    const rendered = await renderProViralVerticalVideo({
      scenes: storyScenes,
      hookBanner: content.thumbnailText || content.hook || "WATCH THIS",
      overlayQuote: content.overlayQuote || content.hook || content.title,
      sourceImageUrl: resolvedImage,
      audioUrl: chosenSong?.audioUrl || "",
      cloudinaryFolder: "youtube-agent/shorts",
      totalDuration: Number(duration) || 16,
    });

    content.assetUrl = rendered.videoUrl;
    content.sourceImageUrl = resolvedImage || rendered.sourceImageUrl || "";
    content.aspectRatio = "9:16";
    content.format = "short";
    if (chosenSong) {
      content.audioTrack = {
        title: chosenSong.title,
        artist: chosenSong.artist,
        audioUrl: chosenSong.audioUrl,
      };
    }
    content.status = "ready";
    content.error = "";
    await content.save();

    await logYouTubeActivity(
      "short_rendered",
      `Rendered Pro 9:16 YouTube Short MP4 for "${content.title}".`,
      { contentId: String(content._id), assetUrl: content.assetUrl }
    );

    return content;
  } catch (err) {
    content.status = "failed";
    content.error = err.message;
    await content.save().catch(() => {});
    throw err;
  }
}

export async function createAdminUploadedYouTubeVideo({
  filePath = "",
  fileUrl = "",
  title = "",
  description = "",
  tags = [],
  format = "short",
  privacyStatus = "public",
  niche = "",
}) {
  let assetUrl = fileUrl;

  if (filePath && fs.existsSync(filePath)) {
    const uploaded = await cloudinary.uploader.upload(filePath, {
      folder: "youtube-agent/uploads",
      resource_type: "video",
    });
    assetUrl = uploaded.secure_url;
    try { fs.unlinkSync(filePath); } catch (_) {}
  }

  if (!assetUrl) {
    throw new Error("A video file or video URL is required.");
  }

  const config = await getYouTubeConfig();
  const resolvedNiche = niche || config.niche || "";

  let seoPackage = null;
  if (!title || !description) {
    seoPackage = await generateYouTubeAutonomousPackage({
      niche: resolvedNiche,
      format,
      topic: title || "Uploaded Creator Video",
      channelVoice: config.channelVoice,
      targetAudience: config.targetAudience,
      playbook: config.claudePlaybook,
    });
  }

  const content = await YouTubeContent.create({
    format: format === "long" ? "long" : "short",
    status: "ready",
    niche: resolvedNiche,
    topic: title || seoPackage?.topic || "Direct Upload",
    title: title || seoPackage?.title || "Creator Video",
    alternateTitles: seoPackage?.alternateTitles || [],
    hook: seoPackage?.hook || "",
    script: seoPackage?.script || "",
    thumbnailConcept: seoPackage?.thumbnailConcept || "",
    description: description || seoPackage?.description || "",
    tags: Array.isArray(tags) && tags.length > 0 ? tags : (seoPackage?.tags || []),
    hashtags: seoPackage?.hashtags || [],
    viralScore: seoPackage?.viralScore || 8.5,
    claudeRationale: seoPackage?.claudeRationale || "",
    aspectRatio: format === "long" ? "16:9" : "9:16",
    assetUrl,
    privacyStatus,
    createdBy: "admin",
  });

  await logYouTubeActivity(
    "video_uploaded",
    `Prepared ${content.format} video "${content.title}" for YouTube.`,
    { contentId: String(content._id) }
  );

  return content;
}

export async function publishYouTubeContent(contentDoc) {
  const claimed = await YouTubeContent.findOneAndUpdate(
    {
      _id: contentDoc._id,
      status: { $in: ["ready", "scheduled", "failed", "scripted"] },
    },
    { $set: { status: "publishing", error: "" }, $inc: { publishAttempts: 1 } },
    { new: true }
  );
  if (!claimed) {
    throw new Error("Video is already publishing or published.");
  }

  try {
    if (!claimed.assetUrl) {
      throw new Error("Render a Short or attach a video file before publishing to YouTube.");
    }

    const fullDescription = [
      claimed.description || "",
      (claimed.hashtags || []).join(" "),
    ]
      .filter(Boolean)
      .join("\n\n")
      .trim();

    const uploaded = await uploadVideoToYouTube({
      assetUrl: claimed.assetUrl,
      title: claimed.title,
      description: fullDescription,
      tags: claimed.tags || [],
      privacyStatus: claimed.privacyStatus || "public",
    });

    claimed.status = "published";
    claimed.youtubeVideoId = uploaded.videoId;
    claimed.youtubeUrl = uploaded.url;
    claimed.publishedAt = new Date();
    claimed.error = "";
    await claimed.save();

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

export async function publishDueYouTubeContent() {
  const config = await getYouTubeConfig();
  if (!config.running) return 0;
  if (!config.oauthTokens?.refreshToken && !config.oauthTokens?.accessToken) return 0;

  const due = await YouTubeContent.find({
    status: { $in: ["ready", "scheduled"] },
    scheduledFor: { $lte: new Date() },
    assetUrl: { $ne: "" },
  }).sort({ scheduledFor: 1 });

  let published = 0;
  for (const item of due) {
    try {
      await publishYouTubeContent(item);
      published += 1;
    } catch (_) {}
  }
  return published;
}

export async function runAutonomousYouTubeCycle() {
  const audit = await runClaudeAudienceAndReachAudit();
  const config = await getYouTubeConfig();
  const format = config.contentFormat === "long" ? "long" : "short";
  const topIdea = audit.playbook?.nextWinningTopics?.[0];

  const draft = await generateClaudeYouTubeDraft({
    niche: config.niche,
    format,
    topic: topIdea?.topic || "",
    createdBy: "claude_agent",
  });

  if (format === "short") {
    try {
      await renderShortVideoFromDraft(draft._id, {});
    } catch (err) {
      await logYouTubeActivity("render_skipped", `Drafted script ready; auto-render skipped: ${err.message}`);
    }
  }

  const freshDraft = await YouTubeContent.findById(draft._id);
  const canPublish = Boolean(
    freshDraft?.assetUrl &&
      (config.oauthTokens?.refreshToken || config.oauthTokens?.accessToken)
  );
  if (canPublish) {
    try {
      const pub = await publishYouTubeContent(freshDraft);
      return { audit, content: pub, published: true };
    } catch (_) {}
  }

  return { audit, content: freshDraft, published: false };
}

export async function getYouTubeOverviewPayload() {
  const [config, content, activities, claudeStatus] = await Promise.all([
    getYouTubeConfig(),
    YouTubeContent.find().sort({ createdAt: -1 }).limit(40).lean(),
    YouTubeActivity.find().sort({ createdAt: -1 }).limit(30).lean(),
    getClaudeStatus(),
  ]);

  return {
    config: sanitizeYouTubeConfig(config),
    content,
    activities,
    claudeStatus,
    instagramConfigured: isInstagramConfigured(),
  };
}
