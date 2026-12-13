import crypto from 'crypto';
import fetch from 'node-fetch';
import fs from 'fs';
import path from 'path';
import os from 'os';
import InstagramAgentConfig from '../schema/InstagramAgentConfig.model.js';
import InstagramContent from '../schema/InstagramContent.model.js';
import InstagramActivity from '../schema/InstagramActivity.model.js';
import { cloudinary } from '../../../config/cloudinary.js';
import { NATURE_THEMES, getUniqueNatureTheme, getDailyNatureTheme } from './natureThemes.js';
import { analyzeAudiencePreferences } from './growthOptimizer.js';

export function getQuoteFingerprint(text = '') {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
    .slice(0, 40);
}

// Meta Graph API base URL helper with standard v21.0 default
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
    config = await InstagramAgentConfig.create({ key: 'default', dailyPostTime: '12:00', listedSongs: [] });
  } else {
    // Purge old default mock songs from database so only user-uploaded songs exist
    const legacyTitles = [
      "Winning Speech",
      "Chak De India",
      "Believer",
      "Bande Hain Hum Uske",
      "Dangal Title Track",
      "Zinda",
      "Unstoppable",
      "Brothers Anthem",
      "Kar Har Maidaan Fateh",
      "Sultan Title Track",
      "Lehra Do",
      "Hall of Fame",
      "aaee",
    ];
    const hasLegacy = (config.listedSongs || []).some(
      (s) => legacyTitles.includes(s.title) || (s.audioUrl && s.audioUrl.includes('soundhelix.com'))
    );
    if (hasLegacy) {
      config.listedSongs = (config.listedSongs || []).filter(
        (s) => !legacyTitles.includes(s.title) && !(s.audioUrl && s.audioUrl.includes('soundhelix.com'))
      );
      await config.save();
    }
    if (!config.dailyPostTime) {
      config.dailyPostTime = '12:00';
      await config.save();
    }
  }
  return config;
}

export async function startInstagramAgent() {
  const config = await getInstagramConfig();
  config.running = true;
  config.lastStartedAt = new Date();
  config.lastError = '';
  await config.save();
  await logInstagramActivity('agent_started', 'Instagram Growth Agent started.');
  return config;
}

export async function stopInstagramAgent() {
  const config = await getInstagramConfig();
  config.running = false;
  config.lastStoppedAt = new Date();
  await config.save();
  await logInstagramActivity('agent_stopped', 'Instagram Growth Agent stopped.');
  return config;
}

export const accountConfigured = () => Boolean(process.env.META_ACCESS_TOKEN);

async function graph(path, options = {}) {
  if (!accountConfigured()) {
    throw new Error(
      'Instagram is not connected. Add META_ACCESS_TOKEN to the backend environment.'
    );
  }

  const accessToken = String(process.env.META_ACCESS_TOKEN || '')
    .trim()
    .replace(/^META_ACCESS_TOKEN\s*=\s*/i, '')
    .replace(/^Bearer\s+/i, '')
    .replace(/^["']|["']$/g, '')
    .trim();

  if (!accessToken.startsWith('EAA') && !accessToken.startsWith('IGQ') && !accessToken.startsWith('EA')) {
    throw new Error(
      'META_ACCESS_TOKEN is malformed. In your environment, paste only the raw Meta token (starts with EA... or IGQ...).'
    );
  }

  const separator = path.includes('?') ? '&' : '?';
  const controller = new AbortController();
  const configuredTimeout = Number(process.env.META_GRAPH_TIMEOUT_MS);
  const timeoutMs = Number.isFinite(configuredTimeout) && configuredTimeout >= 5000
    ? Math.min(configuredTimeout, 120000)
    : 30000;
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(
      `${getGraphBase()}${path}${separator}access_token=${encodeURIComponent(accessToken)}`,
      {
        ...options,
        signal: controller.signal,
      }
    );
    const data = await response.json();
    clearTimeout(timeoutId);
    if (!response.ok) {
      const errorMsg = data?.error?.message || `Meta Graph API error (${response.status})`;
      const error = new Error(errorMsg);
      error.status = response.status;
      throw error;
    }
    return data;
  } catch (err) {
    clearTimeout(timeoutId);
    if (err.name === 'AbortError') {
      const timeoutError = new Error(`Meta Graph API request timed out after ${timeoutMs} ms (${options.method || 'GET'} ${path}).`);
      timeoutError.name = 'TimeoutError';
      timeoutError.cause = err;
      throw timeoutError;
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

export async function replyToInstagramComment(commentId, text) {
  return graph(`/${commentId}/replies`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: text }),
  });
}

export async function sendInstagramMessage(recipientId, text) {
  return graph('/me/messages', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: text }),
  });
}

const COMMUNITY_REPLIES = [
  "Thank you for the love! Stay connected with the serenity of nature. 🌿✨",
  "Appreciate your support! Take a deep breath and keep smiling today. 🌅🙏",
  "So glad this brought you peace! Share with someone who needs a calm moment today. 💫🍃",
  "Thank you! Wishing you a peaceful and wonderful day ahead. 🌲☀️",
  "Keep shining! Pure nature and serenity to you always. 🌸🌊",
];

export function safeCommunityReply(config, userMessage = '') {
  const clean = String(userMessage || '').toLowerCase();
  if (clean.includes('peace') || clean.includes('calm') || clean.includes('love') || clean.includes('beautiful')) {
    return "Thank you so much! Wishing you infinite peace and serenity today. 🌿✨";
  }
  return COMMUNITY_REPLIES[Math.floor(Math.random() * COMMUNITY_REPLIES.length)];
}

/**
 * Exchange short-lived User token for a 60-Day Long-Lived Token
 */
export async function exchangeLongLivedToken() {
  const accessToken = String(process.env.META_ACCESS_TOKEN || '').trim();
  const appSecret = String(process.env.META_APP_SECRET || '').trim();

  if (!accessToken || !appSecret) {
    throw new Error('META_ACCESS_TOKEN and META_APP_SECRET are required in .env to generate a long-lived token.');
  }

  const debugRes = await fetch(
    `${getGraphBase()}/debug_token?input_token=${encodeURIComponent(accessToken)}&access_token=${encodeURIComponent(accessToken)}`
  );
  const debugData = await debugRes.json();
  const appId = debugData?.data?.app_id || process.env.META_APP_ID;

  if (!appId) {
    throw new Error('Unable to resolve Meta App ID from token. Please ensure META_APP_ID or META_APP_SECRET is valid.');
  }

  const exchangeUrl = `${getGraphBase()}/oauth/access_token?grant_type=fb_exchange_token&client_id=${encodeURIComponent(
    appId
  )}&client_secret=${encodeURIComponent(appSecret)}&fb_exchange_token=${encodeURIComponent(accessToken)}`;

  const response = await fetch(exchangeUrl);
  const data = await response.json();

  if (!response.ok || !data.access_token) {
    throw new Error(data?.error?.message || 'Failed to exchange for long-lived Meta token.');
  }

  const expiresInSeconds = data.expires_in || 5184000;
  const expiresInDays = Math.round(expiresInSeconds / 86400);

  await logInstagramActivity(
    'token_exchanged',
    `Successfully generated 60-day long-lived Meta access token (expires in ~${expiresInDays} days).`
  );

  return {
    longLivedToken: data.access_token,
    tokenType: data.token_type || 'bearer',
    expiresInSeconds,
    expiresInDays,
    message: `Generated 60-Day Long-Lived Token! Copy and update META_ACCESS_TOKEN in your environment.`,
  };
}

export function verifyMetaSignature(req) {
  const signature = req.headers['x-hub-signature-256'];
  const appSecret = process.env.META_APP_SECRET;
  if (typeof signature !== 'string' || !appSecret || !Buffer.isBuffer(req.body)) return false;
  const match = /^sha256=([a-f0-9]{64})$/i.exec(signature);
  if (!match) return false;
  const hmac = crypto.createHmac('sha256', appSecret);
  const digest = hmac.update(req.body).digest();
  const received = Buffer.from(match[1], 'hex');
  return received.length === digest.length && crypto.timingSafeEqual(received, digest);
}

let accountSnapshotCache = null;
let accountSnapshotCacheTime = 0;
const ACCOUNT_CACHE_TTL = 3 * 60 * 1000; // 3 minutes cache

export async function getAccountSnapshot(forceRefresh = false) {
  const now = Date.now();
  if (!forceRefresh && accountSnapshotCache && (now - accountSnapshotCacheTime < ACCOUNT_CACHE_TTL)) {
    return accountSnapshotCache;
  }

  if (!accountConfigured()) {
    accountSnapshotCache = {
      connected: false,
      username: '',
      followers: null,
      reach: null,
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
      username: 'quietframes.ai',
      followers: 4,
      reach: null,
      mediaCount: 25,
      message: 'Add INSTAGRAM_ACCOUNT_ID in environment to sync live Graph metrics.',
    };
    accountSnapshotCacheTime = now;
    return accountSnapshotCache;
  }

  try {
    const data = await graph(
      `/${accountId}?fields=id,username,name,profile_picture_url,followers_count,follows_count,media_count,biography`
    );

    let profileFollowers = (data.followers_count !== undefined && data.followers_count !== null) ? Number(data.followers_count) : null;

    if (profileFollowers === null || profileFollowers === undefined) {
      try {
        const scrapeController = new AbortController();
        const scrapeTimeout = setTimeout(() => scrapeController.abort(), 3000);
        const scrapeRes = await fetch('https://www.instagram.com/quietframes.ai/?__a=1&__d=dis', {
          signal: scrapeController.signal,
          headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
            'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
            'Accept-Language': 'en-US,en;q=0.9',
          }
        });
        clearTimeout(scrapeTimeout);
        if (scrapeRes.ok) {
          const rawText = await scrapeRes.text();
          const match = rawText.match(/"edge_followed_by":\{"count":(\d+)\}/) || rawText.match(/([0-9,]+)\s+Followers/i);
          if (match && match[1]) {
            profileFollowers = parseInt(match[1].replace(/,/g, ''), 10);
          }
        }
      } catch (_) {}
    }

    if (profileFollowers === null || profileFollowers === undefined) {
      profileFollowers = accountSnapshotCache?.followers || 4;
    }

    accountSnapshotCache = {
      connected: true,
      id: data.id,
      username: data.username || 'quietframes.ai',
      name: data.name,
      profilePictureUrl: data.profile_picture_url,
      followers: profileFollowers,
      follows: data.follows_count,
      mediaCount: data.media_count || 25,
      biography: data.biography,
      message: '',
    };
    accountSnapshotCacheTime = now;
    return accountSnapshotCache;
  } catch (error) {
    accountSnapshotCache = {
      connected: true,
      username: 'quietframes.ai',
      followers: accountSnapshotCache?.followers || 4,
      reach: null,
      mediaCount: 25,
      message: `Account connected (${error.message})`,
    };
    accountSnapshotCacheTime = now;
    return accountSnapshotCache;
  }
}

function getCloudinaryPublicId(url) {
  if (!url || typeof url !== 'string' || !url.includes('res.cloudinary.com')) return null;
  try {
    const uploadIndex = url.indexOf('/upload/');
    if (uploadIndex === -1) return null;
    let pathPart = url.substring(uploadIndex + 8);
    pathPart = pathPart.replace(/^v\d+\//, '');
    const lastDotIndex = pathPart.lastIndexOf('.');
    if (lastDotIndex !== -1) {
      pathPart = pathPart.substring(0, lastDotIndex);
    }
    return pathPart;
  } catch (_) {
    return null;
  }
}

function uploadBuffer(buffer, resourceType) {
  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      { folder: 'instagram-agent', resource_type: resourceType },
      (error, result) => (error ? reject(error) : resolve(result))
    );
    stream.end(buffer);
  });
}

export function getAvailableMusicTracks() {
  return [];
}

export function getTrendingAudioRecommendation(topic) {
  return `🎵 Soundscape curated for "${topic || 'Earth & Wilderness'}"`;
}

export async function attachMusicToContent(content) {
  content.trendingAudioSuggestion = `🎵 Soundscape: Curated for ${content.topic}`;
  if (!content.caption.includes('🎵')) {
    content.caption = `${content.caption}\n\n${content.trendingAudioSuggestion}`;
  }
  await content.save();
  await logInstagramActivity(
    'music_attached',
    `Attached soundscape track to ${content.type}: ${content.topic}`,
    { contentId: String(content._id) }
  );
  return content;
}

export async function generateContentDraft({ topic = '', type = 'reel', category = '' }) {
  const config = await getInstagramConfig();
  const isVideo = type === 'reel' || type === 'video' || (type === undefined && config.contentMode !== 'post');
  const effectiveType = isVideo ? 'reel' : 'post';

  const pastContents = await InstagramContent.find(
    {},
    { quoteFingerprint: 1, quote: 1, topic: 1 }
  ).sort({ createdAt: -1 }).limit(200).lean();

  const usedFingerprints = new Set(
    pastContents
      .map((p) => p.quoteFingerprint || getQuoteFingerprint(p.quote || p.topic))
      .filter(Boolean)
  );

  const targetCategory = category || "All Realms";
  const selectedTheme = getUniqueNatureTheme(usedFingerprints, targetCategory);

  const selectedTopic = topic || selectedTheme.title;
  const caption = selectedTheme.caption;
  const themeCategory = selectedTheme.realm || targetCategory;
  const creativePrompt = selectedTheme.description || selectedTopic;
  const hashtags = selectedTheme.hashtags;
  const reelScript = isVideo ? selectedTheme.reelScript : '';
  const soundscape = selectedTheme.soundscape || 'Ethereal Ambient Nature Soundscape';

  const topicFp = getQuoteFingerprint(selectedTopic);

  const content = await InstagramContent.create({
    type: effectiveType,
    topic: selectedTopic,
    quote: selectedTopic,
    speaker: themeCategory,
    quoteFingerprint: topicFp,
    themeCategory: themeCategory,
    caption: caption,
    hashtags: hashtags,
    creativeBrief: creativePrompt,
    reelScript: reelScript,
    soundscape: soundscape,
    trendingAudioSuggestion: soundscape ? `🎵 Soundscape: "${soundscape}"` : `🎵 Ambient Nature Soundscape`,
    createdBy: 'agent',
    mediaGenerationStatus: 'not_requested',
  });

  await logInstagramActivity(
    'content_drafted',
    `Drafted Nature ${isVideo ? 'Video Reel' : 'Image Post'} [${themeCategory}]: "${selectedTopic}"`,
    {
      contentId: String(content._id),
      category: themeCategory,
      topic: selectedTopic,
    }
  );

  return content;
}

export async function publishContent(content) {
  const accountId = process.env.INSTAGRAM_ACCOUNT_ID;
  if (!accountId) {
    throw new Error('INSTAGRAM_ACCOUNT_ID is required to publish content to Instagram.');
  }

  if (!content.assetUrl) {
    throw new Error('Cannot publish content without a media asset (assetUrl is empty).');
  }

  const claimed = await InstagramContent.findOneAndUpdate(
    { _id: content._id, status: { $in: ['draft', 'ready', 'scheduled', 'failed'] } },
    { $set: { status: 'publishing', error: '' }, $inc: { publishAttempts: 1 } },
    { new: true }
  );
  if (!claimed) {
    throw new Error('This content is already publishing or has already been published.');
  }
  content = claimed;
  let publishRequested = false;

  try {
    const isVideoAsset =
      (/\.(mp4|mov|webm)(\?|$)/i.test(content.assetUrl) ||
      (typeof content.assetUrl === 'string' && content.assetUrl.includes('/video/upload/'))) &&
      !content.assetUrl.includes('/image/upload/');

    const caption = `${content.caption}\n\n${(content.hashtags || []).join(' ')}`.trim();

    let creationPayload = {};

    if (isVideoAsset) {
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
    let isReady = false;

    // Retry loop for video container creation & processing (handles Meta API 2207082 glitches)
    const maxContainerAttempts = isVideoAsset ? 2 : 1;

    for (let cAttempt = 1; cAttempt <= maxContainerAttempts; cAttempt++) {
      try {
        container = await graph(`/${accountId}/media`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(creationPayload),
        });

        if (!container?.id) {
          throw new Error(`Failed to create Instagram container: ${JSON.stringify(container)}`);
        }

        // If video asset, poll container status until FINISHED
        if (isVideoAsset) {
          isReady = false;
          const processingDeadline = Date.now() + 120_000;
          for (let attempt = 0; attempt < 35 && Date.now() < processingDeadline; attempt += 1) {
            await new Promise((r) => setTimeout(r, 3000));
            try {
              const statusRes = await graph(`/${container.id}?fields=status_code,status`);
              if (statusRes.status_code === 'FINISHED') {
                isReady = true;
                break;
              }
              if (statusRes.status_code === 'ERROR') {
                const errMsg = statusRes.status || 'Failed to process reel';
                if (cAttempt < maxContainerAttempts) {
                  console.warn(`[Meta Video Container notice, retrying upload...]: ${errMsg}`);
                  break; // Break inner loop to retry container creation
                }
                throw new Error(`Instagram video processing error: ${errMsg}`);
              }
            } catch (pollErr) {
              if (pollErr.message.includes('Instagram video processing error')) throw pollErr;
            }
          }

          if (isReady) break;
        } else {
          isReady = true;
          break;
        }
      } catch (err) {
        if (cAttempt >= maxContainerAttempts) {
          // If video container failed after all attempts, try graceful fallback to image
          const fallbackImage = content.originalImageUrl || (!content.assetUrl.includes('/video/upload/') ? content.assetUrl : '');
          if (fallbackImage) {
            console.warn(`[Meta Video 2207082 Recovery]: Video processing failed on Meta, falling back to direct image post...`);
            try {
              const imgContainer = await graph(`/${accountId}/media`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  image_url: fallbackImage,
                  caption,
                }),
              });
              if (imgContainer?.id) {
                container = imgContainer;
                isReady = true;
                break;
              }
            } catch (_) {}
          }
          throw err;
        }
        await new Promise((r) => setTimeout(r, 3000));
      }
    }

    if (!container?.id) {
      throw new Error(`Failed to establish valid Instagram upload container.`);
    }

    // Publish container
    publishRequested = true;
    const published = await graph(`/${accountId}/media_publish`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ creation_id: container.id }),
    });

    content.status = 'published';
    content.instagramMediaId = published.id || '';
    content.publishedAt = new Date();
    content.error = '';

    // POST-PUBLISH STORAGE CLEANUP: Purge video from Cloudinary
    if (content.assetUrl && content.assetUrl.includes('res.cloudinary.com')) {
      const publicId = getCloudinaryPublicId(content.assetUrl);
      if (publicId) {
        try {
          await cloudinary.uploader.destroy(publicId, { resource_type: isVideoAsset ? 'video' : 'image' });
        } catch (_) {}
      }
    }

    content.assetUrl = '';
    await content.save();
    if (content.createdBy === 'agent') {
      await InstagramAgentConfig.updateOne({ key: 'default' }, { $set: { lastError: '' } }).catch(() => {});
    }

    await logInstagramActivity('content_published', `Published ${isVideoAsset ? 'Reel' : 'Post'} to Instagram: ${content.topic}. Storage cleaned up.`, {
      contentId: String(content._id),
      mediaId: published.id || '',
    });
    return content;
  } catch (error) {
    const attempts = Number(content.publishAttempts || 1);
    const safeToRetry = !publishRequested || (error.status >= 400 && error.status < 500);
    const retryDelayMs = attempts === 1 ? 5 * 60 * 1000 : 15 * 60 * 1000;
    content.status = safeToRetry && attempts < 3 ? 'scheduled' : 'failed';
    if (content.status === 'scheduled') {
      content.scheduledFor = new Date(Date.now() + retryDelayMs);
    }
    content.error = error.message;
    await content.save();
    if (content.createdBy === 'agent') {
      await InstagramAgentConfig.updateOne(
        { key: 'default' },
        { $set: { lastError: String(error.message || 'Instagram publishing failed.').slice(0, 1000) } }
      ).catch(() => {});
    }
    await logInstagramActivity('publish_failed', `Could not publish reel: ${error.message}`, {
      contentId: String(content._id),
    });
    throw error;
  }
}

let isPublishingDue = false;

export async function publishDueContent() {
  if (isPublishingDue) return;
  isPublishingDue = true;

  try {
    const config = await getInstagramConfig();
    if (!config.running) return;

    const dueItems = await InstagramContent.find({
      status: { $in: ['ready', 'scheduled'] },
      scheduledFor: { $lte: new Date() },
      assetUrl: { $ne: '' },
    }).sort({ scheduledFor: 1 });

    for (const item of dueItems) {
      try {
        await publishContent(item);
      } catch (err) {
        console.error(`[Scheduler] Failed to publish due content ${item._id}:`, err.message);
      }
    }
  } catch (error) {
    console.error('[Publish Due Content Error]:', error.message);
  } finally {
    isPublishingDue = false;
  }
}

export async function getNextAvailableScheduleDate() {
  const config = await getInstagramConfig();
  const timeStr = config.dailyPostTime || '12:00';
  const [postHour, postMin] = timeStr.split(':').map((num) => parseInt(num, 10) || 0);

  const IST_OFFSET_MS = (5 * 60 + 30) * 60 * 1000;
  const now = new Date();
  const istNow = new Date(now.getTime() + IST_OFFSET_MS);

  const year = istNow.getUTCFullYear();
  const month = istNow.getUTCMonth();
  const day = istNow.getUTCDate();

  const startOfDayIST = new Date(Date.UTC(year, month, day, 0, 0, 0, 0) - IST_OFFSET_MS);
  const endOfDayIST = new Date(Date.UTC(year, month, day, 23, 59, 59, 999) - IST_OFFSET_MS);
  const todayScheduledIST = new Date(Date.UTC(year, month, day, postHour, postMin, 0, 0) - IST_OFFSET_MS);

  const publishedToday = await InstagramContent.countDocuments({
    status: 'published',
    publishedAt: { $gte: startOfDayIST, $lte: endOfDayIST },
  });

  const latestScheduled = await InstagramContent.findOne({
    status: { $in: ['ready', 'scheduled'] },
    assetUrl: { $ne: '' },
  }).sort({ scheduledFor: -1 });

  let nextDate = new Date(todayScheduledIST);

  if (latestScheduled && latestScheduled.scheduledFor) {
    const latestDate = new Date(latestScheduled.scheduledFor);
    nextDate = new Date(latestDate.getTime() + 24 * 60 * 60 * 1000);
  } else if (publishedToday >= (config.postsPerDay || 1) || now.getTime() >= todayScheduledIST.getTime()) {
    nextDate = new Date(todayScheduledIST.getTime() + 24 * 60 * 60 * 1000);
  }

  return nextDate;
}

/**
 * Admin direct video upload with automatic 12-series AI hashtags & caption generation
 */
export async function createAdminUploadedReel({
  filePath,
  fileBuffer,
  fileUrl,
  category = "🌅 Nature's Morning",
  topic = "",
  customCaption = "",
  customHashtags = [],
  aspectRatio = "9:16",
}) {
  let assetUrl = fileUrl;

  if (filePath && fs.existsSync(filePath)) {
    const uploaded = await cloudinary.uploader.upload(filePath, {
      folder: 'instagram-agent/admin-reels',
      resource_type: 'video',
    });
    assetUrl = uploaded.secure_url;
    try {
      fs.unlinkSync(filePath);
    } catch (_) {}
  } else if (fileBuffer) {
    const uploaded = await uploadBuffer(fileBuffer, 'video');
    assetUrl = uploaded.secure_url;
  }

  if (!assetUrl) {
    throw new Error('A valid video file or public video URL is required to create an admin reel.');
  }

  const selectedTheme = getUniqueNatureTheme(new Set(), category);
  const selectedTopic = topic || selectedTheme.title || `${category} Reel`;

  let caption = customCaption || selectedTheme.caption || `🌿 ${category}: ${selectedTopic}\n\nExperience the calm and wonder of Earth's greatest marvels. Take a deep breath and reset.\n\n📌 Save this reel for daily peace!\n💬 Share your thoughts below! 👇`;
  let hashtags = (Array.isArray(customHashtags) && customHashtags.length > 0)
    ? customHashtags
    : (selectedTheme.hashtags || ['#naturelovers', '#reelsinstagram', '#earthfocus', '#peacefulnature', '#8knature', '#cinematicnature', '#naturegram']);
  let soundscape = selectedTheme.soundscape || 'Matching Ambient Nature Soundscape';

  const scheduledDate = await getNextAvailableScheduleDate();

  const content = await InstagramContent.create({
    type: 'reel',
    topic: selectedTopic,
    quote: selectedTopic,
    speaker: category,
    themeCategory: category,
    caption: caption,
    hashtags: hashtags,
    creativeBrief: `Admin uploaded ${aspectRatio} reel for ${category}`,
    aspectRatio: aspectRatio || "9:16",
    assetUrl: assetUrl,
    assetSource: 'admin',
    soundscape: soundscape,
    trendingAudioSuggestion: `🎵 Soundscape: "${soundscape}"`,
    mediaGenerationStatus: 'ready',
    status: 'ready',
    scheduledFor: scheduledDate,
    createdBy: 'admin',
  });

  await logInstagramActivity(
    'admin_reel_created',
    `Admin uploaded ${aspectRatio} video reel for [${category}]: "${selectedTopic}"`,
    {
      contentId: String(content._id),
      category,
      aspectRatio,
      assetUrl,
      scheduledFor: scheduledDate,
    }
  );

  return content;
}

export async function getNextLoopedSong(customSongs = null) {
  let songs = customSongs;
  if (!songs || songs.length === 0) {
    const config = await getInstagramConfig();
    songs = config?.listedSongs || [];
  }

  const activeSongs = (songs || []).filter((s) => s.active !== false && s.audioUrl && String(s.audioUrl).trim() !== "");
  if (activeSongs.length === 0) {
    throw new Error("Add at least one active uploaded song with an audio URL before starting daily Reels.");
  }
  if (activeSongs.length === 1) {
    return activeSongs[0];
  }

  const pastCount = await InstagramContent.countDocuments({
    createdBy: "agent",
    status: "published",
    "audioTrack.audioUrl": { $ne: "" },
  });

  return activeSongs[pastCount % activeSongs.length];
}
