import cron from "node-cron";
import { randomUUID } from "node:crypto";
import YouTubeAgentConfig from "../schema/YouTubeAgentConfig.model.js";
import YouTubeContent from "../schema/YouTubeContent.model.js";
import {
  getYouTubeConfig,
  logYouTubeActivity,
  publishYouTubeContent,
} from "./youtubeAgent.service.js";
import { getISTScheduledDate } from "../../instagram-agent/services/instagramScheduler.service.js";
import { getNextQueuedItem } from "../../../shared/services/queueManager.service.js";

let started = false;
let isProcessing = false;

function getISTDayKey(date = new Date()) {
  const ist = new Date(date.getTime() + (5 * 60 + 30) * 60 * 1000);
  return `${ist.getUTCFullYear()}-${String(ist.getUTCMonth() + 1).padStart(2, "0")}-${String(ist.getUTCDate()).padStart(2, "0")}`;
}

/**
 * Strict 1-per-day queue auto-publisher:
 * When running & current IST time >= dailyPostTime (e.g. 12:00), picks ONLY the lowest
 * queuePosition item (#1 on Day 1, #2 on Day 2, etc.) if today has not yet published.
 */
export async function processDailyYouTubeQueue() {
  if (isProcessing) return;
  isProcessing = true;
  let leaseToken = "";

  try {
    let config = await getYouTubeConfig();
    if (!config.running) return;
    if (!config.oauthTokens?.refreshToken && !config.oauthTokens?.accessToken) return;

    const scheduledTime = getISTScheduledDate(config.dailyPostTime || "12:00");
    if (Date.now() < scheduledTime.getTime()) return;

    const todayKey = getISTDayKey();
    if (config.dailyGenerationDay === todayKey) return;

    leaseToken = randomUUID();
    config = await YouTubeAgentConfig.findOneAndUpdate(
      {
        key: "default",
        running: true,
        dailyGenerationDay: { $ne: todayKey },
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

    const nextItem = await getNextQueuedItem(YouTubeContent);
    if (!nextItem) return;

    const pos = nextItem.queuePosition || 1;
    await publishYouTubeContent(nextItem);

    await YouTubeAgentConfig.updateOne(
      { key: "default" },
      { $set: { dailyGenerationDay: todayKey, lastError: "" } }
    );
    await logYouTubeActivity(
      "daily_queue_published",
      `Auto-published Queue #${pos} "${nextItem.title}" for today (${config.dailyPostTime || "12:00"} IST).`,
      { contentId: String(nextItem._id), queuePosition: pos }
    );
  } catch (err) {
    console.error("[YouTube Queue Scheduler Error]:", err.message);
  } finally {
    if (leaseToken) {
      await YouTubeAgentConfig.updateOne(
        { key: "default", dailyGenerationLeaseToken: leaseToken },
        { $set: { dailyGenerationLeaseToken: "", dailyGenerationLeaseUntil: null } }
      ).catch(() => {});
    }
    isProcessing = false;
  }
}

export function startYouTubeAgentScheduler() {
  if (started) return;
  started = true;

  setTimeout(() => {
    processDailyYouTubeQueue().catch((err) =>
      console.error("[YouTube Queue Startup Error]:", err.message)
    );
  }, 12000);

  cron.schedule("* * * * *", () => {
    processDailyYouTubeQueue().catch((err) =>
      console.error("[YouTube Queue Cron Error]:", err.message)
    );
  });
}
