import { IUserInput } from "@/types";
import { Document, Model, model, models, Schema } from "mongoose";
import { DEFAULT_ROLE, ROLES } from "@/lib/rbac";

export interface ISavedAddress {
  _id: string;
  fullName: string;
  street: string;
  city: string;
  province: string;
  postalCode: string;
  country: string;
  phone: string;
  isDefault: boolean;
}

export interface IUser extends Document<string>, IUserInput {
  _id: string;
  addresses?: ISavedAddress[];
  createdAt: Date;
  updatedAt: Date;
}

const savedAddressSchema = new Schema<ISavedAddress>({
  fullName: { type: String, required: true, trim: true },
  street: { type: String, required: true, trim: true },
  city: { type: String, required: true, trim: true },
  province: { type: String, required: true, trim: true },
  postalCode: { type: String, required: true, trim: true },
  country: { type: String, required: true, trim: true },
  phone: { type: String, required: true, trim: true },
  isDefault: { type: Boolean, default: false },
});

const userSchema = new Schema<IUser>(
  {
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
    },
    name: { type: String, required: true, trim: true },
    role: { type: String, enum: ROLES, required: true, default: DEFAULT_ROLE },
    isBlocked: { type: Boolean, default: false },
    // Never returned by default. Use .select("+password") where it is really needed.
    password: { type: String, select: false },
    image: { type: String },
    // Auth.js' MongoDB adapter stores a Date here, credentials users store a boolean.
    emailVerified: { type: Schema.Types.Mixed, default: false },
    address: {
      fullName: { type: String },
      street: { type: String },
      city: { type: String },
      province: { type: String },
      postalCode: { type: String },
      country: { type: String },
      phone: { type: String },
    },
    addresses: { type: [savedAddressSchema], default: [] },
    paymentMethod: { type: String },
  },
  {
    timestamps: true,
    toJSON: {
      transform(_doc, ret) {
        delete (ret as { password?: string }).password;
        return ret;
      },
    },
  }
);

const User = (models.User as Model<IUser>) || model<IUser>("User", userSchema);

export default User;
