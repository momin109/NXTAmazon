/**
 * Creates (or promotes) an Admin account without seeding demo data. Production-safe.
 *   ADMIN_EMAIL=you@example.com ADMIN_PASSWORD='Str0ng-Passw0rd' [ADMIN_NAME='Your Name'] npm run create-admin
 */
import { cwd } from "process";
import { loadEnvConfig } from "@next/env";
import bcrypt from "bcryptjs";
import { connectToDatabase } from "../src/lib/db";
import User from "../src/lib/db/models/user.model";
import { NewPassword } from "../src/lib/validator";
import { BCRYPT_ROUNDS } from "../src/lib/constants";

loadEnvConfig(cwd());

async function main() {
  const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  const password = process.env.ADMIN_PASSWORD;
  const name = process.env.ADMIN_NAME?.trim() || "Admin";
  if (!email || !password) {
    throw new Error("ADMIN_EMAIL and ADMIN_PASSWORD are required");
  }
  const parsed = NewPassword.safeParse(password);
  if (!parsed.success) {
    throw new Error(parsed.error.issues.map((i) => i.message).join(". "));
  }

  await connectToDatabase(process.env.MONGODB_URI);
  const hash = await bcrypt.hash(password, BCRYPT_ROUNDS);
  const existing = await User.findOne({ email }).select("_id");
  if (existing) {
    await User.updateOne(
      { _id: existing._id },
      { $set: { role: "Admin", isBlocked: false, password: hash } }
    );
    console.log(`Existing user ${email} promoted to Admin and password reset.`);
  } else {
    await User.create({ name, email, password: hash, role: "Admin" });
    console.log(`Admin ${email} created.`);
  }
  process.exit(0);
}

main().catch((e) => {
  console.error(e.message || e);
  process.exit(1);
});
