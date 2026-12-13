import cron from "node-cron";
import { randomUUID } from "node:crypto";
import YouTubeAgentConfig from "../schema/YouTubeAgentConfig.model.js";
import YouTubeContent from "../schema/YouTubeContent.model.js";
import {
  generateClaudeYouTubeDraft,
  getYouTubeConfig,
  logYouTubeActivity,
  publishDueYouTubeContent,
  renderShortVideoFromDraft,
  runClaudeAudienceAndReachAudit,
} from "./youtubeAgent.service.js";
import { getISTDayBounds, getISTScheduledDate } from "../../instagram-agent/services/instagramScheduler.service.js";
import { runDualViralSyncCycle } from "../../../shared/services/dualViralSync.service.js";

let started = false;
let isRunningCycle = false;
let isRunningDualSync = false;

function getISTDayKey(date = new Date()) {
  const ist = new Date(date.getTime() + (5 * 60 + 30) * 60 * 1000);
  return `${ist.getUTCFullYear()}-${String(ist.getUTCMonth() + 1).padStart(2, "0")}-${String(ist.getUTCDate()).padStart(2, "0")}`;
}

export async function createDailyYouTubeDrafts() {
  if (isRunningCycle) return;
  isRunningCycle = true;
  let leaseToken = "";

  try {
    let config = await getYouTubeConfig();
    if (!config.running) return;

    leaseToken = randomUUID();
    config = await YouTubeAgentConfig.findOneAndUpdate(
      {
        key: "default",
        $or: [
          { dailyGenerationLeaseUntil: null },
          { dailyGenerationLeaseUntil: { $lte: new Date() } },
        ],
      },
      {
        $set: {
          dailyGenerationLeaseToken: leaseToken,
          dailyGenerationLeaseUntil: new Date(Date.now() + 10 * 60 * 1000),
        },
      },
      { new: true }
    );
    if (!config) {
      leaseToken = "";
      return;
    }

    const todayKey = getISTDayKey();
    if (config.dailyGenerationDay === todayKey) return;

    const { startOfDayIST, endOfDayIST } = getISTDayBounds();
    const existingToday = await YouTubeContent.countDocuments({
      $or: [
        { createdBy: "claude_agent", createdAt: { $gte: startOfDayIST } },
        { status: { $in: ["ready", "scheduled"] }, scheduledFor: { $gte: startOfDayIST, $lte: endOfDayIST } },
        { status: "published", publishedAt: { $gte: startOfDayIST, $lte: endOfDayIST } },
      ],
    });

    const targetCount = Math.min(Math.max(Number(config.postsPerDay) || 1, 1), 3);
    const missing = Math.max(0, targetCount - existingToday);
    if (missing === 0) {
      config.dailyGenerationDay = todayKey;
      await config.save();
      return;
    }

    const scheduledTime = getISTScheduledDate(config.dailyPostTime || "18:00");
    const isOverdue = Date.now() >= scheduledTime.getTime();
    const formats =
      config.contentFormat === "both"
        ? ["short", "long"]
        : [config.contentFormat === "long" ? "long" : "short"];

    for (let i = 0; i < missing; i += 1) {
      const fmt = formats[i % formats.length];
      const draft = await generateClaudeYouTubeDraft({
        niche: config.niche,
        format: fmt,
        scheduledFor: isOverdue ? new Date() : scheduledTime,
        createdBy: "claude_agent",
      });

      if (fmt === "short") {
        try {
          await renderShortVideoFromDraft(draft._id, {});
        } catch (err) {
          await logYouTubeActivity("auto_render_notice", `Script created; Short render skipped: ${err.message}`);
        }
      }
    }

    config.dailyGenerationDay = todayKey;
    config.lastError = "";
    await config.save();
  } catch (err) {
    console.error("[YouTube Scheduler Error]:", err.message);
  } finally {
    if (leaseToken) {
      await YouTubeAgentConfig.updateOne(
        { key: "default", dailyGenerationLeaseToken: leaseToken },
        { $set: { dailyGenerationLeaseToken: "", dailyGenerationLeaseUntil: null } }
      ).catch(() => {});
    }
    isRunningCycle = false;
  }
}

export async function checkAndRunDailyDualViralSync() {
  if (isRunningDualSync) return;
  isRunningDualSync = true;
  let leaseToken = "";

  try {
    let config = await getYouTubeConfig();
    if (!config.dualSyncEnabled) return;

    const scheduledTime = getISTScheduledDate(config.dualSyncPostTime || "12:00");
    if (Date.now() < scheduledTime.getTime()) return;

    const todayKey = getISTDayKey();
    if (config.dualSyncDay === todayKey) return;

    // Respect pre-scheduled Weekly Clips already queued/published for today IST
    const { startOfDayIST, endOfDayIST } = getISTDayBounds();
    const existingForToday = await YouTubeContent.countDocuments({
      $or: [
        { status: { $in: ["ready", "scheduled"] }, scheduledFor: { $gte: startOfDayIST, $lte: endOfDayIST }, assetUrl: { $ne: "" } },
        { status: "published", publishedAt: { $gte: startOfDayIST, $lte: endOfDayIST } },
      ],
    });
    if (existingForToday > 0) {
      await YouTubeAgentConfig.updateOne({ key: "default" }, { $set: { dualSyncDay: todayKey } });
      return;
    }

    leaseToken = randomUUID();
    config = await YouTubeAgentConfig.findOneAndUpdate(
      {
        key: "default",
        dualSyncEnabled: true,
        dualSyncDay: { $ne: todayKey },
        $or: [
          { dualSyncLeaseUntil: null },
          { dualSyncLeaseUntil: { $lte: new Date() } },
        ],
      },
      {
        $set: {
          dualSyncLeaseToken: leaseToken,
          dualSyncLeaseUntil: new Date(Date.now() + 15 * 60 * 1000),
        },
      },
      { new: true }
    );
    if (!config) {
      leaseToken = "";
      return;
    }

    await runDualViralSyncCycle({ publishNow: true, createdBy: "claude_agent" });
    await YouTubeAgentConfig.updateOne(
      { key: "default" },
      { $set: { dualSyncDay: todayKey, lastError: "" } }
    );
  } catch (err) {
    console.error("[Dual Viral Sync Scheduler Error]:", err.message);
  } finally {
    if (leaseToken) {
      await YouTubeAgentConfig.updateOne(
        { key: "default", dualSyncLeaseToken: leaseToken },
        { $set: { dualSyncLeaseToken: "", dualSyncLeaseUntil: null } }
      ).catch(() => {});
    }
    isRunningDualSync = false;
  }
}

export function startYouTubeAgentScheduler() {
  if (started) return;
  started = true;
  const tz = process.env.INSTAGRAM_TIMEZONE || "Asia/Kolkata";

  cron.schedule("*/2 * * * *", () => {
    createDailyYouTubeDrafts().catch((err) =>
      console.error("[YouTube Draft Scheduler Error]:", err.message)
    );
    checkAndRunDailyDualViralSync().catch((err) =>
      console.error("[Dual Viral Sync Cron Error]:", err.message)
    );
  });

  cron.schedule("* * * * *", () => {
    publishDueYouTubeContent().catch((err) =>
      console.error("[YouTube Publish Scheduler Error]:", err.message)
    );
  });

  cron.schedule(
    "25 */6 * * *",
    async () => {
      const cfg = await getYouTubeConfig().catch(() => null);
      if (cfg?.running && cfg?.autoOptimizeFromAnalytics) {
        await runClaudeAudienceAndReachAudit().catch(() => {});
      }
    },
    { timezone: tz }
  );
}
