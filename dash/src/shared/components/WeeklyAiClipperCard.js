import React, { useState } from "react";
import {
  Alert,
  Box,
  Button,
  Chip,
  CircularProgress,
  FormControl,
  FormControlLabel,
  InputLabel,
  MenuItem,
  Paper,
  Select,
  Switch,
  TextField,
  Typography,
} from "@mui/material";
import AutoAwesomeIcon from "@mui/icons-material/AutoAwesome";
import CloudUploadIcon from "@mui/icons-material/CloudUpload";
import ContentCutIcon from "@mui/icons-material/ContentCut";
import server from "../environment";

const whiteCard = {
  borderRadius: "16px",
  border: "1px solid #d4d4d8",
  boxShadow: "0 1px 4px rgba(0,0,0,0.03)",
  p: { xs: 2, sm: 3.5 },
  bgcolor: "#ffffff",
  color: "#09090b",
  boxSizing: "border-box",
  overflow: "hidden",
  maxWidth: "100%",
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

export default function WeeklyAiClipperCard({ defaultNiche = "", onCompleted, notify }) {
  const [videoUrl, setVideoUrl] = useState("");
  const [videoFile, setVideoFile] = useState(null);
  const [sourceTitle, setSourceTitle] = useState("");
  const [clipCount, setClipCount] = useState(7);
  const [dailyTimeIST, setDailyTimeIST] = useState("12:00");
  const [publishFirstNow, setPublishFirstNow] = useState(false);
  const [mixBackgroundMusic, setMixBackgroundMusic] = useState(true);
  const [processing, setProcessing] = useState(false);
  const [result, setResult] = useState(null);

  const handleRunClipper = async (e) => {
    e.preventDefault();
    if (!videoFile && !videoUrl.trim()) {
      return notify?.("Paste a direct MP4/Google Drive/Dropbox video link or choose an MP4 file.", "warning");
    }

    setProcessing(true);
    try {
      const formData = new FormData();
      if (videoFile) formData.append("video", videoFile);
      if (videoUrl.trim()) formData.append("videoUrl", videoUrl.trim());
      formData.append("sourceTitle", sourceTitle.trim());
      formData.append("niche", defaultNiche || "");
      formData.append("clipCount", String(clipCount));
      formData.append("dailyTimeIST", dailyTimeIST || "12:00");
      formData.append("publishFirstNow", String(publishFirstNow));
      formData.append("mixBackgroundMusic", String(mixBackgroundMusic));

      const token = localStorage.getItem("token");
      const res = await fetch(`${server}/api/youtube-agent/clip-weekly`, {
        method: "POST",
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        body: formData,
      });

      const rawText = await res.text();
      let data;
      try {
        data = JSON.parse(rawText);
      } catch {
        throw new Error(`Unexpected response (${res.status}). Check that back/index.js is updated.`);
      }

      if (!res.ok || !data.success) {
        throw new Error(data.error || "Weekly video clipping failed.");
      }

      setResult(data);
      setVideoFile(null);
      setVideoUrl("");
      notify?.(data.message || `Created ${data.clipsCreated} daily clips for this week!`, "success");
      await onCompleted?.();
    } catch (err) {
      notify?.(err.message, "error");
    } finally {
      setProcessing(false);
    }
  };

  return (
    <Paper elevation={0} sx={{ ...whiteCard, mb: 3 }} component="form" onSubmit={handleRunClipper}>
      <Box sx={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: 1.5, mb: 1.5 }}>
        <Box sx={{ display: "flex", alignItems: "center", gap: 1.2 }}>
          <ContentCutIcon sx={{ color: "#09090b" }} />
          <Typography sx={{ fontWeight: 800, fontSize: "1.15rem", fontFamily: "'DM Sans', sans-serif" }}>
            🎬 1-Week AI Video Clipper (Long MP4 / Cloud URL → 7 Daily Shorts &amp; Reels)
          </Typography>
        </Box>
        <Chip size="small" label="Groq Whisper + Antigravity + FFmpeg" sx={{ fontWeight: 700, bgcolor: "#dcfce7", color: "#166534" }} />
      </Box>

      <Alert severity="info" sx={{ mb: 2, borderRadius: "10px" }}>
        Upload your 15–60 min MP4 (e.g., from YouTube Studio / podcasts) or paste a direct <strong>Google Drive, Dropbox, AWS S3, or Cloudinary</strong> video URL. AI transcribes the exact audio, finds the <strong>{clipCount} best viral clips</strong> keeping your exact video + speech, adds kinetic captions + Hook Banner + progress bar + optional soft music, and schedules <strong>1 clip/day for {clipCount} days at {dailyTimeIST} IST</strong> to BOTH YouTube Shorts &amp; Instagram Reels. *(Third-party YouTube/Instagram scraping URLs are rejected for copyright/ToS safety.)*
      </Alert>

      <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", md: "1.4fr 1fr" }, gap: 2, mb: 2 }}>
        <TextField
          label="Direct Video URL (Google Drive share link / Dropbox / S3 / MP4)"
          placeholder="https://drive.google.com/file/d/... or https://.../video.mp4"
          value={videoUrl}
          onChange={(e) => setVideoUrl(e.target.value)}
          sx={field}
          fullWidth
        />
        <Button variant="outlined" component="label" startIcon={<CloudUploadIcon />} sx={{ borderRadius: "10px", textTransform: "none", fontWeight: 700, borderColor: "#09090b", color: "#09090b" }}>
          {videoFile ? videoFile.name : "OR Upload Local MP4 / MOV (up to 500MB)"}
          <input type="file" hidden accept="video/*" onChange={(e) => setVideoFile(e.target.files?.[0] || null)} />
        </Button>
      </Box>

      <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", md: "1.4fr 0.8fr 0.7fr auto" }, gap: 2, alignItems: "center", mb: 2 }}>
        <TextField
          label="Source Video Topic / Title (helps AI SEO & tags)"
          placeholder="e.g., 30-Min Productivity Masterclass"
          value={sourceTitle}
          onChange={(e) => setSourceTitle(e.target.value)}
          sx={field}
          fullWidth
        />
        <FormControl fullWidth sx={field}>
          <InputLabel>Clips to Generate</InputLabel>
          <Select label="Clips to Generate" value={clipCount} onChange={(e) => setClipCount(Number(e.target.value))}>
            <MenuItem value={3}>3 Clips (3 Days)</MenuItem>
            <MenuItem value={5}>5 Clips (5 Days)</MenuItem>
            <MenuItem value={7}>7 Clips (Full 1 Week @ 1/day)</MenuItem>
            <MenuItem value={10}>10 Clips (10 Days)</MenuItem>
          </Select>
        </FormControl>
        <TextField
          label="Daily Time (IST)"
          value={dailyTimeIST}
          onChange={(e) => setDailyTimeIST(e.target.value)}
          sx={field}
          fullWidth
        />
        <Button
          type="submit"
          variant="contained"
          startIcon={processing ? <CircularProgress size={16} color="inherit" /> : <AutoAwesomeIcon />}
          disabled={processing}
          sx={{ height: "52px", px: 3, borderRadius: "10px", textTransform: "none", fontWeight: 700, bgcolor: "#09090b", "&:hover": { bgcolor: "#27272a" } }}
        >
          {processing ? "Transcribing & Clipping..." : `Generate ${clipCount}-Day Clips`}
        </Button>
      </Box>

      <Box sx={{ display: "flex", flexWrap: "wrap", gap: 3 }}>
        <FormControlLabel
          control={<Switch checked={publishFirstNow} onChange={(e) => setPublishFirstNow(e.target.checked)} />}
          label="Publish Day #1 Clip Live Immediately (Schedule Days 2–7)"
        />
        <FormControlLabel
          control={<Switch checked={mixBackgroundMusic} onChange={(e) => setMixBackgroundMusic(e.target.checked)} />}
          label="Mix Subtle Background Track Under Speech"
        />
      </Box>

      {result?.clips?.length > 0 && (
        <Box sx={{ mt: 2.5, pt: 2, borderTop: "1px solid #e4e4e7" }}>
          <Typography sx={{ fontWeight: 800, fontSize: "0.95rem", mb: 1.5 }}>
            Scheduled 1-Week Batch ({result.clipsCreated} clips from {result.sourceDurationSec}s video · {result.transcriptSegmentsCount} transcript segments)
          </Typography>
          <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", md: "1fr 1fr" }, gap: 1.5 }}>
            {result.clips.map((c) => (
              <Box key={c.youtubeId} sx={{ p: 1.5, borderRadius: "10px", bgcolor: "#fafafa", border: "1px solid #e4e4e7" }}>
                <Typography sx={{ fontSize: "0.75rem", fontWeight: 700, color: "#52525b" }}>
                  DAY {c.dayIndex} · {c.startSec}s→{c.endSec}s · {c.scheduledForIST}
                </Typography>
                <Typography sx={{ fontWeight: 700, fontSize: "0.9rem", mt: 0.3 }}>{c.title}</Typography>
                <Typography sx={{ fontSize: "0.78rem", mt: 0.4 }}>
                  <a href={c.videoUrl} target="_blank" rel="noreferrer" style={{ color: "#1d4ed8", fontWeight: 700 }}>
                    Preview 9:16 Clip MP4 ↗
                  </a>
                </Typography>
              </Box>
            ))}
          </Box>
        </Box>
      )}
    </Paper>
  );
}
