import { Document, Model, model, models, Schema } from "mongoose";
import { IProductInput } from "@/types";

export interface IProduct extends Document<string>, IProductInput {
  _id: string;
  createdAt: Date;
  updatedAt: Date;
  // Idempotency tokens ("<orderId>:<releaseTime>") of recent stock restores, so a retried
  // restore can never add the same stock twice. Capped at the latest 1000. Not loaded by default.
  restockedOrders?: string[];
}

const productSchema = new Schema<IProduct>(
  {
    restockedOrders: { type: [String], select: false },
    name: {
      type: String,
      required: true,
    },
    slug: {
      type: String,
      required: true,
      unique: true,
    },
    category: {
      type: String,
      required: true,
    },
    images: [String],
    brand: {
      type: String,
      required: true,
    },
    description: {
      type: String,
      trim: true,
    },
    price: {
      type: Number,
      required: true,
      min: 0,
    },
    listPrice: {
      type: Number,
      required: true,
      min: 0,
    },
    countInStock: {
      type: Number,
      required: true,
      min: 0,
    },
    tags: { type: [String], default: ["new arrival"] },
    colors: { type: [String], default: ["White", "Red", "Black"] },
    sizes: { type: [String], default: ["S", "M", "L"] },
    avgRating: {
      type: Number,
      required: true,
      default: 0,
      min: 0,
      max: 5,
    },
    numReviews: {
      type: Number,
      required: true,
      default: 0,
      min: 0,
    },
    ratingDistribution: [
      {
        rating: {
          type: Number,
          required: true,
        },
        count: {
          type: Number,
          required: true,
        },
      },
    ],
    numSales: {
      type: Number,
      required: true,
      default: 0,
      min: 0,
    },
    isPublished: {
      type: Boolean,
      required: true,
      default: false,
    },
    reviews: [
      {
        type: Schema.Types.ObjectId,
        ref: "Review",
        default: [],
      },
    ],
  },
  {
    timestamps: true,
  }
);
productSchema.index({ isPublished: 1, category: 1 });
productSchema.index({ isPublished: 1, tags: 1 });
productSchema.index({ isPublished: 1, numSales: -1 });
productSchema.index({ isPublished: 1, createdAt: -1 });
productSchema.index({ name: "text", brand: "text", category: "text", description: "text" });

const Product =
  (models.Product as Model<IProduct>) ||
  model<IProduct>("Product", productSchema);

export default Product;
