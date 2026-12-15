import fs from 'node:fs';
import path from 'node:path';
import fetch from 'node-fetch';
import InstagramAgentConfig from '../schema/InstagramAgentConfig.model.js';
import InstagramContent from '../schema/InstagramContent.model.js';
import InstagramActivity from '../schema/InstagramActivity.model.js';
import { cloudinary } from '../../../config/cloudinary.js';
import {
  getCloudinaryPublicId,
  mergeClipsInSequence,
  parseTagsAndHashtags,
  safeUnlinkFiles,
  uploadVideoFileToCloudinary,
} from '../../../shared/services/clipSequenceMerger.service.js';
import {
  getQueuedItems,
  insertIntoQueue,
  normalizeQueuePositions,
} from '../../../shared/services/queueManager.service.js';

function getGraphBase() {
  const version = process.env.META_GRAPH_VERSION || 'v21.0';
  const configuredBase = String(process.env.META_GRAPH_BASE_URL || '').trim();
  const base = configuredBase || 'https://graph.facebook.com';
  const withoutTrailingSlash = base.replace(/\/+$/, '');
  return withoutTrailingSlash.endsWith(`/${version}`)
    ? withoutTrailingSlash
    : `${withoutTrailingSlash}/${version}`;
}

export async function getInstagramConfig() {
  let config = await InstagramAgentConfig.findOne({ key: 'default' });
  if (!config) {
    config = await InstagramAgentConfig.create({
      key: 'default',
      dailyPostTime: '12:00',
    });
  } else if (!config.dailyPostTime) {
    config.dailyPostTime = '12:00';
    await config.save();
  }
  if (config.metaAccessToken && !process.env.META_ACCESS_TOKEN) {
    process.env.META_ACCESS_TOKEN = cleanRawToken(config.metaAccessToken);
  }
  return config;
}

export function cleanRawToken(tok = '') {
  return String(tok || '')
    .trim()
    .replace(/^META_ACCESS_TOKEN\s*=\s*/i, '')
    .replace(/^Bearer\s+/i, '')
    .replace(/^["']|["']$/g, '')
    .trim();
}

export function sanitizeInstagramConfig(configDoc) {
  const obj = configDoc?.toObject ? configDoc.toObject() : { ...(configDoc || {}) };
  const hasStoredToken = Boolean(obj.metaAccessToken || process.env.META_ACCESS_TOKEN);
  delete obj.metaAccessToken;
  return {
    ...obj,
    hasMetaToken: hasStoredToken,
  };
}

export async function startInstagramAgent() {
  const config = await getInstagramConfig();
  config.running = true;
  config.lastStartedAt = new Date();
  config.lastError = '';
  await config.save();
  await logInstagramActivity('agent_started', 'Instagram daily queue auto-poster started.');
  return config;
}

export async function stopInstagramAgent() {
  const config = await getInstagramConfig();
  config.running = false;
  config.lastStoppedAt = new Date();
  await config.save();
  await logInstagramActivity('agent_stopped', 'Instagram daily queue auto-poster paused.');
  return config;
}

export const accountConfigured = () => Boolean(cleanRawToken(process.env.META_ACCESS_TOKEN));

async function getActiveMetaToken() {
  const envTok = cleanRawToken(process.env.META_ACCESS_TOKEN);
  if (envTok) return envTok;
  const cfg = await InstagramAgentConfig.findOne({ key: 'default' }).select('metaAccessToken').lean();
  const dbTok = cleanRawToken(cfg?.metaAccessToken);
  if (dbTok) {
    process.env.META_ACCESS_TOKEN = dbTok;
    return dbTok;
  }
  return '';
}

async function graph(pathUrl, options = {}) {
  const accessToken = await getActiveMetaToken();
  if (!accessToken) {
    throw new Error('Instagram is not connected. Add META_ACCESS_TOKEN to the backend environment or Refresh Token.');
  }

  if (!accessToken.startsWith('EAA') && !accessToken.startsWith('IGQ') && !accessToken.startsWith('EA')) {
    throw new Error('META_ACCESS_TOKEN is malformed. Paste only the raw Meta token.');
  }

  const separator = pathUrl.includes('?') ? '&' : '?';
  const controller = new AbortController();
  const configuredTimeout = Number(process.env.META_GRAPH_TIMEOUT_MS);
  const timeoutMs =
    Number.isFinite(configuredTimeout) && configuredTimeout >= 5000
      ? Math.min(configuredTimeout, 120000)
      : 30000;
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(
      `${getGraphBase()}${pathUrl}${separator}access_token=${encodeURIComponent(accessToken)}`,
      { ...options, signal: controller.signal }
    );
    const data = await response.json();
    clearTimeout(timeoutId);
    if (!response.ok) {
      const errObj = data?.error || {};
      const detail = errObj.error_user_msg || errObj.message || `Meta Graph API error (${response.status})`;
      const codeTag = errObj.code !== undefined ? ` [code ${errObj.code}${errObj.error_subcode ? `/${errObj.error_subcode}` : ''}]` : '';
      const error = new Error(`${detail}${codeTag}`);
      error.status = response.status;
      error.metaCode = errObj.code;
      error.fbtraceId = errObj.fbtrace_id;
      throw error;
    }
    return data;
  } catch (err) {
    clearTimeout(timeoutId);
    if (err.name === 'AbortError') {
      throw new Error(`Meta Graph API request timed out after ${timeoutMs} ms.`);
    }
    throw err;
  }
}

export async function logInstagramActivity(type, message, metadata = {}) {
  try {
    return await InstagramActivity.create({ type, message, metadata });
  } catch (_) {
    return null;
  }
}

function updateBackEnvMetaToken(newToken, appId) {
  try {
    const envPath = path.resolve(process.cwd(), '.env');
    if (!fs.existsSync(envPath)) return;
    let text = fs.readFileSync(envPath, 'utf8');
    if (/^META_ACCESS_TOKEN=/m.test(text)) {
      text = text.replace(/^META_ACCESS_TOKEN=.*$/m, `META_ACCESS_TOKEN=${newToken}`);
    } else {
      text += `\nMETA_ACCESS_TOKEN=${newToken}\n`;
    }
    if (appId) {
      if (/^META_APP_ID=/m.test(text)) {
        text = text.replace(/^META_APP_ID=.*$/m, `META_APP_ID=${appId}`);
      } else {
        text += `\nMETA_APP_ID=${appId}\n`;
      }
    }
    fs.writeFileSync(envPath, text, 'utf8');
  } catch (_) {}
}

/**
 * One-click & automatic Meta Token refresher:
 * Exchanges or refreshes the active token into a 60-day Long-Lived USER Token,
 * saves it immediately into MongoDB + process.env + .env, and clears snapshot caches.
 */
export async function refreshAndSaveMetaToken({ accessToken: overrideToken = '' } = {}) {
  const baseToken = cleanRawToken(overrideToken) || (await getActiveMetaToken());
  const appSecret = String(process.env.META_APP_SECRET || '').trim();

  if (!baseToken) {
    throw new Error('No Meta Access Token found. Paste a Meta User Token once to activate.');
  }

  const debugRes = await fetch(
    `${getGraphBase()}/debug_token?input_token=${encodeURIComponent(baseToken)}&access_token=${encodeURIComponent(baseToken)}`
  );
  const debugData = await debugRes.json();
  if (!debugRes.ok || debugData?.data?.is_valid === false) {
    const reason = debugData?.data?.error?.message || debugData?.error?.message || 'Token is invalid or expired.';
    throw new Error(`${reason} Generate a fresh User Access Token in Meta Graph Explorer and paste it here.`);
  }

  const appId = debugData?.data?.app_id || process.env.META_APP_ID || '1793875795127300';
  let finalToken = baseToken;
  let expiresInSeconds = null;

  if (appSecret) {
    const exchangeUrl = `${getGraphBase()}/oauth/access_token?grant_type=fb_exchange_token&client_id=${encodeURIComponent(
      appId
    )}&client_secret=${encodeURIComponent(appSecret)}&fb_exchange_token=${encodeURIComponent(baseToken)}`;
    const exRes = await fetch(exchangeUrl);
    const exData = await exRes.json();
    if (exRes.ok && exData?.access_token) {
      finalToken = exData.access_token;
      expiresInSeconds = exData.expires_in ? Number(exData.expires_in) : null;
    } else if (!overrideToken) {
      // Keep active token if Meta didn't issue a replacement while existing token is still valid
      finalToken = baseToken;
    } else {
      throw new Error(exData?.error?.message || 'Failed to exchange token with Meta.');
    }
  }

  const finalDebugRes = await fetch(
    `${getGraphBase()}/debug_token?input_token=${encodeURIComponent(finalToken)}&access_token=${encodeURIComponent(finalToken)}`
  );
  const finalDebug = await finalDebugRes.json();
  const tokenMeta = finalDebug?.data || {};
  const tokenType = tokenMeta.type || 'USER';
  const unixExp = Number(tokenMeta.expires_at || 0);
  const expiresAt = unixExp > 0
    ? new Date(unixExp * 1000)
    : expiresInSeconds
    ? new Date(Date.now() + expiresInSeconds * 1000)
    : null;
  const neverExpires = unixExp === 0 && !expiresInSeconds;
  const expiresInDays = expiresAt
    ? Math.max(0, Math.round((expiresAt.getTime() - Date.now()) / 86400000))
    : neverExpires
    ? null
    : 60;

  process.env.META_ACCESS_TOKEN = finalToken;
  if (appId) process.env.META_APP_ID = String(appId);
  updateBackEnvMetaToken(finalToken, appId);

  const config = await getInstagramConfig();
  config.metaAccessToken = finalToken;
  config.metaTokenType = tokenType;
  config.metaTokenExpiresAt = expiresAt;
  config.metaTokenUpdatedAt = new Date();
  config.lastError = '';
  await config.save();

  accountSnapshotCacheTime = 0;

  const summaryMsg = neverExpires
    ? `Meta ${tokenType} token verified & saved (non-expiring).`
    : `Refreshed Meta ${tokenType} token (~${expiresInDays} days remaining).`;

  await logInstagramActivity('token_refreshed', summaryMsg, {
    tokenType,
    neverExpires,
    expiresInDays,
  });

  return {
    tokenType,
    neverExpires,
    expiresInDays,
    expiresAt,
    message: summaryMsg,
  };
}

export async function exchangeLongLivedToken() {
  return refreshAndSaveMetaToken();
}

let accountSnapshotCache = null;
let accountSnapshotCacheTime = 0;
const ACCOUNT_CACHE_TTL = 3 * 60 * 1000;

export async function getAccountSnapshot(forceRefresh = false) {
  const now = Date.now();
  if (!forceRefresh && accountSnapshotCache && now - accountSnapshotCacheTime < ACCOUNT_CACHE_TTL) {
    return accountSnapshotCache;
  }

  if (!accountConfigured()) {
    accountSnapshotCache = {
      connected: false,
      username: '',
      followers: null,
      mediaCount: null,
      message: 'Configure META_ACCESS_TOKEN to connect Instagram.',
    };
    accountSnapshotCacheTime = now;
    return accountSnapshotCache;
  }

  const accountId = process.env.INSTAGRAM_ACCOUNT_ID;
  if (!accountId) {
    accountSnapshotCache = {
      connected: true,
      username: '',
      followers: null,
      mediaCount: null,
      message: 'Add INSTAGRAM_ACCOUNT_ID in environment to publish.',
    };
    accountSnapshotCacheTime = now;
    return accountSnapshotCache;
  }

  try {
    const data = await graph(
      `/${accountId}?fields=id,username,name,profile_picture_url,followers_count,follows_count,media_count,biography`
    );
    accountSnapshotCache = {
      connected: true,
      id: data.id,
      username: data.username || 'instagram',
      name: data.name || '',
      profilePictureUrl: data.profile_picture_url || '',
      followers: data.followers_count !== undefined && data.followers_count !== null ? Number(data.followers_count) : null,
      follows: data.follows_count !== undefined && data.follows_count !== null ? Number(data.follows_count) : null,
      mediaCount: Number(data.media_count || 0),
      biography: data.biography || '',
      message: '',
    };
    accountSnapshotCacheTime = now;
    return accountSnapshotCache;
  } catch (error) {
    accountSnapshotCache = {
      connected: true,
      username: accountSnapshotCache?.username || 'instagram',
      name: accountSnapshotCache?.name || '',
      profilePictureUrl: accountSnapshotCache?.profilePictureUrl || '',
      followers: accountSnapshotCache?.followers ?? null,
      follows: accountSnapshotCache?.follows ?? null,
      mediaCount: accountSnapshotCache?.mediaCount ?? null,
      biography: accountSnapshotCache?.biography || '',
      message: `Account connected (${error.message})`,
    };
    accountSnapshotCacheTime = now;
    return accountSnapshotCache;
  }
}

export async function publishContent(content) {
  const accountId = process.env.INSTAGRAM_ACCOUNT_ID;
  if (!accountId) {
    throw new Error('INSTAGRAM_ACCOUNT_ID is required to publish content to Instagram.');
  }
  if (!content.assetUrl) {
    throw new Error('Cannot publish content without a media asset.');
  }

  const claimed = await InstagramContent.findOneAndUpdate(
    { _id: content._id, status: { $in: ['draft', 'ready', 'scheduled', 'failed'] } },
    { $set: { status: 'publishing', error: '' }, $inc: { publishAttempts: 1 } },
    { new: true }
  );
  if (!claimed) {
    throw new Error('This item is already publishing or has already been published.');
  }
  content = claimed;

  try {
    const isVideoAsset =
      (/\.(mp4|mov|webm)(\?|$)/i.test(content.assetUrl) ||
        (typeof content.assetUrl === 'string' && content.assetUrl.includes('/video/upload/'))) &&
      !content.assetUrl.includes('/image/upload/');

    const isStory = content.type === 'story';
    const caption = [content.caption, (content.hashtags || []).join(' ')].filter(Boolean).join('\n\n').trim();

    let creationPayload = {};
    if (isStory) {
      creationPayload = isVideoAsset
        ? { media_type: 'STORIES', video_url: content.assetUrl }
        : { media_type: 'STORIES', image_url: content.assetUrl };
    } else if (isVideoAsset) {
      creationPayload = {
        media_type: 'REELS',
        video_url: content.assetUrl,
        caption,
        share_to_feed: true,
      };
    } else {
      creationPayload = {
        image_url: content.assetUrl,
        caption,
      };
    }

    let container = null;
    const maxContainerAttempts = 3;

    for (let attempt = 1; attempt <= maxContainerAttempts; attempt += 1) {
      try {
        // Attempt 1-2 use JSON; Attempt 3 falls back to URLSearchParams form encoding if Meta Graph returned code 1
        const useFormFallback = attempt === 3;
        if (useFormFallback) {
          const params = new URLSearchParams();
          Object.entries(creationPayload).forEach(([k, v]) => {
            if (v !== undefined && v !== null) params.append(k, String(v));
          });
          container = await graph(`/${accountId}/media`, {
            method: 'POST',
            body: params,
          });
        } else {
          container = await graph(`/${accountId}/media`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(creationPayload),
          });
        }

        if (!container?.id) {
          throw new Error(`Failed to create Instagram container: ${JSON.stringify(container)}`);
        }

        if (isVideoAsset) {
          let isReady = false;
          const deadline = Date.now() + 120_000;
          for (let i = 0; i < 35 && Date.now() < deadline; i += 1) {
            await new Promise((r) => setTimeout(r, 3000));
            const statusRes = await graph(`/${container.id}?fields=status_code,status`);
            if (statusRes.status_code === 'FINISHED') {
              isReady = true;
              break;
            }
            if (statusRes.status_code === 'ERROR') {
              if (attempt < maxContainerAttempts) break;
              throw new Error(`Instagram video processing error: ${statusRes.status || 'ERROR'}`);
            }
          }
          if (isReady) break;
        } else {
          break;
        }
      } catch (err) {
        if (attempt >= maxContainerAttempts) {
          if (err.metaCode === 1) {
            throw new Error(
              `Meta Instagram API blocked publishing (${err.message}). Verify Instagram @quietframes.ai in the Meta App Dashboard (Live mode, instagram_content_publish permission, no account checkpoint), or refresh META_ACCESS_TOKEN in .env and click Retry.`
            );
          }
          throw err;
        }
        await new Promise((r) => setTimeout(r, attempt * 2500));
      }
    }

    if (!container?.id) {
      throw new Error('Failed to create Instagram upload container.');
    }

    const published = await graph(`/${accountId}/media_publish`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ creation_id: container.id }),
    });

    if (content.assetUrl.includes('res.cloudinary.com')) {
      const publicId = getCloudinaryPublicId(content.assetUrl);
      if (publicId) {
        await cloudinary.uploader
          .destroy(publicId, { resource_type: isVideoAsset ? 'video' : 'image' })
          .catch(() => {});
      }
    }

    content.status = 'published';
    content.queuePosition = null;
    content.instagramMediaId = published.id || '';
    content.publishedAt = new Date();
    content.error = '';
    content.assetUrl = '';
    await content.save();

    await InstagramAgentConfig.updateOne({ key: 'default' }, { $set: { lastError: '' } }).catch(() => {});
    await logInstagramActivity(
      'content_published',
      `Published ${isStory ? 'Story' : 'Reel'} "${content.topic}" to Instagram.`,
      { contentId: String(content._id), mediaId: published.id || '' }
    );
    return content;
  } catch (error) {
    content.status = 'failed';
    content.error = error.message;
    await content.save();
    await InstagramAgentConfig.updateOne(
      { key: 'default' },
      { $set: { lastError: String(error.message || 'Instagram publish failed').slice(0, 1000) } }
    ).catch(() => {});
    await logInstagramActivity('publish_failed', `Could not publish to Instagram: ${error.message}`, {
      contentId: String(content._id),
    });
    throw error;
  }
}

export async function createOrPublishInstagramUpload({
  filePaths = [],
  clipUrls = [],
  videoUrl = '',
  title = '',
  caption = '',
  tags = '',
  postType = 'reel', // "reel" | "story"
  aspectRatio = '9:16', // "9:16" | "16:9"
  uploadType = 'single', // "single" | "merged_story"
  mode = 'queue', // "publish_now" | "queue"
  queuePosition = null,
}) {
  const files = (filePaths || []).filter(Boolean);
  const remoteClips = (clipUrls || []).filter((u) => /^https?:\/\//i.test(String(u || '')));
  let assetUrl = String(videoUrl || '').trim();
  let clipCount = files.length || remoteClips.length || 1;
  const normalizedAspectRatio = aspectRatio === '16:9' ? '16:9' : '9:16';

  try {
    if (
      files.length > 1 ||
      remoteClips.length > 1 ||
      (uploadType === 'merged_story' && (files.length >= 1 || remoteClips.length >= 1))
    ) {
      const merged = await mergeClipsInSequence({
        filePaths: files,
        clipUrls: remoteClips,
        aspectRatio: normalizedAspectRatio,
        folder: 'instagram-agent/merged',
      });
      assetUrl = merged.videoUrl;
      clipCount = merged.clipCount;
    } else if (files.length === 1) {
      const up = await uploadVideoFileToCloudinary(files[0], 'instagram-agent/singles');
      assetUrl = up.videoUrl;
      clipCount = 1;
    } else if (remoteClips.length === 1 && !assetUrl) {
      assetUrl = remoteClips[0];
      clipCount = 1;
    }
  } finally {
    safeUnlinkFiles(files);
  }

  if (!assetUrl || !/^https?:\/\//i.test(assetUrl)) {
    throw new Error('Please upload a valid video file or paste a video URL.');
  }

  const { hashtags } = parseTagsAndHashtags(tags);
  const cleanTitle = String(title || caption || 'New Reel').trim().slice(0, 95);
  const cleanCaption = String(caption || cleanTitle).trim();
  const normalizedType = postType === 'story' ? 'story' : 'reel';

  const doc = await InstagramContent.create({
    type: normalizedType,
    uploadType: uploadType === 'merged_story' ? 'merged_story' : 'single',
    clipCount,
    topic: cleanTitle,
    caption: cleanCaption,
    hashtags,
    themeCategory: normalizedType === 'story' ? 'Story' : 'Reel',
    aspectRatio: normalizedAspectRatio,
    assetUrl,
    assetSource: 'admin',
    status: 'ready',
    createdBy: 'admin',
  });

  if (mode === 'publish_now') {
    const published = await publishContent(doc);
    return { content: published, published: true };
  }

  await insertIntoQueue(InstagramContent, doc._id, queuePosition);
  const updated = await InstagramContent.findById(doc._id).lean();
  await logInstagramActivity(
    'queued_upload',
    `Queued ${normalizedType} "${cleanTitle}" at position #${updated?.queuePosition || '-'} (${clipCount > 1 ? `${clipCount} merged clips` : 'single clip'}).`,
    { contentId: String(doc._id), queuePosition: updated?.queuePosition }
  );
  return { content: updated, published: false };
}

export async function deleteInstagramContentItem(id) {
  const doc = await InstagramContent.findById(id);
  if (!doc) throw new Error('Content item not found.');

  if (doc.assetUrl && doc.assetUrl.includes('res.cloudinary.com')) {
    const publicId = getCloudinaryPublicId(doc.assetUrl);
    if (publicId) {
      await cloudinary.uploader.destroy(publicId, { resource_type: 'video' }).catch(() => {});
    }
  }
  await InstagramContent.deleteOne({ _id: id });
  await normalizeQueuePositions(InstagramContent);
}

export async function getInstagramOverviewPayload(forceRefresh = false) {
  const [config, account, queue, recentPublished, activities] = await Promise.all([
    getInstagramConfig(),
    getAccountSnapshot(forceRefresh),
    getQueuedItems(InstagramContent),
    InstagramContent.find({ status: { $in: ['published', 'failed'] } })
      .sort({ publishedAt: -1, createdAt: -1 })
      .limit(30)
      .lean(),
    InstagramActivity.find().sort({ createdAt: -1 }).limit(25).lean(),
  ]);

  return {
    config: sanitizeInstagramConfig(config),
    account,
    queue,
    published: recentPublished,
    activities,
  };
}
