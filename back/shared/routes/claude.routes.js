import express from "express";
import auth from "../../modules/auth/authh.js";
import requireAdmin from "../middleware/requireAdmin.js";
import {
  disconnectClaudeKey,
  disconnectGateway,
  getClaudeStatus,
  probeLocalGateways,
  saveAndVerifyClaudeKey,
  saveAndVerifyGateway,
  updateClaudeModel,
  updateRoutingMode,
} from "../services/claudeGrowthBrain.js";

const router = express.Router();
router.use(auth, requireAdmin);

router.get("/status", async (_req, res) => {
  try {
    res.json({ success: true, ...(await getClaudeStatus()) });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

router.post("/connect", async (req, res) => {
  try {
    const { apiKey, model } = req.body || {};
    const status = await saveAndVerifyClaudeKey({ apiKey, model });
    res.json({
      success: true,
      ...status,
      message: "Claude AI subscription key verified and connected across YouTube & Instagram Agents!",
    });
  } catch (err) {
    res.status(400).json({ success: false, error: err.message });
  }
});

router.patch("/model", async (req, res) => {
  try {
    const status = await updateClaudeModel(req.body?.model);
    res.json({ success: true, ...status, message: `Switched active Claude model to ${status.model}.` });
  } catch (err) {
    res.status(400).json({ success: false, error: err.message });
  }
});

router.delete("/disconnect", async (_req, res) => {
  try {
    const status = await disconnectClaudeKey();
    res.json({ success: true, ...status, message: "Stored Claude API key removed." });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// ==================== FREE MULTI-PROVIDER GATEWAYS (OMNIROUTE & FREELLMAPI) ====================

router.post("/gateways/connect", async (req, res) => {
  try {
    const { provider, baseUrl, apiKey, model, enabled } = req.body || {};
    const status = await saveAndVerifyGateway({ provider, baseUrl, apiKey, model, enabled });
    const labelMap = {
      antigravity: "Antigravity / Google AI",
      omniroute: "OmniRoute",
      freellmapi: "FreeLLMAPI",
    };
    res.json({
      success: true,
      ...status,
      message: `${labelMap[provider] || provider} verified and connected across YouTube & Instagram Agents!`,
    });
  } catch (err) {
    res.status(400).json({ success: false, error: err.message });
  }
});

router.post("/gateways/probe", async (req, res) => {
  try {
    const probes = await probeLocalGateways(req.body || {});
    res.json({ success: true, probes });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

router.patch("/routing-mode", async (req, res) => {
  try {
    const status = await updateRoutingMode(req.body?.routingMode);
    res.json({ success: true, ...status, message: `Routing mode set to ${status.routingMode}.` });
  } catch (err) {
    res.status(400).json({ success: false, error: err.message });
  }
});

router.delete("/gateways/:provider", async (req, res) => {
  try {
    const status = await disconnectGateway(req.params.provider);
    res.json({ success: true, ...status, message: `${req.params.provider} gateway disconnected.` });
  } catch (err) {
    res.status(400).json({ success: false, error: err.message });
  }
});

export default router;
