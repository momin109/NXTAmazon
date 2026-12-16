import { IOrderInput } from "@/types";
import { Document, Model, model, models, Schema } from "mongoose";

export interface IOrder extends Document<string>, IOrderInput {
  _id: string;
  createdAt: Date;
  updatedAt: Date;
  // Inventory bookkeeping (see src/lib/inventory.ts)
  stockReserved: boolean; // stock for this order is currently deducted from products
  stockReleasedAt?: Date; // when an unpaid order's reservation was given back
  stockIssue: boolean; // paid, but stock could not be re-reserved: needs manual attention
  stockReleasePending: boolean; // a stock release started but has not finished (recovered by the maintenance job)
  stockReleaseAttempts: number; // failed attempts to finish a release
  // Cancellation + Cash on Delivery policy (see docs/OPERATIONS.md)
  isCancelled: boolean;
  cancelledAt?: Date;
  cancelReason?: string;
  cancelledBy?: string; // user id, or "system" / "ops"
  codConfirmedAt?: Date; // staff confirmed a COD order: it is no longer auto-cancelled
  // Stripe PaymentIntent & refund/sales tracking (Phase 1A)
  stripePaymentIntentId?: string;
  isRefunded: boolean;
  refundedAt?: Date;
  refundAmount?: number;
  salesCounted: boolean;
}

const orderSchema = new Schema<IOrder>(
  {
    user: {
      type: Schema.Types.ObjectId as unknown as typeof String,
      ref: "User",
      required: true,
    },
    items: [
      {
        product: {
          type: Schema.Types.ObjectId,
          ref: "Product",
          required: true,
        },
        clientId: { type: String, required: true },
        name: { type: String, required: true },
        slug: { type: String, required: true },
        image: { type: String, required: true },
        category: { type: String, required: true },
        price: { type: Number, required: true },
        countInStock: { type: Number, required: true },
        quantity: { type: Number, required: true },
        size: { type: String },
        color: { type: String },
      },
    ],
    shippingAddress: {
      fullName: { type: String, required: true },
      street: { type: String, required: true },
      city: { type: String, required: true },
      postalCode: { type: String, required: true },
      country: { type: String, required: true },
      province: { type: String, required: true },
      phone: { type: String, required: true },
    },
    expectedDeliveryDate: { type: Date, required: true },
    paymentMethod: { type: String, required: true },
    paymentResult: {
      id: String,
      status: String,
      email_address: String,
      pricePaid: String,
    },
    itemsPrice: { type: Number, required: true },
    shippingPrice: { type: Number, required: true },
    taxPrice: { type: Number, required: true },
    totalPrice: { type: Number, required: true },
    isPaid: { type: Boolean, required: true, default: false },
    paidAt: { type: Date },
    isDelivered: { type: Boolean, required: true, default: false },
    deliveredAt: { type: Date },
    stockReserved: { type: Boolean, required: true, default: false },
    stockReleasedAt: { type: Date },
    stockIssue: { type: Boolean, required: true, default: false },
    stockReleasePending: { type: Boolean, required: true, default: false },
    stockReleaseAttempts: { type: Number, required: true, default: 0 },
    isCancelled: { type: Boolean, required: true, default: false },
    cancelledAt: { type: Date },
    cancelReason: { type: String },
    cancelledBy: { type: String },
    codConfirmedAt: { type: Date },
    stripePaymentIntentId: { type: String },
    isRefunded: { type: Boolean, required: true, default: false },
    refundedAt: { type: Date },
    refundAmount: { type: Number, min: 0 },
    salesCounted: { type: Boolean, required: true, default: false },
    createdAt: { type: Date, default: Date.now },
  },
  {
    timestamps: true,
  }
);
// Used by the reservation-expiry job.
orderSchema.index({ stockReserved: 1, isPaid: 1, paymentMethod: 1, createdAt: 1 });
orderSchema.index({ stockReleasePending: 1, stockReleasedAt: 1 });
orderSchema.index({ paymentMethod: 1, isCancelled: 1, isDelivered: 1, createdAt: 1 });
orderSchema.index({ user: 1, createdAt: -1 });
orderSchema.index({ isPaid: 1, createdAt: -1 });
orderSchema.index({ stripePaymentIntentId: 1 }, { sparse: true });

const Order =
  (models.Order as Model<IOrder>) || model<IOrder>("Order", orderSchema);

export default Order;
