/**
 * Operator console for alerts and orders (until the admin dashboard exists).
 *
 *   npm run ops -- alerts [--all]                      list open alerts (--all includes resolved)
 *   npm run ops -- alerts resolve <alertId> --note ".."
 *   npm run ops -- order show <orderId>
 *   npm run ops -- order confirm-cod <orderId>         keep a Cash-on-Delivery order (stops auto-cancel)
 *   npm run ops -- order cancel <orderId> --reason ".." [--allow-paid]
 *   npm run ops -- order resolve-stock-issue <orderId> --note ".." [--cancel]
 *   npm run ops -- jobs run                            run the maintenance job once
 *
 * Needs MONGODB_URI (read from .env.local). Refunds are done in Stripe / PayPal; this tool records them.
 */
import { cwd } from "process";
import { loadEnvConfig } from "@next/env";
import { connectToDatabase } from "../src/lib/db";
import AdminAlert from "../src/lib/db/models/admin-alert.model";
import Order from "../src/lib/db/models/order.model";
import { resolveAlert } from "../src/lib/alerts";
import { cancelOrder, confirmCodOrder } from "../src/lib/order-lifecycle";
import { runMaintenance } from "../src/lib/maintenance";
import { isObjectId } from "../src/lib/utils";

loadEnvConfig(cwd());

const [, , ...argv] = process.argv;
const flags = new Map<string, string | true>();
const pos: string[] = [];
for (let i = 0; i < argv.length; i++) {
  if (argv[i].startsWith("--")) {
    const next = argv[i + 1];
    if (next && !next.startsWith("--")) flags.set(argv[i].slice(2), (i++, next));
    else flags.set(argv[i].slice(2), true);
  } else pos.push(argv[i]);
}
const flag = (n: string) => (typeof flags.get(n) === "string" ? (flags.get(n) as string) : undefined);
const die = (m: string): never => {
  console.error(m);
  process.exit(1);
};
const needId = (id?: string) => (isObjectId(id) ? id : die("A valid 24-character id is required"));

async function main() {
  await connectToDatabase(process.env.MONGODB_URI);
  const [cmd, sub, id] = pos;

  if (cmd === "alerts" && (!sub || sub === "list")) {
    const filter = flags.has("all") ? {} : { status: "open" };
    const alerts = await AdminAlert.find(filter).sort({ createdAt: -1 }).limit(100);
    if (!alerts.length) return console.log("No alerts.");
    for (const a of alerts) {
      console.log(`[${a.status.toUpperCase()}] ${a.severity} ${a.type}  id=${a._id}  order=${a.orderId ?? "-"}  ${new Date(a.createdAt).toISOString()}  e-mailed=${a.notifiedAt ? "yes" : "NO"}`);
      console.log(`    ${a.message}`);
      if (a.resolvedNote) console.log(`    resolved: ${a.resolvedNote}`);
    }
  } else if (cmd === "alerts" && sub === "resolve") {
    const note = flag("note") ?? die('--note "what you did" is required');
    console.log((await resolveAlert(needId(id), note)) ? "Alert resolved." : "Nothing changed (not found or already resolved).");
  } else if (cmd === "order" && sub === "show") {
    const o = await Order.findById(needId(id)).select("-items.image");
    if (!o) return console.log("Order not found.");
    console.log({
      id: String(o._id), createdAt: o.createdAt, paymentMethod: o.paymentMethod, totalPrice: o.totalPrice,
      isPaid: o.isPaid, paidAt: o.paidAt, pricePaid: o.paymentResult?.pricePaid, isDelivered: o.isDelivered,
      isCancelled: o.isCancelled, cancelReason: o.cancelReason, cancelledBy: o.cancelledBy, codConfirmedAt: o.codConfirmedAt,
      stockReserved: o.stockReserved, stockReleasePending: o.stockReleasePending, stockIssue: o.stockIssue,
      items: o.items.map((i) => `${i.quantity} x ${i.name} (${i.product})`),
    });
  } else if (cmd === "order" && sub === "confirm-cod") {
    console.log((await confirmCodOrder(needId(id))) ? "COD order confirmed; it will not be auto-cancelled." : "Nothing changed (not a COD order, already confirmed, delivered or cancelled).");
  } else if (cmd === "order" && sub === "cancel") {
    const reason = flag("reason") ?? die('--reason "why" is required');
    const r = await cancelOrder(needId(id), { by: "ops", reason, allowPaid: flags.has("allow-paid") });
    console.log(r.ok ? `Cancelled. Stock released: ${r.stockReleased}.${flags.has("allow-paid") ? " REMEMBER to refund the customer in Stripe/PayPal." : ""}` : `Not cancelled: ${r.reason}${/has been paid/.test(r.reason) ? " (staff: add --allow-paid, then refund the customer in Stripe/PayPal)" : ""}`);
  } else if (cmd === "order" && sub === "resolve-stock-issue") {
    const note = flag("note") ?? die('--note "what you did (refund, backorder...)" is required');
    const oid = needId(id);
    if (flags.has("cancel")) {
      const r = await cancelOrder(oid, { by: "ops", reason: `Stock issue: ${note}`, allowPaid: true });
      console.log(r.ok ? "Order cancelled. REMEMBER to refund the customer in Stripe/PayPal." : `Not cancelled: ${r.reason}`);
      if (!r.ok) return;
    }
    const cleared = await Order.updateOne({ _id: oid, stockIssue: true }, { $set: { stockIssue: false } });
    const res = await AdminAlert.updateMany(
      { orderId: oid, type: "stock_issue", status: "open" },
      { $set: { status: "resolved", resolvedAt: new Date(), resolvedBy: "ops", resolvedNote: note } }
    );
    console.log(`stockIssue cleared: ${cleared.modifiedCount === 1}; alerts resolved: ${res.modifiedCount}.`);
  } else if (cmd === "jobs" && sub === "run") {
    console.log(JSON.stringify(await runMaintenance(), null, 2));
  } else {
    console.log("Usage: see the header of scripts/ops.ts");
    process.exitCode = 1;
  }
}
main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => process.exit());
