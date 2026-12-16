"use server";
// import { signIn } from '@/auth'
import { IUserSignIn, IUserSignUp } from "@/types";
import { signIn, signOut } from "../../../auth";
import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { isRedirectError } from "next/dist/client/components/redirect-error";
import {
  ChangePasswordSchema,
  UserProfileUpdateSchema,
  UserSignUpSchema,
} from "../validator";
import { connectToDatabase } from "../db";
import User from "../db/models/user.model";
import bcrypt from "bcryptjs";
import { formatError } from "../utils";
import { BCRYPT_ROUNDS } from "../constants";
import { enforceRateLimit, RATE_LIMITS } from "../rate-limit";
import { clientIpFromHeaders } from "../client-ip";
import { requireUser } from "../auth/guards";
import { normalizeRole, type Role } from "../rbac";

export async function signInWithCredentials(
  user: IUserSignIn
): Promise<{ success: boolean; message?: string }> {
  try {
    await signIn("credentials", { ...user, redirect: false });
    return { success: true };
  } catch (error) {
    if (isRedirectError(error)) throw error;
    // Error text from server actions is hidden in production, so return it as data.
    if ((error as { code?: string }).code === "rate_limited") {
      return {
        success: false,
        message: "Too many sign-in attempts. Please wait a few minutes and try again.",
      };
    }
    return { success: false, message: "Invalid email or password" };
  }
}
export const SignOut = async () => {
  const redirectTo = await signOut({ redirect: false });
  redirect(redirectTo.redirect);
};
export const SignInWithGoogle = async () => {
  await signIn("google");
};

// CREATE
export async function registerUser(userSignUp: IUserSignUp) {
  try {
    const user = await UserSignUpSchema.parseAsync({
      name: userSignUp.name,
      email: userSignUp.email,
      password: userSignUp.password,
      confirmPassword: userSignUp.confirmPassword,
    });

    // Limits sign-up spam / e-mail enumeration from one place.
    await enforceRateLimit(
      RATE_LIMITS.register(clientIpFromHeaders(await headers()))
    );

    await connectToDatabase();
    await User.create({
      name: user.name,
      email: user.email.trim().toLowerCase(),
      // Role is never taken from the client: self-registered users are always "User".
      role: "User",
      password: await bcrypt.hash(user.password, BCRYPT_ROUNDS),
    });
    return { success: true, message: "User created successfully" };
  } catch (error) {
    return { success: false, error: formatError(error) };
  }
}

export type MyProfile = {
  id: string;
  name: string;
  email: string;
  role: Role;
  hasPassword: boolean;
  createdAt: string;
};

/** Returns the signed-in user's profile without ever exposing password hashes. */
export async function getMyProfile(): Promise<MyProfile> {
  const authUser = await requireUser();
  await connectToDatabase();
  const doc = await User.findById(authUser.id).select(
    "name email role createdAt +password"
  );
  if (!doc) throw new Error("User not found");
  return {
    id: String(doc._id),
    name: doc.name,
    email: doc.email,
    role: normalizeRole(doc.role),
    hasPassword: Boolean(doc.password),
    createdAt: doc.createdAt ? new Date(doc.createdAt).toISOString() : "",
  };
}

/** Updates only the signed-in user's display name (email, role, and blocked status are immutable here). */
export async function updateMyProfile(input: { name: string }): Promise<{
  success: boolean;
  message: string;
  data?: { name: string; email: string };
}> {
  try {
    const authUser = await requireUser();
    await enforceRateLimit(RATE_LIMITS.profileUpdate(authUser.id));
    const parsed = UserProfileUpdateSchema.parse(input);

    await connectToDatabase();
    const updated = await User.findByIdAndUpdate(
      authUser.id,
      { $set: { name: parsed.name } },
      { new: true }
    ).select("name email");

    if (!updated) {
      return { success: false, message: "Account not found" };
    }

    revalidatePath("/account");
    revalidatePath("/account/profile");
    return {
      success: true,
      message: "Profile updated successfully",
      data: { name: updated.name, email: updated.email },
    };
  } catch (error) {
    return { success: false, message: formatError(error) };
  }
}

/** Changes password for credentials-based accounts after verifying the current password. */
export async function changeMyPassword(input: {
  currentPassword: string;
  newPassword: string;
  confirmNewPassword: string;
}): Promise<{ success: boolean; message: string }> {
  try {
    const authUser = await requireUser();
    await enforceRateLimit(RATE_LIMITS.changePassword(authUser.id));
    const parsed = ChangePasswordSchema.parse(input);

    await connectToDatabase();
    const dbUser = await User.findById(authUser.id).select("+password");
    if (!dbUser) {
      return { success: false, message: "Account not found" };
    }
    if (!dbUser.password) {
      return {
        success: false,
        message: "Password cannot be changed for Google sign-in accounts.",
      };
    }

    const isMatch = await bcrypt.compare(
      parsed.currentPassword,
      dbUser.password
    );
    if (!isMatch) {
      return { success: false, message: "Current password is incorrect" };
    }

    const isSame = await bcrypt.compare(parsed.newPassword, dbUser.password);
    if (isSame) {
      return {
        success: false,
        message: "New password must be different from your current password",
      };
    }

    const passwordHash = await bcrypt.hash(parsed.newPassword, BCRYPT_ROUNDS);
    await User.updateOne(
      { _id: dbUser._id },
      { $set: { password: passwordHash } }
    );

    return { success: true, message: "Password updated successfully" };
  } catch (error) {
    return { success: false, message: formatError(error) };
  }
}
