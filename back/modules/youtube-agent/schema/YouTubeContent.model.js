import mongoose from "mongoose";

const youtubeContentSchema = new mongoose.Schema(
  {
    format: {
      type: String,
      enum: ["short", "long"],
      default: "short",
    },
    status: {
      type: String,
      enum: [
        "idea",
        "scripted",
        "rendering",
        "ready",
        "scheduled",
        "publishing",
        "published",
        "failed",
      ],
      default: "scripted",
    },
    niche: { type: String, default: "", trim: true },
    topic: { type: String, required: true, trim: true },
    title: { type: String, required: true, trim: true },
    alternateTitles: { type: [String], default: [] },
    hook: { type: String, default: "" },
    overlayQuote: { type: String, default: "" },
    script: { type: String, default: "" },
    storyboard: { type: [mongoose.Schema.Types.Mixed], default: [] },
    thumbnailConcept: { type: String, default: "" },
    thumbnailText: { type: String, default: "" },
    description: { type: String, default: "" },
    tags: { type: [String], default: [] },
    hashtags: { type: [String], default: [] },
    pinnedComment: { type: String, default: "" },

    viralScore: { type: Number, default: 0 },
    audienceTrigger: { type: String, default: "" },
    claudeRationale: { type: String, default: "" },
    generatedByProvider: { type: String, default: "claude" },

    aspectRatio: {
      type: String,
      enum: ["9:16", "16:9"],
      default: "9:16",
    },
    assetUrl: { type: String, default: "" },
    sourceImageUrl: { type: String, default: "" },
    thumbnailUrl: { type: String, default: "" },
    audioTrack: {
      title: { type: String, default: "" },
      artist: { type: String, default: "" },
      audioUrl: { type: String, default: "" },
    },

    privacyStatus: {
      type: String,
      enum: ["public", "unlisted", "private"],
      default: "public",
    },
    uploadType: {
      type: String,
      enum: ["single", "merged_story", "story", "short", "long"],
      default: "single",
    },
    clipCount: { type: Number, default: 1 },
    queuePosition: { type: Number, default: null, index: true },
    youtubeVideoId: { type: String, default: "" },
    youtubeUrl: { type: String, default: "" },

    scheduledFor: { type: Date, default: null },
    publishedAt: { type: Date, default: null },
    publishAttempts: { type: Number, default: 0 },
    error: { type: String, default: "" },

    metrics: {
      views: { type: Number, default: 0 },
      likes: { type: Number, default: 0 },
      comments: { type: Number, default: 0 },
      lastSyncedAt: { type: Date, default: null },
    },

    createdBy: {
      type: String,
      enum: ["claude_agent", "admin"],
      default: "claude_agent",
    },
  },
  { timestamps: true }
);

youtubeContentSchema.index({ status: 1, scheduledFor: 1 });
youtubeContentSchema.index({ createdAt: -1 });

export default mongoose.models.YouTubeContent ||
  mongoose.model("YouTubeContent", youtubeContentSchema);
