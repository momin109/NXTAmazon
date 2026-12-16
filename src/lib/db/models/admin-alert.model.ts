import { Model, model, models, Schema } from "mongoose";

export const ALERT_TYPES = [
  "stock_issue", // paid order whose stock could not be (re)reserved
  "stock_release_stuck", // a stock release keeps failing to finish
  "payment_amount_mismatch", // provider reported an amount/currency different from the order
  "payment_on_cancelled_order", // money received for an order that was cancelled
  "payment_refunded", // Stripe charge was refunded
  "payment_disputed", // Stripe dispute/chargeback opened
] as const;
export type AlertType = (typeof ALERT_TYPES)[number];

export interface IAdminAlert {
  _id: string;
  type: AlertType;
  severity: "critical" | "warning";
  orderId?: string;
  message: string;
  data?: Record<string, unknown>;
  dedupeKey: string;
  status: "open" | "resolved";
  notifiedAt?: Date;
  notifyAttempts: number;
  notifyClaimedUntil?: Date; // short lease so two overlapping runs do not both send the same retry e-mail
  resolvedAt?: Date;
  resolvedBy?: string;
  resolvedNote?: string;
  createdAt: Date;
}

const adminAlertSchema = new Schema<IAdminAlert>(
  {
    type: { type: String, enum: ALERT_TYPES, required: true },
    severity: { type: String, enum: ["critical", "warning"], required: true },
    orderId: { type: String },
    message: { type: String, required: true },
    data: { type: Schema.Types.Mixed },
    // The same problem raised twice (retries, webhook replays) maps to ONE alert.
    dedupeKey: { type: String, required: true, unique: true },
    status: { type: String, enum: ["open", "resolved"], default: "open" },
    notifiedAt: { type: Date },
    notifyAttempts: { type: Number, default: 0 },
    notifyClaimedUntil: { type: Date },
    resolvedAt: { type: Date },
    resolvedBy: { type: String },
    resolvedNote: { type: String },
  },
  { timestamps: true }
);
adminAlertSchema.index({ status: 1, createdAt: -1 });

const AdminAlert =
  (models.AdminAlert as Model<IAdminAlert>) ||
  model<IAdminAlert>("AdminAlert", adminAlertSchema);

export default AdminAlert;
