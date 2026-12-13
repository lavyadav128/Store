import mongoose from "mongoose";

const gatewaySchema = new mongoose.Schema(
  {
    enabled: { type: Boolean, default: false },
    baseUrl: { type: String, default: "" },
    encryptedApiKey: { type: String, default: "" },
    keyHint: { type: String, default: "" },
    model: { type: String, default: "" },
    lastVerifiedAt: { type: Date, default: null },
    lastError: { type: String, default: "" },
  },
  { _id: false }
);

const claudeBrainConfigSchema = new mongoose.Schema(
  {
    key: { type: String, default: "default", unique: true },
    encryptedApiKey: { type: String, default: "" },
    keyHint: { type: String, default: "" },
    defaultModel: { type: String, default: "claude-sonnet-4-20250514" },
    routingMode: {
      type: String,
      enum: ["auto_failover", "antigravity_first", "omniroute_first", "freellmapi_first", "anthropic_first"],
      default: "auto_failover",
    },
    gateways: {
      antigravity: {
        type: gatewaySchema,
        default: () => ({
          enabled: false,
          baseUrl: "https://generativelanguage.googleapis.com/v1beta",
          model: "gemini-3-flash-preview",
        }),
      },
      omniroute: {
        type: gatewaySchema,
        default: () => ({ enabled: false, baseUrl: "http://localhost:20128/v1", model: "auto" }),
      },
      freellmapi: {
        type: gatewaySchema,
        default: () => ({ enabled: false, baseUrl: "http://localhost:3001/v1", model: "auto:smart" }),
      },
    },
    lastVerifiedAt: { type: Date, default: null },
    lastError: { type: String, default: "" },
  },
  { timestamps: true }
);

export default mongoose.models.ClaudeBrainConfig ||
  mongoose.model("ClaudeBrainConfig", claudeBrainConfigSchema);
