import React, { useEffect, useState } from "react";
import {
  Alert,
  Box,
  Button,
  Chip,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControl,
  IconButton,
  InputLabel,
  MenuItem,
  Select,
  Tab,
  Tabs,
  TextField,
  Typography,
} from "@mui/material";
import CloseIcon from "@mui/icons-material/Close";
import CheckCircleIcon from "@mui/icons-material/CheckCircle";
import RadarIcon from "@mui/icons-material/Radar";
import server from "../environment";

const authHeaders = () => {
  const token = localStorage.getItem("token");
  return {
    "Content-Type": "application/json",
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
};

const field = {
  "& .MuiOutlinedInput-root": {
    borderRadius: "10px",
    fontFamily: "'DM Sans', sans-serif",
    bgcolor: "#fafafa",
    "& fieldset": { borderColor: "#e4e4e7" },
    "&:hover fieldset": { borderColor: "#a1a1aa" },
    "&.Mui-focused fieldset": { borderColor: "#09090b" },
  },
  "& .MuiInputLabel-root": { fontFamily: "'DM Sans', sans-serif", color: "#71717a" },
};

export default function AiBrainConnectDialog({
  open,
  onClose,
  claudeStatus = {},
  onUpdated,
  notify,
}) {
  const [tab, setTab] = useState(0); // 0: Antigravity / Google AI, 1: OmniRoute, 2: FreeLLMAPI, 3: Anthropic Claude, 4: Built-in Free Pool
  const [routingMode, setRoutingMode] = useState(claudeStatus.routingMode || "auto_failover");
  const [busy, setBusy] = useState(false);
  const [probing, setProbing] = useState(false);
  const [probes, setProbes] = useState(null);

  // Antigravity / Google AI Studio states
  const [antigravityKey, setAntigravityKey] = useState("");
  const [antigravityModel, setAntigravityModel] = useState("gemini-3-flash-preview");

  // Anthropic states
  const [claudeKey, setClaudeKey] = useState("");
  const [claudeModel, setClaudeModel] = useState(claudeStatus.model || "claude-sonnet-4-20250514");

  // OmniRoute states
  const [omniUrl, setOmniUrl] = useState("http://localhost:20128/v1");
  const [omniKey, setOmniKey] = useState("");
  const [omniModel, setOmniModel] = useState("auto");

  // FreeLLMAPI states
  const [freeLlmUrl, setFreeLlmUrl] = useState("http://localhost:3001/v1");
  const [freeLlmKey, setFreeLlmKey] = useState("");
  const [freeLlmModel, setFreeLlmModel] = useState("auto:smart");

  useEffect(() => {
    if (!open) return;
    if (claudeStatus.routingMode) setRoutingMode(claudeStatus.routingMode);
    if (claudeStatus.model) setClaudeModel(claudeStatus.model);
    if (claudeStatus.gateways?.antigravity) {
      setAntigravityModel(claudeStatus.gateways.antigravity.model || "gemini-3-flash-preview");
    }
    if (claudeStatus.gateways?.omniroute) {
      setOmniUrl(claudeStatus.gateways.omniroute.baseUrl || "http://localhost:20128/v1");
      setOmniModel(claudeStatus.gateways.omniroute.model || "auto");
    }
    if (claudeStatus.gateways?.freellmapi) {
      setFreeLlmUrl(claudeStatus.gateways.freellmapi.baseUrl || "http://localhost:3001/v1");
      setFreeLlmModel(claudeStatus.gateways.freellmapi.model || "auto:smart");
    }
  }, [open, claudeStatus]);

  const handleProbe = async () => {
    setProbing(true);
    try {
      const res = await fetch(`${server}/api/admin/claude/gateways/probe`, {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({ omnirouteBaseUrl: omniUrl, freellmapiBaseUrl: freeLlmUrl }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setProbes(data.probes);
        const omniUp = data.probes?.omniroute?.reachable;
        const freeUp = data.probes?.freellmapi?.reachable;
        notify?.(
          `Probe complete: OmniRoute ${omniUp ? "ONLINE" : "offline"} · FreeLLMAPI ${freeUp ? "ONLINE" : "offline"}`,
          omniUp || freeUp ? "success" : "info"
        );
      }
    } catch (err) {
      notify?.(err.message, "error");
    } finally {
      setProbing(false);
    }
  };

  const handleRoutingModeChange = async (nextMode) => {
    setRoutingMode(nextMode);
    try {
      const res = await fetch(`${server}/api/admin/claude/routing-mode`, {
        method: "PATCH",
        headers: authHeaders(),
        body: JSON.stringify({ routingMode: nextMode }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || "Failed to update routing mode.");
      notify?.(data.message || "Routing priority updated.", "success");
      await onUpdated?.();
    } catch (err) {
      notify?.(err.message, "error");
    }
  };

  const handleConnectGateway = async (provider) => {
    const isAg = provider === "antigravity";
    const isOmni = provider === "omniroute";
    setBusy(true);
    try {
      const res = await fetch(`${server}/api/admin/claude/gateways/connect`, {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({
          provider,
          baseUrl: isAg ? undefined : isOmni ? omniUrl : freeLlmUrl,
          apiKey: isAg ? antigravityKey : isOmni ? omniKey : freeLlmKey,
          model: isAg ? antigravityModel : isOmni ? omniModel : freeLlmModel,
          enabled: true,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || "Gateway connection failed.");
      if (isAg) setAntigravityKey("");
      else if (isOmni) setOmniKey("");
      else setFreeLlmKey("");
      notify?.(data.message || "Gateway verified & connected!", "success");
      await onUpdated?.();
    } catch (err) {
      notify?.(err.message, "error");
    } finally {
      setBusy(false);
    }
  };

  const handleDisconnectGateway = async (provider) => {
    setBusy(true);
    try {
      const res = await fetch(`${server}/api/admin/claude/gateways/${provider}`, {
        method: "DELETE",
        headers: authHeaders(),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || "Failed to disconnect gateway.");
      notify?.(`${provider} disconnected.`, "info");
      await onUpdated?.();
    } catch (err) {
      notify?.(err.message, "error");
    } finally {
      setBusy(false);
    }
  };

  const handleConnectAnthropic = async () => {
    if (!claudeKey.trim()) return notify?.("Paste your Anthropic API key (sk-ant-...).", "warning");
    setBusy(true);
    try {
      const res = await fetch(`${server}/api/admin/claude/connect`, {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({ apiKey: claudeKey.trim(), model: claudeModel }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || "Verification failed.");
      setClaudeKey("");
      notify?.(data.message || "Anthropic Claude key verified!", "success");
      await onUpdated?.();
    } catch (err) {
      notify?.(err.message, "error");
    } finally {
      setBusy(false);
    }
  };

  const handleDisconnectAnthropic = async () => {
    setBusy(true);
    try {
      const res = await fetch(`${server}/api/admin/claude/disconnect`, {
        method: "DELETE",
        headers: authHeaders(),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || "Disconnect failed.");
      notify?.("Removed stored Anthropic key.", "info");
      await onUpdated?.();
    } catch (err) {
      notify?.(err.message, "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onClose={onClose} maxWidth="md" fullWidth>
      <DialogTitle sx={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontWeight: 800 }}>
        <Box sx={{ display: "flex", alignItems: "center", gap: 1.2, flexWrap: "wrap" }}>
          <span>AI Growth Brain & Free Multi-Provider Gateways</span>
          <Chip
            size="small"
            icon={<CheckCircleIcon />}
            label={claudeStatus.activeBrainLabel || (claudeStatus.connected ? "Connected" : "Setup")}
            sx={{
              fontWeight: 700,
              bgcolor: claudeStatus.connected ? "#dcfce7" : "#fef3c7",
              color: claudeStatus.connected ? "#166534" : "#92400e",
            }}
          />
        </Box>
        <IconButton onClick={onClose}><CloseIcon /></IconButton>
      </DialogTitle>

      <DialogContent dividers>
        <Alert severity="info" sx={{ mb: 2.5, borderRadius: "10px" }}>
          <strong>Unified AI Brain (YouTube + Instagram):</strong> Connect your <strong>Antigravity / Google AI API key</strong> (<code>AIza...</code> — powers both Google&apos;s Antigravity Interactions Agent and Gemini 3 Flash), <strong>OmniRoute</strong>, <strong>FreeLLMAPI</strong>, or <strong>Anthropic Claude</strong>.
        </Alert>

        <Box sx={{ display: "flex", flexWrap: "wrap", gap: 1.5, alignItems: "center", mb: 2 }}>
          <FormControl sx={{ ...field, flex: 1, minWidth: "260px" }} size="small">
            <InputLabel>Failover Routing Priority</InputLabel>
            <Select
              label="Failover Routing Priority"
              value={routingMode}
              onChange={(e) => handleRoutingModeChange(e.target.value)}
            >
              {(claudeStatus.routingModes || [
                { id: "auto_failover", label: "Auto Failover (Antigravity -> Anthropic -> Gateways -> Free Pool)" },
                { id: "antigravity_first", label: "Antigravity API Key First -> Gateways -> Anthropic -> Free Pool" },
                { id: "omniroute_first", label: "OmniRoute First -> Antigravity -> FreeLLMAPI -> Anthropic" },
                { id: "freellmapi_first", label: "FreeLLMAPI First -> Antigravity -> OmniRoute -> Anthropic" },
                { id: "anthropic_first", label: "Anthropic Direct First -> Antigravity -> Gateways -> Free Pool" },
              ]).map((m) => (
                <MenuItem key={m.id} value={m.id}>{m.label}</MenuItem>
              ))}
            </Select>
          </FormControl>

          <Button
            variant="outlined"
            startIcon={probing ? <CircularProgress size={16} /> : <RadarIcon />}
            disabled={probing}
            onClick={handleProbe}
            sx={{ borderRadius: "10px", textTransform: "none", fontWeight: 700, borderColor: "#09090b", color: "#09090b" }}
          >
            {probing ? "Detecting..." : "Detect Local Gateways"}
          </Button>
        </Box>

        <Tabs
          value={tab}
          onChange={(_e, val) => setTab(val)}
          variant="scrollable"
          scrollButtons="auto"
          sx={{ borderBottom: "1px solid #e4e4e7", mb: 2.5 }}
        >
          <Tab label={`Antigravity / Google AI ${claudeStatus.antigravityConnected ? "✓" : ""}`} sx={{ fontWeight: 700, textTransform: "none" }} />
          <Tab label={`OmniRoute ${claudeStatus.gateways?.omniroute?.enabled ? "✓" : ""}`} sx={{ fontWeight: 700, textTransform: "none" }} />
          <Tab label={`FreeLLMAPI ${claudeStatus.gateways?.freellmapi?.enabled ? "✓" : ""}`} sx={{ fontWeight: 700, textTransform: "none" }} />
          <Tab label={`Anthropic Claude ${claudeStatus.anthropicConnected ? "✓" : ""}`} sx={{ fontWeight: 700, textTransform: "none" }} />
          <Tab label={`Free Env Pool ${claudeStatus.freePoolReady ? "✓" : ""}`} sx={{ fontWeight: 700, textTransform: "none" }} />
        </Tabs>

        {/* TAB 0: ANTIGRAVITY / GOOGLE AI API KEY */}
        {tab === 0 && (
          <Box sx={{ display: "flex", flexDirection: "column", gap: 2 }}>
            <Alert severity={claudeStatus.antigravityConnected ? "success" : "info"}>
              Google Antigravity&apos;s programmatic cloud API (<code>v1beta/interactions</code> + Gemini 3/2.5) uses a <strong>Google AI / Gemini API Key</strong> (<code>AIza...</code>).
              {claudeStatus.antigravityConnected && (
                <> Active via <strong>{claudeStatus.gateways?.antigravity?.source}</strong> ({claudeStatus.gateways?.antigravity?.keyHint}).</>
              )}
            </Alert>
            <FormControl fullWidth sx={field}>
              <InputLabel>Antigravity / Gemini Target</InputLabel>
              <Select
                label="Antigravity / Gemini Target"
                value={antigravityModel}
                onChange={(e) => setAntigravityModel(e.target.value)}
              >
                {(claudeStatus.antigravityTargets?.length
                  ? claudeStatus.antigravityTargets
                  : [
                      { id: "gemini-3-flash-preview", label: "Antigravity / Gemini 3 Flash Preview (Fast + JSON, Recommended)" },
                      { id: "antigravity-preview-09-2026", label: "Antigravity Cloud Agent (v1beta/interactions remote)" },
                      { id: "gemini-2.5-pro", label: "Gemini 2.5 Pro (Deep Viral Strategy)" },
                      { id: "gemini-3.5-flash-lite", label: "Gemini 3.5 Flash Lite (High Volume)" },
                    ]
                ).map((t) => (
                  <MenuItem key={t.id} value={t.id}>{t.label}</MenuItem>
                ))}
              </Select>
            </FormControl>
            <TextField
              label="Antigravity / Google AI API Key (AIza... — leave blank to verify using .env key)"
              type="password"
              placeholder="AIzaSy..."
              value={antigravityKey}
              onChange={(e) => setAntigravityKey(e.target.value)}
              sx={field}
              fullWidth
            />
            <Box sx={{ display: "flex", gap: 1.5, justifyContent: "flex-end" }}>
              {claudeStatus.gateways?.antigravity?.source === "admin_config" && (
                <Button color="error" disabled={busy} onClick={() => handleDisconnectGateway("antigravity")}>
                  Remove Stored Key
                </Button>
              )}
              <Button variant="contained" disabled={busy} onClick={() => handleConnectGateway("antigravity")} sx={{ bgcolor: "#09090b", fontWeight: 700, textTransform: "none" }}>
                {busy ? "Verifying With Google..." : "Verify & Connect Antigravity"}
              </Button>
            </Box>
          </Box>
        )}

        {/* TAB 1: OMNIROUTE */}
        {tab === 1 && (
          <Box sx={{ display: "flex", flexDirection: "column", gap: 2 }}>
            <Typography sx={{ fontSize: "0.85rem", color: "#52525b" }}>
              Run OmniRoute locally (requires Node.js 22+: <code>npx omniroute</code> on port <code>20128</code>), add your free providers inside the OmniRoute dashboard, and verify it below.
            </Typography>
            {probes?.omniroute && (
              <Alert severity={probes.omniroute.reachable ? "success" : "warning"}>
                Local Probe ({probes.omniroute.baseUrl}):{" "}
                {probes.omniroute.reachable
                  ? `REACHABLE (HTTP ${probes.omniroute.status}, ${probes.omniroute.models?.length || 0} models)`
                  : probes.omniroute.error || "Not reachable — start OmniRoute first."}
              </Alert>
            )}
            <TextField label="OmniRoute Base URL" value={omniUrl} onChange={(e) => setOmniUrl(e.target.value)} sx={field} fullWidth />
            <TextField label="OmniRoute API Key (optional if local auth is disabled)" type="password" value={omniKey} onChange={(e) => setOmniKey(e.target.value)} sx={field} fullWidth />
            <TextField
              label="OmniRoute Model / Combo Alias"
              helperText="Examples: auto, free/best, or any model ID shown in OmniRoute dashboard"
              value={omniModel}
              onChange={(e) => setOmniModel(e.target.value)}
              sx={field}
              fullWidth
            />
            <Box sx={{ display: "flex", gap: 1.5, justifyContent: "flex-end" }}>
              {claudeStatus.gateways?.omniroute?.enabled && (
                <Button color="error" disabled={busy} onClick={() => handleDisconnectGateway("omniroute")}>
                  Disconnect OmniRoute
                </Button>
              )}
              <Button variant="contained" disabled={busy} onClick={() => handleConnectGateway("omniroute")} sx={{ bgcolor: "#09090b", fontWeight: 700, textTransform: "none" }}>
                {busy ? "Verifying..." : "Verify & Connect OmniRoute"}
              </Button>
            </Box>
          </Box>
        )}

        {/* TAB 2: FREELLMAPI */}
        {tab === 2 && (
          <Box sx={{ display: "flex", flexDirection: "column", gap: 2 }}>
            <Typography sx={{ fontSize: "0.85rem", color: "#52525b" }}>
              Run <code>tashfeenahmed/freellmapi</code> locally on port <code>3001</code>, add your free-tier keys inside FreeLLMAPI, generate your unified API key, and verify it below. Works with smart strategies like <code>auto:smart</code>.
            </Typography>
            {probes?.freellmapi && (
              <Alert severity={probes.freellmapi.reachable ? "success" : "warning"}>
                Local Probe ({probes.freellmapi.baseUrl}):{" "}
                {probes.freellmapi.reachable
                  ? `REACHABLE (HTTP ${probes.freellmapi.status}, ${probes.freellmapi.models?.length || 0} models)`
                  : probes.freellmapi.error || "Not reachable — start FreeLLMAPI server first."}
              </Alert>
            )}
            <TextField label="FreeLLMAPI Base URL" value={freeLlmUrl} onChange={(e) => setFreeLlmUrl(e.target.value)} sx={field} fullWidth />
            <TextField label="Unified FreeLLMAPI Key (freellmapi-...)" type="password" value={freeLlmKey} onChange={(e) => setFreeLlmKey(e.target.value)} sx={field} fullWidth />
            <FormControl fullWidth sx={field}>
              <InputLabel>Routing Strategy / Model</InputLabel>
              <Select label="Routing Strategy / Model" value={freeLlmModel} onChange={(e) => setFreeLlmModel(e.target.value)}>
                <MenuItem value="auto:smart">auto:smart (Best Quality Free Model)</MenuItem>
                <MenuItem value="auto:fast">auto:fast (Lowest Latency)</MenuItem>
                <MenuItem value="auto:reliable">auto:reliable (Highest Uptime Failover)</MenuItem>
                <MenuItem value="auto:balanced">auto:balanced</MenuItem>
                <MenuItem value="auto">auto</MenuItem>
              </Select>
            </FormControl>
            <Box sx={{ display: "flex", gap: 1.5, justifyContent: "flex-end" }}>
              {claudeStatus.gateways?.freellmapi?.enabled && (
                <Button color="error" disabled={busy} onClick={() => handleDisconnectGateway("freellmapi")}>
                  Disconnect FreeLLMAPI
                </Button>
              )}
              <Button variant="contained" disabled={busy} onClick={() => handleConnectGateway("freellmapi")} sx={{ bgcolor: "#09090b", fontWeight: 700, textTransform: "none" }}>
                {busy ? "Verifying..." : "Verify & Connect FreeLLMAPI"}
              </Button>
            </Box>
          </Box>
        )}

        {/* TAB 3: ANTHROPIC DIRECT */}
        {tab === 3 && (
          <Box sx={{ display: "flex", flexDirection: "column", gap: 2 }}>
            <Typography sx={{ fontSize: "0.85rem", color: "#52525b" }}>
              Optional: when you later purchase a paid Anthropic API key (<code>sk-ant-...</code>), paste it here to enable native Claude Sonnet 4 / Opus 4. Stored AES-256-GCM encrypted.
            </Typography>
            <FormControl fullWidth sx={field}>
              <InputLabel>Claude Model</InputLabel>
              <Select label="Claude Model" value={claudeModel} onChange={(e) => setClaudeModel(e.target.value)}>
                {(claudeStatus.availableModels?.length
                  ? claudeStatus.availableModels
                  : [
                      { id: "claude-sonnet-4-20250514", label: "Claude Sonnet 4 (Recommended)" },
                      { id: "claude-opus-4-20250514", label: "Claude Opus 4" },
                      { id: "claude-3-5-haiku-20241022", label: "Claude 3.5 Haiku" },
                    ]
                ).map((m) => (
                  <MenuItem key={m.id} value={m.id}>{m.label}</MenuItem>
                ))}
              </Select>
            </FormControl>
            <TextField
              label="Anthropic API Key (sk-ant-...)"
              type="password"
              value={claudeKey}
              onChange={(e) => setClaudeKey(e.target.value)}
              sx={field}
              fullWidth
            />
            {claudeStatus.anthropicConnected && (
              <Alert severity="success">
                Anthropic connected ({claudeStatus.keyHint || "Active"}).
              </Alert>
            )}
            <Box sx={{ display: "flex", gap: 1.5, justifyContent: "flex-end" }}>
              {claudeStatus.source === "admin_config" && (
                <Button color="error" disabled={busy} onClick={handleDisconnectAnthropic}>
                  Remove Saved Key
                </Button>
              )}
              <Button variant="contained" disabled={busy} onClick={handleConnectAnthropic} sx={{ bgcolor: "#09090b", fontWeight: 700, textTransform: "none" }}>
                {busy ? "Verifying..." : "Verify & Connect Anthropic"}
              </Button>
            </Box>
          </Box>
        )}

        {/* TAB 4: BUILT-IN FREE ENV POOL */}
        {tab === 4 && (
          <Box sx={{ display: "flex", flexDirection: "column", gap: 1.5 }}>
            <Alert severity={claudeStatus.freePoolReady ? "success" : "warning"}>
              {claudeStatus.freePoolReady
                ? `Built-in Free Failover Pool is ACTIVE right now using: ${(claudeStatus.freePoolProviders || []).join(", ").toUpperCase()}`
                : "No free developer keys detected in back/.env yet."}
            </Alert>
            <Typography sx={{ fontSize: "0.85rem", color: "#52525b" }}>
              Even without launching OmniRoute or FreeLLMAPI locally, your backend automatically rotates across active keys in <code>back/.env</code> (Google Gemini 2.5/3 Flash, Groq GPT-OSS 120B / Qwen 3.8, and OpenRouter <code>:free</code> models) so your YouTube & Instagram Agents work right now at zero subscription cost.
            </Typography>
          </Box>
        )}
      </DialogContent>

      <DialogActions sx={{ p: 2 }}>
        <Button onClick={onClose}>Done</Button>
      </DialogActions>
    </Dialog>
  );
}
