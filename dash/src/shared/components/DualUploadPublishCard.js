import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Alert,
  Box,
  Button,
  Chip,
  CircularProgress,
  FormControl,
  InputLabel,
  Link,
  MenuItem,
  Paper,
  Select,
  TextField,
  Typography,
} from "@mui/material";
import CloudUploadIcon from "@mui/icons-material/CloudUpload";
import PublishIcon from "@mui/icons-material/Publish";
import CheckCircleIcon from "@mui/icons-material/CheckCircle";
import MovieCreationIcon from "@mui/icons-material/MovieCreation";
import TagIcon from "@mui/icons-material/Tag";
import server from "../environment";

const authHeadersOnly = () => {
  const token = localStorage.getItem("token");
  return token ? { Authorization: `Bearer ${token}` } : {};
};

const parseTagPreview = (raw = "") => {
  const parts = String(raw || "")
    .split(raw.includes(",") ? /[\n,]+/ : /[\n,\s]+/)
    .map((t) => t.trim().replace(/^#+/, "").trim())
    .filter(Boolean);
  const seen = new Set();
  const clean = [];
  for (const p of parts) {
    const k = p.toLowerCase();
    if (!seen.has(k)) {
      seen.add(k);
      clean.push(p);
    }
    if (clean.length >= 15) break;
  }
  return clean;
};

export default function DualUploadPublishCard({ onPublished, notify }) {
  const fileInputRef = useRef(null);
  const [videoFile, setVideoFile] = useState(null);
  const [videoPreviewUrl, setVideoPreviewUrl] = useState("");
  const [videoUrl, setVideoUrl] = useState("");
  const [title, setTitle] = useState("");
  const [caption, setCaption] = useState("");
  const [tags, setTags] = useState("");
  const [publishTarget, setPublishTarget] = useState("both");
  const [format, setFormat] = useState("short");
  const [privacyStatus, setPrivacyStatus] = useState("public");
  const [publishing, setPublishing] = useState(false);
  const [statusInfo, setStatusInfo] = useState(null);
  const [result, setResult] = useState(null);
  const [errorMsg, setErrorMsg] = useState("");

  const fetchStatus = useCallback(async () => {
    try {
      const res = await fetch(`${server}/api/dual-publish/status`, { headers: authHeadersOnly() });
      const data = await res.json();
      if (res.ok && data.success) {
        setStatusInfo(data);
      }
    } catch (_) {}
  }, []);

  useEffect(() => {
    fetchStatus();
  }, [fetchStatus]);

  useEffect(() => {
    return () => {
      if (videoPreviewUrl) URL.revokeObjectURL(videoPreviewUrl);
    };
  }, [videoPreviewUrl]);

  const handleFileChange = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (videoPreviewUrl) URL.revokeObjectURL(videoPreviewUrl);
    setVideoFile(file);
    setVideoPreviewUrl(URL.createObjectURL(file));
    if (!title.trim()) {
      setTitle(file.name.replace(/\.[^/.]+$/, "").replace(/[_-]+/g, " ").trim().slice(0, 95));
    }
  };

  const handlePublish = async () => {
    if (!videoFile && !videoUrl.trim()) {
      const msg = "Please choose a video file from your device or paste a video URL first.";
      setErrorMsg(msg);
      notify?.(msg, "error");
      return;
    }

    setPublishing(true);
    setErrorMsg("");
    setResult(null);

    try {
      const formData = new FormData();
      if (videoFile) formData.append("videoFile", videoFile);
      if (videoUrl.trim()) formData.append("videoUrl", videoUrl.trim());
      formData.append("title", title.trim() || caption.trim() || "New Video");
      formData.append("caption", caption.trim() || title.trim() || "New Video");
      formData.append("tags", tags.trim());
      formData.append("publishTarget", publishTarget);
      formData.append("format", format);
      formData.append("privacyStatus", privacyStatus);

      const res = await fetch(`${server}/api/dual-publish`, {
        method: "POST",
        headers: authHeadersOnly(),
        body: formData,
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || "Upload & publish failed.");
      }

      setResult(data);
      setVideoFile(null);
      if (videoPreviewUrl) {
        URL.revokeObjectURL(videoPreviewUrl);
        setVideoPreviewUrl("");
      }
      setVideoUrl("");
      if (fileInputRef.current) fileInputRef.current.value = "";

      const ytOk = data.youtube?.published;
      const igOk = data.instagram?.published;
      const summaryMsg =
        ytOk && igOk
          ? "Published to BOTH YouTube Shorts and Instagram Reels!"
          : ytOk
          ? "Published to YouTube! Check Instagram status in results below."
          : igOk
          ? "Published to Instagram Reels! Check YouTube status in results below."
          : "Video uploaded and queued.";
      notify?.(summaryMsg, "success");
      onPublished?.(data);
      fetchStatus();
    } catch (err) {
      setErrorMsg(err.message);
      notify?.(err.message, "error");
    } finally {
      setPublishing(false);
    }
  };

  const parsedTags = parseTagPreview(tags);
  const ytReady = Boolean(statusInfo?.youtube?.connected);
  const igReady = Boolean(statusInfo?.instagram?.connected);

  return (
    <Paper
      sx={{
        p: { xs: 2.2, sm: 3.2 },
        mb: 3,
        borderRadius: "16px",
        border: "2px solid #09090b",
        bgcolor: "#ffffff",
        boxShadow: "0 4px 16px rgba(9, 9, 11, 0.06)",
      }}
    >
      <Box sx={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "flex-start", gap: 1.5, mb: 2.2 }}>
        <Box>
          <Box sx={{ display: "flex", alignItems: "center", gap: 1, flexWrap: "wrap" }}>
            <MovieCreationIcon sx={{ color: "#09090b", fontSize: 24 }} />
            <Typography sx={{ fontWeight: 800, fontSize: { xs: "1.08rem", sm: "1.22rem" }, color: "#09090b" }}>
              Upload Video &amp; Tags — Publish to Both YouTube &amp; Instagram
            </Typography>
          </Box>
          <Typography sx={{ fontSize: "0.84rem", color: "#52525b", mt: 0.4 }}>
            Pick a video file (or paste a video URL), enter your title &amp; tags, and click Publish once to post directly to both channels simultaneously.
          </Typography>
        </Box>

        <Box sx={{ display: "flex", flexWrap: "wrap", gap: 1 }}>
          <Chip
            size="small"
            icon={<CheckCircleIcon sx={{ fontSize: 15, color: ytReady ? "#15803d !important" : "#71717a !important" }} />}
            label={ytReady ? `YouTube: ${statusInfo.youtube.handle || statusInfo.youtube.channelTitle || "Connected"}` : "YouTube: Not Connected"}
            sx={{
              fontWeight: 700,
              fontSize: "0.73rem",
              bgcolor: ytReady ? "#dcfce7" : "#f4f4f5",
              color: ytReady ? "#166534" : "#52525b",
            }}
          />
          <Chip
            size="small"
            icon={<CheckCircleIcon sx={{ fontSize: 15, color: igReady ? "#15803d !important" : "#71717a !important" }} />}
            label={igReady ? `Instagram: @${statusInfo.instagram.username || "Connected"}` : "Instagram: Not Connected"}
            sx={{
              fontWeight: 700,
              fontSize: "0.73rem",
              bgcolor: igReady ? "#dcfce7" : "#f4f4f5",
              color: igReady ? "#166534" : "#52525b",
            }}
          />
        </Box>
      </Box>

      {errorMsg && (
        <Alert severity="error" sx={{ mb: 2, borderRadius: "10px" }}>
          {errorMsg}
        </Alert>
      )}

      {result && (
        <Alert severity={result.youtube?.error || result.instagram?.error ? "warning" : "success"} sx={{ mb: 2.2, borderRadius: "10px" }}>
          <Typography sx={{ fontWeight: 700, fontSize: "0.88rem", mb: 0.5 }}>
            Upload Complete
          </Typography>
          <Box sx={{ display: "flex", flexWrap: "wrap", gap: 2, fontSize: "0.84rem" }}>
            {result.youtube && (
              <Box>
                <strong>YouTube:</strong>{" "}
                {result.youtube.published ? (
                  <Link href={result.youtube.url} target="_blank" rel="noreferrer" sx={{ fontWeight: 700 }}>
                    Live Video ↗
                  </Link>
                ) : (
                  <span style={{ color: "#b91c1c" }}>{result.youtube.error || "Saved in queue"}</span>
                )}
              </Box>
            )}
            {result.instagram && (
              <Box>
                <strong>Instagram:</strong>{" "}
                {result.instagram.published ? (
                  <Link href={result.instagram.permalink || "https://www.instagram.com/"} target="_blank" rel="noreferrer" sx={{ fontWeight: 700 }}>
                    Live Reel ↗
                  </Link>
                ) : (
                  <span style={{ color: "#b91c1c" }}>{result.instagram.error || "Saved in queue"}</span>
                )}
              </Box>
            )}
          </Box>
        </Alert>
      )}

      <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", md: "1.1fr 1.4fr" }, gap: 2.5 }}>
        {/* Left: Video File Drop / URL */}
        <Box sx={{ display: "flex", flexDirection: "column", gap: 1.5 }}>
          <input
            ref={fileInputRef}
            type="file"
            accept="video/*,.mp4,.mov,.webm,.mkv"
            style={{ display: "none" }}
            onChange={handleFileChange}
          />
          <Box
            onClick={() => fileInputRef.current?.click()}
            sx={{
              p: 2.5,
              borderRadius: "12px",
              border: videoFile ? "2px solid #09090b" : "2px dashed #d4d4d8",
              bgcolor: "#fafafa",
              cursor: "pointer",
              textAlign: "center",
              "&:hover": { borderColor: "#09090b", bgcolor: "#f4f4f5" },
            }}
          >
            <CloudUploadIcon sx={{ fontSize: 34, color: "#09090b", mb: 0.5 }} />
            <Typography sx={{ fontWeight: 800, fontSize: "0.92rem", color: "#09090b" }}>
              {videoFile ? videoFile.name : "Click to Select Video File (.mp4, .mov, .webm)"}
            </Typography>
            <Typography sx={{ fontSize: "0.76rem", color: "#71717a", mt: 0.4 }}>
              {videoFile
                ? `${(videoFile.size / (1024 * 1024)).toFixed(1)} MB ready to upload`
                : "Max 500MB · Recommended 9:16 vertical MP4 for Shorts + Reels"}
            </Typography>
          </Box>

          {(videoPreviewUrl || videoUrl) && (
            <Box sx={{ borderRadius: "12px", overflow: "hidden", bgcolor: "#09090b", maxHeight: 230 }}>
              <video
                src={videoPreviewUrl || videoUrl}
                controls
                muted
                style={{ width: "100%", maxHeight: 230, objectFit: "contain", display: "block" }}
              />
            </Box>
          )}

          <TextField
            label="Or Paste Direct Video URL (.mp4)"
            placeholder="https://res.cloudinary.com/.../video.mp4"
            value={videoUrl}
            onChange={(e) => setVideoUrl(e.target.value)}
            size="small"
            fullWidth
          />
        </Box>

        {/* Right: Title, Caption, Tags & Target */}
        <Box sx={{ display: "flex", flexDirection: "column", gap: 1.8 }}>
          <TextField
            label="Video Title (YouTube Shorts / Reel Topic)"
            placeholder="e.g. 3 Habits That Double Focus Every Morning"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            size="small"
            fullWidth
          />

          <TextField
            label="Caption / Description (Instagram Caption + YouTube Description)"
            placeholder="Write the caption viewers see on Instagram & YouTube..."
            value={caption}
            onChange={(e) => setCaption(e.target.value)}
            multiline
            rows={3}
            size="small"
            fullWidth
          />

          <Box>
            <TextField
              label="Tags (Comma-separated — sent as YouTube Tags & Instagram #Hashtags)"
              placeholder="e.g. motivation, discipline, shorts, reels, mindset"
              value={tags}
              onChange={(e) => setTags(e.target.value)}
              size="small"
              fullWidth
            />
            {parsedTags.length > 0 && (
              <Box sx={{ display: "flex", flexWrap: "wrap", gap: 0.6, mt: 1 }}>
                {parsedTags.map((tag) => (
                  <Chip
                    key={tag}
                    size="small"
                    icon={<TagIcon sx={{ fontSize: "13px !important" }} />}
                    label={`#${tag.replace(/\s+/g, "")}`}
                    sx={{ fontSize: "0.72rem", fontWeight: 600, bgcolor: "#f4f4f5", color: "#09090b" }}
                  />
                ))}
              </Box>
            )}
          </Box>

          <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", sm: "1fr 1fr 1fr" }, gap: 1.5 }}>
            <FormControl size="small" fullWidth>
              <InputLabel>Publish To</InputLabel>
              <Select label="Publish To" value={publishTarget} onChange={(e) => setPublishTarget(e.target.value)}>
                <MenuItem value="both">Both YouTube &amp; Instagram</MenuItem>
                <MenuItem value="youtube">YouTube Only</MenuItem>
                <MenuItem value="instagram">Instagram Only</MenuItem>
              </Select>
            </FormControl>

            <FormControl size="small" fullWidth>
              <InputLabel>Format</InputLabel>
              <Select label="Format" value={format} onChange={(e) => setFormat(e.target.value)}>
                <MenuItem value="short">9:16 Short / Reel</MenuItem>
                <MenuItem value="long">16:9 Landscape</MenuItem>
              </Select>
            </FormControl>

            <FormControl size="small" fullWidth>
              <InputLabel>YouTube Privacy</InputLabel>
              <Select label="YouTube Privacy" value={privacyStatus} onChange={(e) => setPrivacyStatus(e.target.value)}>
                <MenuItem value="public">Public</MenuItem>
                <MenuItem value="unlisted">Unlisted</MenuItem>
                <MenuItem value="private">Private</MenuItem>
              </Select>
            </FormControl>
          </Box>

          <Button
            variant="contained"
            size="large"
            onClick={handlePublish}
            disabled={publishing}
            startIcon={publishing ? <CircularProgress size={18} color="inherit" /> : <PublishIcon />}
            sx={{
              mt: "auto",
              py: 1.4,
              borderRadius: "12px",
              textTransform: "none",
              fontWeight: 800,
              fontSize: "0.98rem",
              bgcolor: "#09090b",
              color: "#ffffff",
              "&:hover": { bgcolor: "#27272a" },
            }}
          >
            {publishing
              ? "Uploading & Publishing..."
              : publishTarget === "both"
              ? "Publish to Both YouTube & Instagram"
              : publishTarget === "youtube"
              ? "Publish to YouTube"
              : "Publish to Instagram"}
          </Button>
        </Box>
      </Box>
    </Paper>
  );
}
