import { NextRequest, NextResponse } from "next/server";

import Product from "@/lib/db/models/product.model";
import { connectToDatabase } from "@/lib/db";
import { isObjectId } from "@/lib/utils";

const MAX_HISTORY_IDS = 20;
const MAX_CATEGORIES = 10;
const MAX_RESULTS = 20;

export const GET = async (request: NextRequest) => {
  const rawType = request.nextUrl.searchParams.get("type") || "history";
  const listType = rawType === "related" ? "related" : "history";
  const productIdsParam = request.nextUrl.searchParams.get("ids");
  const categoriesParam = request.nextUrl.searchParams.get("categories");

  if (!productIdsParam || !categoriesParam) {
    return NextResponse.json([]);
  }

  // Ignore malformed ids and cap list sizes to prevent unbounded queries.
  const productIds = productIdsParam
    .split(",")
    .map((id) => id.trim())
    .filter(isObjectId)
    .slice(0, MAX_HISTORY_IDS);
  const categories = categoriesParam
    .split(",")
    .map((c) => c.trim())
    .filter(Boolean)
    .slice(0, MAX_CATEGORIES);

  if (listType === "history" && productIds.length === 0) {
    return NextResponse.json([]);
  }
  if (listType === "related" && categories.length === 0) {
    return NextResponse.json([]);
  }

  const filter =
    listType === "history"
      ? {
          _id: { $in: productIds },
          isPublished: true,
        }
      : {
          category: { $in: categories },
          _id: { $nin: productIds },
          isPublished: true,
        };

  try {
    await connectToDatabase();
    const products = await Product.find(filter).limit(MAX_RESULTS);
    if (listType === "history") {
      return NextResponse.json(
        products.sort(
          (a, b) =>
            productIds.indexOf(a._id.toString()) -
            productIds.indexOf(b._id.toString())
        )
      );
    }
    return NextResponse.json(products);
  } catch (error) {
    console.error("[browsing-history] query failed", error);
    return NextResponse.json(
      { error: "Failed to load browsing history" },
      { status: 500 }
    );
  }
};
