import mongoose from "mongoose";

const youtubeActivitySchema = new mongoose.Schema(
  {
    type: { type: String, required: true },
    message: { type: String, required: true },
    metadata: { type: mongoose.Schema.Types.Mixed, default: {} },
  },
  { timestamps: true }
);

youtubeActivitySchema.index({ createdAt: -1 });

export default mongoose.models.YouTubeActivity ||
  mongoose.model("YouTubeActivity", youtubeActivitySchema);
