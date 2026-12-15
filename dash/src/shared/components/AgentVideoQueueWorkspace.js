import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Alert,
  Avatar,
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
  Link,
  MenuItem,
  Paper,
  Select,
  Snackbar,
  TextField,
  Typography,
} from "@mui/material";
import PeopleAltOutlinedIcon from "@mui/icons-material/PeopleAltOutlined";
import VisibilityIcon from "@mui/icons-material/Visibility";
import ArrowDownwardIcon from "@mui/icons-material/ArrowDownward";
import ArrowUpwardIcon from "@mui/icons-material/ArrowUpward";
import CloudUploadIcon from "@mui/icons-material/CloudUpload";
import DeleteOutlineIcon from "@mui/icons-material/DeleteOutline";
import EditIcon from "@mui/icons-material/Edit";
import LinkIcon from "@mui/icons-material/Link";
import LinkOffIcon from "@mui/icons-material/LinkOff";
import MergeTypeIcon from "@mui/icons-material/MergeType";
import MovieCreationIcon from "@mui/icons-material/MovieCreation";
import PauseIcon from "@mui/icons-material/Pause";
import PlayArrowIcon from "@mui/icons-material/PlayArrow";
import PublishIcon from "@mui/icons-material/Publish";
import QueueIcon from "@mui/icons-material/Queue";
import RefreshIcon from "@mui/icons-material/Refresh";
import ScheduleIcon from "@mui/icons-material/Schedule";
import SmartDisplayIcon from "@mui/icons-material/SmartDisplay";
import CameraAltIcon from "@mui/icons-material/CameraAlt";
import SyncIcon from "@mui/icons-material/Sync";
import VpnKeyIcon from "@mui/icons-material/VpnKey";
import server from "../environment";

const jsonHeaders = () => {
  const token = localStorage.getItem("token");
  return {
    "Content-Type": "application/json",
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
};

const authOnlyHeaders = () => {
  const token = localStorage.getItem("token");
  return token ? { Authorization: `Bearer ${token}` } : {};
};

async function safeParseJson(res) {
  const raw = await res.text();
  try {
    return JSON.parse(raw);
  } catch (_) {
    const looksLikeHtml = /^\s*</.test(raw);
    if (looksLikeHtml) {
      throw new Error(
        `Backend route unavailable (HTTP ${res.status}). Restart the backend server ('node index.js') to load the latest routes.`
      );
    }
    throw new Error(raw?.slice(0, 160) || `Invalid server response (HTTP ${res.status})`);
  }
}

const cardStyle = {
  borderRadius: "16px",
  border: "1px solid #e4e4e7",
  boxShadow: "0 1px 4px rgba(0,0,0,0.03)",
  p: { xs: 1.75, sm: 3 },
  bgcolor: "#ffffff",
  color: "#09090b",
  boxSizing: "border-box",
  maxWidth: "100%",
  minWidth: 0,
  overflowX: "hidden",
};

const headingStyle = {
  fontFamily: "'DM Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
  fontWeight: 800,
  color: "#09090b",
  letterSpacing: "-0.4px",
};

export default function AgentVideoQueueWorkspace({ platform = "youtube" }) {
  const isYT = platform === "youtube";
  const apiBase = isYT ? `${server}/api/youtube-agent` : `${server}/api/instagram-agent`;

  const [loading, setLoading] = useState(true);
  const [config, setConfig] = useState({ running: false, dailyPostTime: "12:00", defaultPrivacyStatus: "public" });
  const [account, setAccount] = useState({});
  const [queue, setQueue] = useState([]);
  const [published, setPublished] = useState([]);
  const [activities, setActivities] = useState([]);
  const [snack, setSnack] = useState({ open: false, text: "", severity: "success" });
  const notify = (text, severity = "success") => setSnack({ open: true, text, severity });

  // Active upload workspace section: "merged" | "single"
  const [uploadSection, setUploadSection] = useState("merged");

  // ── SECTION 1: MULTI-CLIP SEQUENCE MERGER ──
  const mergedInputRef = useRef(null);
  const [mergedClips, setMergedClips] = useState([]); // { id, file, name, size }
  const [mergedTitle, setMergedTitle] = useState("");
  const [mergedCaption, setMergedCaption] = useState("");
  const [mergedTags, setMergedTags] = useState("");
  const [mergedFormat, setMergedFormat] = useState("short"); // YT: "short" | "long"
  const [mergedPrivacy, setMergedPrivacy] = useState("public");
  const [mergedPostType, setMergedPostType] = useState("reel"); // IG: "reel" | "story"
  const [mergedQueuePos, setMergedQueuePos] = useState("");
  const [submittingMerged, setSubmittingMerged] = useState(false);
  const [uploadStatusText, setUploadStatusText] = useState("");

  // ── SECTION 2: SINGLE CLIP / BATCH QUEUE UPLOADER ──
  const singleInputRef = useRef(null);
  const [singleClips, setSingleClips] = useState([]); // { id, file, title, size }
  const [singleVideoUrl, setSingleVideoUrl] = useState("");
  const [singleTitle, setSingleTitle] = useState("");
  const [singleCaption, setSingleCaption] = useState("");
  const [singleTags, setSingleTags] = useState("");
  const [singleFormat, setSingleFormat] = useState("short");
  const [singlePrivacy, setSinglePrivacy] = useState("public");
  const [singlePostType, setSinglePostType] = useState("reel");
  const [singleQueuePos, setSingleQueuePos] = useState("");
  const [submittingSingle, setSubmittingSingle] = useState(false);

  // ── QUEUE / SCHEDULE CONTROLS ──
  const [togglingAuto, setTogglingAuto] = useState(false);
  const [savingTime, setSavingTime] = useState(false);
  const [busyId, setBusyId] = useState("");
  const [positionInputs, setPositionInputs] = useState({});
  const [editItem, setEditItem] = useState(null);
  const [editForm, setEditForm] = useState({ title: "", caption: "", tags: "", queuePosition: 1 });
  const [savingEdit, setSavingEdit] = useState(false);

  // ── YOUTUBE OAUTH ──
  const [syncingChannel, setSyncingChannel] = useState(false);
  const [refreshingToken, setRefreshingToken] = useState(false);
  const [tokenModalOpen, setTokenModalOpen] = useState(false);
  const [pastedToken, setPastedToken] = useState("");

  const loadOverview = useCallback(
    async (forceRefresh = false) => {
      try {
        const suffix = forceRefresh ? "?refresh=1" : "";
        const res = await fetch(`${apiBase}/overview${suffix}`, { headers: jsonHeaders() });
        const data = await safeParseJson(res);
        if (!res.ok) throw new Error(data.error || "Failed to load agent overview.");
        setConfig(data.config || { running: false, dailyPostTime: "12:00", defaultPrivacyStatus: "public" });
        if (data.account) setAccount(data.account);
        setQueue(data.queue || []);
        setPublished(data.published || []);
        setActivities(data.activities || []);

        const nextInputs = {};
        (data.queue || []).forEach((item) => {
          nextInputs[item._id] = String(item.queuePosition || "");
        });
        setPositionInputs(nextInputs);
      } catch (err) {
        notify(err.message, "error");
      } finally {
        setLoading(false);
      }
    },
    [apiBase]
  );

  const handleSyncInstagram = async () => {
    setSyncingChannel(true);
    try {
      const res = await fetch(`${apiBase}/sync-account`, { method: "POST", headers: jsonHeaders() });
      const data = await safeParseJson(res);
      if (!res.ok || !data.success) throw new Error(data.error || "Instagram sync failed.");
      if (data.account) setAccount(data.account);
      notify("Instagram followers & account details refreshed.");
    } catch (err) {
      notify(err.message, "error");
    } finally {
      setSyncingChannel(false);
    }
  };

  const handleRefreshInstagramToken = async (overrideToken = "") => {
    setRefreshingToken(true);
    try {
      const res = await fetch(`${apiBase}/refresh-token`, {
        method: "POST",
        headers: jsonHeaders(),
        body: JSON.stringify(overrideToken ? { accessToken: overrideToken.trim() } : {}),
      });
      const data = await safeParseJson(res);
      if (!res.ok || !data.success) throw new Error(data.error || "Token refresh failed.");
      if (data.overview) {
        setConfig(data.overview.config || config);
        if (data.overview.account) setAccount(data.overview.account);
        setActivities(data.overview.activities || []);
      }
      setTokenModalOpen(false);
      setPastedToken("");
      notify(data.message || "Instagram token refreshed successfully!");
    } catch (err) {
      notify(err.message, "error");
    } finally {
      setRefreshingToken(false);
    }
  };

  useEffect(() => {
    loadOverview();
  }, [loadOverview]);

  // Helper to move item in a local clip list
  const moveLocalClip = (setter, idx, delta) => {
    setter((prev) => {
      const target = idx + delta;
      if (target < 0 || target >= prev.length) return prev;
      const copy = [...prev];
      const [item] = copy.splice(idx, 1);
      copy.splice(target, 0, item);
      return copy;
    });
  };

  const readFileBufferMobile = async (fileObj) => {
    try {
      const b1 = await fileObj.arrayBuffer();
      if (b1 && b1.byteLength > 0) return b1;
    } catch (_) {}
    if (typeof Response !== "undefined") {
      try {
        const b2 = await new Response(fileObj).arrayBuffer();
        if (b2 && b2.byteLength > 0) return b2;
      } catch (_) {}
    }
    if (typeof FileReader !== "undefined") {
      try {
        const b3 = await new Promise((resolve, reject) => {
          const fr = new FileReader();
          fr.onload = () => resolve(fr.result);
          fr.onerror = () => reject(fr.error || new Error("FileReader failed"));
          fr.readAsArrayBuffer(fileObj);
        });
        if (b3 && b3.byteLength > 0) return b3;
      } catch (_) {}
    }
    return null;
  };

  // Materialize Android/iOS gallery File handles into in-memory Blobs immediately on selection
  // so mobile Chrome/Safari never throws net::ERR_UPLOAD_FILE_CHANGED later during upload.
  const materializeMobileFiles = async (fileList) => {
    const rawFiles = Array.from(fileList || []).filter((f) => f && f.size > 0);
    const out = [];
    for (let i = 0; i < rawFiles.length; i += 1) {
      const f = rawFiles[i];
      let safeBlob = f;
      let isBuffered = false;
      if (f.size <= 95 * 1024 * 1024) {
        if (isYT) {
          const buf = await readFileBufferMobile(f);
          if (buf && buf.byteLength > 0) {
            safeBlob = new Blob([buf], { type: f.type || "video/mp4" });
            isBuffered = true;
          } else {
            notify(`Cannot read "${f.name || "selected clip"}" from phone storage. Copy/download it locally and re-select.`, "error");
            continue;
          }
        } else {
          try {
            const buf = await f.arrayBuffer();
            safeBlob = new Blob([buf], { type: f.type || "video/mp4" });
            isBuffered = true;
          } catch (_) {
            safeBlob = f;
          }
        }
      }
      const name = f.name || `Clip_${Date.now()}_${i + 1}.mp4`;
      out.push({
        id: `${Date.now()}_${i}_${name}_${Math.random().toString(36).slice(2, 6)}`,
        file: safeBlob,
        isBuffered,
        name,
        title: name.replace(/\.[^/.]+$/, "").replace(/[_-]+/g, " ").trim().slice(0, 95),
        size: safeBlob.size || f.size,
      });
    }
    return out;
  };

  // ── MERGED CLIPS HANDLERS ──
  const handleSelectMergedClips = async (e) => {
    const prepared = await materializeMobileFiles(e.target.files);
    if (!prepared.length) return;
    setMergedClips((prev) => [...prev, ...prepared]);
  };

  const ensureBackendAwake = async () => {
    const deadline = Date.now() + 75 * 1000;
    let lastErr = "";
    while (Date.now() < deadline) {
      try {
        const res = await fetch(`${server}/health`, { cache: "no-store" });
        if (res.ok) return true;
        lastErr = `HTTP ${res.status}`;
      } catch (e) {
        lastErr = e?.message || "Network error";
      }
      await new Promise((r) => setTimeout(r, 3000));
    }
    throw new Error(`Backend server unavailable (${lastErr}). Please retry in a few seconds.`);
  };

  const pollBackgroundJob = async (jobId) => {
    const deadline = Date.now() + 10 * 60 * 1000;
    let transientErrors = 0;
    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 2000));
      try {
        const pollRes = await fetch(`${apiBase}/merge-jobs/${jobId}`, {
          headers: jsonHeaders(),
        });
        const pollData = await safeParseJson(pollRes);
        transientErrors = 0;
        if (pollRes.status === 404) {
          throw new Error(pollData.error || "Job expired before completion.");
        }
        if (pollData.status === "completed") {
          return pollData;
        }
        if (pollData.status === "failed" || !pollRes.ok) {
          throw new Error(pollData.error || "Video processing failed on server.");
        }
      } catch (pollErr) {
        if (pollErr.message && !/failed to fetch|network|http 50[234]/i.test(pollErr.message)) {
          throw pollErr;
        }
        transientErrors += 1;
        if (transientErrors >= 6) {
          throw new Error(`[Status Poll] ${pollErr.message || "Lost connection while checking progress."}`);
        }
      }
    }
    throw new Error("Processing is taking longer than expected. Refresh in a minute to check your queue.");
  };

  const uploadChunkXhr = (url, formData, headers = {}, onProgress, timeoutMs = 95000) =>
    new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open("POST", url, true);
      xhr.timeout = timeoutMs;
      Object.entries(headers).forEach(([k, v]) => {
        if (v !== undefined && v !== null) xhr.setRequestHeader(k, String(v));
      });
      if (xhr.upload && typeof onProgress === "function") {
        xhr.upload.onprogress = (ev) => {
          if (ev.lengthComputable && ev.total > 0) {
            onProgress(ev.loaded / ev.total);
          }
        };
      }
      xhr.onload = () => {
        const raw = xhr.responseText || "";
        let parsed = null;
        try {
          parsed = JSON.parse(raw);
        } catch (_) {}
        resolve({ ok: xhr.status >= 200 && xhr.status < 300, status: xhr.status, data: parsed, raw });
      };
      xhr.onerror = () => reject(new Error("Network connection dropped during upload"));
      xhr.ontimeout = () => reject(new Error("Upload chunk timed out on slow network"));
      xhr.onabort = () => reject(new Error("Upload was aborted"));
      xhr.send(formData);
    });

  const fetchCloudinarySignWithRetry = async () => {
    let lastErr = null;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        const signRes = await fetch(`${apiBase}/cloudinary-sign`, { headers: jsonHeaders(), cache: "no-store" });
        const sig = await safeParseJson(signRes);
        if (signRes.ok && sig.signature) {
          return sig;
        }
        lastErr = new Error(sig.error || `Upload sign HTTP ${signRes.status}`);
      } catch (err) {
        lastErr = err;
      }
      if (attempt < 2) {
        await new Promise((r) => setTimeout(r, 900 * (attempt + 1)));
        await ensureBackendAwake().catch(() => {});
      }
    }
    throw lastErr || new Error("Could not prepare direct video upload.");
  };

  const uploadSingleClipToCloudinary = async (c, idx, totalClips, sig, onStatus) => {
    if (c.size > 98 * 1024 * 1024) {
      throw new Error(`Clip "${c.name}" is ${(c.size / (1024 * 1024)).toFixed(0)} MB (max 98 MB per clip on cloud upload).`);
    }

    const CHUNK_SIZE = isYT ? Math.floor(5.3 * 1024 * 1024) : 6 * 1024 * 1024;
    const uploadEndpoint = `https://api.cloudinary.com/v1_1/${sig.cloudName}/video/upload`;
    const fileObj = c.file;
    const totalSize = fileObj.size || c.size;
    const uniqueId = `mob_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 8)}`;
    let clipUrl = "";

    for (let start = 0; start < totalSize; start += CHUNK_SIZE) {
      const end = Math.min(start + CHUNK_SIZE, totalSize);
      const isChunked = totalSize > CHUNK_SIZE;
      const partBlob = isChunked ? fileObj.slice(start, end, fileObj.type || "video/mp4") : fileObj;

      let chunkRes = null;
      let lastChunkErr = null;
      for (let attempt = 0; attempt < 3; attempt += 1) {
        try {
          const cfd = new FormData();
          cfd.append("file", partBlob, c.name || `clip_${idx + 1}.mp4`);
          cfd.append("api_key", sig.apiKey);
          cfd.append("timestamp", String(sig.timestamp));
          cfd.append("signature", sig.signature);
          cfd.append("folder", sig.folder);

          const headers = isChunked
            ? {
                "X-Unique-Upload-Id": uniqueId,
                "Content-Range": `bytes ${start}-${end - 1}/${totalSize}`,
              }
            : {};

          if (isYT && attempt === 2 && typeof fetch === "function") {
            const fRes = await fetch(uploadEndpoint, {
              method: "POST",
              headers,
              body: cfd,
              cache: "no-store",
            });
            const fData = await safeParseJson(fRes).catch(() => null);
            chunkRes = { ok: fRes.ok, status: fRes.status, data: fData };
          } else {
            chunkRes = await uploadChunkXhr(uploadEndpoint, cfd, headers, (chunkFrac) => {
              const overallBytes = start + chunkFrac * (end - start);
              const pct = Math.min(99, Math.round((overallBytes / Math.max(1, totalSize)) * 100));
              if (onStatus) onStatus(`Uploading ${idx + 1}/${totalClips} (${pct}%)...`);
            });
          }
          if (chunkRes.ok) break;
          lastChunkErr = new Error(chunkRes.data?.error?.message || `Cloud upload HTTP ${chunkRes.status}`);
        } catch (err) {
          lastChunkErr = err;
        }
        await new Promise((r) => setTimeout(r, 1000 * (attempt + 1)));
      }

      if (!chunkRes || !chunkRes.ok) {
        throw lastChunkErr || new Error(`Failed uploading clip #${idx + 1}.`);
      }
      if (chunkRes.data?.secure_url) {
        clipUrl = chunkRes.data.secure_url;
      }
    }

    if (!clipUrl) {
      throw new Error(`Cloud upload did not return URL for clip #${idx + 1}.`);
    }
    return clipUrl;
  };

  const stageClipsDirectToCloudinary = async (clips, onStatus) => {
    const sig = await fetchCloudinarySignWithRetry();
    const urls = [];
    for (let i = 0; i < clips.length; i += 1) {
      urls.push(await uploadSingleClipToCloudinary(clips[i], i, clips.length, sig, onStatus));
    }
    return urls;
  };

  const postAgentWithRetry = async (url, buildInit, extraContext = "") => {
    let resStatus = 0;
    let data = null;
    let lastErr = null;

    // Refresh socket before backend submit in case mobile carrier dropped idle TCP during multi-second upload
    await ensureBackendAwake();

    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        const init = buildInit();
        // On final attempt, use XHR as a fallback if mobile Chrome fetch hits HTTP/2 stream reset
        if (attempt === 2) {
          const xhrRes = await uploadChunkXhr(url, init.body, init.headers || {});
          resStatus = xhrRes.status;
          data = xhrRes.data;
          if (!xhrRes.ok && resStatus >= 502 && resStatus <= 504) {
            lastErr = new Error(`HTTP ${resStatus}`);
            await ensureBackendAwake();
            continue;
          }
          if (!data) {
            throw new Error(`Backend route unavailable (HTTP ${resStatus}).`);
          }
          break;
        }

        const res = await fetch(url, { ...init, cache: "no-store" });
        resStatus = res.status;
        if (res.status >= 502 && res.status <= 504 && attempt < 2) {
          lastErr = new Error(`HTTP ${res.status}`);
          await ensureBackendAwake();
          continue;
        }
        data = await safeParseJson(res);
        break;
      } catch (uploadErr) {
        lastErr = uploadErr;
        if (attempt < 2) {
          await new Promise((r) => setTimeout(r, 1200 * (attempt + 1)));
          await ensureBackendAwake();
          continue;
        }
        const prefix = extraContext ? `[${extraContext}] ` : "";
        throw new Error(`${prefix}[Backend Submit] ${uploadErr?.message || "Failed to reach server"}`);
      }
    }

    if (!data || resStatus >= 400 || !data.success) {
      throw new Error(data?.error || lastErr?.message || `Request failed (HTTP ${resStatus || "unknown"}).`);
    }
    if (data.async && data.jobId) {
      setUploadStatusText("Merging & optimizing...");
      data = await pollBackgroundJob(data.jobId);
    }
    return data;
  };

  const blobToBase64Chunk = async (blobSlice) => {
    const buf = await readFileBufferMobile(blobSlice);
    if (!buf || !buf.byteLength) {
      throw new Error("Could not read video chunk from device memory.");
    }
    const bytes = new Uint8Array(buf);
    let binary = "";
    const step = 8192;
    for (let off = 0; off < bytes.length; off += step) {
      binary += String.fromCharCode.apply(null, bytes.subarray(off, Math.min(off + step, bytes.length)));
    }
    return btoa(binary);
  };

  const stageYouTubeClipsViaMicroChunks = async (clips, onStatus, clipOffset = 0, totalDisplay = clips.length) => {
    const MICRO_CHUNK_SIZE = 256 * 1024;
    const stagedUploadIds = [];
    const baseAuth = authOnlyHeaders();
    let preferJsonChunks = false;

    for (let i = 0; i < clips.length; i += 1) {
      const c = clips[i];
      const displayIdx = clipOffset + i + 1;
      if (c.size > 450 * 1024 * 1024) {
        throw new Error(`Clip "${c.name}" is too large (${(c.size / (1024 * 1024)).toFixed(0)} MB, max 450 MB).`);
      }

      const fileObj = c.file;
      const totalSize = fileObj.size || c.size;
      const totalChunks = Math.max(1, Math.ceil(totalSize / MICRO_CHUNK_SIZE));
      const uploadId = `yt_${Date.now()}_${clipOffset + i}_${Math.random().toString(36).slice(2, 8)}`;

      for (let chunkIndex = 0; chunkIndex < totalChunks; chunkIndex += 1) {
        const start = chunkIndex * MICRO_CHUNK_SIZE;
        const end = Math.min(start + MICRO_CHUNK_SIZE, totalSize);
        const chunkBlob = fileObj.slice(start, end, fileObj.type || "video/mp4");
        const formUrl = `${apiBase}/upload-chunk-form?uploadId=${encodeURIComponent(uploadId)}&chunkIndex=${chunkIndex}&totalChunks=${totalChunks}`;
        const jsonUrl = `${apiBase}/upload-chunk-json`;

        let uploadedOk = false;
        let lastChunkErr = null;
        for (let attempt = 0; attempt < 7; attempt += 1) {
          try {
            const updateProgress = (frac = 1) => {
              const overallBytes = start + frac * (end - start);
              const pct = Math.min(99, Math.round((overallBytes / Math.max(1, totalSize)) * 100));
              if (onStatus) onStatus(`Safe Upload ${displayIdx}/${totalDisplay} (${pct}%)...`);
            };

            const useJsonThisAttempt = preferJsonChunks || attempt >= 1;
            if (useJsonThisAttempt) {
              const dataB64 = await blobToBase64Chunk(chunkBlob);
              const payloadStr = JSON.stringify({ uploadId, chunkIndex, totalChunks, dataB64 });

              if (attempt % 2 === 1) {
                const xhrRes = await uploadChunkXhr(jsonUrl, payloadStr, jsonHeaders(), updateProgress, 35000);
                if (xhrRes.ok && xhrRes.data?.success) {
                  preferJsonChunks = true;
                  uploadedOk = true;
                  break;
                }
                lastChunkErr = new Error(xhrRes.data?.error || `JSON Chunk HTTP ${xhrRes.status}`);
              } else {
                const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
                const timer = controller ? setTimeout(() => controller.abort(), 35000) : null;
                try {
                  const res = await fetch(jsonUrl, {
                    method: "POST",
                    headers: jsonHeaders(),
                    body: payloadStr,
                    cache: "no-store",
                    ...(controller ? { signal: controller.signal } : {}),
                  });
                  if (timer) clearTimeout(timer);
                  const parsed = await safeParseJson(res);
                  if (res.ok && parsed.success) {
                    preferJsonChunks = true;
                    uploadedOk = true;
                    updateProgress(1);
                    break;
                  }
                  lastChunkErr = new Error(parsed.error || `JSON Chunk HTTP ${res.status}`);
                } catch (fetchErr) {
                  if (timer) clearTimeout(timer);
                  throw fetchErr;
                }
              }
            } else {
              const cfd = new FormData();
              cfd.append("chunk", chunkBlob, `part_${chunkIndex}.bin`);
              const xhrRes = await uploadChunkXhr(formUrl, cfd, baseAuth, updateProgress, 35000);
              if (xhrRes.ok && xhrRes.data?.success) {
                uploadedOk = true;
                break;
              }
              lastChunkErr = new Error(xhrRes.data?.error || `Chunk HTTP ${xhrRes.status}`);
            }
          } catch (err) {
            lastChunkErr = err;
          }
          const waits = [500, 1000, 2000, 3000, 4500, 6000];
          await new Promise((r) => setTimeout(r, waits[Math.min(attempt, waits.length - 1)]));
          if (attempt >= 1) {
            await ensureBackendAwake().catch(() => {});
          }
        }

        if (!uploadedOk) {
          throw new Error(
            `[Safe Chunk ${chunkIndex + 1}/${totalChunks} mem=${c.isBuffered ? 1 : 0}] ${lastChunkErr?.message || "Connection dropped during upload."}`
          );
        }
      }

      stagedUploadIds.push({
        uploadId,
        totalChunks,
        filename: c.name || `clip_${clipOffset + i + 1}.mp4`,
      });
    }

    return stagedUploadIds;
  };

  const stageOrPrepareClips = async (clips, onStatus) => {
    if (!clips.length) return { urls: null, stagedUploadIds: null, clipSources: null, stageError: "" };
    const totalBytes = clips.reduce((acc, c) => acc + (Number(c.size) || 0), 0);

    if (isYT) {
      let sig = null;
      try {
        sig = await fetchCloudinarySignWithRetry();
      } catch (_) {
        sig = null;
      }

      const sources = [];
      for (let i = 0; i < clips.length; i += 1) {
        const c = clips[i];
        let uploadedViaCloudinary = false;
        if (sig) {
          try {
            if (onStatus) onStatus(`Uploading ${i + 1}/${clips.length}...`);
            const url = await uploadSingleClipToCloudinary(c, i, clips.length, sig, onStatus);
            sources.push({ kind: "url", url, filename: c.name || `clip_${i + 1}.mp4` });
            uploadedViaCloudinary = true;
          } catch (_) {
            uploadedViaCloudinary = false;
          }
        }
        if (!uploadedViaCloudinary) {
          if (onStatus) onStatus(`Safe Upload ${i + 1}/${clips.length} (0%)...`);
          const [staged] = await stageYouTubeClipsViaMicroChunks([c], onStatus, i, clips.length);
          sources.push({ kind: "staged", ...staged });
        }
      }

      if (sources.every((s) => s.kind === "url")) {
        return { urls: sources.map((s) => s.url), stagedUploadIds: null, clipSources: null, stageError: "" };
      }
      if (sources.every((s) => s.kind === "staged")) {
        return { urls: null, stagedUploadIds: sources, clipSources: null, stageError: "" };
      }
      return { urls: null, stagedUploadIds: null, clipSources: sources, stageError: "" };
    }

    try {
      if (onStatus) onStatus(`Uploading 1/${clips.length}...`);
      const urls = await stageClipsDirectToCloudinary(clips, onStatus);
      return { urls, stagedUploadIds: null, clipSources: null, stageError: "" };
    } catch (stageErr) {
      const msg = stageErr?.message || "Clip upload failed";
      if (totalBytes > 15 * 1024 * 1024) {
        throw new Error(`[Direct Upload] ${msg}`);
      }
      return { urls: null, stagedUploadIds: null, clipSources: null, stageError: msg };
    }
  };

  const handleSubmitMerged = async (mode) => {
    if (!mergedClips.length) {
      notify("Select 2 or more clips (in sequence) to merge.", "error");
      return;
    }
    setSubmittingMerged(true);
    setUploadStatusText("Waking server...");
    try {
      await ensureBackendAwake();
      const { urls: stagedClipUrls, stagedUploadIds, clipSources, stageError } = await stageOrPrepareClips(mergedClips, setUploadStatusText);
      setUploadStatusText(mode === "publish_now" ? "Merging & Publishing..." : "Merging & Queuing...");

      const data = await postAgentWithRetry(
        `${apiBase}/upload-merged`,
        () => {
          if (stagedClipUrls || (isYT && (stagedUploadIds?.length || clipSources?.length))) {
            return {
              method: "POST",
              headers: jsonHeaders(),
              body: JSON.stringify({
                ...(stagedClipUrls ? { clipUrls: stagedClipUrls } : {}),
                ...(isYT && stagedUploadIds?.length ? { stagedUploadIds } : {}),
                ...(isYT && clipSources?.length ? { clipSources } : {}),
                title: mergedTitle.trim() || "Merged Story Video",
                ...(isYT
                  ? {
                      description: mergedCaption.trim(),
                      format: mergedFormat,
                      privacyStatus: mergedPrivacy,
                    }
                  : {
                      caption: mergedCaption.trim(),
                      postType: mergedPostType,
                      aspectRatio: mergedFormat === "long" ? "16:9" : "9:16",
                    }),
                tags: mergedTags.trim(),
                mode,
                asyncMerge: "1",
                ...(mode === "queue" && mergedQueuePos ? { queuePosition: Number(mergedQueuePos) } : {}),
              }),
            };
          }

          const fd = new FormData();
          mergedClips.forEach((c) => fd.append("clips", c.file, c.name || "clip.mp4"));
          fd.append("title", mergedTitle.trim() || "Merged Story Video");
          if (isYT) {
            fd.append("description", mergedCaption.trim());
            fd.append("format", mergedFormat);
            fd.append("privacyStatus", mergedPrivacy);
          } else {
            fd.append("caption", mergedCaption.trim());
            fd.append("postType", mergedPostType);
            fd.append("aspectRatio", mergedFormat === "long" ? "16:9" : "9:16");
          }
          fd.append("tags", mergedTags.trim());
          fd.append("mode", mode);
          fd.append("asyncMerge", "1");
          if (mode === "queue" && mergedQueuePos) {
            fd.append("queuePosition", String(mergedQueuePos));
          }
          return {
            method: "POST",
            headers: authOnlyHeaders(),
            body: fd,
          };
        },
        stageError ? `Direct Upload: ${stageError}` : ""
      );

      setMergedClips([]);
      setMergedTitle("");
      setMergedCaption("");
      setMergedTags("");
      setMergedQueuePos("");
      notify(
        mode === "publish_now"
          ? `Merged ${mergedClips.length} clips and published live!`
          : `Merged ${mergedClips.length} clips and added to Queue #${data.content?.queuePosition || ""}!`
      );
      await loadOverview();
    } catch (err) {
      notify(err.message, "error");
    } finally {
      setSubmittingMerged(false);
      setUploadStatusText("");
    }
  };

  // ── SINGLE / BATCH CLIPS HANDLERS ──
  const handleSelectSingleClips = async (e) => {
    const prepared = await materializeMobileFiles(e.target.files);
    if (!prepared.length) return;
    setSingleClips((prev) => [...prev, ...prepared]);
    if (prepared.length === 1 && !singleTitle.trim()) {
      setSingleTitle(prepared[0].title || "Single Video");
    }
  };

  const handleSubmitSingle = async (mode) => {
    if (!singleClips.length && !singleVideoUrl.trim()) {
      notify("Select a video clip or paste a video URL first.", "error");
      return;
    }
    if (mode === "publish_now" && singleClips.length > 1) {
      notify("Multiple clips selected. Click 'Queue All Clips (#1..#N)' to schedule them 1 per day, or leave 1 clip to Publish Now.", "error");
      return;
    }

    setSubmittingSingle(true);
    setUploadStatusText("Waking server...");
    try {
      await ensureBackendAwake();
      const { urls: stagedClipUrls, stagedUploadIds, clipSources, stageError } = await stageOrPrepareClips(singleClips, setUploadStatusText);
      setUploadStatusText(mode === "publish_now" ? "Publishing..." : "Uploading to Queue...");

      const data = await postAgentWithRetry(
        `${apiBase}/upload-single`,
        () => {
        if (stagedClipUrls || (isYT && (stagedUploadIds?.length || clipSources?.length))) {
          return {
            method: "POST",
            headers: jsonHeaders(),
            body: JSON.stringify({
              ...(stagedClipUrls ? { clipUrls: stagedClipUrls } : {}),
              ...(isYT && stagedUploadIds?.length ? { stagedUploadIds } : {}),
              ...(isYT && clipSources?.length ? { clipSources } : {}),
              title: singleTitle.trim() || singleClips[0]?.title || "Single Video",
              ...(singleClips.length > 1 ? { clipTitlesJson: JSON.stringify(singleClips.map((c) => c.title)) } : {}),
              ...(isYT
                ? {
                    description: singleCaption.trim(),
                    format: singleFormat,
                    privacyStatus: singlePrivacy,
                  }
                : {
                    caption: singleCaption.trim(),
                    postType: singlePostType,
                    aspectRatio: singleFormat === "long" ? "16:9" : "9:16",
                  }),
              tags: singleTags.trim(),
              mode,
              asyncMerge: "1",
              ...(mode === "queue" && singleQueuePos ? { queuePosition: Number(singleQueuePos) } : {}),
            }),
          };
        }

        const fd = new FormData();
        singleClips.forEach((c) => fd.append("clips", c.file, c.name || "clip.mp4"));
        if (singleVideoUrl.trim() && !singleClips.length) {
          fd.append("videoUrl", singleVideoUrl.trim());
        }
        fd.append("title", singleTitle.trim() || singleClips[0]?.title || "Single Video");
        if (singleClips.length > 1) {
          fd.append("clipTitlesJson", JSON.stringify(singleClips.map((c) => c.title)));
        }
        if (isYT) {
          fd.append("description", singleCaption.trim());
          fd.append("format", singleFormat);
          fd.append("privacyStatus", singlePrivacy);
        } else {
          fd.append("caption", singleCaption.trim());
          fd.append("postType", singlePostType);
          fd.append("aspectRatio", singleFormat === "long" ? "16:9" : "9:16");
        }
        fd.append("tags", singleTags.trim());
        fd.append("mode", mode);
        fd.append("asyncMerge", "1");
        if (mode === "queue" && singleQueuePos) {
          fd.append("queuePosition", String(singleQueuePos));
        }
        return {
          method: "POST",
          headers: authOnlyHeaders(),
          body: fd,
        };
      }, stageError ? `Direct Upload: ${stageError}` : "");

      setSingleClips([]);
      setSingleVideoUrl("");
      setSingleTitle("");
      setSingleCaption("");
      setSingleTags("");
      setSingleQueuePos("");
      notify(
        mode === "publish_now"
          ? "Published single clip live!"
          : Array.isArray(data.items)
          ? `Added ${data.items.length} clips in sequence to your daily queue!`
          : `Added clip to Queue #${data.content?.queuePosition || ""}!`
      );
      await loadOverview();
    } catch (err) {
      notify(err.message, "error");
    } finally {
      setSubmittingSingle(false);
      setUploadStatusText("");
    }
  };

  // ── AUTO-POSTER SCHEDULER CONTROLS ──
  const handleToggleAuto = async () => {
    setTogglingAuto(true);
    try {
      const res = await fetch(`${apiBase}/${config.running ? "stop" : "start"}`, {
        method: "POST",
        headers: jsonHeaders(),
      });
      const data = await safeParseJson(res);
      if (!res.ok || !data.success) throw new Error(data.error || "Failed to toggle scheduler.");
      notify(config.running ? "Daily auto-poster paused." : "Daily auto-poster started! Posts 1 queued item per day in order (#1 -> #2 -> #3...).");
      await loadOverview();
    } catch (err) {
      notify(err.message, "error");
    } finally {
      setTogglingAuto(false);
    }
  };

  const handleSaveDailyTime = async (newTime) => {
    setSavingTime(true);
    try {
      const res = await fetch(`${apiBase}/config`, {
        method: "PUT",
        headers: jsonHeaders(),
        body: JSON.stringify({ dailyPostTime: newTime }),
      });
      const data = await safeParseJson(res);
      if (!res.ok || !data.success) throw new Error(data.error || "Failed to save schedule time.");
      setConfig((p) => ({ ...p, dailyPostTime: newTime }));
      notify(`Daily auto-post time set to ${newTime} IST.`);
    } catch (err) {
      notify(err.message, "error");
    } finally {
      setSavingTime(false);
    }
  };

  // ── QUEUE ITEM ACTIONS ──
  const handleMoveQueued = async (id, targetPosition) => {
    setBusyId(id);
    try {
      const res = await fetch(`${apiBase}/queue/reorder`, {
        method: "POST",
        headers: jsonHeaders(),
        body: JSON.stringify({ id, targetPosition: Number(targetPosition) }),
      });
      const data = await safeParseJson(res);
      if (!res.ok || !data.success) throw new Error(data.error || "Reorder failed.");
      await loadOverview();
      notify(`Moved to Queue #${targetPosition}.`);
    } catch (err) {
      notify(err.message, "error");
    } finally {
      setBusyId("");
    }
  };

  const handlePublishQueuedNow = async (id) => {
    setBusyId(id);
    try {
      await ensureBackendAwake();
      await postAgentWithRetry(`${apiBase}/content/${id}/publish`, () => ({
        method: "POST",
        headers: jsonHeaders(),
        body: JSON.stringify({ asyncMerge: "1" }),
      }));
      notify("Published queued video immediately!");
      await loadOverview();
    } catch (err) {
      notify(err.message, "error");
    } finally {
      setBusyId("");
    }
  };

  const handleDeleteContent = async (id) => {
    setBusyId(id);
    try {
      const res = await fetch(`${apiBase}/content/${id}`, {
        method: "DELETE",
        headers: jsonHeaders(),
      });
      const data = await safeParseJson(res);
      if (!res.ok || !data.success) throw new Error(data.error || "Delete failed.");
      notify("Deleted item and compacted queue positions.");
      await loadOverview();
    } catch (err) {
      notify(err.message, "error");
    } finally {
      setBusyId("");
    }
  };

  const openEditDialog = (item) => {
    setEditItem(item);
    setEditForm({
      title: isYT ? item.title : item.topic,
      caption: isYT ? item.description || "" : item.caption || "",
      tags: isYT ? (item.tags || []).join(", ") : (item.hashtags || []).join(", "),
      queuePosition: item.queuePosition || 1,
    });
  };

  const handleSaveEdit = async () => {
    if (!editItem) return;
    setSavingEdit(true);
    try {
      const payload = {
        title: editForm.title,
        tags: editForm.tags,
        queuePosition: Number(editForm.queuePosition) || 1,
        ...(isYT ? { description: editForm.caption } : { caption: editForm.caption }),
      };
      const res = await fetch(`${apiBase}/queue/${editItem._id}`, {
        method: "PATCH",
        headers: jsonHeaders(),
        body: JSON.stringify(payload),
      });
      const data = await safeParseJson(res);
      if (!res.ok || !data.success) throw new Error(data.error || "Failed to update.");
      setEditItem(null);
      notify("Updated queued video.");
      await loadOverview();
    } catch (err) {
      notify(err.message, "error");
    } finally {
      setSavingEdit(false);
    }
  };

  // ── YOUTUBE OAUTH HANDLERS ──
  const handleConnectYouTube = async () => {
    try {
      const res = await fetch(`${apiBase}/oauth/url`, { headers: jsonHeaders() });
      const data = await safeParseJson(res);
      if (!res.ok || !data.url) throw new Error(data.error || "Failed to start OAuth.");
      window.location.href = data.url;
    } catch (err) {
      notify(err.message, "error");
    }
  };

  const handleSyncYouTube = async () => {
    setSyncingChannel(true);
    try {
      const res = await fetch(`${apiBase}/sync-channel`, { method: "POST", headers: jsonHeaders() });
      const data = await safeParseJson(res);
      if (!res.ok) throw new Error(data.error || "Sync failed.");
      notify("YouTube channel synced.");
      await loadOverview();
    } catch (err) {
      notify(err.message, "error");
    } finally {
      setSyncingChannel(false);
    }
  };

  const handleDisconnectYouTube = async () => {
    try {
      await fetch(`${apiBase}/oauth/disconnect`, { method: "POST", headers: jsonHeaders() });
      notify("YouTube OAuth disconnected.");
      await loadOverview();
    } catch (err) {
      notify(err.message, "error");
    }
  };

  if (loading) {
    return (
      <Box sx={{ display: "flex", justifyContent: "center", py: 10 }}>
        <CircularProgress />
      </Box>
    );
  }

  const isConnected = isYT ? Boolean(config.youtubeConnected) : Boolean(account.connected);
  const accountLabel = isYT
    ? config.channelProfile?.handle || config.channelProfile?.title || "Connected"
    : account.username
    ? `@${account.username}`
    : "Connected";

  return (
    <Box
      sx={{
        p: { xs: 1.25, sm: 2.5, md: 3.5 },
        width: "100%",
        maxWidth: 1240,
        mx: "auto",
        boxSizing: "border-box",
        overflowX: "hidden",
        fontFamily: "'DM Sans', sans-serif",
      }}
    >
      {/* HEADER */}
      <Box sx={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: { xs: "flex-start", sm: "center" }, gap: 2, mb: 3, minWidth: 0 }}>
        <Box sx={{ display: "flex", alignItems: "flex-start", gap: 1.5, minWidth: 0, flex: "1 1 260px" }}>
          <Box sx={{ width: 44, height: 44, borderRadius: "12px", bgcolor: "#09090b", color: "#ffffff", display: "flex", alignItems: "center", justifyContent: "center" }}>
            {isYT ? <SmartDisplayIcon /> : <CameraAltIcon />}
          </Box>
          <Box>
            <Box sx={{ display: "flex", alignItems: "center", gap: 1, flexWrap: "wrap" }}>
              <Typography sx={{ ...headingStyle, fontSize: { xs: "1.3rem", sm: "1.6rem" } }}>
                {isYT ? "YouTube Video Uploader & Daily Queue" : "Instagram Reels & Story Queue"}
              </Typography>
              <Chip
                size="small"
                label={isConnected ? `Connected: ${accountLabel}` : isYT ? "YouTube Not Connected" : "Instagram Not Configured"}
                sx={{
                  fontWeight: 700,
                  fontSize: "0.73rem",
                  bgcolor: isConnected ? "#dcfce7" : "#f4f4f5",
                  color: isConnected ? "#166534" : "#52525b",
                }}
              />
            </Box>
            <Typography sx={{ fontSize: "0.86rem", color: "#71717a" }}>
              Merge multiple clips in exact sequence, upload single clips, and auto-post queued items 1-by-1 every day.
            </Typography>
          </Box>
        </Box>

        <Box sx={{ display: "flex", flexWrap: "wrap", gap: 1 }}>
          {isYT ? (
            isConnected ? (
              <>
                <Button
                  size="small"
                  variant="outlined"
                  startIcon={syncingChannel ? <CircularProgress size={14} /> : <SyncIcon />}
                  disabled={syncingChannel}
                  onClick={handleSyncYouTube}
                  sx={{ borderRadius: "10px", textTransform: "none", fontWeight: 700 }}
                >
                  Sync Subscribers
                </Button>
                <Button
                  size="small"
                  variant="outlined"
                  color="error"
                  startIcon={<LinkOffIcon />}
                  onClick={handleDisconnectYouTube}
                  sx={{ borderRadius: "10px", textTransform: "none", fontWeight: 700 }}
                >
                  Disconnect
                </Button>
              </>
            ) : (
              <Button
                variant="contained"
                startIcon={<LinkIcon />}
                onClick={handleConnectYouTube}
                sx={{ borderRadius: "10px", textTransform: "none", fontWeight: 700, bgcolor: "#09090b" }}
              >
                Connect YouTube OAuth
              </Button>
            )
          ) : (
            <>
              <Button
                size="small"
                variant="contained"
                startIcon={refreshingToken ? <CircularProgress size={14} color="inherit" /> : <VpnKeyIcon />}
                disabled={refreshingToken}
                onClick={() => handleRefreshInstagramToken("")}
                sx={{ borderRadius: "10px", textTransform: "none", fontWeight: 700, bgcolor: "#09090b" }}
              >
                {refreshingToken ? "Refreshing..." : "Refresh Token"}
              </Button>
              <Button
                size="small"
                variant="outlined"
                onClick={() => setTokenModalOpen(true)}
                sx={{ borderRadius: "10px", textTransform: "none", fontWeight: 700, borderColor: "#d4d4d8", color: "#09090b" }}
              >
                Update Token
              </Button>
              <Button
                size="small"
                variant="outlined"
                startIcon={syncingChannel ? <CircularProgress size={14} /> : <SyncIcon />}
                disabled={syncingChannel}
                onClick={handleSyncInstagram}
                sx={{ borderRadius: "10px", textTransform: "none", fontWeight: 700 }}
              >
                Sync Followers
              </Button>
            </>
          )}
          <IconButton onClick={() => loadOverview(true)} sx={{ border: "1px solid #e4e4e7", borderRadius: "10px" }} title="Refresh Live Stats">
            <RefreshIcon />
          </IconButton>
        </Box>
      </Box>

      {/* ACCOUNT DETAILS: FOLLOWERS (INSTAGRAM) / SUBSCRIBERS (YOUTUBE) */}
      <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", sm: "1fr 1fr", lg: "repeat(4, 1fr)" }, gap: 2, mb: 3 }}>
        <Paper sx={{ ...cardStyle, p: 2.2, display: "flex", alignItems: "center", gap: 1.5 }}>
          <Avatar
            src={isYT ? config.channelProfile?.thumbnailUrl || undefined : account.profilePictureUrl || undefined}
            sx={{ width: 46, height: 46, bgcolor: "#09090b", fontWeight: 800 }}
          >
            {isYT ? (config.channelProfile?.title || "Y")[0] : (account.username || "I")[0]?.toUpperCase()}
          </Avatar>
          <Box sx={{ minWidth: 0 }}>
            <Typography sx={{ fontSize: "0.72rem", fontWeight: 800, color: "#71717a", textTransform: "uppercase" }}>
              {isYT ? "YouTube Channel" : "Instagram Account"}
            </Typography>
            <Typography sx={{ ...headingStyle, fontSize: "1.02rem", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              {isYT ? config.channelProfile?.title || "Not Linked Yet" : account.name || `@${account.username || "instagram"}`}
            </Typography>
            <Typography sx={{ fontSize: "0.76rem", color: "#52525b", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              {isYT
                ? config.channelProfile?.handle || (isConnected ? "OAuth Linked" : "Click Connect YouTube OAuth")
                : `@${account.username || "not_connected"}${account.biography ? ` · ${account.biography}` : ""}`}
            </Typography>
          </Box>
        </Paper>

        <Paper sx={{ ...cardStyle, p: 2.2 }}>
          <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <Typography sx={{ fontSize: "0.72rem", fontWeight: 800, color: "#71717a", textTransform: "uppercase" }}>
              {isYT ? "Subscribers" : "Followers"}
            </Typography>
            <PeopleAltOutlinedIcon sx={{ fontSize: 18, color: "#09090b" }} />
          </Box>
          <Typography sx={{ ...headingStyle, fontSize: "1.7rem", mt: 0.5 }}>
            {isYT
              ? config.channelProfile?.subscriberCount !== undefined && (isConnected || config.channelProfile?.channelId)
                ? Number(config.channelProfile.subscriberCount).toLocaleString()
                : "—"
              : account.followers !== null && account.followers !== undefined
              ? Number(account.followers).toLocaleString()
              : "—"}
          </Typography>
          <Typography sx={{ fontSize: "0.76rem", color: "#71717a", mt: 0.2 }}>
            {isYT
              ? isConnected
                ? "Live from YouTube Data API"
                : "Connect OAuth for live count"
              : account.connected
              ? "Live from Instagram Graph API"
              : account.message || "Configure Meta credentials"}
          </Typography>
        </Paper>

        <Paper sx={{ ...cardStyle, p: 2.2 }}>
          <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <Typography sx={{ fontSize: "0.72rem", fontWeight: 800, color: "#71717a", textTransform: "uppercase" }}>
              {isYT ? "Channel Views & Videos" : "Following & Posts"}
            </Typography>
            <VisibilityIcon sx={{ fontSize: 18, color: "#09090b" }} />
          </Box>
          <Typography sx={{ ...headingStyle, fontSize: "1.45rem", mt: 0.5 }}>
            {isYT
              ? `${Number(config.channelProfile?.viewCount || 0).toLocaleString()} views`
              : `${account.mediaCount !== null && account.mediaCount !== undefined ? Number(account.mediaCount).toLocaleString() : "—"} posts`}
          </Typography>
          <Typography sx={{ fontSize: "0.76rem", color: "#71717a", mt: 0.3 }}>
            {isYT
              ? `${Number(config.channelProfile?.videoCount || 0).toLocaleString()} total videos on channel`
              : `${account.follows !== null && account.follows !== undefined ? Number(account.follows).toLocaleString() : "—"} following`}
          </Typography>
        </Paper>

        <Paper sx={{ ...cardStyle, p: 2.2 }}>
          <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <Typography sx={{ fontSize: "0.72rem", fontWeight: 800, color: "#71717a", textTransform: "uppercase" }}>
              Queue &amp; Published
            </Typography>
            <QueueIcon sx={{ fontSize: 18, color: "#09090b" }} />
          </Box>
          <Typography sx={{ ...headingStyle, fontSize: "1.45rem", mt: 0.5 }}>
            {queue.length} in Queue
          </Typography>
          <Typography sx={{ fontSize: "0.76rem", color: "#71717a", mt: 0.3 }}>
            {published.filter((p) => p.status === "published").length} published · {config.running ? `Auto @ ${config.dailyPostTime || "12:00"} IST` : "Paused"}
          </Typography>
        </Paper>
      </Box>

      {/* DAILY AUTO-POSTER CONTROL BAR */}
      <Paper
        sx={{
          ...cardStyle,
          mb: 3,
          bgcolor: config.running ? "#09090b" : "#fafafa",
          color: config.running ? "#ffffff" : "#09090b",
          border: config.running ? "1px solid #27272a" : "1px solid #e4e4e7",
        }}
      >
        <Box sx={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: 2 }}>
          <Box>
            <Box sx={{ display: "flex", alignItems: "center", gap: 1 }}>
              <ScheduleIcon sx={{ color: config.running ? "#22c55e" : "#71717a" }} />
              <Typography sx={{ fontWeight: 800, fontSize: "1.02rem" }}>
                {config.running ? "Daily Queue Auto-Poster ACTIVE" : "Daily Queue Auto-Poster PAUSED"}
              </Typography>
              <Chip
                size="small"
                label={`${queue.length} in Queue`}
                sx={{ fontWeight: 700, bgcolor: config.running ? "#27272a" : "#e4e4e7", color: config.running ? "#ffffff" : "#09090b" }}
              />
            </Box>
            <Typography sx={{ fontSize: "0.82rem", color: config.running ? "#a1a1aa" : "#71717a", mt: 0.3 }}>
              Automatically publishes 1 queued item every day at the selected time in exact fixed order (#1 on Day 1, #2 on Day 2, ...).
            </Typography>
          </Box>

          <Box sx={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 1.5 }}>
            <TextField
              type="time"
              size="small"
              label="Daily Time (IST)"
              value={config.dailyPostTime || "12:00"}
              disabled={savingTime}
              onChange={(e) => handleSaveDailyTime(e.target.value)}
              InputLabelProps={{ shrink: true }}
              sx={{
                width: 155,
                bgcolor: "#ffffff",
                borderRadius: "8px",
              }}
            />
            <Button
              variant="contained"
              onClick={handleToggleAuto}
              disabled={togglingAuto}
              startIcon={togglingAuto ? <CircularProgress size={16} color="inherit" /> : config.running ? <PauseIcon /> : <PlayArrowIcon />}
              sx={{
                borderRadius: "10px",
                textTransform: "none",
                fontWeight: 800,
                bgcolor: config.running ? "#ef4444" : "#16a34a",
                color: "#ffffff",
                "&:hover": { bgcolor: config.running ? "#dc2626" : "#15803d" },
              }}
            >
              {config.running ? "Pause Auto-Poster" : "Start Daily Auto-Poster"}
            </Button>
          </Box>
        </Box>
        {config.lastError && (
          <Alert severity="warning" sx={{ mt: 2, borderRadius: "10px" }}>
            Last notice: {config.lastError}
          </Alert>
        )}
      </Paper>

      {/* UPLOAD MODE SELECTOR */}
      <Box sx={{ display: "flex", flexDirection: { xs: "column", sm: "row" }, flexWrap: "wrap", gap: 1.2, mb: 2.5, minWidth: 0 }}>
        <Button
          variant={uploadSection === "merged" ? "contained" : "outlined"}
          startIcon={<MergeTypeIcon />}
          onClick={() => setUploadSection("merged")}
          sx={{
            borderRadius: "12px",
            textTransform: "none",
            fontWeight: 800,
            width: { xs: "100%", sm: "auto" },
            bgcolor: uploadSection === "merged" ? "#09090b" : "transparent",
            color: uploadSection === "merged" ? "#ffffff" : "#09090b",
            borderColor: "#d4d4d8",
          }}
        >
          1. Multi-Clip Sequence Merger (Story / Merged Video)
        </Button>
        <Button
          variant={uploadSection === "single" ? "contained" : "outlined"}
          startIcon={<MovieCreationIcon />}
          onClick={() => setUploadSection("single")}
          sx={{
            borderRadius: "12px",
            textTransform: "none",
            fontWeight: 800,
            width: { xs: "100%", sm: "auto" },
            bgcolor: uploadSection === "single" ? "#09090b" : "transparent",
            color: uploadSection === "single" ? "#ffffff" : "#09090b",
            borderColor: "#d4d4d8",
          }}
        >
          2. Single Clip Uploader (Single Post or Batch #1..#N Queue)
        </Button>
      </Box>

      {/* SECTION 1: MULTI-CLIP SEQUENCE MERGER */}
      {uploadSection === "merged" && (
        <Paper sx={{ ...cardStyle, mb: 3, border: "2px solid #09090b" }}>
          <Typography sx={{ ...headingStyle, fontSize: { xs: "1.02rem", sm: "1.12rem" }, mb: 0.5 }}>
            Merge Multiple Short Clips in Exact Sequence
          </Typography>
          <Typography sx={{ fontSize: "0.84rem", color: "#52525b", mb: 2 }}>
            Add multiple short clips (e.g. 5 clips). Arrange their exact order (#1 → #2 → #3...) using Up/Down arrows, and the server merges them in original quality before publishing or adding to your daily queue.
          </Typography>

          <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", md: "1.15fr 1fr" }, gap: 2.5, minWidth: 0 }}>
            <Box sx={{ minWidth: 0 }}>
              <input
                ref={mergedInputRef}
                type="file"
                multiple
                accept="video/*,.mp4,.mov,.webm,.mkv,.m4v,.3gp"
                style={{ display: "none" }}
                onClick={(e) => {
                  e.target.value = "";
                }}
                onChange={handleSelectMergedClips}
              />
              <Box
                onClick={() => mergedInputRef.current?.click()}
                sx={{
                  p: 2.5,
                  borderRadius: "12px",
                  border: "2px dashed #d4d4d8",
                  bgcolor: "#fafafa",
                  textAlign: "center",
                  cursor: "pointer",
                  mb: 2,
                  "&:hover": { borderColor: "#09090b", bgcolor: "#f4f4f5" },
                }}
              >
                <CloudUploadIcon sx={{ fontSize: 32, color: "#09090b" }} />
                <Typography sx={{ fontWeight: 800, fontSize: "0.92rem" }}>
                  Click to Select / Add Short Clips ({mergedClips.length} selected)
                </Typography>
                <Typography sx={{ fontSize: "0.76rem", color: "#71717a" }}>
                  Clips will merge in exact sequence #1 → #{Math.max(1, mergedClips.length)}
                </Typography>
              </Box>

              {mergedClips.length > 0 && (
                <Box sx={{ display: "flex", flexDirection: "column", gap: 1 }}>
                  {mergedClips.map((c, idx) => (
                    <Box
                      key={c.id}
                      sx={{
                        p: 1.2,
                        borderRadius: "10px",
                        border: "1px solid #e4e4e7",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: 1,
                        bgcolor: "#ffffff",
                      }}
                    >
                      <Box sx={{ display: "flex", alignItems: "center", gap: 1, minWidth: 0 }}>
                        <Chip size="small" label={`#${idx + 1}`} sx={{ fontWeight: 800, bgcolor: "#09090b", color: "#ffffff" }} />
                        <Box sx={{ minWidth: 0 }}>
                          <Typography sx={{ fontWeight: 700, fontSize: "0.84rem", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                            {c.name}
                          </Typography>
                          <Typography sx={{ fontSize: "0.72rem", color: "#71717a" }}>
                            {(c.size / (1024 * 1024)).toFixed(1)} MB
                          </Typography>
                        </Box>
                      </Box>
                      <Box sx={{ display: "flex", gap: 0.3, flexShrink: 0 }}>
                        <IconButton size="small" disabled={idx === 0} onClick={() => moveLocalClip(setMergedClips, idx, -1)}>
                          <ArrowUpwardIcon fontSize="small" />
                        </IconButton>
                        <IconButton size="small" disabled={idx === mergedClips.length - 1} onClick={() => moveLocalClip(setMergedClips, idx, 1)}>
                          <ArrowDownwardIcon fontSize="small" />
                        </IconButton>
                        <IconButton size="small" color="error" onClick={() => setMergedClips((prev) => prev.filter((x) => x.id !== c.id))}>
                          <DeleteOutlineIcon fontSize="small" />
                        </IconButton>
                      </Box>
                    </Box>
                  ))}
                </Box>
              )}
            </Box>

            <Box sx={{ display: "flex", flexDirection: "column", gap: 1.6, minWidth: 0 }}>
              <TextField
                size="small"
                label="Merged Video Title"
                placeholder="e.g. Full Story Part 1"
                value={mergedTitle}
                onChange={(e) => setMergedTitle(e.target.value)}
                fullWidth
              />
              <TextField
                size="small"
                label={isYT ? "Description" : "Caption"}
                multiline
                rows={3}
                value={mergedCaption}
                onChange={(e) => setMergedCaption(e.target.value)}
                fullWidth
              />
              <TextField
                size="small"
                label={isYT ? "YouTube Tags (comma-separated)" : "Hashtags / Tags (comma-separated)"}
                placeholder="e.g. story, shorts, viral"
                value={mergedTags}
                onChange={(e) => setMergedTags(e.target.value)}
                fullWidth
              />

              <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", sm: "1fr 1fr 1fr" }, gap: 1.2 }}>
                <FormControl size="small" fullWidth>
                  <InputLabel>Format</InputLabel>
                  <Select label="Format" value={mergedFormat} onChange={(e) => setMergedFormat(e.target.value)}>
                    <MenuItem value="short">{isYT ? "9:16 Short" : "9:16 Vertical"}</MenuItem>
                    <MenuItem value="long">{isYT ? "16:9 Video" : "16:9 Landscape"}</MenuItem>
                  </Select>
                </FormControl>
                {isYT ? (
                  <FormControl size="small" fullWidth>
                    <InputLabel>Privacy</InputLabel>
                    <Select label="Privacy" value={mergedPrivacy} onChange={(e) => setMergedPrivacy(e.target.value)}>
                      <MenuItem value="public">Public</MenuItem>
                      <MenuItem value="unlisted">Unlisted</MenuItem>
                      <MenuItem value="private">Private</MenuItem>
                    </Select>
                  </FormControl>
                ) : (
                  <FormControl size="small" fullWidth>
                    <InputLabel>Post Type</InputLabel>
                    <Select label="Post Type" value={mergedPostType} onChange={(e) => setMergedPostType(e.target.value)}>
                      <MenuItem value="reel">Reel (Feed + Reels)</MenuItem>
                      <MenuItem value="story">Instagram Story</MenuItem>
                    </Select>
                  </FormControl>
                )}

                <TextField
                  size="small"
                  type="number"
                  label="Queue Pos # (Optional)"
                  placeholder={`End (#${queue.length + 1})`}
                  value={mergedQueuePos}
                  onChange={(e) => setMergedQueuePos(e.target.value)}
                  inputProps={{ min: 1 }}
                  fullWidth
                />
              </Box>

              <Box sx={{ display: "flex", flexDirection: { xs: "column", sm: "row" }, flexWrap: "wrap", gap: 1.2, mt: "auto" }}>
                <Button
                  variant="outlined"
                  fullWidth
                  disabled={submittingMerged}
                  startIcon={submittingMerged ? <CircularProgress size={16} /> : <QueueIcon />}
                  onClick={() => handleSubmitMerged("queue")}
                  sx={{ flex: { sm: 1 }, minWidth: 0, borderRadius: "10px", textTransform: "none", fontWeight: 800, borderColor: "#09090b", color: "#09090b", py: 1.2 }}
                >
                  {submittingMerged ? (uploadStatusText || "Merging...") : "Merge & Add to Queue"}
                </Button>
                <Button
                  variant="contained"
                  fullWidth
                  disabled={submittingMerged}
                  startIcon={submittingMerged ? <CircularProgress size={16} color="inherit" /> : <PublishIcon />}
                  onClick={() => handleSubmitMerged("publish_now")}
                  sx={{ flex: { sm: 1 }, minWidth: 0, borderRadius: "10px", textTransform: "none", fontWeight: 800, bgcolor: "#09090b", py: 1.2 }}
                >
                  {submittingMerged ? (uploadStatusText || "Merging & Publishing...") : "Merge & Publish Now"}
                </Button>
              </Box>
            </Box>
          </Box>
        </Paper>
      )}

      {/* SECTION 2: SINGLE CLIP UPLOADER / BATCH QUEUE */}
      {uploadSection === "single" && (
        <Paper sx={{ ...cardStyle, mb: 3, border: "2px solid #09090b" }}>
          <Typography sx={{ ...headingStyle, fontSize: { xs: "1.02rem", sm: "1.12rem" }, mb: 0.5 }}>
            Single Clip Upload (Publish Now or Queue #1 to #N Daily)
          </Typography>
          <Typography sx={{ fontSize: "0.84rem", color: "#52525b", mb: 2 }}>
            Select 1 clip to publish immediately or add to queue — OR select multiple separate clips (e.g. 6 clips) to load Queue #1 through #6 so the agent posts 1 each day automatically.
          </Typography>

          <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", md: "1.15fr 1fr" }, gap: 2.5, minWidth: 0 }}>
            <Box sx={{ minWidth: 0 }}>
              <input
                ref={singleInputRef}
                type="file"
                multiple
                accept="video/*,.mp4,.mov,.webm,.mkv,.m4v,.3gp"
                style={{ display: "none" }}
                onClick={(e) => {
                  e.target.value = "";
                }}
                onChange={handleSelectSingleClips}
              />
              <Box
                onClick={() => singleInputRef.current?.click()}
                sx={{
                  p: 2.5,
                  borderRadius: "12px",
                  border: "2px dashed #d4d4d8",
                  bgcolor: "#fafafa",
                  textAlign: "center",
                  cursor: "pointer",
                  mb: 1.5,
                  "&:hover": { borderColor: "#09090b", bgcolor: "#f4f4f5" },
                }}
              >
                <CloudUploadIcon sx={{ fontSize: 32, color: "#09090b" }} />
                <Typography sx={{ fontWeight: 800, fontSize: "0.92rem" }}>
                  Select 1 Video Clip (or Multi-Select for Batch Queue)
                </Typography>
                <Typography sx={{ fontSize: "0.76rem", color: "#71717a" }}>
                  {singleClips.length === 0
                    ? "Supports MP4, MOV, WEBM, MKV up to 500MB"
                    : `${singleClips.length} separate clip(s) staged`}
                </Typography>
              </Box>

              {singleClips.length === 0 && (
                <TextField
                  size="small"
                  label="Or Paste Direct Video URL (.mp4)"
                  placeholder="https://..."
                  value={singleVideoUrl}
                  onChange={(e) => setSingleVideoUrl(e.target.value)}
                  fullWidth
                />
              )}

              {singleClips.length > 0 && (
                <Box sx={{ display: "flex", flexDirection: "column", gap: 1, mt: 1 }}>
                  {singleClips.map((c, idx) => (
                    <Box
                      key={c.id}
                      sx={{
                        p: 1.2,
                        borderRadius: "10px",
                        border: "1px solid #e4e4e7",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: 1,
                      }}
                    >
                      <Box sx={{ display: "flex", alignItems: "center", gap: 1, flex: 1, minWidth: 0 }}>
                        <Chip
                          size="small"
                          label={`Slot #${(Number(singleQueuePos) || queue.length + 1) + idx}`}
                          sx={{ fontWeight: 800, bgcolor: "#09090b", color: "#ffffff" }}
                        />
                        {singleClips.length > 1 ? (
                          <TextField
                            size="small"
                            value={c.title}
                            onChange={(e) =>
                              setSingleClips((prev) =>
                                prev.map((x) => (x.id === c.id ? { ...x, title: e.target.value } : x))
                              )
                            }
                            placeholder={`Clip ${idx + 1} title`}
                            fullWidth
                          />
                        ) : (
                          <Typography sx={{ fontWeight: 700, fontSize: "0.84rem", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                            {c.name} ({(c.size / (1024 * 1024)).toFixed(1)} MB)
                          </Typography>
                        )}
                      </Box>
                      <Box sx={{ display: "flex", gap: 0.3, flexShrink: 0 }}>
                        {singleClips.length > 1 && (
                          <>
                            <IconButton size="small" disabled={idx === 0} onClick={() => moveLocalClip(setSingleClips, idx, -1)}>
                              <ArrowUpwardIcon fontSize="small" />
                            </IconButton>
                            <IconButton size="small" disabled={idx === singleClips.length - 1} onClick={() => moveLocalClip(setSingleClips, idx, 1)}>
                              <ArrowDownwardIcon fontSize="small" />
                            </IconButton>
                          </>
                        )}
                        <IconButton size="small" color="error" onClick={() => setSingleClips((prev) => prev.filter((x) => x.id !== c.id))}>
                          <DeleteOutlineIcon fontSize="small" />
                        </IconButton>
                      </Box>
                    </Box>
                  ))}
                </Box>
              )}
            </Box>

            <Box sx={{ display: "flex", flexDirection: "column", gap: 1.6, minWidth: 0 }}>
              {singleClips.length <= 1 && (
                <TextField
                  size="small"
                  label="Title"
                  placeholder="Enter video title"
                  value={singleTitle}
                  onChange={(e) => setSingleTitle(e.target.value)}
                  fullWidth
                />
              )}
              <TextField
                size="small"
                label={isYT ? "Description" : "Caption"}
                multiline
                rows={3}
                value={singleCaption}
                onChange={(e) => setSingleCaption(e.target.value)}
                fullWidth
              />
              <TextField
                size="small"
                label={isYT ? "YouTube Tags (comma-separated)" : "Hashtags / Tags (comma-separated)"}
                placeholder="e.g. reels, shorts, viral"
                value={singleTags}
                onChange={(e) => setSingleTags(e.target.value)}
                fullWidth
              />

              <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", sm: "1fr 1fr 1fr" }, gap: 1.2 }}>
                <FormControl size="small" fullWidth>
                  <InputLabel>Format</InputLabel>
                  <Select label="Format" value={singleFormat} onChange={(e) => setSingleFormat(e.target.value)}>
                    <MenuItem value="short">{isYT ? "9:16 Short" : "9:16 Vertical"}</MenuItem>
                    <MenuItem value="long">{isYT ? "16:9 Video" : "16:9 Landscape"}</MenuItem>
                  </Select>
                </FormControl>
                {isYT ? (
                  <FormControl size="small" fullWidth>
                    <InputLabel>Privacy</InputLabel>
                    <Select label="Privacy" value={singlePrivacy} onChange={(e) => setSinglePrivacy(e.target.value)}>
                      <MenuItem value="public">Public</MenuItem>
                      <MenuItem value="unlisted">Unlisted</MenuItem>
                      <MenuItem value="private">Private</MenuItem>
                    </Select>
                  </FormControl>
                ) : (
                  <FormControl size="small" fullWidth>
                    <InputLabel>Post Type</InputLabel>
                    <Select label="Post Type" value={singlePostType} onChange={(e) => setSinglePostType(e.target.value)}>
                      <MenuItem value="reel">Reel (Feed + Reels)</MenuItem>
                      <MenuItem value="story">Instagram Story</MenuItem>
                    </Select>
                  </FormControl>
                )}

                <TextField
                  size="small"
                  type="number"
                  label="Queue Pos # (Optional)"
                  placeholder={`End (#${queue.length + 1})`}
                  value={singleQueuePos}
                  onChange={(e) => setSingleQueuePos(e.target.value)}
                  inputProps={{ min: 1 }}
                  fullWidth
                />
              </Box>

              <Box sx={{ display: "flex", flexDirection: { xs: "column", sm: "row" }, flexWrap: "wrap", gap: 1.2, mt: "auto" }}>
                <Button
                  variant="outlined"
                  fullWidth
                  disabled={submittingSingle}
                  startIcon={submittingSingle ? <CircularProgress size={16} /> : <QueueIcon />}
                  onClick={() => handleSubmitSingle("queue")}
                  sx={{ flex: { sm: 1 }, minWidth: 0, borderRadius: "10px", textTransform: "none", fontWeight: 800, borderColor: "#09090b", color: "#09090b", py: 1.2 }}
                >
                  {submittingSingle
                    ? (uploadStatusText || "Uploading...")
                    : singleClips.length > 1
                    ? `Queue All ${singleClips.length} Clips in Order`
                    : "Add Clip to Daily Queue"}
                </Button>
                {singleClips.length <= 1 && (
                  <Button
                    variant="contained"
                    fullWidth
                    disabled={submittingSingle}
                    startIcon={submittingSingle ? <CircularProgress size={16} color="inherit" /> : <PublishIcon />}
                    onClick={() => handleSubmitSingle("publish_now")}
                    sx={{ flex: { sm: 1 }, minWidth: 0, borderRadius: "10px", textTransform: "none", fontWeight: 800, bgcolor: "#09090b", py: 1.2 }}
                  >
                    {submittingSingle ? (uploadStatusText || "Publishing...") : "Publish Single Clip Now"}
                  </Button>
                )}
              </Box>
            </Box>
          </Box>
        </Paper>
      )}

      {/* FIXED-POSITION DAILY QUEUE (#1 -> #2 -> #3...) */}
      <Paper sx={{ ...cardStyle, mb: 3 }}>
        <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "center", mb: 2, flexWrap: "wrap", gap: 1 }}>
          <Box>
            <Typography sx={{ ...headingStyle, fontSize: "1.15rem" }}>
              Fixed-Position Daily Queue ({queue.length})
            </Typography>
            <Typography sx={{ fontSize: "0.82rem", color: "#71717a" }}>
              Position #1 auto-posts on Day 1 at {config.dailyPostTime || "12:00"} IST, Position #2 on Day 2, and so on. Reorder or change any fixed position anytime.
            </Typography>
          </Box>
        </Box>

        {queue.length === 0 ? (
          <Box sx={{ p: 4, textAlign: "center", bgcolor: "#fafafa", borderRadius: "12px", border: "1px dashed #d4d4d8" }}>
            <Typography sx={{ color: "#71717a", fontSize: "0.9rem" }}>
              Your daily queue is empty. Use Section 1 (Merge Clips) or Section 2 (Single / Batch Clips) above to add videos into fixed Queue #1, #2, #3...
            </Typography>
          </Box>
        ) : (
          <Box sx={{ display: "flex", flexDirection: "column", gap: 1.5 }}>
            {queue.map((item, idx) => {
              const titleText = isYT ? item.title : item.topic;
              const descText = isYT ? item.description : item.caption;
              const tagsList = isYT ? item.tags || [] : item.hashtags || [];
              const pos = item.queuePosition || idx + 1;

              return (
                <Box
                  key={item._id}
                  sx={{
                    p: 2,
                    borderRadius: "12px",
                    border: idx === 0 ? "2px solid #09090b" : "1px solid #e4e4e7",
                    bgcolor: idx === 0 ? "#fafafa" : "#ffffff",
                    display: "flex",
                    flexDirection: { xs: "column", md: "row" },
                    justifyContent: "space-between",
                    alignItems: { xs: "stretch", md: "center" },
                    gap: 2,
                  }}
                >
                  <Box sx={{ display: "flex", alignItems: "flex-start", gap: 1.8, minWidth: 0, flex: 1 }}>
                    {item.assetUrl && (
                      <Box sx={{ width: 72, height: 100, borderRadius: "8px", overflow: "hidden", bgcolor: "#09090b", flexShrink: 0 }}>
                        <video src={item.assetUrl} muted style={{ width: "100%", height: "100%", objectFit: "cover" }} />
                      </Box>
                    )}

                    <Box sx={{ minWidth: 0, flex: 1 }}>
                      <Box sx={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 0.8, mb: 0.6 }}>
                        <Chip
                          size="small"
                          label={`Queue #${pos}`}
                          sx={{ fontWeight: 800, bgcolor: "#09090b", color: "#ffffff" }}
                        />
                        <Chip
                          size="small"
                          label={idx === 0 ? "Next Auto-Post (Day 1)" : `Scheduled Day +${idx}`}
                          sx={{ fontWeight: 700, bgcolor: idx === 0 ? "#dcfce7" : "#f4f4f5", color: idx === 0 ? "#166534" : "#52525b" }}
                        />
                        <Chip
                          size="small"
                          label={Number(item.clipCount) > 1 ? `Merged (${item.clipCount} clips)` : "Single Clip"}
                          sx={{ fontWeight: 700, bgcolor: "#eff6ff", color: "#1d4ed8" }}
                        />
                        {!isYT && (
                          <Chip size="small" label={item.type === "story" ? "Story" : "Reel"} sx={{ fontWeight: 700 }} />
                        )}
                        <Chip
                          size="small"
                          label={item.aspectRatio || (isYT && item.format === "long" ? "16:9" : "9:16")}
                          sx={{ fontWeight: 700, bgcolor: "#f4f4f5", color: "#09090b" }}
                        />
                      </Box>

                      <Typography sx={{ fontWeight: 800, fontSize: "0.96rem", wordBreak: "break-word" }}>
                        {titleText}
                      </Typography>
                      {descText && (
                        <Typography sx={{ fontSize: "0.8rem", color: "#52525b", mt: 0.3, wordBreak: "break-word" }}>
                          {descText.slice(0, 140)}
                        </Typography>
                      )}
                      {tagsList.length > 0 && (
                        <Typography sx={{ fontSize: "0.75rem", color: "#71717a", mt: 0.4 }}>
                          {tagsList.join(" · ")}
                        </Typography>
                      )}
                    </Box>
                  </Box>

                  <Box sx={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 0.8 }}>
                    <IconButton
                      size="small"
                      disabled={idx === 0 || busyId === item._id}
                      onClick={() => handleMoveQueued(item._id, pos - 1)}
                      title="Move Up"
                    >
                      <ArrowUpwardIcon fontSize="small" />
                    </IconButton>
                    <IconButton
                      size="small"
                      disabled={idx === queue.length - 1 || busyId === item._id}
                      onClick={() => handleMoveQueued(item._id, pos + 1)}
                      title="Move Down"
                    >
                      <ArrowDownwardIcon fontSize="small" />
                    </IconButton>

                    <TextField
                      size="small"
                      type="number"
                      value={positionInputs[item._id] ?? String(pos)}
                      onChange={(e) => setPositionInputs((p) => ({ ...p, [item._id]: e.target.value }))}
                      onBlur={() => {
                        const target = Number(positionInputs[item._id]);
                        if (target >= 1 && target !== pos) {
                          handleMoveQueued(item._id, target);
                        }
                      }}
                      inputProps={{ min: 1, max: queue.length, style: { textAlign: "center", width: 42 } }}
                      title="Fixed Queue Position"
                    />

                    <IconButton size="small" onClick={() => openEditDialog(item)} title="Edit Details">
                      <EditIcon fontSize="small" />
                    </IconButton>

                    <Button
                      size="small"
                      variant="contained"
                      disabled={busyId === item._id}
                      onClick={() => handlePublishQueuedNow(item._id)}
                      sx={{ borderRadius: "8px", textTransform: "none", fontWeight: 700, bgcolor: "#09090b" }}
                    >
                      {busyId === item._id ? <CircularProgress size={14} color="inherit" /> : "Post Now"}
                    </Button>

                    <IconButton
                      size="small"
                      color="error"
                      disabled={busyId === item._id}
                      onClick={() => handleDeleteContent(item._id)}
                      title="Remove from Queue"
                    >
                      <DeleteOutlineIcon fontSize="small" />
                    </IconButton>
                  </Box>
                </Box>
              );
            })}
          </Box>
        )}
      </Paper>

      {/* PUBLISHED HISTORY */}
      <Paper sx={cardStyle}>
        <Typography sx={{ ...headingStyle, fontSize: "1.1rem", mb: 1.5 }}>
          Published &amp; Recent History ({published.length})
        </Typography>
        {published.length === 0 ? (
          <Typography sx={{ fontSize: "0.86rem", color: "#71717a" }}>
            No videos published yet.
          </Typography>
        ) : (
          <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", sm: "1fr 1fr" }, gap: 1.5 }}>
            {published.map((item) => (
              <Box
                key={item._id}
                sx={{
                  p: 1.6,
                  borderRadius: "10px",
                  border: "1px solid #e4e4e7",
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: 1,
                }}
              >
                <Box sx={{ minWidth: 0, flex: 1 }}>
                  <Box sx={{ display: "flex", flexWrap: "wrap", gap: 0.8, alignItems: "center", mb: 0.4 }}>
                    <Chip
                      size="small"
                      label={item.status === "published" ? "Published" : "Failed"}
                      sx={{
                        fontWeight: 700,
                        fontSize: "0.7rem",
                        bgcolor: item.status === "published" ? "#dcfce7" : "#fee2e2",
                        color: item.status === "published" ? "#166534" : "#b91c1c",
                      }}
                    />
                    <Typography sx={{ fontSize: "0.72rem", color: "#71717a" }}>
                      {item.publishedAt ? new Date(item.publishedAt).toLocaleString() : ""}
                    </Typography>
                  </Box>
                  <Typography sx={{ fontWeight: 700, fontSize: "0.88rem", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {isYT ? item.title : item.topic}
                  </Typography>
                  {item.error && (
                    <Typography sx={{ fontSize: "0.74rem", color: "#dc2626", wordBreak: "break-word", mt: 0.3 }}>{item.error}</Typography>
                  )}
                  {isYT && item.youtubeUrl && (
                    <Link href={item.youtubeUrl} target="_blank" rel="noreferrer" sx={{ fontSize: "0.78rem", fontWeight: 700 }}>
                      Watch on YouTube ↗
                    </Link>
                  )}
                  {!isYT && item.instagramMediaId && (
                    <Typography sx={{ fontSize: "0.75rem", color: "#15803d", fontWeight: 700 }}>
                      IG Media ID: {item.instagramMediaId}
                    </Typography>
                  )}
                </Box>
                <Box sx={{ display: "flex", alignItems: "center", gap: 0.6, flexShrink: 0 }}>
                  {item.status === "failed" && item.assetUrl && (
                    <Button
                      size="small"
                      variant="outlined"
                      disabled={busyId === item._id}
                      onClick={() => handlePublishQueuedNow(item._id)}
                      sx={{ borderRadius: "8px", textTransform: "none", fontWeight: 700, fontSize: "0.72rem" }}
                    >
                      {busyId === item._id ? <CircularProgress size={12} /> : "Retry"}
                    </Button>
                  )}
                  <IconButton size="small" color="error" onClick={() => handleDeleteContent(item._id)}>
                    <DeleteOutlineIcon fontSize="small" />
                  </IconButton>
                </Box>
              </Box>
            ))}
          </Box>
        )}

        {activities.length > 0 && (
          <Box sx={{ mt: 2.5, pt: 2, borderTop: "1px solid #e4e4e7" }}>
            <Typography sx={{ fontWeight: 700, fontSize: "0.82rem", color: "#71717a", mb: 1 }}>
              Recent Activity
            </Typography>
            <Box sx={{ display: "flex", flexDirection: "column", gap: 0.4 }}>
              {activities.slice(0, 6).map((act) => (
                <Typography key={act._id} sx={{ fontSize: "0.78rem", color: "#52525b" }}>
                  • {act.message}
                </Typography>
              ))}
            </Box>
          </Box>
        )}
      </Paper>

      {/* EDIT DIALOG */}
      <Dialog open={Boolean(editItem)} onClose={() => setEditItem(null)} fullWidth maxWidth="sm">
        <DialogTitle sx={{ fontWeight: 800 }}>Edit Queued Video</DialogTitle>
        <DialogContent sx={{ display: "flex", flexDirection: "column", gap: 2, pt: "10px !important" }}>
          <TextField
            label="Title"
            value={editForm.title}
            onChange={(e) => setEditForm((p) => ({ ...p, title: e.target.value }))}
            fullWidth
          />
          <TextField
            label={isYT ? "Description" : "Caption"}
            multiline
            rows={3}
            value={editForm.caption}
            onChange={(e) => setEditForm((p) => ({ ...p, caption: e.target.value }))}
            fullWidth
          />
          <TextField
            label={isYT ? "Tags (comma-separated)" : "Hashtags / Tags (comma-separated)"}
            value={editForm.tags}
            onChange={(e) => setEditForm((p) => ({ ...p, tags: e.target.value }))}
            fullWidth
          />
          <TextField
            type="number"
            label="Fixed Queue Position #"
            value={editForm.queuePosition}
            onChange={(e) => setEditForm((p) => ({ ...p, queuePosition: e.target.value }))}
            inputProps={{ min: 1 }}
            fullWidth
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setEditItem(null)} sx={{ textTransform: "none" }}>
            Cancel
          </Button>
          <Button
            variant="contained"
            disabled={savingEdit}
            onClick={handleSaveEdit}
            sx={{ textTransform: "none", fontWeight: 700, bgcolor: "#09090b" }}
          >
            {savingEdit ? "Saving..." : "Save Changes"}
          </Button>
        </DialogActions>
      </Dialog>

      {/* UPDATE META TOKEN DIALOG */}
      <Dialog open={tokenModalOpen} onClose={() => setTokenModalOpen(false)} fullWidth maxWidth="sm">
        <DialogTitle sx={{ fontWeight: 800 }}>Update / Exchange Instagram User Token</DialogTitle>
        <DialogContent sx={{ display: "flex", flexDirection: "column", gap: 2, pt: "10px !important" }}>
          <Typography sx={{ fontSize: "0.84rem", color: "#52525b" }}>
            Paste a fresh Meta <strong>User Access Token</strong> (starts with <code>EAA...</code>) from Meta Graph API Explorer. It will automatically be exchanged into a 60-day Long-Lived User Token, saved to the database &amp; <code>.env</code>, and kept refreshed automatically.
          </Typography>
          <TextField
            label="Meta User Access Token"
            placeholder="EAA..."
            value={pastedToken}
            onChange={(e) => setPastedToken(e.target.value)}
            multiline
            rows={3}
            fullWidth
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setTokenModalOpen(false)} sx={{ textTransform: "none" }}>
            Cancel
          </Button>
          <Button
            variant="contained"
            disabled={refreshingToken || !pastedToken.trim()}
            onClick={() => handleRefreshInstagramToken(pastedToken)}
            sx={{ textTransform: "none", fontWeight: 700, bgcolor: "#09090b" }}
          >
            {refreshingToken ? "Saving & Exchanging..." : "Exchange & Save Token"}
          </Button>
        </DialogActions>
      </Dialog>

      <Snackbar
        open={snack.open}
        autoHideDuration={5000}
        onClose={() => setSnack((p) => ({ ...p, open: false }))}
        anchorOrigin={{ vertical: "bottom", horizontal: "right" }}
      >
        <Alert severity={snack.severity} variant="filled" sx={{ borderRadius: "10px", fontWeight: 600 }}>
          {snack.text}
        </Alert>
      </Snackbar>
    </Box>
  );
}
