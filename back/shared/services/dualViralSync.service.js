import fs from "fs";
import { cloudinary } from "../../config/cloudinary.js";
import YouTubeAgentConfig from "../../modules/youtube-agent/schema/YouTubeAgentConfig.model.js";
import YouTubeContent from "../../modules/youtube-agent/schema/YouTubeContent.model.js";
import InstagramAgentConfig from "../../modules/instagram-agent/schema/InstagramAgentConfig.model.js";
import InstagramContent from "../../modules/instagram-agent/schema/InstagramContent.model.js";
import { fetchReferenceChannelPatterns } from "../../modules/youtube-agent/services/youtubeApi.service.js";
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
  analyzeAudienceAndReach,
  generateDualPlatformViralPackage,
} from "./claudeGrowthBrain.js";
import { renderProViralVerticalVideo } from "./proVideoEditor.service.js";

async function pickSharedLoopedSong() {
  const ytConfig = await getYouTubeConfig();
  const ytSongs = (ytConfig.listedSongs || []).filter((s) => s.active !== false && s.audioUrl);
  if (ytSongs.length > 0) {
    return getNextYouTubeLoopedSong(ytSongs);
  }
  const igConfig = await InstagramAgentConfig.findOne({ key: "default" }).lean();
  const igSongs = (igConfig?.listedSongs || []).filter((s) => s.active !== false && s.audioUrl);
  if (igSongs.length > 0) {
    const pastCount = await InstagramContent.countDocuments({ "audioTrack.audioUrl": { $ne: "" } });
    return igSongs[pastCount % igSongs.length];
  }
  return null;
}

/**
 * Analyzes public metadata/titles of any reference channel (default @MrBeast)
 * without downloading or copying copyrighted video streams.
 */
export async function analyzeReferenceViralPatterns({ referenceUrl = "" } = {}) {
  const config = await getYouTubeConfig();
  const targetRef = String(referenceUrl || config.referenceChannelUrl || "https://www.youtube.com/@MrBeast").trim();
  const refData = await fetchReferenceChannelPatterns(targetRef, 12);

  const audit = await analyzeAudienceAndReach({
    platform: "youtube",
    niche: config.niche || `Original High-Retention Shorts/Reels inspired by ${refData.channelTitle || targetRef}`,
    targetAudience: config.targetAudience,
    channelProfile: {
      referenceChannel: refData.channelTitle,
      handle: refData.handle,
      subscriberCount: refData.subscriberCount,
    },
    recentItems: (refData.videos || []).map((v) => ({
      title: v.title,
      views: v.views,
      tags: v.tags,
    })),
    customGoal: `Reverse-engineer why ${refData.channelTitle || targetRef}'s titles, 0-3s hooks & escalating curiosity earn mega-reach, and craft original non-copyright viral formulas for YouTube Shorts + Instagram Reels.`,
  });

  config.referenceChannelUrl = targetRef;
  config.referencePatternBrief = {
    ...audit,
    referenceChannel: refData.channelTitle || targetRef,
    sampleVideos: (refData.videos || []).slice(0, 6),
    feedSource: refData.source,
    analyzedAt: new Date().toISOString(),
  };
  await config.save();

  await logYouTubeActivity(
    "reference_pattern_audit",
    `Analyzed viral hook patterns for ${refData.channelTitle || targetRef} (${refData.videos?.length || 0} public titles via ${audit.provider}).`
  );

  return {
    brief: config.referencePatternBrief,
    reference: refData,
  };
}

/**
 * Full 1-Click / Scheduled 12:00 PM IST Dual-Platform Pipeline:
 * 1. Reads reference creator viral patterns + niche
 * 2. Generates original multi-scene script, SEO tags & captions via Antigravity / AI Brain
 * 3. Pro-edits 1080x1920 9:16 MP4 (Ken Burns motion, progress bar, kinetic captions, faded music)
 * 4. Creates linked YouTubeContent + InstagramContent drafts
 * 5. Publishes to BOTH YouTube Shorts & Instagram Reels simultaneously when credentials are linked
 */
export async function runDualViralSyncCycle({
  publishNow = true,
  createdBy = "claude_agent",
  customTopic = "",
} = {}) {
  const config = await getYouTubeConfig();
  const igConfig = await InstagramAgentConfig.findOne({ key: "default" }).lean();
  const refUrl = config.referenceChannelUrl || "https://www.youtube.com/@MrBeast";

  const [refData, recentYt, recentIg] = await Promise.all([
    fetchReferenceChannelPatterns(refUrl, 10),
    YouTubeContent.find().sort({ createdAt: -1 }).limit(10).select("title topic").lean(),
    InstagramContent.find().sort({ createdAt: -1 }).limit(10).select("topic quote").lean(),
  ]);

  const recentTopics = [
    ...recentYt.map((i) => i.topic || i.title),
    ...recentIg.map((i) => i.topic || i.quote),
  ].filter(Boolean);

  const pkg = await generateDualPlatformViralPackage({
    niche: config.niche || igConfig?.niche || "",
    referenceChannel: refData.channelTitle || refUrl,
    referenceVideos: refData.videos || [],
    recentTopics: customTopic ? [] : recentTopics,
    brandVoice: config.channelVoice || igConfig?.brandVoice,
    targetAudience: config.targetAudience || igConfig?.targetAudience,
  });

  if (customTopic) {
    pkg.topic = customTopic;
  }

  const chosenSong = await pickSharedLoopedSong();

  const rendered = await renderProViralVerticalVideo({
    scenes: pkg.scenes || [],
    hookBanner: pkg.hookBanner || pkg.hook || "WATCH TILL THE END",
    overlayQuote: pkg.overlayQuote || pkg.hook || pkg.title,
    audioUrl: chosenSong?.audioUrl || "",
    cloudinaryFolder: "viral-sync/reels",
    totalDuration: 16,
  });

  const soundscape = chosenSong
    ? `${chosenSong.title}${chosenSong.artist ? ` · ${chosenSong.artist}` : ""}`
    : "Original Viral Audio Bed";

  const ytTags = Array.isArray(pkg.youtubeTags) ? pkg.youtubeTags.slice(0, 15) : [];
  const hashtags = Array.isArray(pkg.hashtags) ? pkg.hashtags : ["#Shorts", "#Reels", "#Viral"];

  const [ytDoc, igDoc] = await Promise.all([
    YouTubeContent.create({
      format: "short",
      status: "ready",
      niche: config.niche || igConfig?.niche || "Viral Shorts",
      topic: pkg.topic || "Dual Viral Sync",
      title: String(pkg.title || "Watch Till The End #Shorts").slice(0, 95),
      hook: pkg.hook || "",
      overlayQuote: pkg.overlayQuote || "",
      script: pkg.script || "",
      storyboard: (pkg.scenes || []).map((s) => ({
        timestamp: `${s.startSec}s-${s.endSec}s`,
        visual: s.visualQuery || "",
        onScreenText: s.onScreenText || "",
        audioCue: soundscape,
      })),
      thumbnailConcept: pkg.thumbnailConcept || "",
      thumbnailText: pkg.hookBanner || "",
      description: pkg.youtubeDescription || pkg.instagramCaption || "",
      tags: ytTags,
      hashtags,
      viralScore: Number(pkg.viralScore || 9.2),
      audienceTrigger: pkg.audienceTrigger || "Curiosity Gap",
      claudeRationale: pkg.whyThisGoesViral || "",
      generatedByProvider: pkg.provider || "antigravity",
      aspectRatio: "9:16",
      assetUrl: rendered.videoUrl,
      sourceImageUrl: rendered.sourceImageUrl || "",
      audioTrack: chosenSong
        ? { title: chosenSong.title, artist: chosenSong.artist, audioUrl: chosenSong.audioUrl }
        : {},
      privacyStatus: config.defaultPrivacyStatus || "public",
      createdBy: createdBy === "admin" ? "admin" : "claude_agent",
    }),
    InstagramContent.create({
      type: "reel",
      topic: pkg.topic || "Dual Viral Sync",
      quote: pkg.overlayQuote || pkg.hook || "",
      caption: pkg.instagramCaption || pkg.youtubeDescription || pkg.title,
      hashtags,
      creativeBrief: `Pro-Edited Dual Viral Sync (${refUrl}): ${pkg.topic}`,
      aspectRatio: "9:16",
      assetUrl: rendered.videoUrl,
      originalImageUrl: rendered.sourceImageUrl || "",
      assetSource: "ai_video",
      soundscape,
      audioTrack: chosenSong
        ? {
            title: chosenSong.title,
            artist: chosenSong.artist,
            genre: chosenSong.genre || "Viral Beat",
            audioUrl: chosenSong.audioUrl,
            duration: rendered.duration,
          }
        : undefined,
      viralScore: Number(pkg.viralScore || 9.2),
      hook: pkg.hook || "",
      audienceTrigger: pkg.audienceTrigger || "Curiosity Gap",
      claudeRationale: pkg.whyThisGoesViral || "",
      generatedByProvider: pkg.provider || "antigravity",
      mediaGenerationStatus: "ready",
      status: "ready",
      createdBy: createdBy === "admin" ? "admin" : "agent",
    }),
  ]);

  const ytConnected = Boolean(config.oauthTokens?.refreshToken || config.oauthTokens?.accessToken);
  const igConnected = isInstagramConfigured();

  const publishResults = {
    youtube: { connected: ytConnected, published: false, url: "", note: "" },
    instagram: { connected: igConnected, published: false, permalink: "", note: "" },
  };

  if (publishNow) {
    const [ytOutcome, igOutcome] = await Promise.allSettled([
      ytConnected
        ? publishYouTubeContent(ytDoc)
        : Promise.reject(new Error("YouTube OAuth not connected — saved as ready in YouTube Queue.")),
      igConnected
        ? publishInstagramContent(igDoc)
        : Promise.reject(new Error("Instagram Graph API not configured — saved as ready in Instagram Queue.")),
    ]);

    if (ytOutcome.status === "fulfilled") {
      publishResults.youtube.published = true;
      publishResults.youtube.url = ytOutcome.value?.youtubeUrl || "";
    } else {
      publishResults.youtube.note = ytOutcome.reason?.message || "Queued";
    }

    if (igOutcome.status === "fulfilled") {
      publishResults.instagram.published = true;
      publishResults.instagram.permalink = igOutcome.value?.permalink || "";
    } else {
      publishResults.instagram.note = igOutcome.reason?.message || "Queued";
    }
  }

  await Promise.all([
    logYouTubeActivity(
      "dual_viral_sync",
      `Dual Sync created Pro 9:16 video "${ytDoc.title}" (${pkg.provider}). YT=${publishResults.youtube.published ? "LIVE" : "READY"} | IG=${publishResults.instagram.published ? "LIVE" : "READY"}.`,
      { youtubeId: String(ytDoc._id), instagramId: String(igDoc._id) }
    ),
    logInstagramActivity(
      "dual_viral_sync",
      `Dual Sync Reel ready: "${igDoc.topic}" (Viral Score: ${igDoc.viralScore}/10).`,
      { instagramId: String(igDoc._id), assetUrl: rendered.videoUrl }
    ),
  ]);

  return {
    success: true,
    package: pkg,
    videoUrl: rendered.videoUrl,
    youtubeContent: ytDoc,
    instagramContent: igDoc,
    publishResults,
  };
}

/**
 * Dedicated Pro 9:16 Viral Reel builder for the Instagram Growth Agent section
 * (Antigravity/Gemini script + Ken Burns multi-scene FFmpeg edit + kinetic captions + music loop).
 */
export async function createAndRenderInstagramProReel({
  topicHint = "",
  publishNow = false,
  createdBy = "agent",
  scheduledFor = null,
} = {}) {
  const igConfig = await InstagramAgentConfig.findOne({ key: "default" }).lean();
  const refUrl = igConfig?.referenceChannelUrl || "https://www.youtube.com/@MrBeast";

  const [refData, recentIg] = await Promise.all([
    fetchReferenceChannelPatterns(refUrl, 8),
    InstagramContent.find().sort({ createdAt: -1 }).limit(12).select("topic quote").lean(),
  ]);

  const recentTopics = recentIg.map((i) => i.topic || i.quote).filter(Boolean);
  const pkg = await generateDualPlatformViralPackage({
    niche: igConfig?.niche || "High-Performance Mindset & Viral Secrets",
    referenceChannel: refData.channelTitle || refUrl,
    referenceVideos: refData.videos || [],
    recentTopics: topicHint ? [] : recentTopics,
    brandVoice: igConfig?.brandVoice,
    targetAudience: igConfig?.targetAudience,
  });

  if (topicHint) {
    pkg.topic = topicHint;
  }

  const chosenSong = await pickSharedLoopedSong();
  const rendered = await renderProViralVerticalVideo({
    scenes: pkg.scenes || [],
    hookBanner: pkg.hookBanner || pkg.hook || "WATCH TILL END",
    overlayQuote: pkg.overlayQuote || pkg.hook || pkg.title,
    audioUrl: chosenSong?.audioUrl || "",
    cloudinaryFolder: "instagram-agent/pro-reels",
    totalDuration: 16,
  });

  const soundscape = chosenSong
    ? `${chosenSong.title}${chosenSong.artist ? ` · ${chosenSong.artist}` : ""}`
    : "Original Viral Audio Bed";

  const igDoc = await InstagramContent.create({
    type: "reel",
    topic: pkg.topic || "Pro Viral Reel",
    quote: pkg.overlayQuote || pkg.hook || "",
    caption: pkg.instagramCaption || pkg.title,
    hashtags: Array.isArray(pkg.hashtags) ? pkg.hashtags : ["#ReelsInstagram", "#ViralReels", "#Mindset"],
    creativeBrief: `Instagram Pro 9:16 Reel (${refUrl}): ${pkg.topic}`,
    aspectRatio: "9:16",
    assetUrl: rendered.videoUrl,
    originalImageUrl: rendered.sourceImageUrl || "",
    assetSource: "ai_video",
    soundscape,
    audioTrack: chosenSong
      ? {
          title: chosenSong.title,
          artist: chosenSong.artist,
          genre: chosenSong.genre || "Viral Beat",
          audioUrl: chosenSong.audioUrl,
          duration: rendered.duration,
        }
      : undefined,
    viralScore: Number(pkg.viralScore || 9.2),
    hook: pkg.hook || "",
    audienceTrigger: pkg.audienceTrigger || "Save & Share Trigger",
    claudeRationale: pkg.whyThisGoesViral || "",
    generatedByProvider: pkg.provider || "antigravity",
    mediaGenerationStatus: "ready",
    status: publishNow || !scheduledFor ? "ready" : "scheduled",
    scheduledFor,
    createdBy: createdBy === "admin" ? "admin" : "agent",
  });

  await logInstagramActivity(
    "pro_reel_created",
    `Created Pro 9:16 Viral Reel "${igDoc.topic}" via ${pkg.provider} (Score: ${igDoc.viralScore}/10).`,
    { instagramId: String(igDoc._id), assetUrl: rendered.videoUrl }
  );

  let publishedDoc = null;
  if (publishNow) {
    publishedDoc = await publishInstagramContent(igDoc);
  }

  return {
    success: true,
    package: pkg,
    content: publishedDoc || igDoc,
    published: Boolean(publishedDoc),
  };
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
  const ytTags = [];
  for (const raw of parts) {
    const cleaned = String(raw || "").trim().replace(/^#+/, "").trim();
    const key = cleaned.toLowerCase();
    if (!cleaned || seen.has(key)) continue;
    seen.add(key);
    ytTags.push(cleaned.slice(0, 40));
    if (ytTags.length >= 15) break;
  }

  const hashtags = ytTags.map((tag) => `#${tag.replace(/[^a-zA-Z0-9_]/g, "")}`).filter((h) => h.length > 1);
  return { ytTags, hashtags };
}

/**
 * Simple Direct Dual Upload & Publish:
 * Admin uploads 1 video (file or URL) + title/caption + tags -> publishes to BOTH YouTube Shorts and Instagram Reels.
 */
export async function uploadAndPublishToBothPlatforms({
  filePath = "",
  videoUrl = "",
  title = "",
  caption = "",
  tags = "",
  privacyStatus = "public",
  format = "short",
  publishTarget = "both",
} = {}) {
  const target = ["both", "youtube", "instagram", "none"].includes(publishTarget)
    ? publishTarget
    : "both";

  let finalVideoUrl = String(videoUrl || "").trim();
  try {
    if (filePath) {
      const uploaded = await cloudinary.uploader.upload(filePath, {
        folder: "dual-uploads/videos",
        resource_type: "video",
        format: "mp4",
      });
      finalVideoUrl = uploaded.secure_url;
    }
  } finally {
    if (filePath && fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
  }

  if (!finalVideoUrl || !/^https?:\/\//i.test(finalVideoUrl)) {
    throw new Error("Please upload a video file or provide a valid http/https video URL.");
  }

  const cleanCaption = String(caption || title || "").trim();
  const cleanTitle = String(title || cleanCaption || "New Short").trim().slice(0, 95);
  const { ytTags, hashtags } = parseTagsAndHashtags(tags);

  const ytDescription = [cleanCaption || cleanTitle, hashtags.join(" ")].filter(Boolean).join("\n\n");
  const normalizedFormat = format === "long" ? "long" : "short";
  const aspectRatio = normalizedFormat === "long" ? "16:9" : "9:16";

  const includeYouTube = target === "both" || target === "youtube" || target === "none";
  const includeInstagram = target === "both" || target === "instagram" || target === "none";

  let ytDoc = null;
  let igDoc = null;

  if (includeYouTube) {
    ytDoc = await YouTubeContent.create({
      format: normalizedFormat,
      topic: cleanTitle,
      title: cleanTitle,
      description: ytDescription,
      tags: ytTags,
      hashtags,
      aspectRatio,
      assetUrl: finalVideoUrl,
      assetSource: "admin",
      privacyStatus: ["public", "unlisted", "private"].includes(privacyStatus) ? privacyStatus : "public",
      mediaGenerationStatus: "ready",
      status: "ready",
      createdBy: "admin",
    });
    await logYouTubeActivity("dual_upload_created", `Queued dual upload "${cleanTitle}" for YouTube.`, {
      youtubeId: String(ytDoc._id),
      assetUrl: finalVideoUrl,
    });
  }

  if (includeInstagram) {
    igDoc = await InstagramContent.create({
      type: "reel",
      topic: cleanTitle,
      caption: cleanCaption || cleanTitle,
      hashtags,
      creativeBrief: `Admin Dual Upload: ${cleanTitle}`,
      aspectRatio,
      assetUrl: finalVideoUrl,
      assetSource: "admin",
      mediaGenerationStatus: "ready",
      status: "ready",
      createdBy: "admin",
    });
    await logInstagramActivity("dual_upload_created", `Queued dual upload "${cleanTitle}" for Instagram Reels.`, {
      instagramId: String(igDoc._id),
      assetUrl: finalVideoUrl,
    });
  }

  const shouldPublishYT = (target === "both" || target === "youtube") && ytDoc;
  const shouldPublishIG = (target === "both" || target === "instagram") && igDoc;

  const [ytRes, igRes] = await Promise.allSettled([
    shouldPublishYT ? publishYouTubeContent(ytDoc) : Promise.resolve(ytDoc),
    shouldPublishIG ? publishInstagramContent(igDoc) : Promise.resolve(igDoc),
  ]);

  const ytOut = ytRes.status === "fulfilled" ? ytRes.value : ytDoc;
  const igOut = igRes.status === "fulfilled" ? igRes.value : igDoc;

  return {
    success:
      target === "none" ||
      (shouldPublishYT ? ytRes.status === "fulfilled" : true) ||
      (shouldPublishIG ? igRes.status === "fulfilled" : true),
    videoUrl: finalVideoUrl,
    title: cleanTitle,
    caption: cleanCaption || cleanTitle,
    tags: ytTags,
    hashtags,
    publishTarget: target,
    youtube: includeYouTube
      ? {
          requested: Boolean(shouldPublishYT),
          published: ytRes.status === "fulfilled" && Boolean(ytOut?.youtubeVideoId),
          id: ytOut?._id ? String(ytOut._id) : "",
          youtubeVideoId: ytOut?.youtubeVideoId || "",
          url: ytOut?.youtubeUrl || "",
          error: ytRes.status === "rejected" ? ytRes.reason?.message || "YouTube publish failed" : "",
        }
      : null,
    instagram: includeInstagram
      ? {
          requested: Boolean(shouldPublishIG),
          published: igRes.status === "fulfilled" && Boolean(igOut?.igMediaId),
          id: igOut?._id ? String(igOut._id) : "",
          igMediaId: igOut?.igMediaId || "",
          permalink: igOut?.permalink || "",
          error: igRes.status === "rejected" ? igRes.reason?.message || "Instagram publish failed" : "",
        }
      : null,
  };
}
