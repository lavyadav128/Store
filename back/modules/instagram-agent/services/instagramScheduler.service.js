import cron from "node-cron";
import { randomUUID } from "node:crypto";
import InstagramAgentConfig from "../schema/InstagramAgentConfig.model.js";
import InstagramContent from "../schema/InstagramContent.model.js";
import {
  accountConfigured,
  getInstagramConfig,
  logInstagramActivity,
  publishContent,
  refreshAndSaveMetaToken,
} from "./instagramAgent.service.js";
import { getNextQueuedItem } from "../../../shared/services/queueManager.service.js";

export const IST_OFFSET_MS = (5 * 60 + 30) * 60 * 1000;

export function getISTDate(date = new Date()) {
  return new Date(date.getTime() + IST_OFFSET_MS);
}

function getISTDayKey(date = new Date()) {
  const istDate = getISTDate(date);
  return `${istDate.getUTCFullYear()}-${String(istDate.getUTCMonth() + 1).padStart(2, "0")}-${String(istDate.getUTCDate()).padStart(2, "0")}`;
}

export function getISTDayBounds(date = new Date()) {
  const ist = getISTDate(date);
  const year = ist.getUTCFullYear();
  const month = ist.getUTCMonth();
  const day = ist.getUTCDate();
  const startOfDayIST = new Date(Date.UTC(year, month, day, 0, 0, 0, 0) - IST_OFFSET_MS);
  const endOfDayIST = new Date(Date.UTC(year, month, day, 23, 59, 59, 999) - IST_OFFSET_MS);
  return { startOfDayIST, endOfDayIST };
}

export function getISTScheduledDate(timeStr = "12:00", referenceDate = new Date()) {
  const [postHour, postMin] = String(timeStr || "12:00")
    .split(":")
    .map((n) => parseInt(n, 10) || 0);
  const ist = getISTDate(referenceDate);
  const year = ist.getUTCFullYear();
  const month = ist.getUTCMonth();
  const day = ist.getUTCDate();
  return new Date(Date.UTC(year, month, day, postHour, postMin, 0, 0) - IST_OFFSET_MS);
}

let scheduled = false;
let isProcessing = false;

/**
 * Strict 1-per-day queue auto-publisher for Instagram:
 * Runs once per IST day at or after config.dailyPostTime, picking ONLY the lowest
 * queuePosition item (#1 on Day 1, #2 on Day 2, etc.).
 */
export async function processDailyInstagramQueue() {
  if (isProcessing) return;
  isProcessing = true;
  let leaseToken = "";

  try {
    let config = await getInstagramConfig();
    if (!config.running) return;
    if (!accountConfigured() || !process.env.INSTAGRAM_ACCOUNT_ID) return;

    const scheduledTime = getISTScheduledDate(config.dailyPostTime || "12:00");
    if (Date.now() < scheduledTime.getTime()) return;

    const todayKey = getISTDayKey();
    if (config.dailyGenerationDay === todayKey) return;

    leaseToken = randomUUID();
    config = await InstagramAgentConfig.findOneAndUpdate(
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

    const nextItem = await getNextQueuedItem(InstagramContent);
    if (!nextItem) return;

    const pos = nextItem.queuePosition || 1;
    await publishContent(nextItem);

    await InstagramAgentConfig.updateOne(
      { key: "default" },
      { $set: { dailyGenerationDay: todayKey, lastError: "" } }
    );
    await logInstagramActivity(
      "daily_queue_published",
      `Auto-published Queue #${pos} "${nextItem.topic}" to Instagram for today (${config.dailyPostTime || "12:00"} IST).`,
      { contentId: String(nextItem._id), queuePosition: pos }
    );
  } catch (err) {
    console.error("[Instagram Queue Scheduler Error]:", err.message);
  } finally {
    if (leaseToken) {
      await InstagramAgentConfig.updateOne(
        { key: "default", dailyGenerationLeaseToken: leaseToken },
        { $set: { dailyGenerationLeaseToken: "", dailyGenerationLeaseUntil: null } }
      ).catch(() => {});
    }
    isProcessing = false;
  }
}

export async function checkAndAutoRefreshInstagramToken() {
  try {
    if (!accountConfigured()) return;
    const config = await getInstagramConfig();
    if (!config.metaTokenExpiresAt) return;
    const msRemaining = new Date(config.metaTokenExpiresAt).getTime() - Date.now();
    const tenDaysMs = 10 * 24 * 60 * 60 * 1000;
    if (msRemaining <= tenDaysMs) {
      await refreshAndSaveMetaToken();
    }
  } catch (err) {
    console.warn("[Instagram Auto Token Refresh notice]:", err.message);
  }
}

export function startInstagramAgentScheduler() {
  if (scheduled) return;
  scheduled = true;

  setTimeout(() => {
    checkAndAutoRefreshInstagramToken().catch(() => {});
    processDailyInstagramQueue().catch((err) =>
      console.error("[Instagram Queue Startup Error]:", err.message)
    );
  }, 15000);

  cron.schedule("* * * * *", () => {
    processDailyInstagramQueue().catch((err) =>
      console.error("[Instagram Queue Cron Error]:", err.message)
    );
  });

  // Check every 12 hours whether the Meta token is nearing expiry and extend automatically
  cron.schedule("0 */12 * * *", () => {
    checkAndAutoRefreshInstagramToken().catch(() => {});
  });
}
