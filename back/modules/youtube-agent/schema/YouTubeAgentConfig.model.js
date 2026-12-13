import mongoose from "mongoose";

const youtubeSongItemSchema = new mongoose.Schema(
  {
    title: { type: String, required: true, trim: true },
    artist: { type: String, default: "Creator Audio", trim: true },
    genre: { type: String, default: "Viral Beat" },
    audioUrl: { type: String, default: "" },
    active: { type: Boolean, default: true },
  },
  { _id: true, timestamps: true }
);

const youtubeAgentConfigSchema = new mongoose.Schema(
  {
    key: { type: String, default: "default", unique: true },
    running: { type: Boolean, default: false },
    claudeEnabled: { type: Boolean, default: true },
    claudeModel: { type: String, default: "claude-sonnet-4-20250514" },

    // Niche & creative strategy (user selects or edits anytime)
    niche: { type: String, trim: true, default: "" },
    subNiches: { type: [String], default: [] },
    targetAudience: { type: String, trim: true, default: "" },
    channelVoice: {
      type: String,
      trim: true,
      default: "High-retention storytelling, crisp hooks, clear value, zero fluff",
    },
    contentFormat: {
      type: String,
      enum: ["short", "long", "both"],
      default: "both",
    },
    postsPerDay: { type: Number, min: 1, max: 3, default: 1 },
    dailyPostTime: { type: String, default: "18:00" },
    defaultPrivacyStatus: {
      type: String,
      enum: ["public", "unlisted", "private"],
      default: "public",
    },
    autoOptimizeFromAnalytics: { type: Boolean, default: true },
    autoReplyComments: { type: Boolean, default: false },

    // Reusable background audio tracks for autonomous Shorts synthesis
    listedSongs: { type: [youtubeSongItemSchema], default: () => [] },

    // Cached channel stats
    channelProfile: {
      channelId: { type: String, default: "" },
      title: { type: String, default: "" },
      handle: { type: String, default: "" },
      thumbnailUrl: { type: String, default: "" },
      subscriberCount: { type: Number, default: 0 },
      viewCount: { type: Number, default: 0 },
      videoCount: { type: Number, default: 0 },
      lastSyncedAt: { type: Date, default: null },
    },

    // OAuth tokens (never returned directly in API JSON)
    oauthTokens: {
      accessToken: { type: String, default: "" },
      refreshToken: { type: String, default: "" },
      expiryDate: { type: Number, default: 0 },
      scope: { type: String, default: "" },
      connectedAt: { type: Date, default: null },
    },

    // Claude's living audience & reach intelligence playbook
    claudePlaybook: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },

    // Dual-Platform Viral Sync (12:00 PM IST simultaneous YouTube Shorts + Instagram Reels)
    dualSyncEnabled: { type: Boolean, default: false },
    referenceChannelUrl: { type: String, trim: true, default: "https://www.youtube.com/@MrBeast" },
    dualSyncPostTime: { type: String, default: "12:00" },
    dualSyncDay: { type: String, default: "" },
    dualSyncLeaseToken: { type: String, default: "" },
    dualSyncLeaseUntil: { type: Date, default: null },
    referencePatternBrief: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },

    lastStartedAt: { type: Date, default: null },
    lastStoppedAt: { type: Date, default: null },
    lastError: { type: String, default: "" },
    dailyGenerationDay: { type: String, default: "" },
    dailyGenerationLeaseToken: { type: String, default: "" },
    dailyGenerationLeaseUntil: { type: Date, default: null },
  },
  { timestamps: true }
);

export default mongoose.models.YouTubeAgentConfig ||
  mongoose.model("YouTubeAgentConfig", youtubeAgentConfigSchema);
