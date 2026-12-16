import data from "@/lib/data";
import { connectToDatabase } from ".";
import Product from "./models/product.model";
import { cwd } from "process";
import { loadEnvConfig } from "@next/env";
import User from "./models/user.model";
import bcrypt from "bcryptjs";
import crypto from "crypto";

loadEnvConfig(cwd());

const main = async () => {
  try {
    // This script DELETES all users and products. Never run it against production by accident.
    if (process.env.NODE_ENV === "production" && process.env.ALLOW_SEED !== "true") {
      throw new Error(
        "Refusing to seed in production (this wipes users and products). Set ALLOW_SEED=true to override."
      );
    }

    const { products, users } = data;
    await connectToDatabase(process.env.MONGODB_URI);

    // Demo accounts all share one password: from SEED_PASSWORD, or random and printed once.
    const generated = !process.env.SEED_PASSWORD;
    const seedPassword =
      process.env.SEED_PASSWORD ||
      `Aa1-${crypto.randomBytes(9).toString("base64url")}`;
    const passwordHash = await bcrypt.hash(
      seedPassword,
      Number(process.env.BCRYPT_ROUNDS || 12)
    );

    await User.deleteMany();
    const createdUsers = await User.insertMany(
      users.map((u) => ({ ...u, password: passwordHash }))
    );

    await Product.deleteMany();
    const createdProducts = await Product.insertMany(products);

    console.log(
      `Seeded database successfully: ${createdUsers.length} users, ${createdProducts.length} products.`
    );
    const admin = users.find((u) => u.role === "Admin");
    console.log(
      `Admin login: ${admin?.email}  /  password: ${generated ? seedPassword + "   (generated - save it now)" : "(value of SEED_PASSWORD)"}`
    );
    process.exit(0);
  } catch (error) {
    console.error(error);
    process.exit(1);
  }
};

main();
