import cron from "node-cron";
import { randomUUID } from "node:crypto";
import InstagramContent from "../schema/InstagramContent.model.js";
import InstagramAgentConfig from "../schema/InstagramAgentConfig.model.js";
import {
  generateContentDraft,
  getInstagramConfig,
  logInstagramActivity,
  publishDueContent,
  publishContent,
} from "./instagramAgent.service.js";
import { analyzeAudiencePreferences } from "./growthOptimizer.js";
import { createAndRenderInstagramProReel } from "../../../shared/services/dualViralSync.service.js";

let scheduled = false;
let isCreatingDrafts = false;
const DAILY_GENERATION_RETRY_DELAY_MS = 30 * 60 * 1000;

// IST offset is UTC+5:30 (+330 minutes = 19,800,000 ms)
export const IST_OFFSET_MS = (5 * 60 + 30) * 60 * 1000;

export function getISTDate(date = new Date()) {
  return new Date(date.getTime() + IST_OFFSET_MS);
}

function getISTDayKey(date = new Date()) {
  const istDate = getISTDate(date);
  return `${istDate.getUTCFullYear()}-${String(istDate.getUTCMonth() + 1).padStart(2, '0')}-${String(istDate.getUTCDate()).padStart(2, '0')}`;
}

// Returns start and end of current IST day represented in UTC Date objects (for Mongo query)
export function getISTDayBounds(date = new Date()) {
  const istDate = new Date(date.getTime() + IST_OFFSET_MS);
  const year = istDate.getUTCFullYear();
  const month = istDate.getUTCMonth();
  const day = istDate.getUTCDate();

  const startOfDayIST = new Date(Date.UTC(year, month, day, 0, 0, 0, 0) - IST_OFFSET_MS);
  const endOfDayIST = new Date(Date.UTC(year, month, day, 23, 59, 59, 999) - IST_OFFSET_MS);

  return { startOfDayIST, endOfDayIST };
}

// Returns today's scheduled Date in UTC Date given "HH:mm" in IST
export function getISTScheduledDate(timeStr = "12:00", date = new Date()) {
  const [postHour, postMinute] = (timeStr || "12:00").split(":").map((n) => parseInt(n, 10) || 0);
  const istDate = new Date(date.getTime() + IST_OFFSET_MS);
  const year = istDate.getUTCFullYear();
  const month = istDate.getUTCMonth();
  const day = istDate.getUTCDate();

  return new Date(Date.UTC(year, month, day, postHour, postMinute, 0, 0) - IST_OFFSET_MS);
}

export async function createDailyDrafts() {
  if (isCreatingDrafts) return;
  isCreatingDrafts = true;
  let generationLeaseToken = "";
  let activeConfig = null;

  try {
    let config = await getInstagramConfig();
    activeConfig = config;
    if (!config.running) return;

    // A Mongo lease coordinates multiple deployed Node instances. A process-local
    // boolean alone cannot prevent two instances from scraping/rendering the same day.
    generationLeaseToken = randomUUID();
    config = await InstagramAgentConfig.findOneAndUpdate(
      {
        key: "default",
        $or: [
          { dailyGenerationLeaseUntil: null },
          { dailyGenerationLeaseUntil: { $lte: new Date() } },
        ],
      },
      {
        $set: {
          dailyGenerationLeaseToken: generationLeaseToken,
          dailyGenerationLeaseUntil: new Date(Date.now() + 12 * 60 * 1000),
        },
      },
      { new: true }
    );
    if (!config) {
      generationLeaseToken = "";
      return;
    }
    activeConfig = config;

    const todayKey = getISTDayKey();
    if (config.dailyGenerationDay === todayKey) {
      if (config.dailyGenerationRetryAt && config.dailyGenerationRetryAt.getTime() > Date.now()) return;
    }

    const { startOfDayIST, endOfDayIST } = getISTDayBounds();

    // 1. Purge / cancel any genuinely stale past pending drafts (keep future-scheduled weekly clips untouched!)
    await InstagramContent.updateMany(
      {
        createdBy: "agent",
        status: { $in: ["ready", "scheduled"] },
        $or: [
          { scheduledFor: null, createdAt: { $lt: startOfDayIST } },
          { scheduledFor: { $lt: startOfDayIST } },
        ],
      },
      { $set: { status: "failed", error: "Stale draft from previous day cancelled." } }
    ).catch(() => {});

    // 2. Check already published OR already scheduled/ready items for today IST (including Weekly Clips!)
    const publishedToday = await InstagramContent.countDocuments({
      status: "published",
      publishedAt: { $gte: startOfDayIST, $lte: endOfDayIST },
    });

    const isProViralPersona = config.agentPersona === "ai_viral_pro" || config.proViralMode !== false;
    const postsPerDay = config.postsPerDay || 1;
    const missing = Math.max(0, postsPerDay - publishedToday);
    if (missing <= 0) return;

    // Calculate schedule time in IST for today
    const scheduledTime = getISTScheduledDate(config.dailyPostTime || "12:00");
    const now = Date.now();
    const isOverdue = now >= scheduledTime.getTime();

    // 3. Check for any valid drafts scheduled for OR created TODAY (preserving 7-day clipped batch!)
    const todaysDrafts = await InstagramContent.find({
      status: { $in: ["ready", "scheduled"] },
      assetUrl: { $ne: "" },
      $or: [
        { scheduledFor: { $gte: startOfDayIST, $lte: endOfDayIST } },
        { createdBy: "agent", scheduledFor: null, createdAt: { $gte: startOfDayIST } },
      ],
    }).sort({ scheduledFor: 1 });

    // If overdue and today's drafts exist, publish them immediately
    if (isOverdue && todaysDrafts.length > 0) {
      for (const draft of todaysDrafts) {
        try {
          console.log(`[Daily Scheduler] Publishing today's overdue draft ${draft._id} (${draft.topic})...`);
          await publishContent(draft);
        } catch (err) {
          console.error(`[Daily Scheduler] Failed to publish overdue draft ${draft._id}:`, err.message);
        }
      }

      const recheckPublished = await InstagramContent.countDocuments({
        createdBy: "agent",
        status: "published",
        publishedAt: { $gte: startOfDayIST, $lte: endOfDayIST },
      });
      if (recheckPublished >= postsPerDay) return;
    }

    const remainingToCreate = Math.max(0, postsPerDay - publishedToday - todaysDrafts.length);
    if (remainingToCreate <= 0) return;

    // Persist a cooldown before network searches and FFmpeg work. Failed upstream calls
    // can retry later, but cannot launch a new render on every two-minute scheduler tick.
    config.dailyGenerationAttempts = config.dailyGenerationDay === todayKey
      ? (config.dailyGenerationAttempts || 0) + 1
      : 1;
    config.dailyGenerationDay = todayKey;
    config.dailyGenerationRetryAt = new Date(Date.now() + DAILY_GENERATION_RETRY_DELAY_MS);
    await config.save();

    const types = config.contentMode === "both" ? ["post", "reel"] : [config.contentMode || "post"];

    for (let index = 0; index < remainingToCreate; index += 1) {
      if (isProViralPersona || config.proViralMode) {
        const res = await createAndRenderInstagramProReel({
          publishNow: isOverdue,
          createdBy: "agent",
          scheduledFor: isOverdue ? new Date() : scheduledTime,
        });
        if (res?.content) continue;
      }
      const draft = await generateContentDraft({ type: types[index % types.length] });
      if (draft) {
        draft.scheduledFor = isOverdue ? new Date() : scheduledTime;
        draft.status = isOverdue ? "ready" : "scheduled";
        await draft.save();

        if (isOverdue) {
          try {
            await publishContent(draft);
          } catch (pubErr) {
            console.error(`[Daily Scheduler] Immediate publishing error:`, pubErr.message);
          }
        }
      }
    }

    if (!isOverdue) {
      await logInstagramActivity(
        "daily_drafts_created",
        `Created ${remainingToCreate} unique daily draft(s), scheduled for ${config.dailyPostTime || "12:00"} IST.`
      );
    }
    config.dailyGenerationRetryAt = null;
    config.lastError = "";
    await config.save();
  } catch (err) {
    const errMsg = err?.message || err?.error?.message || (typeof err === "string" ? err : JSON.stringify(err));
    console.error("[Daily Drafts Scheduler Error]:", errMsg);
    if (activeConfig) {
      activeConfig.lastError = String(errMsg || "Daily reel generation failed.").slice(0, 1000);
      await activeConfig.save().catch(() => {});
    }
  } finally {
    if (generationLeaseToken) {
      await InstagramAgentConfig.updateOne(
        { key: "default", dailyGenerationLeaseToken: generationLeaseToken },
        { $set: { dailyGenerationLeaseToken: "", dailyGenerationLeaseUntil: null } }
      ).catch(() => {});
    }
    isCreatingDrafts = false;
  }
}

// Schedules are server-side only. Stopping the agent makes jobs no-ops.
export function startInstagramAgentScheduler() {
  if (scheduled) return;
  scheduled = true;

  const tz = process.env.INSTAGRAM_TIMEZONE || "Asia/Kolkata";

  // Startup check delayed by 15s so server boots up and accepts incoming requests immediately
  setTimeout(() => {
    createDailyDrafts().catch((err) => console.error("[Startup Draft Check Error]:", err.message));
    publishDueContent().catch((err) => console.error("[Startup Publish Error]:", err.message));
  }, 15000);

  // Check queued posts every minute so a fixed daily schedule is not delayed by
  // the old two-minute polling interval. Publishing itself is DB-claimed atomically.
  cron.schedule("*/2 * * * *", () => {
    createDailyDrafts().catch((err) => console.error("[2-Min Draft Scheduler Error]:", err.message));
  });

  cron.schedule("* * * * *", () => {
    publishDueContent().catch((err) => console.error("[Minute Publish Scheduler Error]:", err.message));
  });

  // 2. Daily morning content generation at 06:00 AM IST
  cron.schedule("0 6 * * *", () => createDailyDrafts().catch((err) => console.error("[Morning Draft Scheduler Error]:", err.message)), { timezone: tz });

  // 3. Nightly audience analytics & growth optimization at 23:00 IST
  cron.schedule("0 23 * * *", () => analyzeAudiencePreferences().catch((err) => console.error("[Audience Analytics Error]:", err.message)), { timezone: tz });
}
