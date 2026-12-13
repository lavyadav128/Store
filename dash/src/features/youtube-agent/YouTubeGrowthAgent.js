import React, { useCallback, useEffect, useState } from "react";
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
  FormControlLabel,
  IconButton,
  InputLabel,
  MenuItem,
  Paper,
  Select,
  Snackbar,
  Switch,
  TextField,
  Typography,
} from "@mui/material";
import PlayArrowIcon from "@mui/icons-material/PlayArrow";
import PauseIcon from "@mui/icons-material/Pause";
import AutoAwesomeIcon from "@mui/icons-material/AutoAwesome";
import RefreshIcon from "@mui/icons-material/Refresh";
import DeleteOutlineIcon from "@mui/icons-material/DeleteOutline";
import VpnKeyIcon from "@mui/icons-material/VpnKey";
import TrendingUpIcon from "@mui/icons-material/TrendingUp";
import SmartDisplayIcon from "@mui/icons-material/SmartDisplay";
import CloudUploadIcon from "@mui/icons-material/CloudUpload";
import MusicNoteIcon from "@mui/icons-material/MusicNote";
import MovieCreationIcon from "@mui/icons-material/MovieCreation";
import InsightsIcon from "@mui/icons-material/Insights";
import EditIcon from "@mui/icons-material/Edit";
import LinkIcon from "@mui/icons-material/Link";
import LinkOffIcon from "@mui/icons-material/LinkOff";
import PublishIcon from "@mui/icons-material/Publish";
import SyncIcon from "@mui/icons-material/Sync";
import AiBrainConnectDialog from "../../shared/components/AiBrainConnectDialog";
import DualUploadPublishCard from "../../shared/components/DualUploadPublishCard";
import WeeklyAiClipperCard from "../../shared/components/WeeklyAiClipperCard";
import server from "../../shared/environment";

const authHeaders = () => {
  const token = localStorage.getItem("token");
  return {
    "Content-Type": "application/json",
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
};

const authUploadHeaders = () => {
  const token = localStorage.getItem("token");
  return token ? { Authorization: `Bearer ${token}` } : {};
};

async function safeJson(res) {
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(
      res.status === 404
        ? "Backend route returned 404 (not loaded). Please ensure back/index.js is restarted with the latest code."
        : `Server returned non-JSON response (HTTP ${res.status}). Check that back/index.js is running.`
    );
  }
}

const whiteCard = {
  borderRadius: "16px",
  border: "1px solid #e4e4e7",
  boxShadow: "0 1px 4px rgba(0,0,0,0.03)",
  p: { xs: 2, sm: 3.5 },
  bgcolor: "#ffffff",
  color: "#09090b",
  boxSizing: "border-box",
  overflow: "hidden",
  maxWidth: "100%",
};

const titleStyle = {
  fontFamily: "'DM Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
  fontWeight: 800,
  color: "#09090b",
  letterSpacing: "-0.5px",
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

const NICHE_PRESETS = [
  "AI, Tech & Future Wealth",
  "Self-Improvement & Peak Discipline",
  "Finance & Business Breakdowns",
  "Cricket & Sports Mindsets",
  "Mystery & Untold History Stories",
  "Productivity & Creator Systems",
];

export default function YouTubeGrowthAgent() {
  const [activeTab, setActiveTab] = useState("reach_intelligence"); // "reach_intelligence" | "studio" | "queue" | "audio_logs"
  const [loading, setLoading] = useState(true);
  const [snack, setSnack] = useState({ open: false, text: "", severity: "success" });
  const notify = (text, severity = "success") => setSnack({ open: true, text, severity });

  const [config, setConfig] = useState({
    running: false,
    claudeEnabled: true,
    claudeModel: "claude-sonnet-4-20250514",
    niche: "",
    subNiches: [],
    targetAudience: "",
    channelVoice: "High-retention storytelling, crisp hooks, clear value, zero fluff",
    contentFormat: "both",
    postsPerDay: 1,
    dailyPostTime: "18:00",
    defaultPrivacyStatus: "public",
    autoOptimizeFromAnalytics: true,
    autoReplyComments: false,
    listedSongs: [],
    channelProfile: {},
    claudePlaybook: null,
    youtubeConnected: false,
    oauthConfigured: false,
    apiKeyConfigured: false,
    dualSyncEnabled: false,
    referenceChannelUrl: "https://www.youtube.com/@MrBeast",
    dualSyncPostTime: "12:00",
    referencePatternBrief: null,
  });
  const [instagramConfigured, setInstagramConfigured] = useState(false);
  const [claudeStatus, setClaudeStatus] = useState({
    connected: false,
    source: "none",
    keyHint: "",
    model: "claude-sonnet-4-20250514",
    availableModels: [],
    lastError: "",
  });
  const [contentList, setContentList] = useState([]);
  const [activities, setActivities] = useState([]);

  // AI Brain modal, YouTube OAuth guide, and Channel Bio states
  const [claudeModalOpen, setClaudeModalOpen] = useState(false);
  const [ytOauthSetupOpen, setYtOauthSetupOpen] = useState(false);
  const [brandingModalOpen, setBrandingModalOpen] = useState(false);
  const [brandBio, setBrandBio] = useState("");
  const [brandKeywords, setBrandKeywords] = useState("");
  const [savingBrand, setSavingBrand] = useState(false);

  // Operational loading states
  const [savingConfig, setSavingConfig] = useState(false);
  const [togglingRun, setTogglingRun] = useState(false);
  const [runningAutoCycle, setRunningAutoCycle] = useState(false);
  const [analyzingReach, setAnalyzingReach] = useState(false);
  const [generatingDraft, setGeneratingDraft] = useState(false);
  const [renderingId, setRenderingId] = useState("");
  const [publishingId, setPublishingId] = useState("");
  const [syncingChannel, setSyncingChannel] = useState(false);
  const [analyzingReference, setAnalyzingReference] = useState(false);
  const [runningDualSync, setRunningDualSync] = useState(false);
  const [dualSyncTopic, setDualSyncTopic] = useState("");

  // Reach audit inputs
  const [auditGoal, setAuditGoal] = useState(
    "Identify exact hooks, topics & pacing viewers love to scale rapidly toward 1M+ subscribers"
  );

  // Studio generation form
  const [draftFormat, setDraftFormat] = useState("short");
  const [draftTopic, setDraftTopic] = useState("");
  const [draftInstructions, setDraftInstructions] = useState("");
  const [selectedDraft, setSelectedDraft] = useState(null);
  const [renderImageUrl, setRenderImageUrl] = useState("");
  const [renderSongId, setRenderSongId] = useState("");
  const [renderDuration, setRenderDuration] = useState(15);

  // Direct Upload form
  const [uploadTitle, setUploadTitle] = useState("");
  const [uploadDescription, setUploadDescription] = useState("");
  const [uploadTags, setUploadTags] = useState("");
  const [uploadFormat, setUploadFormat] = useState("short");
  const [uploadPrivacy, setUploadPrivacy] = useState("public");
  const [uploadVideoUrl, setUploadVideoUrl] = useState("");
  const [uploadFile, setUploadFile] = useState(null);
  const [uploadingVideo, setUploadingVideo] = useState(false);

  // Edit Dialog
  const [editItem, setEditItem] = useState(null);
  const [savingEdit, setSavingEdit] = useState(false);

  // Song upload
  const [songFile, setSongFile] = useState(null);
  const [songTitle, setSongTitle] = useState("");
  const [songArtist, setSongArtist] = useState("");
  const [uploadingSong, setUploadingSong] = useState(false);

  const loadOverview = useCallback(async () => {
    try {
      const res = await fetch(`${server}/api/youtube-agent/overview`, {
        headers: authHeaders(),
      });
      const data = await safeJson(res);
      if (!res.ok || !data.success) {
        throw new Error(data.error || "Failed to load YouTube agent overview.");
      }
      if (data.config) setConfig((prev) => ({ ...prev, ...data.config }));
      if (typeof data.instagramConfigured === "boolean") {
        setInstagramConfigured(data.instagramConfigured);
      }
      if (data.claudeStatus) {
        setClaudeStatus(data.claudeStatus);
      }
      const items = Array.isArray(data.content) ? data.content : [];
      setContentList(items);
      if (items.length > 0 && !selectedDraft) {
        setSelectedDraft(items[0]);
      }
      setActivities(Array.isArray(data.activities) ? data.activities : []);
    } catch (err) {
      notify(err.message, "error");
    } finally {
      setLoading(false);
    }
  }, [selectedDraft]);

  useEffect(() => {
    loadOverview();
    const params = new URLSearchParams(window.location.search);
    if (params.get("yt_connected") === "1") {
      notify("YouTube channel connected successfully!", "success");
    } else if (params.get("yt_error")) {
      notify(`YouTube OAuth error: ${params.get("yt_error")}`, "error");
    }
  }, [loadOverview]);

  const handleConnectYouTube = async () => {
    try {
      const res = await fetch(`${server}/api/youtube-agent/oauth/url`, {
        headers: authHeaders(),
      });
      const data = await safeJson(res);
      if (!res.ok || !data.url) {
        const msg = data.error || "YouTube OAuth is not configured on backend yet.";
        if (String(msg).toLowerCase().includes("youtube_client_id") || String(msg).toLowerCase().includes("oauth")) {
          setYtOauthSetupOpen(true);
        }
        throw new Error(msg);
      }
      window.location.href = data.url;
    } catch (err) {
      notify(err.message, "warning");
    }
  };

  const handleDisconnectYouTube = async () => {
    try {
      const res = await fetch(`${server}/api/youtube-agent/oauth/disconnect`, {
        method: "POST",
        headers: authHeaders(),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Disconnect failed");
      notify("YouTube channel disconnected.", "info");
      await loadOverview();
    } catch (err) {
      notify(err.message, "error");
    }
  };

  const handleSyncChannel = async () => {
    setSyncingChannel(true);
    try {
      const res = await fetch(`${server}/api/youtube-agent/sync-channel`, {
        method: "POST",
        headers: authHeaders(),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Channel sync failed.");
      notify(`Synced ${data.profile?.title || "YouTube channel"} live stats!`, "success");
      await loadOverview();
    } catch (err) {
      notify(err.message, "warning");
    } finally {
      setSyncingChannel(false);
    }
  };

  const handleSaveConfig = async (overrides = null) => {
    setSavingConfig(true);
    try {
      const payload = overrides || {
        claudeEnabled: config.claudeEnabled,
        claudeModel: config.claudeModel,
        niche: config.niche,
        subNiches: config.subNiches,
        targetAudience: config.targetAudience,
        channelVoice: config.channelVoice,
        contentFormat: config.contentFormat,
        postsPerDay: Number(config.postsPerDay) || 1,
        dailyPostTime: config.dailyPostTime || "18:00",
        defaultPrivacyStatus: config.defaultPrivacyStatus || "public",
        autoOptimizeFromAnalytics: Boolean(config.autoOptimizeFromAnalytics),
        autoReplyComments: Boolean(config.autoReplyComments),
        dualSyncEnabled: Boolean(config.dualSyncEnabled),
        referenceChannelUrl: config.referenceChannelUrl || "https://www.youtube.com/@MrBeast",
        dualSyncPostTime: config.dualSyncPostTime || "12:00",
      };
      const res = await fetch(`${server}/api/youtube-agent/config`, {
        method: "PUT",
        headers: authHeaders(),
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || "Failed to save YouTube config.");
      setConfig((prev) => ({ ...prev, ...data.config }));
      notify("YouTube strategy & niche config saved!", "success");
    } catch (err) {
      notify(err.message, "error");
    } finally {
      setSavingConfig(false);
    }
  };

  const handleToggleRunning = async () => {
    setTogglingRun(true);
    try {
      const endpoint = config.running ? "stop" : "start";
      const res = await fetch(`${server}/api/youtube-agent/${endpoint}`, {
        method: "POST",
        headers: authHeaders(),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Toggle failed.");
      notify(data.message || `Agent ${endpoint}ed.`, "success");
      await loadOverview();
    } catch (err) {
      notify(err.message, "error");
    } finally {
      setTogglingRun(false);
    }
  };

  const handleRunReachAudit = async () => {
    setAnalyzingReach(true);
    try {
      const res = await fetch(`${server}/api/youtube-agent/claude/analyze-reach`, {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({ niche: config.niche, goal: auditGoal }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || "Audit failed.");
      notify(
        data.playbook?.usedClaude
          ? "Claude finished analyzing audience likes & viral reach triggers!"
          : "Generated reach blueprint (Preview Mode — connect Claude key for live AI).",
        data.playbook?.usedClaude ? "success" : "info"
      );
      await loadOverview();
    } catch (err) {
      notify(err.message, "error");
    } finally {
      setAnalyzingReach(false);
    }
  };

  const handleGenerateDraft = async (topicOverride = null, formatOverride = null) => {
    setGeneratingDraft(true);
    try {
      const res = await fetch(`${server}/api/youtube-agent/claude/generate-content`, {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({
          niche: config.niche,
          format: formatOverride || draftFormat,
          topic: topicOverride !== null ? topicOverride : draftTopic,
          customInstructions: draftInstructions,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || "Generation failed.");
      setSelectedDraft(data.content);
      setActiveTab("studio");
      notify(`Created YouTube ${data.content?.format} draft: "${data.content?.title}"`, "success");
      await loadOverview();
    } catch (err) {
      notify(err.message, "error");
    } finally {
      setGeneratingDraft(false);
    }
  };

  const handleRunAutoCycle = async () => {
    setRunningAutoCycle(true);
    try {
      const res = await fetch(`${server}/api/youtube-agent/auto-run`, {
        method: "POST",
        headers: authHeaders(),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || "Auto cycle failed.");
      if (data.content) setSelectedDraft(data.content);
      notify(data.message || "1-Click Claude Autonomous Cycle completed!", "success");
      await loadOverview();
    } catch (err) {
      notify(err.message, "error");
    } finally {
      setRunningAutoCycle(false);
    }
  };

  const handleRenderShort = async (contentId) => {
    setRenderingId(contentId);
    try {
      const res = await fetch(`${server}/api/youtube-agent/content/${contentId}/render-short`, {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({
          imageUrl: renderImageUrl.trim(),
          songId: renderSongId,
          duration: Number(renderDuration) || 15,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || "Render failed.");
      setSelectedDraft(data.content);
      notify("9:16 YouTube Short MP4 rendered cleanly with FFmpeg!", "success");
      await loadOverview();
    } catch (err) {
      notify(err.message, "error");
    } finally {
      setRenderingId("");
    }
  };

  const handlePublishToYouTube = async (contentId) => {
    setPublishingId(contentId);
    try {
      const res = await fetch(`${server}/api/youtube-agent/content/${contentId}/publish`, {
        method: "POST",
        headers: authHeaders(),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || "Publish failed.");
      setSelectedDraft(data.content);
      notify(`Published live to YouTube: ${data.content?.youtubeUrl || data.content?.title}`, "success");
      await loadOverview();
    } catch (err) {
      notify(err.message, "warning");
    } finally {
      setPublishingId("");
    }
  };

  const handleDeleteContent = async (contentId) => {
    try {
      const res = await fetch(`${server}/api/youtube-agent/content/${contentId}`, {
        method: "DELETE",
        headers: authHeaders(),
      });
      if (!res.ok) throw new Error("Failed to delete item.");
      if (selectedDraft?._id === contentId) setSelectedDraft(null);
      notify("Draft deleted.", "info");
      await loadOverview();
    } catch (err) {
      notify(err.message, "error");
    }
  };

  const handleDirectUpload = async (e) => {
    e.preventDefault();
    if (!uploadFile && !uploadVideoUrl.trim()) {
      return notify("Choose an MP4 video file or paste a video URL.", "warning");
    }
    setUploadingVideo(true);
    try {
      const formData = new FormData();
      if (uploadFile) formData.append("video", uploadFile);
      if (uploadVideoUrl.trim()) formData.append("videoUrl", uploadVideoUrl.trim());
      formData.append("title", uploadTitle);
      formData.append("description", uploadDescription);
      formData.append("tags", uploadTags);
      formData.append("format", uploadFormat);
      formData.append("privacyStatus", uploadPrivacy);
      formData.append("niche", config.niche || "");

      const res = await fetch(`${server}/api/youtube-agent/content/upload`, {
        method: "POST",
        headers: authUploadHeaders(),
        body: formData,
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || "Upload failed.");
      setUploadTitle("");
      setUploadDescription("");
      setUploadTags("");
      setUploadVideoUrl("");
      setUploadFile(null);
      setSelectedDraft(data.content);
      setActiveTab("queue");
      notify("Video uploaded & packaged cleanly in queue!", "success");
      await loadOverview();
    } catch (err) {
      notify(err.message, "error");
    } finally {
      setUploadingVideo(false);
    }
  };

  const handleSaveEdit = async () => {
    if (!editItem?._id) return;
    setSavingEdit(true);
    try {
      const res = await fetch(`${server}/api/youtube-agent/content/${editItem._id}`, {
        method: "PATCH",
        headers: authHeaders(),
        body: JSON.stringify({
          title: editItem.title,
          hook: editItem.hook,
          overlayQuote: editItem.overlayQuote,
          script: editItem.script,
          thumbnailConcept: editItem.thumbnailConcept,
          thumbnailText: editItem.thumbnailText,
          description: editItem.description,
          pinnedComment: editItem.pinnedComment,
          privacyStatus: editItem.privacyStatus,
          tags: typeof editItem.tagsText === "string"
            ? editItem.tagsText.split(",").map((s) => s.trim()).filter(Boolean)
            : editItem.tags,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || "Save failed.");
      setSelectedDraft(data.content);
      setEditItem(null);
      notify("Video package updated.", "success");
      await loadOverview();
    } catch (err) {
      notify(err.message, "error");
    } finally {
      setSavingEdit(false);
    }
  };

  const handleUploadSong = async () => {
    if (!songFile) return notify("Select an MP3/audio file first.", "warning");
    setUploadingSong(true);
    try {
      const formData = new FormData();
      formData.append("audioFile", songFile);
      if (songTitle.trim()) formData.append("title", songTitle.trim());
      if (songArtist.trim()) formData.append("artist", songArtist.trim());
      const res = await fetch(`${server}/api/youtube-agent/upload-song`, {
        method: "POST",
        headers: authUploadHeaders(),
        body: formData,
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || "Audio upload failed.");
      setSongFile(null);
      setSongTitle("");
      setSongArtist("");
      notify("Background track added to Shorts audio loop!", "success");
      await loadOverview();
    } catch (err) {
      notify(err.message, "error");
    } finally {
      setUploadingSong(false);
    }
  };

  const handleDeleteSong = async (songId) => {
    try {
      const res = await fetch(`${server}/api/youtube-agent/listed-songs/${songId}`, {
        method: "DELETE",
        headers: authHeaders(),
      });
      if (!res.ok) throw new Error("Failed to remove track.");
      notify("Track removed.", "info");
      await loadOverview();
    } catch (err) {
      notify(err.message, "error");
    }
  };

  if (loading) {
    return (
      <Box sx={{ display: "flex", justifyContent: "center", py: 10 }}>
        <CircularProgress sx={{ color: "#09090b" }} />
      </Box>
    );
  }

  const publishedCount = contentList.filter((c) => c.status === "published").length;
  const readyCount = contentList.filter((c) => ["ready", "draft", "scheduled"].includes(c.status)).length;
  const avgViral = contentList.length
    ? (contentList.reduce((acc, c) => acc + (Number(c.viralScore) || 0), 0) / contentList.length).toFixed(1)
    : "9.0";
  const playbook = config.claudePlaybook;

  return (
    <Box sx={{ maxWidth: "1380px", mx: "auto", pb: 6 }}>
      {/* ── HEADER BAR ── */}
      <Box sx={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: 2, mb: 3 }}>
        <Box>
          <Box sx={{ display: "flex", alignItems: "center", gap: 1.5, flexWrap: "wrap" }}>
            <SmartDisplayIcon sx={{ fontSize: 30, color: "#09090b" }} />
            <Typography variant="h4" sx={{ ...titleStyle, fontSize: { xs: "1.45rem", md: "1.85rem" } }}>
              YouTube Autonomous Content Engine
            </Typography>
            <Chip
              size="small"
              label={
                claudeStatus.connected
                  ? `AI BRAIN ACTIVE · ${claudeStatus.activeBrainLabel || claudeStatus.source}`
                  : "SETUP AI BRAIN OR FREE GATEWAY"
              }
              sx={{
                fontWeight: 700,
                fontSize: "0.72rem",
                bgcolor: claudeStatus.connected ? "#dcfce7" : "#fef3c7",
                color: claudeStatus.connected ? "#166534" : "#92400e",
              }}
            />
            <Chip
              size="small"
              label={config.youtubeConnected ? `CHANNEL CONNECTED` : "YOUTUBE NOT CONNECTED"}
              sx={{
                fontWeight: 700,
                fontSize: "0.72rem",
                bgcolor: config.youtubeConnected ? "#e0f2fe" : "#f4f4f5",
                color: config.youtubeConnected ? "#0369a1" : "#52525b",
              }}
            />
          </Box>
          <Typography sx={{ color: "#71717a", mt: 0.6, fontSize: "0.9rem" }}>
            Claude-driven A-to-Z YouTube growth architecture: audience reach diagnostics, viral hooks, full scripts, 9:16 FFmpeg Shorts, and automated publishing.
          </Typography>
        </Box>

        <Box sx={{ display: "flex", flexWrap: "wrap", gap: 1.2 }}>
          <Button
            variant="outlined"
            startIcon={<VpnKeyIcon />}
            onClick={() => setClaudeModalOpen(true)}
            sx={{
              borderRadius: "10px",
              textTransform: "none",
              fontWeight: 700,
              borderColor: "#09090b",
              color: "#09090b",
            }}
          >
            Antigravity & AI Brain
          </Button>
          {config.youtubeConnected ? (
            <>
              <Button
                variant="outlined"
                startIcon={<EditIcon />}
                onClick={() => setBrandingModalOpen(true)}
                sx={{ borderRadius: "10px", textTransform: "none", fontWeight: 700, borderColor: "#d4d4d8", color: "#09090b" }}
              >
                Channel Bio &amp; SEO
              </Button>
              <Button
                variant="outlined"
                startIcon={syncingChannel ? <CircularProgress size={16} /> : <SyncIcon />}
                disabled={syncingChannel}
                onClick={handleSyncChannel}
                sx={{ borderRadius: "10px", textTransform: "none", fontWeight: 700, borderColor: "#d4d4d8", color: "#09090b" }}
              >
                Sync Channel
              </Button>
              <Button
                variant="outlined"
                color="error"
                startIcon={<LinkOffIcon />}
                onClick={handleDisconnectYouTube}
                sx={{ borderRadius: "10px", textTransform: "none", fontWeight: 700 }}
              >
                Disconnect YT
              </Button>
            </>
          ) : (
            <Button
              variant="contained"
              startIcon={<LinkIcon />}
              onClick={handleConnectYouTube}
              sx={{
                borderRadius: "10px",
                textTransform: "none",
                fontWeight: 700,
                bgcolor: "#09090b",
                "&:hover": { bgcolor: "#27272a" },
              }}
            >
              Connect YouTube OAuth
            </Button>
          )}
          <IconButton onClick={loadOverview} sx={{ border: "1px solid #e4e4e7", borderRadius: "10px" }}>
            <RefreshIcon />
          </IconButton>
        </Box>
      </Box>

      {/* Setup guidance banner when Claude subscription hasn't been plugged in yet */}
      {!claudeStatus.connected && (
        <Alert
          severity="info"
          sx={{ mb: 3, borderRadius: "14px", border: "1px solid #bfdbfe", bgcolor: "#eff6ff", color: "#1e3a8a" }}
          action={
            <Button size="small" variant="contained" onClick={() => setClaudeModalOpen(true)} sx={{ bgcolor: "#1d4ed8", textTransform: "none", fontWeight: 700 }}>
              Add Claude Key
            </Button>
          }
        >
          <strong>Infrastructure Ready (Preview Mode):</strong> You can select/test your niche, queue, 9:16 Short renderer, and uploads right now. Once you subscribe to Claude, click <strong>Add Claude Key</strong> to switch all audience intelligence, scripting & autonomous optimization to live Anthropic Claude models.
        </Alert>
      )}

      {/* Primary Simple Dual Uploader: Video + Tags -> Publish to Both YouTube & Instagram */}
      <DualUploadPublishCard onPublished={loadOverview} notify={notify} />

      {/* ── KPI CARDS ── */}
      <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", sm: "1fr 1fr", lg: "repeat(4, 1fr)" }, gap: 2, mb: 3 }}>
        <Paper elevation={0} sx={{ ...whiteCard, p: 2.5 }}>
          <Typography sx={{ fontSize: "0.75rem", fontWeight: 700, color: "#71717a", textTransform: "uppercase" }}>
            YouTube Channel
          </Typography>
          <Typography sx={{ ...titleStyle, fontSize: "1.45rem", mt: 0.5 }}>
            {config.channelProfile?.title || "Not Linked Yet"}
          </Typography>
          <Typography sx={{ fontSize: "0.82rem", color: "#52525b", mt: 0.4 }}>
            {config.youtubeConnected
              ? `${Number(config.channelProfile?.subscriberCount || 0).toLocaleString()} subs · ${Number(config.channelProfile?.viewCount || 0).toLocaleString()} views`
              : "Connect OAuth to stream live subscriber & CTR data"}
          </Typography>
        </Paper>

        <Paper elevation={0} sx={{ ...whiteCard, p: 2.5 }}>
          <Typography sx={{ fontSize: "0.75rem", fontWeight: 700, color: "#71717a", textTransform: "uppercase" }}>
            AI Brain Status
          </Typography>
          <Typography sx={{ ...titleStyle, fontSize: "1.45rem", mt: 0.5 }}>
            {claudeStatus.connected ? "Active & Routing" : "Preview Ready"}
          </Typography>
          <Typography sx={{ fontSize: "0.82rem", color: "#52525b", mt: 0.4 }}>
            {claudeStatus.activeBrainLabel || `Model: ${claudeStatus.model || config.claudeModel}`}
          </Typography>
        </Paper>

        <Paper elevation={0} sx={{ ...whiteCard, p: 2.5 }}>
          <Typography sx={{ fontSize: "0.75rem", fontWeight: 700, color: "#71717a", textTransform: "uppercase" }}>
            Production Pipeline
          </Typography>
          <Typography sx={{ ...titleStyle, fontSize: "1.45rem", mt: 0.5 }}>
            {publishedCount} Published · {readyCount} Queued
          </Typography>
          <Typography sx={{ fontSize: "0.82rem", color: "#52525b", mt: 0.4 }}>
            Schedule: {config.postsPerDay || 1}/day at {config.dailyPostTime || "18:00"} IST
          </Typography>
        </Paper>

        <Paper elevation={0} sx={{ ...whiteCard, p: 2.5 }}>
          <Typography sx={{ fontSize: "0.75rem", fontWeight: 700, color: "#71717a", textTransform: "uppercase" }}>
            Avg Predicted Viral Score
          </Typography>
          <Typography sx={{ ...titleStyle, fontSize: "1.45rem", mt: 0.5 }}>
            {playbook?.viralScoreBenchmark || avgViral} / 10
          </Typography>
          <Typography sx={{ fontSize: "0.82rem", color: "#52525b", mt: 0.4 }}>
            Niche: {config.niche || "Flexible (Select Below)"}
          </Typography>
        </Paper>
      </Box>

      {/* ── MASTER AUTONOMOUS CONTROLLER & NICHE LOCK ── */}
      <Paper elevation={0} sx={{ ...whiteCard, mb: 3 }}>
        <Box sx={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: 2, mb: 2.5 }}>
          <Box>
            <Typography sx={{ ...titleStyle, fontSize: "1.15rem" }}>
              Niche, Channel Strategy & Autonomous Scheduler
            </Typography>
            <Typography sx={{ fontSize: "0.84rem", color: "#71717a" }}>
              Pick or customize your niche anytime — Claude uses this plus live channel feedback to engineer viral Shorts & Long-Form videos.
            </Typography>
          </Box>
          <Box sx={{ display: "flex", gap: 1.2, flexWrap: "wrap" }}>
            <Button
              variant="contained"
              startIcon={runningAutoCycle ? <CircularProgress size={16} color="inherit" /> : <AutoAwesomeIcon />}
              disabled={runningAutoCycle}
              onClick={handleRunAutoCycle}
              sx={{
                borderRadius: "10px",
                textTransform: "none",
                fontWeight: 700,
                bgcolor: "#09090b",
                "&:hover": { bgcolor: "#27272a" },
              }}
            >
              {runningAutoCycle ? "Running Claude Cycle..." : "⚡ 1-Click Autonomous Run"}
            </Button>
            <Button
              variant="outlined"
              startIcon={config.running ? <PauseIcon /> : <PlayArrowIcon />}
              disabled={togglingRun}
              onClick={handleToggleRunning}
              sx={{
                borderRadius: "10px",
                textTransform: "none",
                fontWeight: 700,
                borderColor: config.running ? "#dc2626" : "#16a34a",
                color: config.running ? "#dc2626" : "#16a34a",
              }}
            >
              {config.running ? "Pause Autopilot" : "Start Autopilot"}
            </Button>
          </Box>
        </Box>

        {/* Quick Niche Presets */}
        <Box sx={{ display: "flex", flexWrap: "wrap", gap: 1, mb: 2.5 }}>
          {NICHE_PRESETS.map((preset) => (
            <Chip
              key={preset}
              label={preset}
              clickable
              onClick={() => setConfig((prev) => ({ ...prev, niche: preset }))}
              sx={{
                fontWeight: 600,
                bgcolor: config.niche === preset ? "#09090b" : "#f4f4f5",
                color: config.niche === preset ? "#ffffff" : "#27272a",
              }}
            />
          ))}
        </Box>

        <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", md: "1fr 1fr 1fr" }, gap: 2, mb: 2 }}>
          <TextField
            label="Your YouTube Niche (Editable Anytime)"
            placeholder="e.g., AI Tools & Side Hustles, Cricket Psychology..."
            value={config.niche || ""}
            onChange={(e) => setConfig((p) => ({ ...p, niche: e.target.value }))}
            sx={field}
            fullWidth
          />
          <TextField
            label="Target Audience"
            placeholder="e.g., Ambitious Gen-Z builders & tech enthusiasts"
            value={config.targetAudience || ""}
            onChange={(e) => setConfig((p) => ({ ...p, targetAudience: e.target.value }))}
            sx={field}
            fullWidth
          />
          <TextField
            label="Channel Voice & Pacing Style"
            value={config.channelVoice || ""}
            onChange={(e) => setConfig((p) => ({ ...p, channelVoice: e.target.value }))}
            sx={field}
            fullWidth
          />
        </Box>

        <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr 1fr", md: "1fr 1fr 1fr 1fr auto" }, gap: 2, alignItems: "center" }}>
          <FormControl fullWidth sx={field}>
            <InputLabel>Autonomous Format</InputLabel>
            <Select
              label="Autonomous Format"
              value={config.contentFormat || "both"}
              onChange={(e) => setConfig((p) => ({ ...p, contentFormat: e.target.value }))}
            >
              <MenuItem value="both">Both Shorts & Long-Form</MenuItem>
              <MenuItem value="short">Shorts Only (9:16)</MenuItem>
              <MenuItem value="long">Long-Form Only (16:9)</MenuItem>
            </Select>
          </FormControl>

          <FormControl fullWidth sx={field}>
            <InputLabel>Posts / Day</InputLabel>
            <Select
              label="Posts / Day"
              value={config.postsPerDay || 1}
              onChange={(e) => setConfig((p) => ({ ...p, postsPerDay: Number(e.target.value) }))}
            >
              <MenuItem value={1}>1 Video / Day</MenuItem>
              <MenuItem value={2}>2 Videos / Day</MenuItem>
              <MenuItem value={3}>3 Videos / Day</MenuItem>
            </Select>
          </FormControl>

          <TextField
            label="Daily Time (IST HH:mm)"
            value={config.dailyPostTime || "18:00"}
            onChange={(e) => setConfig((p) => ({ ...p, dailyPostTime: e.target.value }))}
            sx={field}
            fullWidth
          />

          <FormControl fullWidth sx={field}>
            <InputLabel>Default Privacy</InputLabel>
            <Select
              label="Default Privacy"
              value={config.defaultPrivacyStatus || "public"}
              onChange={(e) => setConfig((p) => ({ ...p, defaultPrivacyStatus: e.target.value }))}
            >
              <MenuItem value="public">Public</MenuItem>
              <MenuItem value="unlisted">Unlisted (Review First)</MenuItem>
              <MenuItem value="private">Private</MenuItem>
            </Select>
          </FormControl>

          <Button
            variant="contained"
            disabled={savingConfig}
            onClick={() => handleSaveConfig()}
            sx={{
              height: "52px",
              px: 3,
              borderRadius: "10px",
              textTransform: "none",
              fontWeight: 700,
              bgcolor: "#09090b",
              "&:hover": { bgcolor: "#27272a" },
            }}
          >
            {savingConfig ? "Saving..." : "Save Strategy"}
          </Button>
        </Box>

        <Box sx={{ display: "flex", flexWrap: "wrap", gap: 3, mt: 2 }}>
          <FormControlLabel
            control={
              <Switch
                checked={Boolean(config.claudeEnabled)}
                onChange={(e) => setConfig((p) => ({ ...p, claudeEnabled: e.target.checked }))}
              />
            }
            label="Enable Claude AI Autonomous Decision Engine"
          />
          <FormControlLabel
            control={
              <Switch
                checked={Boolean(config.autoOptimizeFromAnalytics)}
                onChange={(e) => setConfig((p) => ({ ...p, autoOptimizeFromAnalytics: e.target.checked }))}
              />
            }
            label="Auto-Refresh Audience Playbook Every 6h"
          />
        </Box>
      </Paper>

      {/* ── DUAL-PLATFORM 12:00 PM VIRAL SYNC (YOUTUBE SHORTS + INSTAGRAM REELS) ── */}
      <Paper elevation={0} sx={{ ...whiteCard, mb: 3, border: "1px solid #d4d4d8", background: "linear-gradient(135deg, #fafafa 0%, #ffffff 100%)" }}>
        <Box sx={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "flex-start", gap: 2, mb: 2 }}>
          <Box>
            <Box sx={{ display: "flex", alignItems: "center", gap: 1, flexWrap: "wrap" }}>
              <Typography sx={{ ...titleStyle, fontSize: "1.15rem" }}>
                ⚡ Daily 12:00 PM Dual-Platform Viral Sync (YouTube Shorts + Instagram Reels)
              </Typography>
              <Chip
                size="small"
                label={config.youtubeConnected ? "YT OAuth Ready" : "YT OAuth Not Linked"}
                sx={{ fontWeight: 700, bgcolor: config.youtubeConnected ? "#dcfce7" : "#fef3c7", color: config.youtubeConnected ? "#166534" : "#92400e" }}
              />
              <Chip
                size="small"
                label={instagramConfigured ? "Instagram API Ready" : "IG Token Needed"}
                sx={{ fontWeight: 700, bgcolor: instagramConfigured ? "#dcfce7" : "#fef3c7", color: instagramConfigured ? "#166534" : "#92400e" }}
              />
            </Box>
            <Typography sx={{ fontSize: "0.84rem", color: "#52525b", mt: 0.5 }}>
              Studies public viral hook &amp; retention patterns from your reference creator (e.g., <code>@MrBeast</code> — zero video ripping), generates original 16s multi-scene scripts + SEO tags via Antigravity, renders a Pro-Edited 9:16 MP4 (zoompan motion, progress bar, kinetic captions &amp; music), and auto-publishes simultaneously at <strong>{config.dualSyncPostTime || "12:00"} IST</strong> daily.
            </Typography>
          </Box>

          <Box sx={{ display: "flex", gap: 1.2, flexWrap: "wrap" }}>
            <Button
              variant="outlined"
              disabled={analyzingReference}
              onClick={async () => {
                setAnalyzingReference(true);
                try {
                  const res = await fetch(`${server}/api/youtube-agent/dual-sync/analyze-reference`, {
                    method: "POST",
                    headers: authHeaders(),
                    body: JSON.stringify({ referenceChannelUrl: config.referenceChannelUrl || "https://www.youtube.com/@MrBeast" }),
                  });
                  const data = await safeJson(res);
                  if (!res.ok || !data.success) throw new Error(data.error || "Reference analysis failed.");
                  notify(`Analyzed ${data.reference?.videos?.length || 0} viral patterns from ${data.reference?.channelTitle || config.referenceChannelUrl}!`, "success");
                  await loadOverview();
                } catch (err) {
                  notify(err.message, "error");
                } finally {
                  setAnalyzingReference(false);
                }
              }}
              sx={{ borderRadius: "10px", textTransform: "none", fontWeight: 700, borderColor: "#09090b", color: "#09090b" }}
            >
              {analyzingReference ? "Analyzing Patterns..." : "Analyze Reference Patterns"}
            </Button>
            <Button
              variant="contained"
              startIcon={runningDualSync ? <CircularProgress size={16} color="inherit" /> : <AutoAwesomeIcon />}
              disabled={runningDualSync}
              onClick={async () => {
                setRunningDualSync(true);
                try {
                  const res = await fetch(`${server}/api/youtube-agent/dual-sync/run`, {
                    method: "POST",
                    headers: authHeaders(),
                    body: JSON.stringify({ publishNow: true, topic: dualSyncTopic.trim() }),
                  });
                  const data = await safeJson(res);
                  if (!res.ok || !data.success) throw new Error(data.error || "Dual Viral Sync failed.");
                  if (data.youtubeContent) setSelectedDraft(data.youtubeContent);
                  notify(data.message || "Pro 9:16 Viral Sync completed!", "success");
                  await loadOverview();
                } catch (err) {
                  notify(err.message, "error");
                } finally {
                  setRunningDualSync(false);
                }
              }}
              sx={{ borderRadius: "10px", textTransform: "none", fontWeight: 700, bgcolor: "#09090b", "&:hover": { bgcolor: "#27272a" } }}
            >
              {runningDualSync ? "Editing & Syncing..." : "⚡ Pro-Edit & Publish Both Now"}
            </Button>
          </Box>
        </Box>

        <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", md: "1.4fr 1.2fr 0.7fr auto" }, gap: 2, alignItems: "center", mb: 1.5 }}>
          <TextField
            label="Reference Creator Channel (Pattern Study Only)"
            value={config.referenceChannelUrl || "https://www.youtube.com/@MrBeast"}
            onChange={(e) => setConfig((p) => ({ ...p, referenceChannelUrl: e.target.value }))}
            sx={field}
            fullWidth
          />
          <TextField
            label="Optional Topic Override (Blank = AI Picks Viral Topic)"
            value={dualSyncTopic}
            onChange={(e) => setDualSyncTopic(e.target.value)}
            sx={field}
            fullWidth
          />
          <TextField
            label="Daily Sync (IST)"
            value={config.dualSyncPostTime || "12:00"}
            onChange={(e) => setConfig((p) => ({ ...p, dualSyncPostTime: e.target.value }))}
            sx={field}
            fullWidth
          />
          <Button
            variant="outlined"
            disabled={savingConfig}
            onClick={() => handleSaveConfig()}
            sx={{ height: "52px", px: 2.5, borderRadius: "10px", textTransform: "none", fontWeight: 700, borderColor: "#09090b", color: "#09090b" }}
          >
            Save Sync
          </Button>
        </Box>

        <Box sx={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: 2 }}>
          <FormControlLabel
            control={
              <Switch
                checked={Boolean(config.dualSyncEnabled)}
                onChange={(e) => {
                  const checked = e.target.checked;
                  setConfig((p) => ({ ...p, dualSyncEnabled: checked }));
                  handleSaveConfig({
                    dualSyncEnabled: checked,
                    referenceChannelUrl: config.referenceChannelUrl || "https://www.youtube.com/@MrBeast",
                    dualSyncPostTime: config.dualSyncPostTime || "12:00",
                  });
                }}
              />
            }
            label="Auto-Run & Simultaneous Publish Every Day at 12:00 Noon IST"
          />
          {config.referencePatternBrief?.referenceChannel && (
            <Typography sx={{ fontSize: "0.8rem", color: "#52525b" }}>
              Last Pattern Audit: <strong>{config.referencePatternBrief.referenceChannel}</strong> ({config.referencePatternBrief.feedSource || "ok"})
            </Typography>
          )}
        </Box>
      </Paper>

      {/* ── 1-WEEK AI VIDEO CLIPPER ── */}
      <WeeklyAiClipperCard defaultNiche={config.niche} onCompleted={loadOverview} notify={notify} />

      {/* ── WORKSPACE TABS ── */}
      <Box sx={{ display: "flex", flexWrap: "wrap", gap: 1.2, mb: 3 }}>
        {[
          { id: "reach_intelligence", label: "Audience Likes & Reach Brain", icon: <InsightsIcon fontSize="small" /> },
          { id: "studio", label: "Claude Script & Video Studio", icon: <MovieCreationIcon fontSize="small" /> },
          { id: "queue", label: `Content Queue (${contentList.length})`, icon: <TrendingUpIcon fontSize="small" /> },
          { id: "audio_logs", label: "Shorts Audio & Logs", icon: <MusicNoteIcon fontSize="small" /> },
        ].map((tab) => (
          <Button
            key={tab.id}
            startIcon={tab.icon}
            variant={activeTab === tab.id ? "contained" : "outlined"}
            onClick={() => setActiveTab(tab.id)}
            sx={{
              borderRadius: "10px",
              textTransform: "none",
              fontWeight: 700,
              bgcolor: activeTab === tab.id ? "#09090b" : "#ffffff",
              color: activeTab === tab.id ? "#ffffff" : "#09090b",
              borderColor: "#d4d4d8",
              "&:hover": { bgcolor: activeTab === tab.id ? "#18181b" : "#f4f4f5" },
            }}
          >
            {tab.label}
          </Button>
        ))}
      </Box>

      {/* ── TAB 1: AUDIENCE LIKES & REACH INTELLIGENCE ── */}
      {activeTab === "reach_intelligence" && (
        <Paper elevation={0} sx={whiteCard}>
          <Box sx={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: 2, mb: 3 }}>
            <Box>
              <Typography sx={{ ...titleStyle, fontSize: "1.2rem" }}>
                What Viewers Like & How To Explode Reach
              </Typography>
              <Typography sx={{ fontSize: "0.85rem", color: "#71717a" }}>
                Claude inspects your channel metrics, niche YouTube search trends, and past video performance to engineer an actionable subscriber growth playbook.
              </Typography>
            </Box>
            <Button
              variant="contained"
              startIcon={analyzingReach ? <CircularProgress size={16} color="inherit" /> : <AutoAwesomeIcon />}
              disabled={analyzingReach}
              onClick={handleRunReachAudit}
              sx={{
                borderRadius: "10px",
                textTransform: "none",
                fontWeight: 700,
                bgcolor: "#09090b",
                "&:hover": { bgcolor: "#27272a" },
              }}
            >
              {analyzingReach ? "Analyzing Reach..." : "Run Claude Reach & Audience Audit"}
            </Button>
          </Box>

          <TextField
            label="Current Growth Objective for Claude"
            value={auditGoal}
            onChange={(e) => setAuditGoal(e.target.value)}
            sx={{ ...field, mb: 3 }}
            fullWidth
          />

          {playbook ? (
            <Box sx={{ display: "flex", flexDirection: "column", gap: 2.5 }}>
              <Alert
                severity={playbook.usedClaude || playbook.usedLiveAI ? "success" : "info"}
                sx={{ borderRadius: "12px" }}
              >
                <strong>Audience Diagnosis ({playbook.provider || "Claude"}):</strong> {playbook.audienceLikesSummary}
              </Alert>

              <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", md: "1fr 1fr" }, gap: 2 }}>
                <Paper elevation={0} sx={{ p: 2.5, borderRadius: "12px", bgcolor: "#f0fdf4", border: "1px solid #bbf7d0" }}>
                  <Typography sx={{ fontWeight: 800, color: "#166534", mb: 1 }}>
                    Top Reach Drivers (Do More Of This)
                  </Typography>
                  {(playbook.reachDrivers || []).map((item, idx) => (
                    <Typography key={idx} sx={{ fontSize: "0.88rem", color: "#14532d", mb: 0.6 }}>
                      • {item}
                    </Typography>
                  ))}
                  {playbook.bestPostingScheduleIST && (
                    <Typography sx={{ mt: 1.5, fontSize: "0.82rem", fontWeight: 700, color: "#166534" }}>
                      Best Window: {playbook.bestPostingScheduleIST}
                    </Typography>
                  )}
                </Paper>

                <Paper elevation={0} sx={{ p: 2.5, borderRadius: "12px", bgcolor: "#fef2f2", border: "1px solid #fecaca" }}>
                  <Typography sx={{ fontWeight: 800, color: "#991b1b", mb: 1 }}>
                    Retention Killers to Avoid
                  </Typography>
                  {(playbook.avoidPatterns || []).map((item, idx) => (
                    <Typography key={idx} sx={{ fontSize: "0.88rem", color: "#7f1d1d", mb: 0.6 }}>
                      • {item}
                    </Typography>
                  ))}
                  {Array.isArray(playbook.recommendedSubNiches) && playbook.recommendedSubNiches.length > 0 && (
                    <Box sx={{ mt: 1.5, display: "flex", flexWrap: "wrap", gap: 0.8 }}>
                      {playbook.recommendedSubNiches.map((sub, i) => (
                        <Chip key={i} size="small" label={sub} sx={{ bgcolor: "#ffffff", fontWeight: 600 }} />
                      ))}
                    </Box>
                  )}
                </Paper>
              </Box>

              {Array.isArray(playbook.nextWinningTopics) && playbook.nextWinningTopics.length > 0 && (
                <Box>
                  <Typography sx={{ ...titleStyle, fontSize: "1.05rem", mb: 1.5 }}>
                    Claude-Recommended Next Winning Videos
                  </Typography>
                  <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", md: "1fr 1fr" }, gap: 2 }}>
                    {playbook.nextWinningTopics.map((idea, i) => (
                      <Paper key={i} elevation={0} sx={{ p: 2.5, borderRadius: "12px", border: "1px solid #e4e4e7", bgcolor: "#fafafa" }}>
                        <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "center", mb: 1 }}>
                          <Chip size="small" label={String(idea.format || "short").toUpperCase()} sx={{ fontWeight: 700, bgcolor: "#09090b", color: "#fff" }} />
                          <Chip size="small" label={`Viral Score: ${idea.predictedViralScore || 9.0}/10`} sx={{ fontWeight: 700, bgcolor: "#dcfce7", color: "#166534" }} />
                        </Box>
                        <Typography sx={{ fontWeight: 800, fontSize: "0.98rem", mb: 0.5 }}>
                          {idea.titleOrHeadline || idea.topic}
                        </Typography>
                        <Typography sx={{ fontSize: "0.83rem", color: "#3f3f46", mb: 0.8 }}>
                          <strong>0-3s Hook:</strong> "{idea.hook}"
                        </Typography>
                        <Typography sx={{ fontSize: "0.8rem", color: "#71717a", mb: 1.5 }}>
                          {idea.whyItWillBlowUp}
                        </Typography>
                        <Button
                          size="small"
                          variant="outlined"
                          startIcon={<AutoAwesomeIcon />}
                          disabled={generatingDraft}
                          onClick={() => handleGenerateDraft(idea.topic || idea.titleOrHeadline, idea.format || "short")}
                          sx={{ borderRadius: "8px", textTransform: "none", fontWeight: 700, borderColor: "#09090b", color: "#09090b" }}
                        >
                          Generate Full Script & Render
                        </Button>
                      </Paper>
                    ))}
                  </Box>
                </Box>
              )}
            </Box>
          ) : (
            <Box sx={{ p: 4, textAlign: "center", bgcolor: "#fafafa", borderRadius: "12px", border: "1px dashed #d4d4d8" }}>
              <Typography sx={{ fontWeight: 700, mb: 1 }}>No Reach Audit Generated Yet</Typography>
              <Typography sx={{ fontSize: "0.86rem", color: "#71717a" }}>
                Click <strong>Run Claude Reach & Audience Audit</strong> above to analyze viewer psychology and get next winning topics.
              </Typography>
            </Box>
          )}
        </Paper>
      )}

      {/* ── TAB 2: CLAUDE SCRIPT & VIDEO STUDIO ── */}
      {activeTab === "studio" && (
        <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", lg: "1fr 1.25fr" }, gap: 3 }}>
          <Box sx={{ display: "flex", flexDirection: "column", gap: 3 }}>
            <Paper elevation={0} sx={whiteCard}>
              <Typography sx={{ ...titleStyle, fontSize: "1.1rem", mb: 2 }}>
                Generate A-to-Z YouTube Package With Claude
              </Typography>
              <FormControl fullWidth sx={{ ...field, mb: 2 }}>
                <InputLabel>Video Format</InputLabel>
                <Select label="Video Format" value={draftFormat} onChange={(e) => setDraftFormat(e.target.value)}>
                  <MenuItem value="short">YouTube Short (9:16, under 60s)</MenuItem>
                  <MenuItem value="long">Long-Form Video (16:9, deep-dive)</MenuItem>
                </Select>
              </FormControl>
              <TextField
                label="Specific Topic (leave blank to let Claude pick #1 trend)"
                value={draftTopic}
                onChange={(e) => setDraftTopic(e.target.value)}
                sx={{ ...field, mb: 2 }}
                fullWidth
              />
              <TextField
                label="Custom Creative Instructions (Optional)"
                multiline
                rows={3}
                value={draftInstructions}
                onChange={(e) => setDraftInstructions(e.target.value)}
                sx={{ ...field, mb: 2 }}
                fullWidth
              />
              <Button
                fullWidth
                variant="contained"
                startIcon={generatingDraft ? <CircularProgress size={16} color="inherit" /> : <AutoAwesomeIcon />}
                disabled={generatingDraft}
                onClick={() => handleGenerateDraft()}
                sx={{
                  py: 1.4,
                  borderRadius: "10px",
                  textTransform: "none",
                  fontWeight: 700,
                  bgcolor: "#09090b",
                  "&:hover": { bgcolor: "#27272a" },
                }}
              >
                {generatingDraft ? "Claude Writing Hook, Script & SEO..." : "Generate Script, Thumbnail & SEO"}
              </Button>
            </Paper>

            {/* Direct Video Upload */}
            <Paper elevation={0} sx={whiteCard} component="form" onSubmit={handleDirectUpload}>
              <Typography sx={{ ...titleStyle, fontSize: "1.08rem", mb: 1.5 }}>
                Direct Video Upload / Hosted MP4 URL
              </Typography>
              <Box sx={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 1.5, mb: 1.5 }}>
                <FormControl fullWidth sx={field}>
                  <InputLabel>Format</InputLabel>
                  <Select label="Format" value={uploadFormat} onChange={(e) => setUploadFormat(e.target.value)}>
                    <MenuItem value="short">Short</MenuItem>
                    <MenuItem value="long">Long-Form</MenuItem>
                  </Select>
                </FormControl>
                <FormControl fullWidth sx={field}>
                  <InputLabel>Privacy</InputLabel>
                  <Select label="Privacy" value={uploadPrivacy} onChange={(e) => setUploadPrivacy(e.target.value)}>
                    <MenuItem value="public">Public</MenuItem>
                    <MenuItem value="unlisted">Unlisted</MenuItem>
                    <MenuItem value="private">Private</MenuItem>
                  </Select>
                </FormControl>
              </Box>
              <TextField label="Video Title (auto-SEO if blank)" value={uploadTitle} onChange={(e) => setUploadTitle(e.target.value)} sx={{ ...field, mb: 1.5 }} fullWidth />
              <TextField label="Description" multiline rows={2} value={uploadDescription} onChange={(e) => setUploadDescription(e.target.value)} sx={{ ...field, mb: 1.5 }} fullWidth />
              <TextField label="Tags (comma separated)" value={uploadTags} onChange={(e) => setUploadTags(e.target.value)} sx={{ ...field, mb: 1.5 }} fullWidth />
              <TextField label="OR Paste Direct MP4 Video URL" value={uploadVideoUrl} onChange={(e) => setUploadVideoUrl(e.target.value)} sx={{ ...field, mb: 1.5 }} fullWidth />
              <Button variant="outlined" component="label" fullWidth startIcon={<CloudUploadIcon />} sx={{ mb: 1.5, borderRadius: "10px", textTransform: "none" }}>
                {uploadFile ? uploadFile.name : "Choose Local MP4 / MOV File (up to 200MB)"}
                <input type="file" hidden accept="video/*" onChange={(e) => setUploadFile(e.target.files?.[0] || null)} />
              </Button>
              <Button
                type="submit"
                fullWidth
                variant="contained"
                disabled={uploadingVideo}
                sx={{ borderRadius: "10px", textTransform: "none", fontWeight: 700, bgcolor: "#09090b" }}
              >
                {uploadingVideo ? "Uploading to Cloudinary..." : "Save Video to Publishing Queue"}
              </Button>
            </Paper>
          </Box>

          {/* Right Pane: Draft Blueprint + 9:16 Renderer */}
          <Paper elevation={0} sx={whiteCard}>
            <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "center", mb: 2 }}>
              <Typography sx={{ ...titleStyle, fontSize: "1.1rem" }}>
                Active Script, Storyboard & 9:16 Short Renderer
              </Typography>
              {selectedDraft && (
                <Chip
                  size="small"
                  label={`${selectedDraft.format?.toUpperCase()} · ${selectedDraft.status?.toUpperCase()}`}
                  sx={{ fontWeight: 700, bgcolor: "#09090b", color: "#fff" }}
                />
              )}
            </Box>

            {selectedDraft ? (
              <Box sx={{ display: "flex", flexDirection: "column", gap: 2 }}>
                <Box sx={{ p: 2, borderRadius: "12px", bgcolor: "#fafafa", border: "1px solid #e4e4e7" }}>
                  <Typography sx={{ fontWeight: 800, fontSize: "1.05rem" }}>{selectedDraft.title}</Typography>
                  {selectedDraft.hook && (
                    <Typography sx={{ fontSize: "0.86rem", color: "#1d4ed8", mt: 0.6 }}>
                      <strong>0-3s Hook:</strong> {selectedDraft.hook}
                    </Typography>
                  )}
                  {selectedDraft.thumbnailText && (
                    <Typography sx={{ fontSize: "0.83rem", color: "#52525b", mt: 0.5 }}>
                      <strong>Thumbnail Text:</strong> {selectedDraft.thumbnailText} — {selectedDraft.thumbnailConcept}
                    </Typography>
                  )}
                </Box>

                {selectedDraft.script && (
                  <Box>
                    <Typography sx={{ fontWeight: 700, fontSize: "0.85rem", mb: 0.6 }}>Full Script & Visual Cues</Typography>
                    <Box sx={{ p: 2, borderRadius: "10px", bgcolor: "#09090b", color: "#f4f4f5", fontFamily: "monospace", fontSize: "0.8rem", whiteSpace: "pre-wrap", maxHeight: "230px", overflowY: "auto" }}>
                      {selectedDraft.script}
                    </Box>
                  </Box>
                )}

                {/* 9:16 FFmpeg Renderer Controls */}
                <Box sx={{ p: 2, borderRadius: "12px", border: "1px solid #e4e4e7", bgcolor: "#ffffff" }}>
                  <Typography sx={{ fontWeight: 700, fontSize: "0.88rem", mb: 1.5 }}>
                    FFmpeg 9:16 YouTube Short Renderer
                  </Typography>
                  <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", sm: "1fr 1fr" }, gap: 1.5, mb: 1.5 }}>
                    <TextField
                      label="Backdrop Image URL (Optional)"
                      placeholder="Leave blank for clean dark gradient frame"
                      value={renderImageUrl}
                      onChange={(e) => setRenderImageUrl(e.target.value)}
                      sx={field}
                    />
                    <FormControl fullWidth sx={field}>
                      <InputLabel>Background Song Loop</InputLabel>
                      <Select label="Background Song Loop" value={renderSongId} onChange={(e) => setRenderSongId(e.target.value)}>
                        <MenuItem value="">Auto Next Looped Track</MenuItem>
                        {(config.listedSongs || []).map((s) => (
                          <MenuItem key={s._id} value={s._id}>{s.title}</MenuItem>
                        ))}
                      </Select>
                    </FormControl>
                  </Box>
                  <Box sx={{ display: "flex", flexWrap: "wrap", gap: 1.2, alignItems: "center" }}>
                    <TextField
                      label="Duration (s)"
                      type="number"
                      value={renderDuration}
                      onChange={(e) => setRenderDuration(e.target.value)}
                      sx={{ ...field, width: "120px" }}
                    />
                    <Button
                      variant="outlined"
                      disabled={renderingId === selectedDraft._id}
                      onClick={() => handleRenderShort(selectedDraft._id)}
                      sx={{ borderRadius: "10px", textTransform: "none", fontWeight: 700, borderColor: "#09090b", color: "#09090b" }}
                    >
                      {renderingId === selectedDraft._id ? "Rendering MP4..." : "Render 9:16 Short MP4"}
                    </Button>
                    {selectedDraft.assetUrl && (
                      <Button
                        variant="contained"
                        startIcon={<PublishIcon />}
                        disabled={publishingId === selectedDraft._id}
                        onClick={() => handlePublishToYouTube(selectedDraft._id)}
                        sx={{ borderRadius: "10px", textTransform: "none", fontWeight: 700, bgcolor: "#16a34a" }}
                      >
                        {publishingId === selectedDraft._id ? "Uploading to YT..." : "Publish to YouTube"}
                      </Button>
                    )}
                  </Box>
                </Box>

                {selectedDraft.assetUrl && (
                  <Box sx={{ borderRadius: "12px", overflow: "hidden", bgcolor: "#000", maxHeight: "340px", display: "flex", justifyContent: "center" }}>
                    <video src={selectedDraft.assetUrl} controls style={{ maxHeight: "340px", maxWidth: "100%" }} />
                  </Box>
                )}
              </Box>
            ) : (
              <Typography sx={{ color: "#71717a", py: 6, textAlign: "center" }}>
                Generate a Claude video package on the left or pick any item from Content Queue.
              </Typography>
            )}
          </Paper>
        </Box>
      )}

      {/* ── TAB 3: CONTENT QUEUE & PUBLISHED ── */}
      {activeTab === "queue" && (
        <Paper elevation={0} sx={whiteCard}>
          <Typography sx={{ ...titleStyle, fontSize: "1.15rem", mb: 2 }}>
            YouTube Drafts, Rendered Shorts & Published Videos
          </Typography>
          {contentList.length === 0 ? (
            <Typography sx={{ color: "#71717a", py: 5, textAlign: "center" }}>
              No videos in queue yet. Generate one in Claude Script & Video Studio or run 1-Click Autonomous Cycle.
            </Typography>
          ) : (
            <Box sx={{ display: "flex", flexDirection: "column", gap: 2 }}>
              {contentList.map((item) => (
                <Paper key={item._id} elevation={0} sx={{ p: 2.2, borderRadius: "12px", border: "1px solid #e4e4e7", bgcolor: "#fafafa" }}>
                  <Box sx={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "flex-start", gap: 2 }}>
                    <Box sx={{ flex: 1, minWidth: "240px" }}>
                      <Box sx={{ display: "flex", flexWrap: "wrap", gap: 0.8, mb: 0.8 }}>
                        <Chip size="small" label={String(item.format || "short").toUpperCase()} sx={{ fontWeight: 700, bgcolor: "#09090b", color: "#fff" }} />
                        <Chip
                          size="small"
                          label={String(item.status || "draft").toUpperCase()}
                          sx={{
                            fontWeight: 700,
                            bgcolor: item.status === "published" ? "#dcfce7" : item.status === "failed" ? "#fee2e2" : "#e0f2fe",
                            color: item.status === "published" ? "#166534" : item.status === "failed" ? "#991b1b" : "#0369a1",
                          }}
                        />
                        {item.viralScore > 0 && (
                          <Chip size="small" label={`Viral ${item.viralScore}/10`} sx={{ fontWeight: 700 }} />
                        )}
                      </Box>
                      <Typography sx={{ fontWeight: 800, fontSize: "1rem" }}>{item.title}</Typography>
                      {item.hook && (
                        <Typography sx={{ fontSize: "0.83rem", color: "#52525b", mt: 0.4 }}>
                          Hook: {item.hook}
                        </Typography>
                      )}
                      {item.youtubeUrl && (
                        <Typography sx={{ fontSize: "0.83rem", mt: 0.5 }}>
                          Live URL:{" "}
                          <a href={item.youtubeUrl} target="_blank" rel="noreferrer" style={{ color: "#1d4ed8", fontWeight: 700 }}>
                            {item.youtubeUrl}
                          </a>
                        </Typography>
                      )}
                      {item.error && (
                        <Typography sx={{ fontSize: "0.8rem", color: "#dc2626", mt: 0.4 }}>Error: {item.error}</Typography>
                      )}
                    </Box>

                    <Box sx={{ display: "flex", flexWrap: "wrap", gap: 1 }}>
                      <Button
                        size="small"
                        variant="outlined"
                        onClick={() => { setSelectedDraft(item); setActiveTab("studio"); }}
                        sx={{ borderRadius: "8px", textTransform: "none", fontWeight: 700 }}
                      >
                        Open in Studio
                      </Button>
                      <Button
                        size="small"
                        variant="outlined"
                        startIcon={<EditIcon />}
                        onClick={() => setEditItem({ ...item, tagsText: (item.tags || []).join(", ") })}
                        sx={{ borderRadius: "8px", textTransform: "none", fontWeight: 700 }}
                      >
                        Edit
                      </Button>
                      {!item.assetUrl && item.format === "short" && (
                        <Button
                          size="small"
                          variant="outlined"
                          disabled={renderingId === item._id}
                          onClick={() => handleRenderShort(item._id)}
                          sx={{ borderRadius: "8px", textTransform: "none", fontWeight: 700 }}
                        >
                          {renderingId === item._id ? "Rendering..." : "Render 9:16"}
                        </Button>
                      )}
                      {item.assetUrl && item.status !== "published" && (
                        <Button
                          size="small"
                          variant="contained"
                          disabled={publishingId === item._id}
                          onClick={() => handlePublishToYouTube(item._id)}
                          sx={{ borderRadius: "8px", textTransform: "none", fontWeight: 700, bgcolor: "#16a34a" }}
                        >
                          {publishingId === item._id ? "Publishing..." : "Publish YT"}
                        </Button>
                      )}
                      <IconButton size="small" color="error" onClick={() => handleDeleteContent(item._id)}>
                        <DeleteOutlineIcon fontSize="small" />
                      </IconButton>
                    </Box>
                  </Box>
                </Paper>
              ))}
            </Box>
          )}
        </Paper>
      )}

      {/* ── TAB 4: SHORTS AUDIO LIBRARY & ACTIVITY LOGS ── */}
      {activeTab === "audio_logs" && (
        <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", md: "1fr 1fr" }, gap: 3 }}>
          <Paper elevation={0} sx={whiteCard}>
            <Typography sx={{ ...titleStyle, fontSize: "1.1rem", mb: 2 }}>
              YouTube Shorts Looped Audio Tracks
            </Typography>
            <Box sx={{ display: "flex", flexDirection: "column", gap: 1.5, mb: 3 }}>
              <TextField label="Track Title" value={songTitle} onChange={(e) => setSongTitle(e.target.value)} sx={field} fullWidth />
              <TextField label="Artist / Mood" value={songArtist} onChange={(e) => setSongArtist(e.target.value)} sx={field} fullWidth />
              <Button variant="outlined" component="label" startIcon={<MusicNoteIcon />} sx={{ borderRadius: "10px", textTransform: "none" }}>
                {songFile ? songFile.name : "Choose MP3 / Audio Track"}
                <input type="file" hidden accept="audio/*" onChange={(e) => setSongFile(e.target.files?.[0] || null)} />
              </Button>
              <Button
                variant="contained"
                disabled={uploadingSong}
                onClick={handleUploadSong}
                sx={{ borderRadius: "10px", textTransform: "none", fontWeight: 700, bgcolor: "#09090b" }}
              >
                {uploadingSong ? "Uploading..." : "Add Track to YouTube Loop"}
              </Button>
            </Box>

            {(config.listedSongs || []).map((song) => (
              <Box key={song._id} sx={{ display: "flex", justifyContent: "space-between", alignItems: "center", p: 1.5, mb: 1, borderRadius: "10px", border: "1px solid #e4e4e7" }}>
                <Box>
                  <Typography sx={{ fontWeight: 700, fontSize: "0.9rem" }}>{song.title}</Typography>
                  <Typography sx={{ fontSize: "0.78rem", color: "#71717a" }}>{song.artist}</Typography>
                </Box>
                <IconButton size="small" color="error" onClick={() => handleDeleteSong(song._id)}>
                  <DeleteOutlineIcon fontSize="small" />
                </IconButton>
              </Box>
            ))}
          </Paper>

          <Paper elevation={0} sx={whiteCard}>
            <Typography sx={{ ...titleStyle, fontSize: "1.1rem", mb: 2 }}>
              Autonomous Engine Activity Log
            </Typography>
            <Box sx={{ maxHeight: "420px", overflowY: "auto", display: "flex", flexDirection: "column", gap: 1.2 }}>
              {activities.map((act) => (
                <Box key={act._id} sx={{ p: 1.5, borderRadius: "10px", bgcolor: "#fafafa", border: "1px solid #e4e4e7" }}>
                  <Typography sx={{ fontSize: "0.72rem", fontWeight: 700, color: "#71717a", textTransform: "uppercase" }}>
                    {act.type} · {new Date(act.createdAt).toLocaleString()}
                  </Typography>
                  <Typography sx={{ fontSize: "0.86rem", color: "#18181b", mt: 0.3 }}>{act.message}</Typography>
                </Box>
              ))}
            </Box>
          </Paper>
        </Box>
      )}

      {/* Shared AI Brain & Free Multi-Provider Gateway Dialog */}
      <AiBrainConnectDialog
        open={claudeModalOpen}
        onClose={() => setClaudeModalOpen(false)}
        claudeStatus={claudeStatus}
        onUpdated={loadOverview}
        notify={notify}
      />

      {/* ── YOUTUBE OAUTH SETUP GUIDE DIALOG ── */}
      <Dialog open={ytOauthSetupOpen} onClose={() => setYtOauthSetupOpen(false)} maxWidth="sm" fullWidth>
        <DialogTitle sx={{ fontWeight: 800 }}>YouTube OAuth Credentials Required</DialogTitle>
        <DialogContent dividers>
          <Alert severity="info" sx={{ mb: 2 }}>
            Google requires OAuth2 credentials in <code>back/.env</code> before redirecting to your YouTube Channel permission screen.
          </Alert>
          <Typography sx={{ fontSize: "0.86rem", color: "#3f3f46", mb: 1.5 }}>
            1. In <strong>Google Cloud Console</strong>, enable <strong>YouTube Data API v3</strong> and create an <strong>OAuth 2.0 Web Client</strong>.
          </Typography>
          <Typography sx={{ fontSize: "0.86rem", color: "#3f3f46", mb: 1.5 }}>
            2. Add this exact Authorized Redirect URI:
            <br />
            <code>http://localhost:5000/api/youtube-agent/oauth/callback</code>
          </Typography>
          <Typography sx={{ fontSize: "0.86rem", color: "#3f3f46", mb: 1 }}>
            3. Add these variables to <code>back/.env</code> and restart <code>node index.js</code>:
          </Typography>
          <Box sx={{ p: 1.5, borderRadius: "10px", bgcolor: "#09090b", color: "#f4f4f5", fontFamily: "monospace", fontSize: "0.78rem", whiteSpace: "pre-wrap" }}>
{`YOUTUBE_CLIENT_ID=your_google_client_id
YOUTUBE_CLIENT_SECRET=your_google_client_secret
YOUTUBE_REDIRECT_URI=http://localhost:5000/api/youtube-agent/oauth/callback
YOUTUBE_API_KEY=your_youtube_api_key_optional`}
          </Box>
        </DialogContent>
        <DialogActions sx={{ p: 2 }}>
          <Button variant="contained" onClick={() => setYtOauthSetupOpen(false)} sx={{ bgcolor: "#09090b", textTransform: "none", fontWeight: 700 }}>
            Got It
          </Button>
        </DialogActions>
      </Dialog>

      {/* ── CHANNEL BIO & BRANDING DIALOG ── */}
      <Dialog open={brandingModalOpen} onClose={() => setBrandingModalOpen(false)} maxWidth="sm" fullWidth>
        <DialogTitle sx={{ fontWeight: 800 }}>Update YouTube Channel Bio &amp; SEO Keywords</DialogTitle>
        <DialogContent dividers sx={{ display: "flex", flexDirection: "column", gap: 2 }}>
          <Alert severity="info">
            YouTube Data API v3 updates your channel&apos;s public About description &amp; SEO keywords directly. Profile pictures must be updated in YouTube Studio / Google Account (and Instagram bio/photo in Instagram App).
          </Alert>
          <TextField
            label="Channel About Description"
            multiline
            rows={4}
            placeholder="Subscribe for daily high-stakes viral experiments, mindset breakdowns & Shorts..."
            value={brandBio}
            onChange={(e) => setBrandBio(e.target.value)}
            sx={field}
            fullWidth
          />
          <TextField
            label="Channel SEO Keywords (comma separated)"
            placeholder="viral shorts, mindset, challenges, productivity"
            value={brandKeywords}
            onChange={(e) => setBrandKeywords(e.target.value)}
            sx={field}
            fullWidth
          />
        </DialogContent>
        <DialogActions sx={{ p: 2 }}>
          <Button onClick={() => setBrandingModalOpen(false)}>Close</Button>
          <Button
            variant="outlined"
            disabled={savingBrand}
            onClick={async () => {
              setSavingBrand(true);
              try {
                const res = await fetch(`${server}/api/youtube-agent/channel-branding`, {
                  method: "PATCH",
                  headers: authHeaders(),
                  body: JSON.stringify({ autoOptimize: true }),
                });
                const data = await safeJson(res);
                if (!res.ok || !data.success) throw new Error(data.error || "Auto-optimize failed.");
                setBrandBio(data.description || "");
                setBrandKeywords(data.keywords || "");
                notify("AI generated & pushed SEO bio + keywords to your YouTube channel!", "success");
              } catch (err) {
                notify(err.message, "error");
              } finally {
                setSavingBrand(false);
              }
            }}
            sx={{ textTransform: "none", fontWeight: 700, borderColor: "#09090b", color: "#09090b" }}
          >
            {savingBrand ? "Updating..." : "⚡ AI Auto-Write & Apply"}
          </Button>
          <Button
            variant="contained"
            disabled={savingBrand}
            onClick={async () => {
              setSavingBrand(true);
              try {
                const res = await fetch(`${server}/api/youtube-agent/channel-branding`, {
                  method: "PATCH",
                  headers: authHeaders(),
                  body: JSON.stringify({ description: brandBio, keywords: brandKeywords }),
                });
                const data = await safeJson(res);
                if (!res.ok || !data.success) throw new Error(data.error || "Update failed.");
                setBrandingModalOpen(false);
                notify("YouTube channel bio updated live!", "success");
              } catch (err) {
                notify(err.message, "error");
              } finally {
                setSavingBrand(false);
              }
            }}
            sx={{ bgcolor: "#09090b", textTransform: "none", fontWeight: 700 }}
          >
            Save Bio
          </Button>
        </DialogActions>
      </Dialog>

      {/* ── EDIT VIDEO DIALOG ── */}
      <Dialog open={Boolean(editItem)} onClose={() => setEditItem(null)} maxWidth="md" fullWidth>
        <DialogTitle sx={{ fontWeight: 800 }}>Edit YouTube Video Package</DialogTitle>
        {editItem && (
          <DialogContent dividers sx={{ display: "flex", flexDirection: "column", gap: 2 }}>
            <TextField label="Title" value={editItem.title || ""} onChange={(e) => setEditItem({ ...editItem, title: e.target.value })} sx={field} fullWidth />
            <TextField label="Hook" value={editItem.hook || ""} onChange={(e) => setEditItem({ ...editItem, hook: e.target.value })} sx={field} fullWidth />
            <TextField label="Thumbnail Text" value={editItem.thumbnailText || ""} onChange={(e) => setEditItem({ ...editItem, thumbnailText: e.target.value })} sx={field} fullWidth />
            <TextField label="Script" multiline rows={5} value={editItem.script || ""} onChange={(e) => setEditItem({ ...editItem, script: e.target.value })} sx={field} fullWidth />
            <TextField label="Description" multiline rows={3} value={editItem.description || ""} onChange={(e) => setEditItem({ ...editItem, description: e.target.value })} sx={field} fullWidth />
            <TextField label="SEO Tags (comma separated)" value={editItem.tagsText || ""} onChange={(e) => setEditItem({ ...editItem, tagsText: e.target.value })} sx={field} fullWidth />
          </DialogContent>
        )}
        <DialogActions sx={{ p: 2 }}>
          <Button onClick={() => setEditItem(null)}>Cancel</Button>
          <Button variant="contained" disabled={savingEdit} onClick={handleSaveEdit} sx={{ bgcolor: "#09090b", fontWeight: 700 }}>
            {savingEdit ? "Saving..." : "Save Changes"}
          </Button>
        </DialogActions>
      </Dialog>

      <Snackbar open={snack.open} autoHideDuration={5000} onClose={() => setSnack({ ...snack, open: false })}>
        <Alert severity={snack.severity} variant="filled" onClose={() => setSnack({ ...snack, open: false })}>
          {snack.text}
        </Alert>
      </Snackbar>
    </Box>
  );
}
