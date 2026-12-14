// pochiAdminContext.js
// ─────────────────────────────────────────────────────────────
// Pochi / Puchi — Omniscient Executive Admin AI Assistant
// Aggregates live telemetry across EVERY admin module + executes
// cross-platform admin commands + answers via Gemini / Groq / OpenRouter.
// ─────────────────────────────────────────────────────────────

import Groq from 'groq-sdk';
import fetch from 'node-fetch';
import FailedPayment from '../revenue-recovery/schema/FailedPayment.model.js';
import AgentAction from '../revenue-recovery/schema/AgentAction.model.js';
import AgentPolicy from '../revenue-recovery/schema/AgentPolicy.model.js';
import RecoveryOffer from '../revenue-recovery/schema/RecoveryOffer.model.js';
import InstagramContent from '../instagram-agent/schema/InstagramContent.model.js';
import InstagramAgentConfig from '../instagram-agent/schema/InstagramAgentConfig.model.js';
import InstagramActivity from '../instagram-agent/schema/InstagramActivity.model.js';
import YouTubeContent from '../youtube-agent/schema/YouTubeContent.model.js';
import YouTubeAgentConfig from '../youtube-agent/schema/YouTubeAgentConfig.model.js';
import YouTubeActivity from '../youtube-agent/schema/YouTubeActivity.model.js';
import ClientLead from '../client-agent/schema/ClientLead.model.js';
import ClientProject from '../client-agent/schema/ClientProject.model.js';
import ClientAgentConfig from '../client-agent/schema/ClientAgentConfig.model.js';
import Resource from '../notes/schema/Resource.model.js';
import NoteBatch from '../notes/schema/Notebatch.model.js';
import NoteSubject from '../notes/schema/Notesubject.model.js';
import NoteChapter from '../notes/schema/Notechapter.model.js';
import Batch from '../batches/schema/batches.model.js';
import Purchase from '../commerce/schema/purchase.model.js';
import Doubt from '../doubts/schema/doubt.model.js';
import { User } from '../auth/schema/user.model.js';
import {
  deleteInstagramContentItem,
  getAccountSnapshot as getInstagramSnapshot,
  getInstagramConfig,
  publishContent as publishInstagramContent,
  refreshAndSaveMetaToken,
  sanitizeInstagramConfig,
  startInstagramAgent,
  stopInstagramAgent,
} from '../instagram-agent/services/instagramAgent.service.js';
import {
  deleteYouTubeContentItem,
  getYouTubeConfig,
  publishYouTubeContent,
  sanitizeYouTubeConfig,
  startYouTubeAgent,
  stopYouTubeAgent,
} from '../youtube-agent/services/youtubeAgent.service.js';
import { syncChannelSnapshot } from '../youtube-agent/services/youtubeApi.service.js';
import { getNextQueuedItem, getQueuedItems, moveQueueItem } from '../../shared/services/queueManager.service.js';
import { updatePolicy } from '../revenue-recovery/services/policyService.js';

const ADMIN_SYSTEM_BLUEPRINT = `
PLATFORM ADMIN ARCHITECTURE (EDUPORTAL / NOTENOVA):
1. Sidebar Sections (exact view names):
   - "Ultimate Dreams" (targetView: "dreams"): Motivational video/banner vault sourced from Resource(category="videos").
   - "Admin Dashboard" (targetView: "admin"): Core admin overview, registered users list, student doubts inbox & reply tools, and test analytics.
   - "File Manager" (targetView: "files"): Upload & manage cloud files/PDFs/links by category (pyq, mindmap, shortnotes, completenotes, fullstack, dsa_files, videos, motivation, projects, reels, shorts).
   - "Instagram Agent" (targetView: "instagram-agent"):
     * Displays @username, followers, following, post count, queue & published counts.
     * Header controls: 1-Click "Refresh Token" (exchanges/verifies non-expiring/60-day Meta USER Access Token into DB + .env), "Update Token" modal, "Sync Followers", Live Refresh.
     * Only 2 Upload Modes + Queue:
       1) Multi-Clip Sequence Merger: stage N clips in #1->#N order -> low-RAM async FFmpeg merge in 9:16 Vertical or 16:9 Landscape -> Publish Now or Add to Fixed Queue (as Reel or Instagram Story).
       2) Single Clip Uploader: upload 1 clip (9:16 or 16:9, Publish Now or Add to Queue) or batch multi-select clips into Queue #1..#N.
     * Fixed-Position Daily Queue (#1, #2, #3...): Up/Down reorder, exact fixed position edit, Edit details, Post Now, Delete, Retry on failed history items.
     * Daily Auto-Poster: posts strictly 1 queued item per IST day at dailyPostTime (default 12:00 IST) in order (#1 Day 1, #2 Day 2...).
   - "YouTube Agent" (targetView: "youtube-agent"):
     * Displays Channel title, @handle, live Subscribers, Channel Views, Total Videos, OAuth Connect/Disconnect/Sync Subscribers.
     * Identical 2 Upload Modes (Multi-Clip Sequence Merger & Single/Batch Clip Uploader) + Fixed-Position Daily Queue (#1, #2, #3...) + Daily Auto-Poster (1 item/day at dailyPostTime IST) + Privacy (Public/Unlisted/Private) + Format (9:16 Short / 16:9 Video).
   - "AI Client Agent" (targetView: "client-agent"): Freelance project acquisition studio with public enquiry link (/project-enquiry/:slug), incoming ClientLeads (fitScore, status), ClientProjects (projectCode, proposedAmount, buildStatus, livePreviewUrl, zipDownloadUrl, payment/delivery workflow).
   - "Batches" (targetView: "batches"): Course batch CRUD (title, price INR, category, description, imageUrl). Paid purchases give ~10 months access via Razorpay.
   - "Best Notes" (targetView: "notes"): Organized NoteBatch -> NoteSubject -> NoteChapter (mind maps, short notes, complete notes, videos).
   - "Revenue Recovery" (targetView: "revenue-recovery"): Autonomous failed Razorpay payment recovery with bounded AgentPolicy (maxRetries, retryCooldownMinutes, maxDiscountPercent, autoApproveMaxAmount), immediate retries/manual approvals, 08:30-10:30 AM IST mandate/scheduled window, RecoveryOffers (/pay-discount/:offerId), WhatsApp nudges, and Promise-to-Pay tracking.
`.trim();

export async function getPochiAdminContext() {
  try {
    const [
      revenueMetrics,
      pendingApprovals,
      promisedPayments,
      recentActions,
      policy,
      activeOffersCount,
      instaConfigRaw,
      instaSnapshot,
      instaQueue,
      instaRecent,
      instaActs,
      ytConfigRaw,
      ytQueue,
      ytRecent,
      ytActs,
      clientConfig,
      clientLeads,
      clientProjects,
      allResources,
      allBatches,
      allNoteBatches,
      noteSubjectCount,
      noteChapterCount,
      studentCount,
      adminCount,
      recentUsers,
      allPurchases,
      unrepliedDoubts,
      totalDoubts,
    ] = await Promise.all([
      FailedPayment.aggregate([
        { $group: { _id: '$status', count: { $sum: 1 }, totalAmount: { $sum: '$amount' } } },
      ]),
      FailedPayment.find({ status: 'escalated' }).sort({ createdAt: -1 }).limit(8).lean(),
      FailedPayment.find({ 'promiseToPay.promised': true, 'promiseToPay.fulfilled': false })
        .sort({ 'promiseToPay.promisedDate': 1 })
        .limit(8)
        .lean(),
      AgentAction.find().sort({ createdAt: -1 }).limit(6).lean(),
      AgentPolicy.findOne({ key: 'default' }).lean(),
      RecoveryOffer.countDocuments({ status: { $in: ['approved', 'order_created'] } }),

      getInstagramConfig(),
      getInstagramSnapshot(false).catch(() => ({ connected: false })),
      getQueuedItems(InstagramContent),
      InstagramContent.find({ status: { $in: ['published', 'failed'] } })
        .sort({ updatedAt: -1 })
        .limit(6)
        .lean(),
      InstagramActivity.find().sort({ createdAt: -1 }).limit(6).lean(),

      getYouTubeConfig(),
      getQueuedItems(YouTubeContent),
      YouTubeContent.find({ status: { $in: ['published', 'failed'] } })
        .sort({ updatedAt: -1 })
        .limit(6)
        .lean(),
      YouTubeActivity.find().sort({ createdAt: -1 }).limit(6).lean(),

      ClientAgentConfig.findOne({ key: 'default' }).lean(),
      ClientLead.find().sort({ createdAt: -1 }).limit(12).lean(),
      ClientProject.find().sort({ createdAt: -1 }).limit(12).lean(),

      Resource.find().sort({ createdAt: -1 }).select('title category fileType createdAt').lean(),
      Batch.find().sort({ createdAt: -1 }).lean(),
      NoteBatch.find().sort({ order: 1 }).lean(),
      NoteSubject.countDocuments(),
      NoteChapter.countDocuments(),

      User.countDocuments({ role: { $ne: 'admin' }, isAdmin: { $ne: true } }),
      User.countDocuments({ $or: [{ role: 'admin' }, { isAdmin: true }] }),
      User.find().sort({ createdAt: -1 }).limit(5).select('name username email role createdAt').lean(),
      Purchase.find().sort({ createdAt: -1 }).select('title price expiryDate createdAt').lean(),
      Doubt.find({ replied: false }).sort({ createdAt: -1 }).limit(10).lean(),
      Doubt.countDocuments(),
    ]);

    let revenueRecoveredPaise = 0;
    let openCount = 0;
    let escalatedCount = 0;
    let recoveringCount = 0;
    let failedCount = 0;
    (revenueMetrics || []).forEach((m) => {
      if (m._id === 'recovered') revenueRecoveredPaise = m.totalAmount || 0;
      if (m._id === 'open') openCount = m.count || 0;
      if (m._id === 'escalated') escalatedCount = m.count || 0;
      if (m._id === 'recovering') recoveringCount = m.count || 0;
      if (m._id === 'failed') failedCount = m.count || 0;
    });

    const resourceByCategory = {};
    (allResources || []).forEach((r) => {
      resourceByCategory[r.category] = (resourceByCategory[r.category] || 0) + 1;
    });

    const totalSalesRupees = (allPurchases || []).reduce((acc, p) => acc + (Number(p.price) || 0), 0);
    const activePurchasesCount = (allPurchases || []).filter(
      (p) => p.expiryDate && new Date(p.expiryDate).getTime() > Date.now()
    ).length;

    const instaSafe = sanitizeInstagramConfig(instaConfigRaw);
    const ytSafe = sanitizeYouTubeConfig(ytConfigRaw);

    return {
      generatedAtIST: new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().replace('T', ' ').slice(0, 19) + ' IST',
      platformOverview: {
        totalStudents: studentCount,
        totalAdmins: adminCount,
        totalBatches: allBatches.length,
        totalNoteBatches: allNoteBatches.length,
        totalNoteSubjects: noteSubjectCount,
        totalNoteChapters: noteChapterCount,
        totalResources: allResources.length,
        totalPurchases: allPurchases.length,
        activePurchasesCount,
        totalCourseSalesRupees: totalSalesRupees,
        totalDoubts,
        unrepliedDoubtsCount: unrepliedDoubts.length,
      },
      batches: allBatches.map((b) => ({
        id: String(b._id),
        title: b.title,
        price: b.price,
        category: b.category || 'General',
        status: b.status || 'active',
      })),
      noteBatches: allNoteBatches.map((nb) => ({
        title: nb.title,
        slug: nb.slug,
        price: nb.price,
        isActive: nb.isActive,
      })),
      filesAndDreams: {
        totalFiles: allResources.length,
        countsByCategory: resourceByCategory,
        dreamVideosCount: resourceByCategory.videos || 0,
        recentFiles: allResources.slice(0, 6).map((r) => ({ title: r.title, category: r.category, type: r.fileType })),
      },
      doubts: {
        totalDoubts,
        unrepliedCount: unrepliedDoubts.length,
        unrepliedList: unrepliedDoubts.slice(0, 6).map((d) => ({
          id: String(d._id),
          student: d.username,
          subject: d.subject,
          message: String(d.message || '').slice(0, 140),
        })),
      },
      recentUsers: recentUsers.map((u) => ({
        name: u.name || u.username,
        role: u.role || 'student',
      })),
      recentPurchases: allPurchases.slice(0, 6).map((p) => ({
        title: p.title,
        price: p.price,
        date: p.createdAt ? new Date(p.createdAt).toLocaleDateString('en-IN') : '',
      })),
      revenueRecovery: {
        totalRecoveredRupees: revenueRecoveredPaise / 100,
        openSignalsCount: openCount,
        pendingApprovalsCount: escalatedCount,
        inRecoveryCount: recoveringCount,
        failedCount,
        activeRecoveryOffersCount: activeOffersCount,
        pendingApprovalsList: pendingApprovals.map((p) => ({
          id: String(p._id),
          customer: p.customerName || 'Customer',
          amountRupees: (p.amount / 100).toLocaleString('en-IN'),
          reason: p.failureReason,
          track: p.source,
        })),
        upcomingPromisesList: promisedPayments.map((p) => ({
          customer: p.customerName || 'Customer',
          amountRupees: (p.amount / 100).toLocaleString('en-IN'),
          promisedDate: p.promiseToPay?.promisedDate
            ? new Date(p.promiseToPay.promisedDate).toLocaleDateString('en-IN')
            : 'N/A',
        })),
        recentActions: recentActions.map((a) => `${a.action || a.type}: ${a.summary || a.status || ''}`).slice(0, 5),
        policyBounds: {
          maxRetries: policy?.maxRetries ?? 3,
          retryCooldownMinutes: policy?.retryCooldownMinutes ?? 30,
          maxDiscount: `${policy?.maxDiscountPercent ?? 10}%`,
          autoApproveCeiling: `₹${((policy?.autoApproveMaxAmount ?? 500000) / 100).toLocaleString('en-IN')}`,
          allowedActions: policy?.allowedActions || [],
        },
      },
      instagramAgent: {
        connected: Boolean(instaSnapshot?.connected),
        username: instaSnapshot?.username || 'quietframes.ai',
        followers: instaSnapshot?.followers ?? null,
        following: instaSnapshot?.follows ?? null,
        mediaCount: instaSnapshot?.mediaCount ?? null,
        hasMetaToken: Boolean(instaSafe.hasMetaToken),
        tokenType: instaSafe.metaTokenType || 'USER',
        tokenExpiresAt: instaSafe.metaTokenExpiresAt || null,
        autoPosterRunning: Boolean(instaSafe.running),
        dailyPostTimeIST: instaSafe.dailyPostTime || '12:00',
        lastError: instaSafe.lastError || '',
        queueCount: instaQueue.length,
        queueList: instaQueue.slice(0, 10).map((qItem) => ({
          id: String(qItem._id),
          position: qItem.queuePosition,
          title: qItem.topic || 'Reel',
          type: qItem.type,
          aspectRatio: qItem.aspectRatio || '9:16',
          uploadType: qItem.uploadType,
          clipCount: qItem.clipCount || 1,
        })),
        recentHistory: instaRecent.map((item) => ({
          title: item.topic,
          type: item.type,
          status: item.status,
          mediaId: item.instagramMediaId || '',
          error: item.error || '',
        })),
        recentActivity: instaActs.map((a) => a.message),
      },
      youtubeAgent: {
        oauthConnected: Boolean(ytSafe.youtubeConnected),
        channelTitle: ytSafe.channelProfile?.title || 'Not Linked Yet',
        handle: ytSafe.channelProfile?.handle || '',
        subscribers: Number(ytSafe.channelProfile?.subscriberCount || 0),
        channelViews: Number(ytSafe.channelProfile?.viewCount || 0),
        totalChannelVideos: Number(ytSafe.channelProfile?.videoCount || 0),
        autoPosterRunning: Boolean(ytSafe.running),
        dailyPostTimeIST: ytSafe.dailyPostTime || '12:00',
        defaultPrivacyStatus: ytSafe.defaultPrivacyStatus || 'public',
        lastError: ytSafe.lastError || '',
        queueCount: ytQueue.length,
        queueList: ytQueue.slice(0, 10).map((qItem) => ({
          id: String(qItem._id),
          position: qItem.queuePosition,
          title: qItem.title,
          format: qItem.format,
          aspectRatio: qItem.aspectRatio || (qItem.format === 'long' ? '16:9' : '9:16'),
          uploadType: qItem.uploadType,
          clipCount: qItem.clipCount || 1,
        })),
        recentHistory: ytRecent.map((item) => ({
          title: item.title,
          status: item.status,
          url: item.youtubeUrl || '',
          error: item.error || '',
        })),
        recentActivity: ytActs.map((a) => a.message),
      },
      clientAgent: {
        businessName: clientConfig?.businessName || 'Project Studio',
        enquirySlug: clientConfig?.enquirySlug || 'project-enquiry',
        publicEnquiryLink: `/project-enquiry/${clientConfig?.enquirySlug || 'project-enquiry'}`,
        totalLeads: clientLeads.length,
        newLeadsCount: clientLeads.filter((l) => l.status === 'new').length,
        recentLeads: clientLeads.slice(0, 6).map((l) => ({
          businessName: l.businessName,
          contact: l.contactName,
          type: l.clientType,
          budget: l.budget ? `₹${l.budget.toLocaleString('en-IN')}` : 'TBD',
          fitScore: l.fitScore,
          status: l.status,
        })),
        totalProjects: clientProjects.length,
        recentProjects: clientProjects.slice(0, 6).map((p) => ({
          code: p.projectCode,
          title: p.title,
          amount: `₹${Number(p.proposedAmount || 0).toLocaleString('en-IN')}`,
          status: p.status,
          buildStatus: p.buildStatus,
          codeFilesCount: (p.generatedCodeFiles || []).length,
        })),
      },
    };
  } catch (err) {
    console.error('Error compiling Pochi admin context:', err.message);
    return {};
  }
}

function cleanLlmJson(rawText = '') {
  if (!rawText) return null;
  let text = String(rawText).replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  text = text.replace(/```json/gi, '').replace(/```/g, '').trim();
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start !== -1 && end > start) {
    text = text.slice(start, end + 1);
  }
  try {
    return JSON.parse(text);
  } catch (_) {
    return null;
  }
}

async function askGeminiWithContext(systemPrompt, history, query) {
  const apiKey = String(process.env.GEMINI_API_KEY || process.env.ANTIGRAVITY_API_KEY || '').trim();
  if (!apiKey || apiKey.includes('your_')) return null;

  const models = [
    process.env.ANTIGRAVITY_MODEL || 'gemini-3-flash-preview',
    'gemini-3-flash-preview',
    'gemini-3.5-flash',
    'gemini-3.8-flash',
  ];

  const contents = [
    ...history.slice(-6).map((h) => ({
      role: h.role === 'user' ? 'user' : 'model',
      parts: [{ text: typeof h.content === 'string' ? h.content : JSON.stringify(h.content) }],
    })),
    { role: 'user', parts: [{ text: query }] },
  ];

  for (const model of [...new Set(models)]) {
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: systemPrompt }] },
            contents,
            generationConfig: {
              temperature: 0.25,
              responseMimeType: 'application/json',
            },
          }),
        }
      );
      if (!res.ok) continue;
      const data = await res.json();
      const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
      const parsed = cleanLlmJson(rawText);
      if (parsed && (parsed.voiceText || parsed.visualReply)) {
        return parsed;
      }
      if (rawText.trim().length > 2) {
        return { voiceText: rawText.trim(), visualReply: rawText.trim(), action: 'NONE', targetView: null };
      }
    } catch (_) {}
  }
  return null;
}

export async function askPochi(query = '', adminUser, history = []) {
  const q = String(query || '').trim();
  const qLow = q.toLowerCase();

  // ═════════════════════════════════════════════════════════════
  // 1. DIRECT REAL-TIME ADMIN ACTIONS (ZERO HALLUCINATION)
  // ═════════════════════════════════════════════════════════════

  // Update Batch Price
  const updatePriceMatch = qLow.match(/(?:edit|update|change|set)\s+(?:the\s+)?(.+?)\s+(?:batch\s+)?price\s+to\s+(?:₹|rs\.?|rupees\s*)?(\d+)/i);
  if (updatePriceMatch) {
    const searchName = updatePriceMatch[1].replace(/batch/i, '').trim();
    const newPrice = Number(updatePriceMatch[2]);
    let updated = await Batch.findOneAndUpdate(
      { title: new RegExp(searchName, 'i') },
      { price: newPrice },
      { new: true }
    );
    if (!updated) {
      const anyBatch = await Batch.findOne({ title: new RegExp(searchName.split(' ')[0], 'i') });
      if (anyBatch) {
        updated = await Batch.findByIdAndUpdate(anyBatch._id, { price: newPrice }, { new: true });
      }
    }
    if (updated) {
      return {
        voiceText: `Updated the price of ${updated.title} to ${newPrice.toLocaleString('en-IN')} rupees.`,
        visualReply: `Updated **${updated.title}** price to **₹${newPrice.toLocaleString('en-IN')}**.`,
        action: 'UPDATE_BATCH',
        targetView: 'batches',
      };
    }
  }

  // Create Batch
  const createBatchMatch = q.match(/(?:create|add)\s+(?:a\s+)?new\s+batch\s+(.+?)(?:\s+with\s+price\s+(?:₹|rs\.?|rupees\s*)?(\d+))?$/i);
  if (createBatchMatch) {
    const title = createBatchMatch[1].trim();
    const price = Number(createBatchMatch[2] || 1999);
    const batchSlug = title.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    const newBatch = await Batch.create({
      batchId: `batch_${Date.now()}`,
      folder: batchSlug,
      title,
      price,
      description: `Official ${title} course created by Pochi AI Assistant`,
      imageUrl: 'https://images.unsplash.com/photo-1516321318423-f06f85e504b3?w=800&auto=format&fit=crop',
      category: 'Competitive Exams',
      status: 'active',
    });
    return {
      voiceText: `Created batch ${newBatch.title} priced at ${price.toLocaleString('en-IN')} rupees.`,
      visualReply: `Created Batch **${newBatch.title}** (**₹${price.toLocaleString('en-IN')}**).`,
      action: 'CREATE_BATCH',
      targetView: 'batches',
    };
  }

  // Delete Batch
  const deleteBatchMatch = q.match(/(?:delete|remove)\s+(?:the\s+)?batch\s+(.+)/i);
  if (deleteBatchMatch) {
    const searchName = deleteBatchMatch[1].replace(/batch/i, '').trim();
    const deleted = await Batch.findOneAndDelete({ title: new RegExp(searchName, 'i') });
    if (deleted) {
      return {
        voiceText: `Deleted batch ${deleted.title}.`,
        visualReply: `Deleted Batch **${deleted.title}**.`,
        action: 'DELETE_BATCH',
        targetView: 'batches',
      };
    }
  }

  // Update Revenue Recovery Max Discount / Max Retries / Auto-Approve Ceiling
  const policyDiscountMatch = qLow.match(/(?:set|update|change)\s+(?:recovery\s+)?policy\s+max\s+discount\s+to\s+(\d+)\s*%?/i);
  if (policyDiscountMatch) {
    const val = Number(policyDiscountMatch[1]);
    await updatePolicy({ maxDiscountPercent: val });
    return {
      voiceText: `Updated recovery policy max discount to ${val} percent.`,
      visualReply: `Updated Revenue Recovery Policy: Max Discount set to **${val}%**.`,
      action: 'UPDATE_POLICY',
      targetView: 'revenue-recovery',
    };
  }
  const policyRetriesMatch = qLow.match(/(?:set|update|change)\s+(?:recovery\s+)?policy\s+max\s+retries\s+to\s+(\d+)/i);
  if (policyRetriesMatch) {
    const val = Number(policyRetriesMatch[1]);
    await updatePolicy({ maxRetries: val });
    return {
      voiceText: `Updated recovery policy max retries to ${val}.`,
      visualReply: `Updated Revenue Recovery Policy: Max Retries set to **${val}**.`,
      action: 'REFRESH_VIEW',
      targetView: 'revenue-recovery',
    };
  }
  const policyAutoApproveMatch = qLow.match(/(?:set|update|change)\s+(?:recovery\s+)?policy\s+auto\s+approve\s+(?:ceiling|limit|amount)?\s*(?:to\s*)?(?:₹|rs\.?|rupees\s*)?(\d+)/i);
  if (policyAutoApproveMatch) {
    const rupees = Number(policyAutoApproveMatch[1]);
    await updatePolicy({ autoApproveMaxAmount: rupees * 100 });
    return {
      voiceText: `Updated recovery auto approve ceiling to ${rupees.toLocaleString('en-IN')} rupees.`,
      visualReply: `Updated Revenue Recovery Policy: Auto-Approve Ceiling set to **₹${rupees.toLocaleString('en-IN')}**.`,
      action: 'REFRESH_VIEW',
      targetView: 'revenue-recovery',
    };
  }

  // NoteBatch Controls (Price / Active toggle)
  const notePriceMatch = qLow.match(/(?:set|update|change)\s+note\s*batch\s+(.+?)\s+price\s+to\s+(?:₹|rs\.?|rupees\s*)?(\d+)/i);
  if (notePriceMatch) {
    const nb = await NoteBatch.findOneAndUpdate(
      { title: new RegExp(notePriceMatch[1].trim(), 'i') },
      { price: Number(notePriceMatch[2]) },
      { new: true }
    );
    if (nb) {
      return {
        voiceText: `Updated note batch ${nb.title} price to ${nb.price} rupees.`,
        visualReply: `Updated Best Notes **${nb.title}** price to **₹${nb.price}**.`,
        action: 'REFRESH_VIEW',
        targetView: 'notes',
      };
    }
  }
  const noteToggleMatch = qLow.match(/(activate|enable|deactivate|disable)\s+note\s*batch\s+(.+)/i);
  if (noteToggleMatch) {
    const activeFlag = /activate|enable/i.test(noteToggleMatch[1]);
    const nb = await NoteBatch.findOneAndUpdate(
      { title: new RegExp(noteToggleMatch[2].trim(), 'i') },
      { isActive: activeFlag },
      { new: true }
    );
    if (nb) {
      return {
        voiceText: `${nb.title} is now ${activeFlag ? 'active' : 'inactive'}.`,
        visualReply: `Best Notes **${nb.title}** set to **${activeFlag ? 'Active' : 'Inactive'}**.`,
        action: 'REFRESH_VIEW',
        targetView: 'notes',
      };
    }
  }

  // File Manager & Ultimate Dreams Control (Delete Resource by title)
  const delResMatch = q.match(/(?:delete|remove)\s+(?:the\s+)?(?:file|resource|dream\s*video|note\s*file)\s+(.+)/i);
  if (delResMatch) {
    const deletedRes = await Resource.findOneAndDelete({ title: new RegExp(delResMatch[1].trim(), 'i') });
    if (deletedRes) {
      return {
        voiceText: `Deleted ${deletedRes.title} from ${deletedRes.category}.`,
        visualReply: `Deleted resource **${deletedRes.title}** (${deletedRes.category}).`,
        action: 'REFRESH_VIEW',
        targetView: deletedRes.category === 'videos' ? 'dreams' : 'files',
      };
    }
  }

  // Client Lead & Project Status Control
  const leadStatusMatch = qLow.match(/(?:mark|set|update)\s+lead\s+(.+?)\s+(?:status\s+)?(?:as|to)\s+(new|reviewing|approved|declined|converted)/i);
  if (leadStatusMatch) {
    const lead = await ClientLead.findOneAndUpdate(
      { $or: [{ businessName: new RegExp(leadStatusMatch[1].trim(), 'i') }, { contactName: new RegExp(leadStatusMatch[1].trim(), 'i') }] },
      { status: leadStatusMatch[2].toLowerCase() },
      { new: true }
    );
    if (lead) {
      return {
        voiceText: `Marked client lead ${lead.businessName} as ${lead.status}.`,
        visualReply: `Updated Lead **${lead.businessName}** status to **${lead.status}**.`,
        action: 'REFRESH_VIEW',
        targetView: 'client-agent',
      };
    }
  }
  const projStatusMatch = qLow.match(/(?:mark|set|update)\s+project\s+(.+?)\s+(?:status\s+)?(?:as|to)\s+(pending_admin_approval|approved|in_progress|awaiting_delivery_review|delivery_approved|payment_requested|paid|delivered|declined)/i);
  if (projStatusMatch) {
    const proj = await ClientProject.findOneAndUpdate(
      { $or: [{ title: new RegExp(projStatusMatch[1].trim(), 'i') }, { projectCode: new RegExp(projStatusMatch[1].trim(), 'i') }] },
      { status: projStatusMatch[2].toLowerCase() },
      { new: true }
    );
    if (proj) {
      return {
        voiceText: `Updated project ${proj.title} status to ${proj.status}.`,
        visualReply: `Updated Project **${proj.title}** to **${proj.status}**.`,
        action: 'REFRESH_VIEW',
        targetView: 'client-agent',
      };
    }
  }

  // Instagram & YouTube Queue Move / Delete / Privacy Controls
  const igMoveMatch = qLow.match(/move\s+(?:instagram|insta)\s+queue\s+#?(\d+)\s+to\s+#?(\d+)/i);
  if (igMoveMatch) {
    const item = await InstagramContent.findOne({ queuePosition: Number(igMoveMatch[1]), status: { $in: ['ready', 'scheduled', 'draft', 'failed'] } });
    if (item) {
      await moveQueueItem(InstagramContent, item._id, Number(igMoveMatch[2]));
      return {
        voiceText: `Moved ${item.topic} to Instagram queue position ${igMoveMatch[2]}.`,
        visualReply: `Moved **${item.topic}** to Instagram Queue #${igMoveMatch[2]}.`,
        action: 'REFRESH_VIEW',
        targetView: 'instagram-agent',
      };
    }
  }
  const igDeleteMatch = qLow.match(/(?:delete|remove)\s+(?:instagram|insta)\s+queue\s+#?(\d+)/i);
  if (igDeleteMatch) {
    const item = await InstagramContent.findOne({ queuePosition: Number(igDeleteMatch[1]), status: { $in: ['ready', 'scheduled', 'draft', 'failed'] } });
    if (item) {
      await deleteInstagramContentItem(String(item._id));
      return {
        voiceText: `Deleted Instagram queue number ${igDeleteMatch[1]}.`,
        visualReply: `Removed **${item.topic}** from Instagram Queue.`,
        action: 'REFRESH_VIEW',
        targetView: 'instagram-agent',
      };
    }
  }
  const ytMoveMatch = qLow.match(/move\s+(?:youtube|yt)\s+queue\s+#?(\d+)\s+to\s+#?(\d+)/i);
  if (ytMoveMatch) {
    const item = await YouTubeContent.findOne({ queuePosition: Number(ytMoveMatch[1]), status: { $in: ['ready', 'scheduled', 'idea', 'scripted', 'failed'] } });
    if (item) {
      await moveQueueItem(YouTubeContent, item._id, Number(ytMoveMatch[2]));
      return {
        voiceText: `Moved ${item.title} to YouTube queue position ${ytMoveMatch[2]}.`,
        visualReply: `Moved **${item.title}** to YouTube Queue #${ytMoveMatch[2]}.`,
        action: 'REFRESH_VIEW',
        targetView: 'youtube-agent',
      };
    }
  }
  const ytDeleteMatch = qLow.match(/(?:delete|remove)\s+(?:youtube|yt)\s+queue\s+#?(\d+)/i);
  if (ytDeleteMatch) {
    const item = await YouTubeContent.findOne({ queuePosition: Number(ytDeleteMatch[1]), status: { $in: ['ready', 'scheduled', 'idea', 'scripted', 'failed'] } });
    if (item) {
      await deleteYouTubeContentItem(String(item._id));
      return {
        voiceText: `Deleted YouTube queue number ${ytDeleteMatch[1]}.`,
        visualReply: `Removed **${item.title}** from YouTube Queue.`,
        action: 'REFRESH_VIEW',
        targetView: 'youtube-agent',
      };
    }
  }
  const ytPrivacyMatch = qLow.match(/(?:set|change)\s+(?:default\s+)?(?:youtube|yt)\s+privacy\s+(?:to\s+)?(public|unlisted|private)/i);
  if (ytPrivacyMatch) {
    const cfg = await getYouTubeConfig();
    cfg.defaultPrivacyStatus = ytPrivacyMatch[1].toLowerCase();
    await cfg.save();
    return {
      voiceText: `YouTube default privacy is now ${cfg.defaultPrivacyStatus}.`,
      visualReply: `YouTube default privacy set to **${cfg.defaultPrivacyStatus}**.`,
      action: 'REFRESH_VIEW',
      targetView: 'youtube-agent',
    };
  }

  // Reply to latest unreplied student doubt
  const replyDoubtMatch = q.match(/reply\s+(?:to\s+)?(?:latest\s+|top\s+)?doubt(?:\s+saying|\s+with|:)?\s+(.+)/i);
  if (replyDoubtMatch) {
    const latestDoubt = await Doubt.findOne({ replied: false }).sort({ createdAt: -1 });
    if (!latestDoubt) {
      return {
        voiceText: 'There are no unreplied student doubts waiting right now.',
        visualReply: 'No pending student doubts to reply to.',
        action: 'NONE',
        targetView: null,
      };
    }
    latestDoubt.reply = replyDoubtMatch[1].trim();
    latestDoubt.replied = true;
    await latestDoubt.save();
    return {
      voiceText: `Replied to ${latestDoubt.username}'s doubt about ${latestDoubt.subject}.`,
      visualReply: `Replied to **${latestDoubt.username}** (*${latestDoubt.subject}*): "${latestDoubt.reply}"`,
      action: 'NONE',
      targetView: 'admin',
    };
  }

  // Instagram Actions (Start / Stop / Refresh Token / Sync Followers / Set Time / Publish Queue #1)
  if (/(?:refresh|renew|extend)\s+(?:the\s+)?(?:insta|instagram)(?:\s+access)?\s+token/i.test(qLow)) {
    const refRes = await refreshAndSaveMetaToken();
    return {
      voiceText: refRes.message,
      visualReply: `Instagram Token Refreshed: **${refRes.message}**`,
      action: 'REFRESH_VIEW',
      targetView: 'instagram-agent',
    };
  }
  if (/(?:sync|refresh)\s+(?:the\s+)?(?:insta|instagram)\s+followers?/i.test(qLow)) {
    const snap = await getInstagramSnapshot(true);
    return {
      voiceText: `@${snap.username || 'quietframes.ai'} currently has ${snap.followers ?? 0} followers and ${snap.mediaCount ?? 0} posts.`,
      visualReply: `Instagram **@${snap.username}**: **${snap.followers ?? '—'} Followers** · **${snap.follows ?? '—'} Following** · **${snap.mediaCount ?? 0} Posts**`,
      action: 'REFRESH_VIEW',
      targetView: 'instagram-agent',
    };
  }
  if (/(?:start|turn on|activate|enable)\s+(?:the\s+)?instagram(?:\s+agent|\s+auto.?poster|\s+queue)?/i.test(qLow)) {
    await startInstagramAgent();
    return {
      voiceText: 'Instagram daily queue auto-poster is now active.',
      visualReply: 'Started **Instagram Daily Queue Auto-Poster**.',
      action: 'NAVIGATE_VIEW',
      targetView: 'instagram-agent',
    };
  }
  if (/(?:stop|pause|turn off|disable)\s+(?:the\s+)?instagram(?:\s+agent|\s+auto.?poster|\s+queue)?/i.test(qLow)) {
    await stopInstagramAgent();
    return {
      voiceText: 'Instagram daily queue auto-poster has been paused.',
      visualReply: 'Paused **Instagram Daily Queue Auto-Poster**.',
      action: 'NAVIGATE_VIEW',
      targetView: 'instagram-agent',
    };
  }
  const igTimeMatch = qLow.match(/(?:set|change)\s+(?:the\s+)?instagram\s+(?:daily\s+)?(?:post\s+)?time\s+to\s+(\d{1,2}:\d{2})/i);
  if (igTimeMatch) {
    const cfg = await getInstagramConfig();
    cfg.dailyPostTime = igTimeMatch[1].padStart(5, '0');
    await cfg.save();
    return {
      voiceText: `Instagram daily queue post time set to ${cfg.dailyPostTime} IST.`,
      visualReply: `Instagram daily auto-post time set to **${cfg.dailyPostTime} IST**.`,
      action: 'REFRESH_VIEW',
      targetView: 'instagram-agent',
    };
  }
  if (/(?:publish|post)\s+(?:next|now|due|latest)?\s*(?:instagram|insta)\s*(?:queue|reel|story|post|video)?/i.test(qLow) ||
      (/(?:publish|post)\s+(?:next|now|queued)\s+(?:reel|story)/i.test(qLow))) {
    const nextItem = await getNextQueuedItem(InstagramContent);
    if (!nextItem) {
      return {
        voiceText: 'Your Instagram daily queue is empty.',
        visualReply: 'No queued videos in **Instagram Agent**.',
        action: 'NAVIGATE_VIEW',
        targetView: 'instagram-agent',
      };
    }
    await publishInstagramContent(nextItem);
    return {
      voiceText: `Published Queue #${nextItem.queuePosition || 1} "${nextItem.topic}" to Instagram.`,
      visualReply: `Published **${nextItem.topic}** to Instagram.`,
      action: 'REFRESH_VIEW',
      targetView: 'instagram-agent',
    };
  }

  // YouTube Actions (Start / Stop / Sync Subscribers / Set Time / Publish Queue #1)
  if (/(?:sync|refresh)\s+(?:the\s+)?(?:youtube|yt)\s+(?:channel|subscribers?)/i.test(qLow)) {
    const prof = await syncChannelSnapshot();
    if (!prof.connected) {
      return {
        voiceText: 'YouTube OAuth is not connected yet. Open YouTube Agent and click Connect YouTube OAuth.',
        visualReply: 'YouTube OAuth is not connected yet.',
        action: 'NAVIGATE_VIEW',
        targetView: 'youtube-agent',
      };
    }
    return {
      voiceText: `${prof.title} has ${prof.subscriberCount} subscribers and ${prof.viewCount} views across ${prof.videoCount} videos.`,
      visualReply: `YouTube **${prof.title}**: **${prof.subscriberCount} Subscribers** · **${prof.viewCount} Views** · **${prof.videoCount} Videos**`,
      action: 'REFRESH_VIEW',
      targetView: 'youtube-agent',
    };
  }
  if (/(?:start|turn on|activate|enable)\s+(?:the\s+)?(?:youtube|yt)(?:\s+agent|\s+auto.?poster|\s+queue)?/i.test(qLow)) {
    await startYouTubeAgent();
    return {
      voiceText: 'YouTube daily queue auto-poster is now active.',
      visualReply: 'Started **YouTube Daily Queue Auto-Poster**.',
      action: 'NAVIGATE_VIEW',
      targetView: 'youtube-agent',
    };
  }
  if (/(?:stop|pause|turn off|disable)\s+(?:the\s+)?(?:youtube|yt)(?:\s+agent|\s+auto.?poster|\s+queue)?/i.test(qLow)) {
    await stopYouTubeAgent();
    return {
      voiceText: 'YouTube daily queue auto-poster has been paused.',
      visualReply: 'Paused **YouTube Daily Queue Auto-Poster**.',
      action: 'NAVIGATE_VIEW',
      targetView: 'youtube-agent',
    };
  }
  const ytTimeMatch = qLow.match(/(?:set|change)\s+(?:the\s+)?(?:youtube|yt)\s+(?:daily\s+)?(?:post\s+)?time\s+to\s+(\d{1,2}:\d{2})/i);
  if (ytTimeMatch) {
    const cfg = await getYouTubeConfig();
    cfg.dailyPostTime = ytTimeMatch[1].padStart(5, '0');
    await cfg.save();
    return {
      voiceText: `YouTube daily queue post time set to ${cfg.dailyPostTime} IST.`,
      visualReply: `YouTube daily auto-post time set to **${cfg.dailyPostTime} IST**.`,
      action: 'REFRESH_VIEW',
      targetView: 'youtube-agent',
    };
  }
  if (/(?:publish|post)\s+(?:next|now|due|latest)?\s*(?:youtube|yt)\s*(?:queue|short|video)?/i.test(qLow)) {
    const nextYt = await getNextQueuedItem(YouTubeContent);
    if (!nextYt) {
      return {
        voiceText: 'Your YouTube daily queue is empty.',
        visualReply: 'No queued videos in **YouTube Agent**.',
        action: 'NAVIGATE_VIEW',
        targetView: 'youtube-agent',
      };
    }
    const pub = await publishYouTubeContent(nextYt);
    return {
      voiceText: `Published Queue #${nextYt.queuePosition || 1} "${pub.title}" to YouTube.`,
      visualReply: `Published **${pub.title}** to YouTube: ${pub.youtubeUrl}`,
      action: 'REFRESH_VIEW',
      targetView: 'youtube-agent',
    };
  }

  // Navigation Commands (all 9 admin sections + logout)
  if (/log\s*out|sign\s*out|logout me|log me out/i.test(qLow)) {
    return {
      voiceText: `Logging you out now, ${adminUser?.name || 'Admin'}.`,
      visualReply: 'Logging out Admin...',
      action: 'LOGOUT',
      targetView: null,
    };
  }
  if (/^(?:take me to|open|go to|show)\s+(?:the\s+)?(?:youtube|yt)/i.test(qLow) || /(?:open|go to)\s+youtube\s*agent/i.test(qLow)) {
    return {
      voiceText: 'Opening YouTube Agent now.',
      visualReply: 'Navigating to **YouTube Agent**.',
      action: 'NAVIGATE_VIEW',
      targetView: 'youtube-agent',
    };
  }
  if (/^(?:take me to|open|go to|show)\s+(?:the\s+)?(?:instagram|insta)/i.test(qLow) || /(?:open|go to)\s+insta(?:gram)?\s*agent/i.test(qLow)) {
    return {
      voiceText: 'Opening Instagram Agent now.',
      visualReply: 'Navigating to **Instagram Agent**.',
      action: 'NAVIGATE_VIEW',
      targetView: 'instagram-agent',
    };
  }
  if (/take me to revenue|open revenue|show revenue|go to revenue/i.test(qLow)) {
    return {
      voiceText: 'Opening AI Revenue Recovery dashboard.',
      visualReply: 'Navigating to **Revenue Recovery**.',
      action: 'NAVIGATE_VIEW',
      targetView: 'revenue-recovery',
    };
  }
  if (/take me to client|open client|go to client|open.*client agent/i.test(qLow)) {
    return {
      voiceText: 'Opening AI Client Agent studio.',
      visualReply: 'Navigating to **AI Client Agent**.',
      action: 'NAVIGATE_VIEW',
      targetView: 'client-agent',
    };
  }
  if (/take me to dreams|open dreams|show dreams|ultimate dreams/i.test(qLow)) {
    return {
      voiceText: 'Opening Ultimate Dreams media hub.',
      visualReply: 'Navigating to **Ultimate Dreams**.',
      action: 'NAVIGATE_VIEW',
      targetView: 'dreams',
    };
  }
  if (/^(?:take me to|open|go to|show)\s+(?:the\s+)?file\s*manager/i.test(qLow)) {
    return {
      voiceText: 'Opening File Manager now.',
      visualReply: 'Navigating to **File Manager**.',
      action: 'NAVIGATE_VIEW',
      targetView: 'files',
    };
  }
  if (/^(?:take me to|open|go to|show)\s+(?:the\s+)?(?:best\s*)?notes/i.test(qLow)) {
    return {
      voiceText: 'Opening Best Notes manager.',
      visualReply: 'Navigating to **Best Notes**.',
      action: 'NAVIGATE_VIEW',
      targetView: 'notes',
    };
  }
  if (/^(?:take me to|open|go to|show)\s+(?:the\s+)?admin\s*dashboard/i.test(qLow)) {
    return {
      voiceText: 'Opening Admin Dashboard overview.',
      visualReply: 'Navigating to **Admin Dashboard**.',
      action: 'NAVIGATE_VIEW',
      targetView: 'admin',
    };
  }
  if (/^(?:take me to|open|go to|show)\s+(?:the\s+)?batches/i.test(qLow)) {
    return {
      voiceText: 'Opening Batches and Courses manager.',
      visualReply: 'Navigating to **Batches**.',
      action: 'NAVIGATE_VIEW',
      targetView: 'batches',
    };
  }

  // 3D Visualization Intent
  if (/(show|view|display|render|see|open|rotate|browse).*(3d|three\s*d|3-d|animation|simulation|model)/i.test(qLow) ||
      /(3d|three\s*d|3-d)\s+(view|model|animation|image|heart|car|planet|atom|robot|dna|earth|galaxy|tree|building)/i.test(qLow)) {
    const cleanTopic = q.replace(/\b(show me|show|display|render|in|animation|3d|three d|3-d|view|image|of|a|an|the|model|please|can you|pochi|puchi)\b/gi, '').replace(/\s+/g, ' ').trim() || 'Interactive 3D Simulation';
    const formattedTitle = cleanTopic.charAt(0).toUpperCase() + cleanTopic.slice(1);
    return {
      voiceText: `Rendering interactive 3D simulation of ${formattedTitle}.`,
      visualReply: `Rendering 3D model for **${formattedTitle}**. Drag to rotate 360° and scroll to zoom.`,
      action: 'SHOW_3D_MODEL',
      model3d: {
        title: formattedTitle,
        query: cleanTopic.toLowerCase(),
        type: cleanTopic.toLowerCase(),
        animation: true,
        interactive: true,
        description: 'Interactive 3D simulation with 360° orbit rotation, zoom, and lighting controls.',
      },
    };
  }

  // ═════════════════════════════════════════════════════════════
  // 2. OMNISCIENT LIVE CONTEXT BRIEFING & AI ENGINE
  // ═════════════════════════════════════════════════════════════
  const context = await getPochiAdminContext();

  // Instant full platform brief shortcut
  if (/^(?:full\s*(?:platform\s*)?brief|overview|status|everything|summary|report)$/i.test(qLow)) {
    const po = context.platformOverview || {};
    const rev = context.revenueRecovery || {};
    const ig = context.instagramAgent || {};
    const yt = context.youtubeAgent || {};
    const cl = context.clientAgent || {};
    return {
      voiceText: `Admin briefing ready. You have ${po.totalStudents || 0} students across ${po.totalBatches || 0} batches, ${po.unrepliedDoubtsCount || 0} unreplied doubts, ₹${(rev.totalRecoveredRupees || 0).toLocaleString('en-IN')} recovered, @${ig.username} has ${ig.followers ?? 0} followers with ${ig.queueCount || 0} queued, YouTube ${yt.channelTitle} has ${yt.subscribers || 0} subscribers with ${yt.queueCount || 0} queued, and ${cl.totalProjects || 0} client projects.`,
      visualReply: [
        `**Platform Overview (${context.generatedAtIST || 'Live'})**`,
        `- **Students & Sales:** ${po.totalStudents || 0} students · ${po.totalBatches || 0} batches · ${po.totalPurchases || 0} purchases (**₹${(po.totalCourseSalesRupees || 0).toLocaleString('en-IN')}**) · **${po.unrepliedDoubtsCount || 0} unreplied doubts**`,
        `- **Instagram (@${ig.username}):** **${ig.followers ?? '—'} followers** · Token: \`${ig.tokenType || 'USER'}\` · Auto-Poster: ${ig.autoPosterRunning ? `Active (${ig.dailyPostTimeIST} IST)` : 'Paused'} · **${ig.queueCount || 0} queued**`,
        `- **YouTube (${yt.channelTitle}):** **${yt.subscribers || 0} subscribers** (${yt.channelViews || 0} views) · Auto-Poster: ${yt.autoPosterRunning ? `Active (${yt.dailyPostTimeIST} IST)` : 'Paused'} · **${yt.queueCount || 0} queued**`,
        `- **Revenue Recovery:** **₹${(rev.totalRecoveredRupees || 0).toLocaleString('en-IN')}** recovered · **${rev.pendingApprovalsCount || 0} approvals waiting** · Max discount ${rev.policyBounds?.maxDiscount || '10%'}`,
        `- **AI Client Agent:** **${cl.totalLeads || 0} leads** (${cl.newLeadsCount || 0} new) · **${cl.totalProjects || 0} projects**`,
      ].join('\n'),
      action: 'NONE',
      targetView: null,
    };
  }

  const systemPrompt = `You are "Pochi" (also called Puchi), the omniscient executive AI copilot built exclusively for the Admin (${adminUser?.name || 'Admin'}) of this platform.

You know EVERY SINGLE detail—big or small—across the entire Admin system, live database state, UI buttons, queues, tokens, policies, doubts, sales, files, and workflows.

${ADMIN_SYSTEM_BLUEPRINT}

LIVE REAL-TIME ADMIN DATABASE SNAPSHOT (JSON):
${JSON.stringify(context)}

DIRECTIVE RULES:
1. Answer ANY question accurately using exact live numbers, names, titles, errors, positions, prices, or workflows from the LIVE SNAPSHOT above. NEVER invent counts or statuses not present in the snapshot; if something is 0 or not yet configured, state it plainly.
2. You speak aloud like Apple iPhone Siri: "voiceText" MUST be crisp, natural spoken sentences (1-3 clear sentences with exact figures, NO markdown asterisks/backticks/bullets/emojis or raw URLs). Keep "visualReply" clean and concise too.
3. Support natural Hindi/Hinglish or English depending on how the Admin asks.
4. Set "action" cleanly:
   - "NAVIGATE_VIEW" with exact "targetView" ("admin", "files", "instagram-agent", "youtube-agent", "client-agent", "dreams", "batches", "notes", "revenue-recovery") ONLY when the user wants to open/visit a page.
   - "SHOW_3D_MODEL" with "model3d": { "title": "...", "query": "..." } for 3D visual requests.
   - Otherwise "NONE" with "targetView": null.
5. If the Admin asks in natural English/Hinglish to MODIFY or TRIGGER an Admin control that wasn't already matched, set "controlCommand":
   - { "type": "START_INSTAGRAM" | "STOP_INSTAGRAM" | "REFRESH_INSTAGRAM_TOKEN" | "SYNC_INSTAGRAM_FOLLOWERS" | "PUBLISH_NEXT_INSTAGRAM" | "START_YOUTUBE" | "STOP_YOUTUBE" | "SYNC_YOUTUBE_SUBSCRIBERS" | "PUBLISH_NEXT_YOUTUBE" }
   - OR { "type": "SET_INSTAGRAM_TIME" | "SET_YOUTUBE_TIME", "value": "HH:MM" }
   - OR { "type": "SET_YOUTUBE_PRIVACY", "value": "public"|"unlisted"|"private" }
   - OR { "type": "UPDATE_POLICY", "maxDiscountPercent"?: number, "maxRetries"?: number, "autoApproveMaxRupees"?: number }
   - OR null if read-only query.
6. Output ONLY valid JSON:
{
  "voiceText": "Crisp spoken Siri response for text-to-speech.",
  "visualReply": "Clean response with exact figures.",
  "action": "NONE" | "NAVIGATE_VIEW" | "SHOW_3D_MODEL",
  "targetView": null | "admin" | "files" | "instagram-agent" | "youtube-agent" | "client-agent" | "dreams" | "batches" | "notes" | "revenue-recovery",
  "model3d": null | { "title": "string", "query": "string" },
  "controlCommand": null | { "type": "string", "value": "string" }
}`;

  async function finalizeWithControlCommand(reply) {
    const cmd = reply?.controlCommand;
    if (!cmd || !cmd.type) return reply;
    try {
      switch (cmd.type) {
        case 'START_INSTAGRAM':
          await startInstagramAgent();
          return { ...reply, action: 'REFRESH_VIEW', targetView: 'instagram-agent' };
        case 'STOP_INSTAGRAM':
          await stopInstagramAgent();
          return { ...reply, action: 'REFRESH_VIEW', targetView: 'instagram-agent' };
        case 'REFRESH_INSTAGRAM_TOKEN':
          await refreshAndSaveMetaToken();
          return { ...reply, action: 'REFRESH_VIEW', targetView: 'instagram-agent' };
        case 'SYNC_INSTAGRAM_FOLLOWERS':
          await getInstagramSnapshot(true);
          return { ...reply, action: 'REFRESH_VIEW', targetView: 'instagram-agent' };
        case 'SET_INSTAGRAM_TIME':
          if (/^\d{1,2}:\d{2}$/.test(String(cmd.value || ''))) {
            const cfg = await getInstagramConfig();
            cfg.dailyPostTime = String(cmd.value).padStart(5, '0');
            await cfg.save();
          }
          return { ...reply, action: 'REFRESH_VIEW', targetView: 'instagram-agent' };
        case 'PUBLISH_NEXT_INSTAGRAM': {
          const nextIg = await getNextQueuedItem(InstagramContent);
          if (nextIg) await publishInstagramContent(nextIg);
          return { ...reply, action: 'REFRESH_VIEW', targetView: 'instagram-agent' };
        }
        case 'START_YOUTUBE':
          await startYouTubeAgent();
          return { ...reply, action: 'REFRESH_VIEW', targetView: 'youtube-agent' };
        case 'STOP_YOUTUBE':
          await stopYouTubeAgent();
          return { ...reply, action: 'REFRESH_VIEW', targetView: 'youtube-agent' };
        case 'SYNC_YOUTUBE_SUBSCRIBERS':
          await syncChannelSnapshot();
          return { ...reply, action: 'REFRESH_VIEW', targetView: 'youtube-agent' };
        case 'SET_YOUTUBE_TIME':
          if (/^\d{1,2}:\d{2}$/.test(String(cmd.value || ''))) {
            const cfg = await getYouTubeConfig();
            cfg.dailyPostTime = String(cmd.value).padStart(5, '0');
            await cfg.save();
          }
          return { ...reply, action: 'REFRESH_VIEW', targetView: 'youtube-agent' };
        case 'SET_YOUTUBE_PRIVACY':
          if (['public', 'unlisted', 'private'].includes(String(cmd.value || '').toLowerCase())) {
            const cfg = await getYouTubeConfig();
            cfg.defaultPrivacyStatus = String(cmd.value).toLowerCase();
            await cfg.save();
          }
          return { ...reply, action: 'REFRESH_VIEW', targetView: 'youtube-agent' };
        case 'PUBLISH_NEXT_YOUTUBE': {
          const nextYt = await getNextQueuedItem(YouTubeContent);
          if (nextYt) await publishYouTubeContent(nextYt);
          return { ...reply, action: 'REFRESH_VIEW', targetView: 'youtube-agent' };
        }
        case 'UPDATE_POLICY': {
          const upd = {};
          if (cmd.maxDiscountPercent !== undefined) upd.maxDiscountPercent = Number(cmd.maxDiscountPercent);
          if (cmd.maxRetries !== undefined) upd.maxRetries = Number(cmd.maxRetries);
          if (cmd.autoApproveMaxRupees !== undefined) upd.autoApproveMaxAmount = Number(cmd.autoApproveMaxRupees) * 100;
          if (Object.keys(upd).length) await updatePolicy(upd);
          return { ...reply, action: 'REFRESH_VIEW', targetView: 'revenue-recovery' };
        }
        default:
          return reply;
      }
    } catch (cmdErr) {
      return {
        ...reply,
        voiceText: `Could not complete action: ${cmdErr.message}`,
        visualReply: `Action error: ${cmdErr.message}`,
      };
    }
  }

  // 1. Primary: Google Gemini / Antigravity Live API
  const geminiReply = await askGeminiWithContext(systemPrompt, history, q);
  if (geminiReply) return finalizeWithControlCommand(geminiReply);

  // 2. Secondary: Groq
  const messages = [
    { role: 'system', content: systemPrompt },
    ...history.slice(-6).map((h) => ({
      role: h.role === 'user' ? 'user' : 'assistant',
      content: typeof h.content === 'string' ? h.content : JSON.stringify(h.content),
    })),
    { role: 'user', content: q },
  ];

  if (process.env.GROQ_API_KEY && !process.env.GROQ_API_KEY.includes('your_')) {
    const groq = new Groq({ apiKey: process.env.GROQ_API_KEY });
    const groqModels = ['llama-3.3-70b-versatile', 'llama-3.1-8b-instant'];
    for (const model of groqModels) {
      try {
        const completion = await groq.chat.completions.create({
          model,
          temperature: 0.25,
          messages,
        });
        const raw = completion.choices?.[0]?.message?.content || '';
        const parsed = cleanLlmJson(raw);
        if (parsed && (parsed.voiceText || parsed.visualReply)) return parsed;
        if (raw.trim().length > 2) {
          return { voiceText: raw.trim(), visualReply: raw.trim(), action: 'NONE', targetView: null };
        }
      } catch (_) {}
    }
  }

  // 3. Tertiary: OpenRouter
  if (process.env.OPENROUTER_API_KEY && !process.env.OPENROUTER_API_KEY.includes('your_')) {
    try {
      const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`,
          'Content-Type': 'application/json',
          'X-Title': 'Pochi Admin Assistant',
        },
        body: JSON.stringify({
          model: 'nvidia/nemotron-nano-9b-v2:free',
          temperature: 0.25,
          messages,
        }),
      });
      const data = await response.json();
      const raw = data?.choices?.[0]?.message?.content || '';
      const parsed = cleanLlmJson(raw);
      if (parsed && (parsed.voiceText || parsed.visualReply)) return parsed;
      if (raw.trim().length > 2) {
        return { voiceText: raw.trim(), visualReply: raw.trim(), action: 'NONE', targetView: null };
      }
    } catch (_) {}
  }

  // Final graceful factual fallback
  const po = context.platformOverview || {};
  return {
    voiceText: `Hello ${adminUser?.name || 'Admin'}. You have ${po.totalStudents || 0} students, ${po.unrepliedDoubtsCount || 0} unreplied doubts, and ₹${(context.revenueRecovery?.totalRecoveredRupees || 0).toLocaleString('en-IN')} recovered.`,
    visualReply: `Platform Live: **${po.totalStudents || 0} students** · **${po.totalBatches || 0} batches** · **${po.unrepliedDoubtsCount || 0} unreplied doubts** · Recovered: **₹${(context.revenueRecovery?.totalRecoveredRupees || 0).toLocaleString('en-IN')}**`,
    action: 'NONE',
    targetView: null,
  };
}
