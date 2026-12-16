import AdminAlert, { AlertType, IAdminAlert } from "@/lib/db/models/admin-alert.model";
import User from "@/lib/db/models/user.model";
import { connectToDatabase } from "@/lib/db";
import { sendAdminAlert } from "../../emails";
import { SERVER_URL, APP_NAME } from "@/lib/constants";

/**
 * Problems that need a human (money taken but no stock, stuck stock releases, payment mismatches).
 *  - One alert per dedupeKey: webhook replays and retries never spam.
 *  - Persisted first, then e-mailed to ADMIN_ALERT_EMAILS (comma separated), or to every active Admin
 *    when that is unset. If e-mail fails the alert stays un-notified and the maintenance job retries.
 *  - Managed with `npm run ops -- alerts` until the admin dashboard exists (Phase 2+).
 */
export async function raiseAlert(input: {
  type: AlertType;
  severity?: "critical" | "warning";
  orderId?: string;
  message: string;
  data?: Record<string, unknown>;
  dedupeKey?: string;
}): Promise<{ created: boolean; alertId: string }> {
  await connectToDatabase();
  const dedupeKey = input.dedupeKey ?? `${input.type}:${input.orderId ?? "global"}`;
  let doc: IAdminAlert | null = null;
  let created = false;
  try {
    const res = await AdminAlert.findOneAndUpdate(
      { dedupeKey },
      {
        $setOnInsert: {
          type: input.type,
          severity: input.severity ?? "critical",
          orderId: input.orderId,
          message: input.message,
          data: input.data,
          status: "open",
          notifyAttempts: 0,
        },
      },
      { upsert: true, new: true, includeResultMetadata: true }
    );
    doc = res.value as IAdminAlert;
    created = !res.lastErrorObject?.updatedExisting;
  } catch (e) {
    // two workers inserted the same key at once: the other one owns it
    if ((e as { code?: number }).code !== 11000) throw e;
    doc = await AdminAlert.findOne({ dedupeKey });
  }
  console.error(`[ALERT:${input.type}] ${input.message}`);
  if (doc && created) await notifyAlert(doc);
  return { created, alertId: String(doc?._id) };
}

async function recipients(): Promise<string[]> {
  const configured = (process.env.ADMIN_ALERT_EMAILS || "")
    .split(",")
    .map((e) => e.trim())
    .filter(Boolean);
  if (configured.length) return configured;
  const admins = await User.find({ role: "Admin", isBlocked: { $ne: true } }).select("email");
  return admins.map((a) => a.email);
}

/** E-mails one alert. Returns true when sent. Never throws (an alert must not break a payment flow). */
export async function notifyAlert(alert: IAdminAlert): Promise<boolean> {
  try {
    const to = await recipients();
    if (!to.length) throw new Error("no recipients (set ADMIN_ALERT_EMAILS or create an Admin user)");
    await sendAdminAlert({
      to,
      subject: `[${alert.severity.toUpperCase()}] ${APP_NAME}: ${alert.type}`,
      text: [
        alert.message,
        "",
        alert.orderId ? `Order: ${alert.orderId}` : "",
        `Alert id: ${alert._id}`,
        `Raised: ${new Date(alert.createdAt ?? Date.now()).toISOString()}`,
        "",
        "Review / resolve:",
        "  npm run ops -- alerts",
        alert.orderId ? `  npm run ops -- order show ${alert.orderId}` : "",
        `  npm run ops -- alerts resolve ${alert._id} --note "what you did"`,
        "",
        SERVER_URL,
      ].filter((l, i, a) => l !== "" || a[i - 1] !== "").join("\n"),
    });
    await AdminAlert.updateOne({ _id: alert._id }, { $set: { notifiedAt: new Date() }, $inc: { notifyAttempts: 1 } });
    return true;
  } catch (e) {
    console.error(`[alerts] could not e-mail alert ${alert._id}:`, (e as Error).message);
    await AdminAlert.updateOne({ _id: alert._id }, { $inc: { notifyAttempts: 1 } });
    return false;
  }
}

/** Retries e-mail for alerts that were never delivered (max 10 attempts each). */
export async function retryUnnotifiedAlerts(
  opts: { deadline?: number } = {}
): Promise<{ retried: number; sent: number }> {
  await connectToDatabase();
  const pending = await AdminAlert.find({
    status: "open",
    notifiedAt: null,
    notifyAttempts: { $lt: 10 },
  }).limit(50);
  let sent = 0;
  let retried = 0;
  for (const a of pending) {
    if (opts.deadline !== undefined && Date.now() > opts.deadline) break;
    // Claim the alert first: of several overlapping runs only ONE gets to send this e-mail.
    // The claim expires on its own, so a crash after claiming only delays the retry by a minute.
    const now = new Date();
    const claimed = await AdminAlert.findOneAndUpdate(
      {
        _id: a._id,
        status: "open",
        notifiedAt: null,
        $or: [{ notifyClaimedUntil: null }, { notifyClaimedUntil: { $lte: now } }],
      },
      { $set: { notifyClaimedUntil: new Date(now.getTime() + 60_000) } },
      { new: true }
    );
    if (!claimed) continue;
    retried++;
    if (await notifyAlert(claimed)) sent++;
  }
  return { retried, sent };
}

export async function resolveAlert(alertId: string, note: string, by = "ops") {
  await connectToDatabase();
  const r = await AdminAlert.updateOne(
    { _id: alertId, status: "open" },
    { $set: { status: "resolved", resolvedAt: new Date(), resolvedNote: note, resolvedBy: by } }
  );
  return r.modifiedCount === 1;
}
