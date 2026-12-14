import mongoose from "mongoose";

const audioTrackSchema = new mongoose.Schema({
  title: { type: String, default: "" },
  artist: { type: String, default: "Royalty Free" },
  audioUrl: { type: String, default: "" },
  genre: { type: String, default: "Nature Soundscape" },
  duration: { type: Number, default: 30 },
}, { _id: false });

const instagramContentSchema = new mongoose.Schema({
  type: { type: String, enum: ["post", "reel", "story"], default: "reel" },
  status: { type: String, enum: ["draft", "ready", "scheduled", "publishing", "published", "failed"], default: "ready" },
  uploadType: { type: String, enum: ["single", "merged_story", "story", "reel", "post"], default: "single" },
  clipCount: { type: Number, default: 1 },
  queuePosition: { type: Number, default: null, index: true },
  topic: { type: String, default: "", trim: true },
  speaker: { type: String, default: "" },
  quote: { type: String, default: "" },
  quoteFingerprint: { type: String, default: "", index: true },
  themeCategory: { type: String, default: "Reel" },
  caption: { type: String, default: "" },
  hashtags: { type: [String], default: [] },
  creativeBrief: { type: String, default: "" },
  aspectRatio: { type: String, enum: ["16:9", "9:16", "1:1"], default: "9:16" },
  assetUrl: { type: String, default: "" },
  originalImageUrl: { type: String, default: "" },
  assetSource: {
    type: String,
    enum: ["", "admin", "ai_reel", "ai_post", "ai_video"],
    default: "admin",
  },
  soundscape: { type: String, default: "" },
  audioUrl: { type: String, default: "" },
  audioDuration: { type: Number, default: 0 },
  audioTrack: { type: audioTrackSchema, default: () => ({}) },
  trendingAudioSuggestion: { type: String, default: "" },
  mediaGenerationStatus: { type: String, enum: ["not_requested", "generating", "ready", "failed"], default: "ready" },
  mediaGenerationError: { type: String, default: "" },
  scheduledFor: { type: Date, default: null },
  publishedAt: { type: Date, default: null },
  instagramMediaId: { type: String, default: "" },
  likesCount: { type: Number, default: 0 },
  commentsCount: { type: Number, default: 0 },
  viewsCount: { type: Number, default: 0 },
  savesCount: { type: Number, default: 0 },
  viralScore: { type: Number, default: 0 },
  hook: { type: String, default: "" },
  audienceTrigger: { type: String, default: "" },
  claudeRationale: { type: String, default: "" },
  generatedByProvider: { type: String, default: "" },
  error: { type: String, default: "" },
  publishAttempts: { type: Number, default: 0 },
  createdBy: { type: String, enum: ["agent", "admin"], default: "admin" },
}, { timestamps: true });

instagramContentSchema.index({ status: 1, scheduledFor: 1 });
export default mongoose.models.InstagramContent || mongoose.model("InstagramContent", instagramContentSchema);
