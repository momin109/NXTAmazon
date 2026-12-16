import { Model, model, models, Schema } from "mongoose";

export interface IRateLimit {
  key: string;
  count: number;
  expiresAt: Date;
}

const rateLimitSchema = new Schema<IRateLimit>({
  key: { type: String, required: true, unique: true },
  count: { type: Number, required: true, default: 0 },
  expiresAt: { type: Date, required: true },
});
// MongoDB removes expired windows automatically (the TTL monitor runs about once a minute).
rateLimitSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

const RateLimit =
  (models.RateLimit as Model<IRateLimit>) ||
  model<IRateLimit>("RateLimit", rateLimitSchema);

export default RateLimit;
