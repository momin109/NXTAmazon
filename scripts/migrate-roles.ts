/**
 * Phase 1 migration (idempotent, safe to run repeatedly):
 *  - maps legacy role strings ("admin", "user", "USER", missing...) to Admin | Manager | User
 *  - sets isBlocked=false on users that do not have the field yet
 * Run with:  npm run migrate:roles
 */
import { cwd } from "process";
import { loadEnvConfig } from "@next/env";
import { connectToDatabase } from "../src/lib/db";
import User from "../src/lib/db/models/user.model";
import { normalizeRole } from "../src/lib/rbac";

loadEnvConfig(cwd());

async function main() {
  await connectToDatabase(process.env.MONGODB_URI);
  // Raw collection: avoids schema casting so we see the true stored values.
  const users = await User.collection
    .find({}, { projection: { role: 1, isBlocked: 1 } })
    .toArray();

  let rolesFixed = 0;
  let blockedFieldAdded = 0;
  for (const u of users) {
    const $set: Record<string, unknown> = {};
    const role = normalizeRole(u.role);
    if (u.role !== role) {
      $set.role = role;
      rolesFixed++;
    }
    if (typeof u.isBlocked !== "boolean") {
      $set.isBlocked = false;
      blockedFieldAdded++;
    }
    if (Object.keys($set).length) {
      await User.collection.updateOne({ _id: u._id }, { $set });
    }
  }

  const admins = await User.collection.countDocuments({ role: "Admin" });
  console.log(
    `Users: ${users.length}. Roles normalized: ${rolesFixed}. isBlocked added: ${blockedFieldAdded}. Admins now: ${admins}.`
  );
  if (admins === 0) {
    console.warn(
      "WARNING: there is no Admin user. Create one with: ADMIN_EMAIL=... ADMIN_PASSWORD=... npm run create-admin"
    );
  }
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
