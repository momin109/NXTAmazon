"use server";
// import { signIn } from '@/auth'
import { IUserSignIn, IUserSignUp } from "@/types";
import { signIn, signOut } from "../../../auth";
import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { isRedirectError } from "next/dist/client/components/redirect-error";
import { UserSignUpSchema } from "../validator";
import { connectToDatabase } from "../db";
import User from "../db/models/user.model";
import bcrypt from "bcryptjs";
import { formatError } from "../utils";
import { BCRYPT_ROUNDS } from "../constants";
import { enforceRateLimit, RATE_LIMITS } from "../rate-limit";
import { clientIpFromHeaders } from "../client-ip";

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
