import crypto from "node:crypto";
import fs from "node:fs";
import fetch from "node-fetch";
import YouTubeAgentConfig from "../schema/YouTubeAgentConfig.model.js";

const YOUTUBE_API_BASE = "https://www.googleapis.com/youtube/v3";
const YOUTUBE_UPLOAD_BASE = "https://www.googleapis.com/upload/youtube/v3/videos";
const GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";

const YOUTUBE_SCOPES = [
  "https://www.googleapis.com/auth/youtube.upload",
  "https://www.googleapis.com/auth/youtube.readonly",
  "https://www.googleapis.com/auth/youtube.force-ssl",
].join(" ");

function getOAuthClientCredentials() {
  return {
    clientId: String(process.env.YOUTUBE_CLIENT_ID || "").trim(),
    clientSecret: String(process.env.YOUTUBE_CLIENT_SECRET || "").trim(),
    redirectUri: String(
      process.env.YOUTUBE_REDIRECT_URI ||
        "http://localhost:5000/api/youtube-agent/oauth/callback"
    ).trim(),
  };
}

export function isYouTubeOAuthConfigured() {
  const { clientId, clientSecret } = getOAuthClientCredentials();
  return Boolean(clientId && clientSecret);
}

export function isYouTubeApiKeyConfigured() {
  return Boolean(String(process.env.YOUTUBE_API_KEY || "").trim());
}

function signState(payloadObj) {
  const secret = process.env.JWT_SECRET || "youtube_oauth_state_secret";
  const encoded = Buffer.from(JSON.stringify(payloadObj)).toString("base64url");
  const sig = crypto.createHmac("sha256", secret).update(encoded).digest("base64url");
  return `${encoded}.${sig}`;
}

export function verifySignedState(state = "") {
  const [encoded, sig] = String(state || "").split(".");
  if (!encoded || !sig) return null;
  const secret = process.env.JWT_SECRET || "youtube_oauth_state_secret";
  const expected = crypto.createHmac("sha256", secret).update(encoded).digest("base64url");
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"));
    if (!parsed.ts || Date.now() - parsed.ts > 15 * 60 * 1000) return null;
    return parsed;
  } catch (_) {
    return null;
  }
}

export function buildYouTubeOAuthUrl({ returnOrigin } = {}) {
  const { clientId, clientSecret, redirectUri } = getOAuthClientCredentials();
  if (!clientId || !clientSecret) {
    throw new Error(
      "YOUTUBE_CLIENT_ID and YOUTUBE_CLIENT_SECRET must be configured in backend .env to connect your YouTube channel."
    );
  }

  const state = signState({
    ts: Date.now(),
    nonce: crypto.randomBytes(8).toString("hex"),
    returnOrigin: returnOrigin || process.env.FRONTEND_ORIGIN || "http://localhost:3000",
  });

  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: YOUTUBE_SCOPES,
    access_type: "offline",
    prompt: "consent",
    state,
  });

  return `${GOOGLE_AUTH_URL}?${params.toString()}`;
}

export async function exchangeYouTubeOAuthCode(code) {
  const { clientId, clientSecret, redirectUri } = getOAuthClientCredentials();
  if (!clientId || !clientSecret) {
    throw new Error("YouTube OAuth credentials are not configured.");
  }

  const res = await fetch(GOOGLE_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
      grant_type: "authorization_code",
    }),
  });

  const data = await res.json();
  if (!res.ok || !data.access_token) {
    throw new Error(data.error_description || data.error || "OAuth token exchange failed.");
  }

  let config = await YouTubeAgentConfig.findOne({ key: "default" });
  if (!config) config = await YouTubeAgentConfig.create({ key: "default" });

  config.oauthTokens = {
    accessToken: data.access_token,
    refreshToken: data.refresh_token || config.oauthTokens?.refreshToken || "",
    expiryDate: Date.now() + (Number(data.expires_in) || 3600) * 1000,
    scope: data.scope || YOUTUBE_SCOPES,
    connectedAt: new Date(),
  };
  await config.save();

  await syncChannelSnapshot().catch(() => null);
  return config;
}

export async function getValidYouTubeAccessToken(forceRefresh = false) {
  const config = await YouTubeAgentConfig.findOne({ key: "default" });
  if (!config?.oauthTokens?.accessToken && !config?.oauthTokens?.refreshToken) {
    return null;
  }

  const expiresSoon =
    forceRefresh ||
    !config.oauthTokens.expiryDate ||
    config.oauthTokens.expiryDate - Date.now() < 120 * 1000;

  if (!expiresSoon && config.oauthTokens.accessToken) {
    return config.oauthTokens.accessToken;
  }

  if (!config.oauthTokens.refreshToken) {
    return config.oauthTokens.accessToken || null;
  }

  const { clientId, clientSecret } = getOAuthClientCredentials();
  if (!clientId || !clientSecret) {
    return config.oauthTokens.accessToken || null;
  }

  const res = await fetch(GOOGLE_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: config.oauthTokens.refreshToken,
      grant_type: "refresh_token",
    }),
  });

  const data = await res.json();
  if (!res.ok || !data.access_token) {
    if (data?.error === "invalid_grant" || /expired or revoked/i.test(data?.error_description || "")) {
      config.oauthTokens = { accessToken: "", refreshToken: "", expiryDate: 0, scope: "", connectedAt: null };
      config.lastError = "YouTube OAuth expired or was revoked. Click Connect YouTube OAuth to re-link.";
      await config.save().catch(() => {});
      throw new Error("YouTube OAuth expired or was revoked. Please click 'Connect YouTube OAuth' to reconnect.");
    }
    throw new Error(data.error_description || data.error || "Failed to refresh YouTube token.");
  }

  config.oauthTokens.accessToken = data.access_token;
  config.oauthTokens.expiryDate = Date.now() + (Number(data.expires_in) || 3600) * 1000;
  await config.save();
  return data.access_token;
}

async function ytFetch(path, { useOAuth = true, method = "GET", body } = {}) {
  const apiKey = String(process.env.YOUTUBE_API_KEY || "").trim();
  const accessToken = useOAuth ? await getValidYouTubeAccessToken() : null;

  if (!accessToken && !apiKey) {
    throw new Error("Neither YouTube OAuth nor YOUTUBE_API_KEY is configured.");
  }

  const sep = path.includes("?") ? "&" : "?";
  const url = accessToken
    ? `${YOUTUBE_API_BASE}${path}`
    : `${YOUTUBE_API_BASE}${path}${sep}key=${encodeURIComponent(apiKey)}`;

  const headers = {
    "Content-Type": "application/json",
    ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
  };

  const res = await fetch(url, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.error?.message || `YouTube API error (${res.status})`);
  }
  return data;
}

export async function syncChannelSnapshot() {
  const token = await getValidYouTubeAccessToken();
  if (!token) {
    return { connected: false };
  }

  const data = await ytFetch(
    "/channels?part=snippet,statistics,contentDetails&mine=true",
    { useOAuth: true }
  );
  const channel = data?.items?.[0];
  if (!channel) {
    throw new Error("No YouTube channel found on the connected Google account.");
  }

  const profile = {
    channelId: channel.id || "",
    title: channel.snippet?.title || "",
    handle: channel.snippet?.customUrl || "",
    thumbnailUrl: channel.snippet?.thumbnails?.default?.url || "",
    subscriberCount: Number(channel.statistics?.subscriberCount || 0),
    viewCount: Number(channel.statistics?.viewCount || 0),
    videoCount: Number(channel.statistics?.videoCount || 0),
    lastSyncedAt: new Date(),
  };

  await YouTubeAgentConfig.findOneAndUpdate(
    { key: "default" },
    { $set: { channelProfile: profile, lastError: "" } },
    { upsert: true }
  );

  return { connected: true, ...profile };
}

export async function fetchRecentChannelVideos(maxResults = 15) {
  const token = await getValidYouTubeAccessToken();
  if (!token) return [];

  const chData = await ytFetch("/channels?part=contentDetails&mine=true", { useOAuth: true });
  const uploadsId = chData?.items?.[0]?.contentDetails?.relatedPlaylists?.uploads;
  if (!uploadsId) return [];

  const plData = await ytFetch(
    `/playlistItems?part=snippet,contentDetails&playlistId=${encodeURIComponent(uploadsId)}&maxResults=${maxResults}`,
    { useOAuth: true }
  );
  const videoIds = (plData?.items || [])
    .map((item) => item.contentDetails?.videoId)
    .filter(Boolean);
  if (!videoIds.length) return [];

  const statsData = await ytFetch(
    `/videos?part=snippet,statistics&id=${encodeURIComponent(videoIds.join(","))}`,
    { useOAuth: true }
  );

  return (statsData?.items || []).map((v) => ({
    videoId: v.id,
    title: v.snippet?.title || "",
    publishedAt: v.snippet?.publishedAt || null,
    tags: v.snippet?.tags || [],
    views: Number(v.statistics?.viewCount || 0),
    likes: Number(v.statistics?.likeCount || 0),
    comments: Number(v.statistics?.commentCount || 0),
  }));
}

export async function searchNicheTrends(niche = "", maxResults = 10) {
  if (!niche || (!isYouTubeApiKeyConfigured() && !(await getValidYouTubeAccessToken()))) {
    return [];
  }

  try {
    const search = await ytFetch(
      `/search?part=snippet&type=video&order=viewCount&q=${encodeURIComponent(niche)}&maxResults=${maxResults}`,
      { useOAuth: Boolean(await getValidYouTubeAccessToken()) }
    );
    const ids = (search?.items || []).map((i) => i.id?.videoId).filter(Boolean);
    if (!ids.length) return [];

    const videos = await ytFetch(
      `/videos?part=snippet,statistics&id=${encodeURIComponent(ids.join(","))}`,
      { useOAuth: Boolean(await getValidYouTubeAccessToken()) }
    );
    return (videos?.items || []).map((v) => ({
      videoId: v.id,
      title: v.snippet?.title || "",
      channelTitle: v.snippet?.channelTitle || "",
      views: Number(v.statistics?.viewCount || 0),
      likes: Number(v.statistics?.likeCount || 0),
      comments: Number(v.statistics?.commentCount || 0),
      publishedAt: v.snippet?.publishedAt || null,
    }));
  } catch (_) {
    return [];
  }
}

/**
 * Resumable YouTube upload via YouTube Data API v3.
 * Accepts either a remote assetUrl (Cloudinary/public MP4) or a local file path.
 */
export async function uploadVideoToYouTube({
  filePath = "",
  assetUrl = "",
  title,
  description = "",
  tags = [],
  privacyStatus = "public",
  categoryId = "22",
}) {
  let accessToken = await getValidYouTubeAccessToken(false);
  if (!accessToken) {
    throw new Error("Connect your YouTube channel via OAuth before publishing videos.");
  }

  let videoBuffer;
  if (filePath && fs.existsSync(filePath)) {
    videoBuffer = fs.readFileSync(filePath);
  } else if (assetUrl) {
    const mediaRes = await fetch(assetUrl);
    if (!mediaRes.ok) {
      throw new Error(`Unable to fetch video asset (${mediaRes.status})`);
    }
    videoBuffer = Buffer.from(await mediaRes.arrayBuffer());
  } else {
    throw new Error("A rendered or uploaded video file is required to publish to YouTube.");
  }

  const metadata = {
    snippet: {
      title: String(title || "Untitled Video").slice(0, 100),
      description: String(description || "").slice(0, 5000),
      tags: Array.isArray(tags) ? tags.slice(0, 30) : [],
      categoryId,
    },
    status: {
      privacyStatus: ["public", "unlisted", "private"].includes(privacyStatus)
        ? privacyStatus
        : "public",
      selfDeclaredMadeForKids: false,
    },
  };

  let initRes = await fetch(
    `${YOUTUBE_UPLOAD_BASE}?uploadType=resumable&part=snippet,status`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json; charset=UTF-8",
        "X-Upload-Content-Length": String(videoBuffer.length),
        "X-Upload-Content-Type": "video/mp4",
      },
      body: JSON.stringify(metadata),
    }
  );

  if (initRes.status === 401) {
    accessToken = await getValidYouTubeAccessToken(true);
    initRes = await fetch(
      `${YOUTUBE_UPLOAD_BASE}?uploadType=resumable&part=snippet,status`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json; charset=UTF-8",
          "X-Upload-Content-Length": String(videoBuffer.length),
          "X-Upload-Content-Type": "video/mp4",
        },
        body: JSON.stringify(metadata),
      }
    );
  }

  if (!initRes.ok) {
    const errText = await initRes.text();
    throw new Error(`YouTube upload init failed (${initRes.status}): ${errText}`);
  }

  const uploadUrl = initRes.headers.get("location");
  if (!uploadUrl) {
    throw new Error("YouTube did not return a resumable upload location.");
  }

  const putRes = await fetch(uploadUrl, {
    method: "PUT",
    headers: {
      "Content-Length": String(videoBuffer.length),
      "Content-Type": "video/mp4",
    },
    body: videoBuffer,
  });

  const uploaded = await putRes.json();
  if (!putRes.ok || !uploaded.id) {
    throw new Error(uploaded?.error?.message || `YouTube video upload failed (${putRes.status})`);
  }

  return {
    videoId: uploaded.id,
    url: `https://www.youtube.com/watch?v=${uploaded.id}`,
    raw: uploaded,
  };
}

/**
 * Fetches public channel metadata & top/recent video titles from a reference creator channel
 * (e.g., https://www.youtube.com/@MrBeast) strictly for viral hook/title pattern analysis.
 * Does NOT download video files or third-party media streams.
 */
export async function fetchReferenceChannelPatterns(referenceInput = "https://www.youtube.com/@MrBeast", maxVideos = 12) {
  const raw = String(referenceInput || "").trim() || "@MrBeast";
  const handleMatch = raw.match(/@([a-zA-Z0-9._-]+)/);
  const channelIdMatch = raw.match(/\/channel\/(UC[a-zA-Z0-9_-]+)/);
  const handle = handleMatch ? `@${handleMatch[1]}` : (!channelIdMatch ? (raw.startsWith("@") ? raw : `@${raw.replace(/^https?:\/\/(www\.)?youtube\.com\/?/, "")}`) : "");
  let channelId = channelIdMatch ? channelIdMatch[1] : "";
  let channelTitle = handle || raw;
  let subscriberCount = 0;

  // 1. Official YouTube Data API v3 when key or OAuth is available
  if (isYouTubeApiKeyConfigured() || (await getValidYouTubeAccessToken())) {
    try {
      const useOAuth = Boolean(await getValidYouTubeAccessToken());
      const query = channelId
        ? `/channels?part=snippet,statistics,contentDetails&id=${encodeURIComponent(channelId)}`
        : `/channels?part=snippet,statistics,contentDetails&forHandle=${encodeURIComponent(handle.replace(/^@/, ""))}`;
      const chRes = await ytFetch(query, { useOAuth });
      const ch = chRes?.items?.[0];
      if (ch) {
        channelId = ch.id || channelId;
        channelTitle = ch.snippet?.title || channelTitle;
        subscriberCount = Number(ch.statistics?.subscriberCount || 0);
        const uploadsId = ch.contentDetails?.relatedPlaylists?.uploads;
        if (uploadsId) {
          const pl = await ytFetch(
            `/playlistItems?part=contentDetails&playlistId=${encodeURIComponent(uploadsId)}&maxResults=${Math.min(maxVideos, 15)}`,
            { useOAuth }
          );
          const ids = (pl?.items || []).map((i) => i.contentDetails?.videoId).filter(Boolean);
          if (ids.length) {
            const vRes = await ytFetch(`/videos?part=snippet,statistics&id=${encodeURIComponent(ids.join(","))}`, { useOAuth });
            const items = (vRes?.items || []).map((v) => ({
              videoId: v.id,
              title: v.snippet?.title || "",
              tags: (v.snippet?.tags || []).slice(0, 10),
              views: Number(v.statistics?.viewCount || 0),
              likes: Number(v.statistics?.likeCount || 0),
              publishedAt: v.snippet?.publishedAt || null,
            }));
            items.sort((a, b) => b.views - a.views);
            return { channelId, channelTitle, handle, subscriberCount, videos: items, source: "youtube_api" };
          }
        }
      }
    } catch (_) {}
  }

  // 2. Fallback: Public YouTube Channel Handle -> Official Public RSS XML Feed (titles/metadata only)
  try {
    if (!channelId && handle) {
      const pageRes = await fetch(`https://www.youtube.com/${handle}`, {
        headers: { "User-Agent": "Mozilla/5.0 (compatible; PatternResearchBot/1.0)" },
      });
      if (pageRes.ok) {
        const html = await pageRes.text();
        const m = html.match(/"externalId":"(UC[a-zA-Z0-9_-]+)"/) || html.match(/itemprop="identifier"\s+content="(UC[a-zA-Z0-9_-]+)"/);
        if (m) channelId = m[1];
        const titleM = html.match(/<title>([^<]+)<\/title>/);
        if (titleM) channelTitle = titleM[1].replace(/\s*-\s*YouTube$/i, "").trim();
      }
    }
    if (channelId) {
      const rssRes = await fetch(`https://www.youtube.com/feeds/videos.xml?channel_id=${encodeURIComponent(channelId)}`);
      if (rssRes.ok) {
        const xml = await rssRes.text();
        const entries = [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)].slice(0, maxVideos);
        const videos = entries.map((e) => {
          const block = e[1];
          const vid = (block.match(/<yt:videoId>([^<]+)<\/yt:videoId>/) || [])[1] || "";
          const title = (block.match(/<title>([^<]+)<\/title>/) || [])[1] || "";
          const views = Number((block.match(/views="(\d+)"/) || [])[1] || 0);
          return { videoId: vid, title: title.replace(/&amp;/g, "&").replace(/&#39;/g, "'"), views, tags: [] };
        });
        videos.sort((a, b) => b.views - a.views);
        return { channelId, channelTitle, handle, subscriberCount, videos, source: "youtube_public_rss" };
      }
    }
  } catch (_) {}

  return { channelId, channelTitle, handle, subscriberCount, videos: [], source: "unavailable" };
}

/**
 * Updates the connected YouTube channel's public About bio/description and keywords
 * via YouTube Data API v3 (preserving existing branding fields).
 * Note: YouTube Data API v3 does NOT allow programmatic avatar/profile-picture changes.
 */
export async function updateYouTubeChannelBranding({ description, keywords } = {}) {
  const token = await getValidYouTubeAccessToken();
  if (!token) {
    throw new Error("Connect YouTube OAuth first to update channel branding.");
  }

  const chData = await ytFetch("/channels?part=brandingSettings,snippet&mine=true", { useOAuth: true });
  const channel = chData?.items?.[0];
  if (!channel?.id) {
    throw new Error("No YouTube channel found on the connected Google account.");
  }

  const existingChannelBrand = channel.brandingSettings?.channel || {};
  const nextBrandChannel = {
    ...existingChannelBrand,
    ...(description !== undefined ? { description: String(description).slice(0, 1000) } : {}),
    ...(keywords !== undefined ? { keywords: String(keywords).slice(0, 500) } : {}),
  };

  const updated = await ytFetch("/channels?part=brandingSettings", {
    useOAuth: true,
    method: "PUT",
    body: {
      id: channel.id,
      brandingSettings: {
        ...channel.brandingSettings,
        channel: nextBrandChannel,
      },
    },
  });

  return {
    channelId: updated?.id || channel.id,
    description: nextBrandChannel.description || "",
    keywords: nextBrandChannel.keywords || "",
  };
}
