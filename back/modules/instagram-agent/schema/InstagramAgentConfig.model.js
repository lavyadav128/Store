import mongoose from "mongoose";

const songItemSchema = new mongoose.Schema({
  title: { type: String, required: true, trim: true },
  artist: { type: String, default: "Trending Artist", trim: true },
  genre: { type: String, default: "Motivational / Hype" },
  audioUrl: { type: String, default: "" },
  active: { type: Boolean, default: true },
}, { _id: true, timestamps: true });

export const DEFAULT_SONGS = [];

const instagramAgentConfigSchema = new mongoose.Schema({
  key: { type: String, default: "default", unique: true },
  niche: { type: String, trim: true, default: "High-Retention Viral Shorts & Reels" },
  searchTopic: { type: String, trim: true, default: "" },
  agentPersona: { type: String, default: "ai_viral_pro" },
  targetAudience: { type: String, trim: true, default: "Creators, entrepreneurs, and high-growth social audiences" },
  brandVoice: { type: String, trim: true, default: "Bold, punchy, high-retention, and value-first" },
  contentMode: { type: String, enum: ["post", "reel", "both"], default: "reel" },
  postsPerDay: { type: Number, min: 1, max: 3, default: 1 },
  dailyPostTime: { type: String, default: "12:00" },
  running: { type: Boolean, default: false },
  autoReplyComments: { type: Boolean, default: true },
  autoReplyMessages: { type: Boolean, default: true },
  topAudienceCategory: { type: String, default: "⚡ Pro Viral Reels" },
  categoryPerformance: { type: mongoose.Schema.Types.Mixed, default: () => ({}) },
  listedSongs: { type: [songItemSchema], default: () => [] },
  claudeEnabled: { type: Boolean, default: false },
  claudeModel: { type: String, default: "claude-sonnet-4-20250514" },
  proViralMode: { type: Boolean, default: true },
  referenceChannelUrl: { type: String, trim: true, default: "https://www.youtube.com/@MrBeast" },
  contentPillars: { type: [String], default: () => [] },
  claudePlaybook: { type: mongoose.Schema.Types.Mixed, default: null },
  lastOptimizedAt: { type: Date, default: null },
  lastStartedAt: { type: Date, default: null },
  lastStoppedAt: { type: Date, default: null },
  lastError: { type: String, default: "" },
  dailyGenerationDay: { type: String, default: "" },
  dailyGenerationAttempts: { type: Number, default: 0 },
  dailyGenerationRetryAt: { type: Date, default: null },
  dailyGenerationLeaseToken: { type: String, default: "" },
  dailyGenerationLeaseUntil: { type: Date, default: null },
  metaAccessToken: { type: String, default: "" },
  metaTokenType: { type: String, default: "" },
  metaTokenExpiresAt: { type: Date, default: null },
  metaTokenUpdatedAt: { type: Date, default: null },
}, { timestamps: true });

export default mongoose.models.InstagramAgentConfig || mongoose.model("InstagramAgentConfig", instagramAgentConfigSchema);
