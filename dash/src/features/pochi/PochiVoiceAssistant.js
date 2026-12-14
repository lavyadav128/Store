// PochiVoiceAssistant.js
// ─────────────────────────────────────────────────────────────
// "Pochi / Puchi" — Omniscient Executive Admin AI Copilot
// • Pixel-perfect Apple Obsidian Siri Sphere orb
// • Works via Voice (Web Speech) AND Interactive Text Chat HUD
// • Keeps conversation history, renders rich markdown answers,
//   one-tap quick briefings, voice mute/unmute, & live admin control!
// ─────────────────────────────────────────────────────────────

import React, { useState, useEffect, useRef, useCallback } from "react";
import { Box, Chip, CircularProgress, Fade, IconButton, Typography } from "@mui/material";
import MicIcon from "@mui/icons-material/Mic";
import MicOffIcon from "@mui/icons-material/MicOff";
import SendIcon from "@mui/icons-material/Send";
import VolumeUpIcon from "@mui/icons-material/VolumeUp";
import VolumeOffIcon from "@mui/icons-material/VolumeOff";
import CloseIcon from "@mui/icons-material/Close";
import axios from "axios";
import server from "../../shared/environment";
import Pochi3DViewerModal from "./Pochi3DViewerModal.js";

const VIEW_MAP = {
  revenue: "revenue-recovery",
  "revenue-recovery": "revenue-recovery",
  instagram: "instagram-agent",
  "instagram-agent": "instagram-agent",
  insta: "instagram-agent",
  youtube: "youtube-agent",
  "youtube-agent": "youtube-agent",
  yt: "youtube-agent",
  client: "client-agent",
  client_agent: "client-agent",
  "client-agent": "client-agent",
  dreams: "dreams",
  "ultimate-dreams": "dreams",
  admin: "admin",
  dashboard: "admin",
  batches: "batches",
  batch: "batches",
  notes: "notes",
  "best-notes": "notes",
  bestnotes: "notes",
  files: "files",
  file: "files",
  "file-manager": "files",
  filemanager: "files",
};

const QUICK_PROMPTS = [
  "Full platform brief",
  "Instagram followers & queue",
  "YouTube subscribers & queue",
  "Check unreplied doubts",
  "Revenue & approvals",
  "Client leads & projects",
];

function SiriSphere({ size = 56, isSpeaking = false, isListening = false }) {
  const speed = isSpeaking ? "1.8s" : isListening ? "2.6s" : "4.5s";

  return (
    <Box
      sx={{
        position: "relative",
        width: size,
        height: size,
        borderRadius: "50%",
        background: "radial-gradient(circle at 50% 120%, #0a0f24 0%, #030611 65%, #010206 100%)",
        boxShadow: `
          0 16px 40px rgba(0, 0, 0, 0.7),
          0 0 35px rgba(0, 220, 255, 0.35),
          0 0 20px rgba(255, 0, 128, 0.25),
          inset 0 1.5px 3px rgba(255, 255, 255, 0.75),
          inset 0 -6px 16px rgba(0, 0, 0, 0.95),
          inset 0 0 15px rgba(0, 210, 255, 0.2)
        `,
        overflow: "hidden",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        cursor: "pointer",
        flexShrink: 0,
        transition: "transform 0.25s cubic-bezier(0.34, 1.56, 0.64, 1)",
        "&:hover": { transform: "scale(1.06)" },
      }}
    >
      <Box
        sx={{
          position: "absolute",
          inset: "8%",
          borderRadius: "50%",
          background: "radial-gradient(circle, rgba(0, 230, 255, 0.25) 0%, rgba(255, 0, 128, 0.2) 50%, transparent 70%)",
          filter: "blur(6px)",
        }}
      />
      <Box
        sx={{
          position: "absolute",
          width: "88%",
          height: "88%",
          borderRadius: "44% 56% 60% 40% / 50% 40% 60% 50%",
          background: "radial-gradient(ellipse at center, rgba(0, 240, 255, 0.85) 0%, rgba(0, 150, 255, 0.6) 45%, transparent 72%)",
          mixBlendMode: "screen",
          filter: "blur(4px)",
          animation: `siriMorphOne ${speed} ease-in-out infinite alternate, siriRotateCW 8s linear infinite`,
        }}
      />
      <Box
        sx={{
          position: "absolute",
          width: "82%",
          height: "82%",
          borderRadius: "60% 40% 48% 52% / 40% 60% 40% 60%",
          background: "radial-gradient(ellipse at center, rgba(255, 30, 120, 0.85) 0%, rgba(180, 20, 220, 0.65) 45%, transparent 72%)",
          mixBlendMode: "screen",
          filter: "blur(4px)",
          animation: `siriMorphTwo ${speed} ease-in-out infinite alternate 0.5s, siriRotateCCW 7s linear infinite`,
        }}
      />
      <Box
        sx={{
          position: "absolute",
          width: "74%",
          height: "74%",
          borderRadius: "52% 48% 62% 38% / 48% 52% 48% 52%",
          background: "radial-gradient(ellipse at center, rgba(0, 255, 190, 0.8) 0%, rgba(0, 180, 255, 0.5) 45%, transparent 70%)",
          mixBlendMode: "screen",
          filter: "blur(3px)",
          animation: `siriMorphThree ${speed} ease-in-out infinite alternate 1s, siriRotateCW 9s linear infinite`,
        }}
      />
      <Box
        sx={{
          position: "absolute",
          width: isSpeaking ? "44%" : "36%",
          height: isSpeaking ? "44%" : "36%",
          borderRadius: "50%",
          background: "radial-gradient(circle, #ffffff 0%, rgba(255, 255, 255, 0.95) 25%, rgba(180, 240, 255, 0.7) 50%, rgba(255, 40, 140, 0.3) 75%, transparent 100%)",
          mixBlendMode: "screen",
          filter: "blur(1.5px)",
          animation: `siriCoreFlare ${isSpeaking ? "1.2s" : "2s"} ease-in-out infinite alternate`,
          zIndex: 4,
        }}
      />
      <Box
        sx={{
          position: "absolute",
          width: Math.max(8, size * 0.15),
          height: Math.max(8, size * 0.15),
          borderRadius: "50%",
          background: "#ffffff",
          boxShadow: "0 0 12px 4px #ffffff, 0 0 22px 6px rgba(0, 230, 255, 0.75)",
          zIndex: 5,
        }}
      />
      <Box
        sx={{
          position: "absolute",
          top: "4%",
          left: "16%",
          width: "68%",
          height: "32%",
          borderRadius: "50% 50% 40% 40%",
          background: "linear-gradient(180deg, rgba(255, 255, 255, 0.45) 0%, rgba(255, 255, 255, 0.08) 60%, transparent 100%)",
          filter: "blur(0.8px)",
          pointerEvents: "none",
          zIndex: 6,
        }}
      />
    </Box>
  );
}

function formatSimpleMarkdown(text = "") {
  const escaped = String(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
  return escaped
    .replace(/`([^`]+)`/g, '<code style="background:rgba(255,255,255,0.12);padding:1px 5px;border-radius:4px;font-size:12px;">$1</code>')
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/\*([^*\n]+)\*/g, "<em>$1</em>")
    .replace(/\n/g, "<br/>");
}

export default function PochiVoiceAssistant({ onNavigate }) {
  const [active, setActive] = useState(false);
  const [state, setState] = useState("idle"); // 'listening' | 'thinking' | 'speaking' | 'idle'
  const [voiceMuted, setVoiceMuted] = useState(false);
  const [inputText, setInputText] = useState("");
  const [messages, setMessages] = useState([
    {
      role: "assistant",
      text: "Hey Admin! I know every module, metric, queue, student doubt, purchase, YouTube & Instagram account detail. Type or speak any question or command.",
    },
  ]);
  const [model3dData, setModel3dData] = useState(null);
  const [show3dModal, setShow3dModal] = useState(false);

  const stateRef = useRef("idle");
  const silenceTimerRef = useRef(null);
  const speechSpeakingRef = useRef(false);
  const queryBufferRef = useRef("");
  const recognitionRef = useRef(null);
  const messagesEndRef = useRef(null);
  const messagesRef = useRef(messages);

  stateRef.current = state;
  messagesRef.current = messages;

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, state, active]);

  const stopMic = useCallback(() => {
    if (recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch (_) {}
      recognitionRef.current = null;
    }
  }, []);

  const speakVoice = useCallback(
    (text, onComplete) => {
      if (voiceMuted || !("speechSynthesis" in window) || !text) {
        setState("idle");
        if (onComplete) onComplete();
        return;
      }
      window.speechSynthesis.cancel();
      const cleanText = text.replace(/[*_#`]/g, "").replace(/₹/g, "rupees ").trim();
      const utterance = new SpeechSynthesisUtterance(cleanText);
      const voices = window.speechSynthesis.getVoices();
      const preferred =
        voices.find((v) => /Samantha|Karen|Victoria|Google UK English Female|Google US English/i.test(v.name)) ||
        voices.find((v) => v.lang.startsWith("en-")) ||
        voices[0];
      if (preferred) utterance.voice = preferred;
      utterance.rate = 1.04;
      utterance.pitch = 1.03;

      utterance.onstart = () => {
        speechSpeakingRef.current = true;
        setState("speaking");
      };
      utterance.onend = () => {
        speechSpeakingRef.current = false;
        setState("idle");
        if (onComplete) onComplete();
      };
      utterance.onerror = () => {
        speechSpeakingRef.current = false;
        setState("idle");
        if (onComplete) onComplete();
      };
      window.speechSynthesis.speak(utterance);
    },
    [voiceMuted]
  );

  const askPochiBackend = useCallback(
    async (query) => {
      const q = query ? query.trim() : "";
      if (!q) return;

      stopMic();
      queryBufferRef.current = "";
      setInputText("");
      setMessages((prev) => [...prev, { role: "user", text: q }]);
      setState("thinking");

      try {
        const token = localStorage.getItem("token");
        const historyPayload = messagesRef.current.slice(-6).map((m) => ({
          role: m.role,
          content: m.text,
        }));
        const res = await axios.post(
          `${server}/api/admin/pochi/query`,
          { query: q, history: historyPayload },
          { headers: { Authorization: `Bearer ${token}` } }
        );

        const data = res.data || {};
        const displayReply = data.visualReply || data.voiceText || "Done, Admin.";
        const spokenReply = data.voiceText || data.visualReply || "Done.";

        setMessages((prev) => [...prev, { role: "assistant", text: displayReply }]);

        if (data.action === "LOGOUT") {
          speakVoice(spokenReply, () => {
            setTimeout(() => {
              localStorage.removeItem("token");
              localStorage.removeItem("user");
              localStorage.removeItem("role");
              window.location.href = "/login";
            }, 500);
          });
          return;
        }

        if (data.action === "SHOW_3D_MODEL" || data.model3d) {
          setModel3dData(
            data.model3d || {
              title: q,
              query: q,
              type: q,
              description: "Interactive 3D simulation.",
            }
          );
          setShow3dModal(true);
        }

        if ((data.action === "NAVIGATE_VIEW" || data.action === "REFRESH_VIEW") && data.targetView && onNavigate) {
          const mapped = VIEW_MAP[String(data.targetView).toLowerCase()] || data.targetView;
          setTimeout(() => {
            onNavigate(mapped);
          }, 250);
        }

        speakVoice(spokenReply);
      } catch (err) {
        const errMsg = err?.response?.data?.voiceText || "Connection error with your admin server.";
        setMessages((prev) => [...prev, { role: "assistant", text: errMsg }]);
        speakVoice(errMsg);
      }
    },
    [onNavigate, speakVoice, stopMic]
  );

  const startListeningSession = useCallback(() => {
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) {
      setMessages((prev) => [
        ...prev,
        { role: "assistant", text: "Browser voice mic is unavailable here—type directly in the box below!" },
      ]);
      return;
    }

    stopMic();
    try {
      const rec = new SpeechRecognition();
      rec.continuous = true;
      rec.interimResults = true;
      rec.lang = navigator.language || "en-US";
      setState("listening");

      rec.onresult = (event) => {
        if (speechSpeakingRef.current) return;
        let transcriptChunk = "";
        for (let i = event.resultIndex; i < event.results.length; i += 1) {
          transcriptChunk += event.results[i][0].transcript;
        }
        transcriptChunk = transcriptChunk.trim();
        if (!transcriptChunk) return;

        const cleanQuery = transcriptChunk.replace(/\b(hey pochi|ok pochi|hi pochi|pochi|puchi)\b/gi, "").trim();
        const currentQuery = cleanQuery || transcriptChunk;

        if (currentQuery) {
          queryBufferRef.current = currentQuery;
          setInputText(currentQuery);
          if (silenceTimerRef.current) clearTimeout(silenceTimerRef.current);
          silenceTimerRef.current = setTimeout(() => {
            if (queryBufferRef.current && queryBufferRef.current.trim().length > 1) {
              askPochiBackend(queryBufferRef.current);
            }
          }, 1100);
        }
      };

      rec.onerror = () => {
        if (stateRef.current === "listening") setState("idle");
      };

      rec.onend = () => {
        if (stateRef.current === "listening") {
          if (queryBufferRef.current && queryBufferRef.current.trim().length > 1) {
            askPochiBackend(queryBufferRef.current);
          } else {
            setState("idle");
          }
        }
      };

      rec.start();
      recognitionRef.current = rec;
    } catch (_) {
      setState("idle");
    }
  }, [askPochiBackend, stopMic]);

  const toggleOpen = useCallback(() => {
    setActive((prev) => {
      const next = !prev;
      window.dispatchEvent(new CustomEvent("pochi-active", { detail: { active: next } }));
      if (!next) {
        stopMic();
        window.speechSynthesis?.cancel();
        setState("idle");
      }
      return next;
    });
  }, [stopMic]);

  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.ctrlKey && e.code === "Space") {
        e.preventDefault();
        setActive(true);
        window.dispatchEvent(new CustomEvent("pochi-active", { detail: { active: true } }));
        startListeningSession();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      stopMic();
      window.speechSynthesis?.cancel();
    };
  }, [startListeningSession, stopMic]);

  const font = "-apple-system, BlinkMacSystemFont, 'SF Pro Display', 'SF Pro Text', 'DM Sans', sans-serif";

  return (
    <>
      <style>{`
        @keyframes siriMorphOne {
          0% { border-radius: 44% 56% 60% 40% / 50% 40% 60% 50%; transform: scale(1) translateY(0); }
          50% { border-radius: 58% 42% 45% 55% / 42% 58% 42% 58%; transform: scale(1.08) translateY(-3px); }
          100% { border-radius: 40% 60% 52% 48% / 60% 40% 55% 45%; transform: scale(0.95) translateY(3px); }
        }
        @keyframes siriMorphTwo {
          0% { border-radius: 60% 40% 48% 52% / 40% 60% 40% 60%; transform: scale(1) translateX(0); }
          50% { border-radius: 46% 54% 58% 42% / 54% 46% 58% 42%; transform: scale(1.1) translateX(3px); }
          100% { border-radius: 54% 46% 40% 60% / 45% 55% 45% 55%; transform: scale(0.94) translateX(-3px); }
        }
        @keyframes siriMorphThree {
          0% { border-radius: 52% 48% 62% 38% / 48% 52% 48% 52%; transform: scale(1); }
          50% { border-radius: 42% 58% 46% 54% / 56% 44% 56% 44%; transform: scale(1.06); }
          100% { border-radius: 58% 42% 54% 46% / 44% 56% 44% 56%; transform: scale(0.96); }
        }
        @keyframes siriRotateCW { 0% { transform: rotate(0deg); } 100% { transform: rotate(360deg); } }
        @keyframes siriRotateCCW { 0% { transform: rotate(360deg); } 100% { transform: rotate(0deg); } }
        @keyframes siriCoreFlare { 0% { transform: scale(0.85); opacity: 0.8; } 50% { transform: scale(1.25); opacity: 1; } 100% { transform: scale(0.9); opacity: 0.85; } }
        @keyframes siriFloatingWave { 0%, 100% { transform: translateY(0); } 50% { transform: translateY(-4px); } }
      `}</style>

      {/* FLOATING ORB */}
      {!active && (
        <Fade in={!active} timeout={300}>
          <Box
            onClick={toggleOpen}
            title="Ask Pochi Admin Copilot (Ctrl+Space)"
            sx={{
              position: "fixed",
              bottom: { xs: 18, sm: 26 },
              right: { xs: 18, sm: 26 },
              zIndex: 999990,
              animation: "siriFloatingWave 3s ease-in-out infinite",
            }}
          >
            <SiriSphere size={54} isSpeaking={false} isListening={false} />
          </Box>
        </Fade>
      )}

      {/* OMNISCIENT EXECUTIVE GLASS HUD */}
      {active && (
        <Box
          sx={{
            position: "fixed",
            bottom: { xs: 12, sm: 24 },
            right: { xs: 12, sm: 24 },
            left: { xs: 12, sm: "auto" },
            width: { xs: "auto", sm: 440 },
            maxHeight: "78vh",
            zIndex: 999999,
            display: "flex",
            flexDirection: "column",
            borderRadius: "22px",
            background: "rgba(9, 12, 22, 0.94)",
            backdropFilter: "blur(24px)",
            WebkitBackdropFilter: "blur(24px)",
            border: "1px solid rgba(255, 255, 255, 0.16)",
            boxShadow: "0 24px 64px rgba(0,0,0,0.65), 0 0 36px rgba(0, 220, 255, 0.18)",
            overflow: "hidden",
            fontFamily: font,
          }}
        >
          {/* Header */}
          <Box
            sx={{
              px: 2,
              py: 1.4,
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              borderBottom: "1px solid rgba(255,255,255,0.1)",
            }}
          >
            <Box sx={{ display: "flex", alignItems: "center", gap: 1.2 }}>
              <SiriSphere size={34} isSpeaking={state === "speaking"} isListening={state === "listening"} />
              <Box>
                <Typography sx={{ color: "#f8fafc", fontWeight: 800, fontSize: 14.5, lineHeight: 1.1 }}>
                  Pochi · Admin AI Brain
                </Typography>
                <Typography sx={{ color: "#94a3b8", fontSize: 11.5 }}>
                  {state === "listening"
                    ? "Listening..."
                    : state === "thinking"
                    ? "Checking live admin data..."
                    : state === "speaking"
                    ? "Speaking..."
                    : "Omniscient across all modules"}
                </Typography>
              </Box>
            </Box>

            <Box sx={{ display: "flex", alignItems: "center", gap: 0.5 }}>
              <IconButton
                size="small"
                onClick={() => {
                  if (!voiceMuted) window.speechSynthesis?.cancel();
                  setVoiceMuted((v) => !v);
                }}
                sx={{ color: voiceMuted ? "#f87171" : "#94a3b8" }}
                title={voiceMuted ? "Unmute Voice" : "Mute Voice"}
              >
                {voiceMuted ? <VolumeOffIcon fontSize="small" /> : <VolumeUpIcon fontSize="small" />}
              </IconButton>
              <IconButton size="small" onClick={toggleOpen} sx={{ color: "#94a3b8" }}>
                <CloseIcon fontSize="small" />
              </IconButton>
            </Box>
          </Box>

          {/* Quick Chips */}
          <Box
            sx={{
              px: 1.5,
              py: 1,
              display: "flex",
              gap: 0.7,
              overflowX: "auto",
              borderBottom: "1px solid rgba(255,255,255,0.06)",
            }}
          >
            {QUICK_PROMPTS.map((qp) => (
              <Chip
                key={qp}
                size="small"
                label={qp}
                onClick={() => askPochiBackend(qp)}
                sx={{
                  flexShrink: 0,
                  bgcolor: "rgba(255,255,255,0.08)",
                  color: "#e2e8f0",
                  fontSize: 11,
                  fontWeight: 600,
                  cursor: "pointer",
                  "&:hover": { bgcolor: "rgba(56, 189, 248, 0.25)" },
                }}
              />
            ))}
          </Box>

          {/* Messages */}
          <Box
            sx={{
              flex: 1,
              overflowY: "auto",
              px: 2,
              py: 1.5,
              display: "flex",
              flexDirection: "column",
              gap: 1.2,
              minHeight: 180,
              maxHeight: 340,
            }}
          >
            {messages.map((m, idx) => (
              <Box
                key={idx}
                sx={{
                  alignSelf: m.role === "user" ? "flex-end" : "flex-start",
                  maxWidth: "88%",
                  px: 1.5,
                  py: 1,
                  borderRadius: m.role === "user" ? "14px 14px 4px 14px" : "14px 14px 14px 4px",
                  bgcolor: m.role === "user" ? "#0ea5e9" : "rgba(255,255,255,0.09)",
                  color: "#f8fafc",
                  fontSize: 13,
                  lineHeight: 1.5,
                  wordBreak: "break-word",
                }}
              >
                <div dangerouslySetInnerHTML={{ __html: formatSimpleMarkdown(m.text) }} />
              </Box>
            ))}
            {state === "thinking" && (
              <Box sx={{ alignSelf: "flex-start", display: "flex", alignItems: "center", gap: 1, color: "#94a3b8", fontSize: 12 }}>
                <CircularProgress size={14} color="inherit" /> Fetching live platform state...
              </Box>
            )}
            <div ref={messagesEndRef} />
          </Box>

          {/* Input Bar + Voice Mic */}
          <Box
            component="form"
            onSubmit={(e) => {
              e.preventDefault();
              if (inputText.trim() && state !== "thinking") {
                askPochiBackend(inputText);
              }
            }}
            sx={{
              p: 1.2,
              display: "flex",
              alignItems: "center",
              gap: 0.8,
              borderTop: "1px solid rgba(255,255,255,0.1)",
              bgcolor: "rgba(0,0,0,0.3)",
            }}
          >
            <IconButton
              size="small"
              onClick={() => (state === "listening" ? stopMic() || setState("idle") : startListeningSession())}
              sx={{
                bgcolor: state === "listening" ? "#ef4444" : "rgba(255,255,255,0.1)",
                color: "#ffffff",
                "&:hover": { bgcolor: state === "listening" ? "#dc2626" : "rgba(255,255,255,0.2)" },
              }}
              title={state === "listening" ? "Stop Voice" : "Speak Voice Command"}
            >
              {state === "listening" ? <MicOffIcon fontSize="small" /> : <MicIcon fontSize="small" />}
            </IconButton>

            <input
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
              placeholder="Ask Pochi anything across Admin..."
              style={{
                flex: 1,
                minWidth: 0,
                background: "rgba(255,255,255,0.08)",
                border: "1px solid rgba(255,255,255,0.12)",
                borderRadius: "10px",
                padding: "8px 12px",
                color: "#ffffff",
                fontSize: "13px",
                outline: "none",
              }}
            />

            <IconButton
              type="submit"
              size="small"
              disabled={!inputText.trim() || state === "thinking"}
              sx={{
                bgcolor: "#0ea5e9",
                color: "#ffffff",
                "&:hover": { bgcolor: "#0284c7" },
                "&.Mui-disabled": { bgcolor: "rgba(255,255,255,0.08)", color: "#64748b" },
              }}
            >
              <SendIcon fontSize="small" />
            </IconButton>
          </Box>
        </Box>
      )}

      {/* INTERACTIVE 3D VIEWER MODAL */}
      <Pochi3DViewerModal open={show3dModal} onClose={() => setShow3dModal(false)} modelData={model3dData} />
    </>
  );
}
