"use server";

import { connectToDatabase } from "@/lib/db";
import Product, { IProduct } from "@/lib/db/models/product.model";
import { PAGE_SIZE } from "../constants";
import {
  SearchProductsQuerySchema,
  type PRODUCT_SEARCH_SORTS,
} from "../validator";

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export async function getAllProducts(rawInput?: {
  q?: unknown;
  category?: unknown;
  tag?: unknown;
  sort?: unknown;
  page?: unknown;
  limit?: unknown;
}): Promise<{
  products: IProduct[];
  totalProducts: number;
  totalPages: number;
  page: number;
  limit: number;
  q: string;
  category: string;
  tag: string;
  sort: (typeof PRODUCT_SEARCH_SORTS)[number];
}> {
  const parsed = SearchProductsQuerySchema.parse({
    limit: PAGE_SIZE,
    ...(rawInput ?? {}),
  });

  const filter: Record<string, unknown> = { isPublished: true };
  if (parsed.q && parsed.q.toLowerCase() !== "all") {
    const regex = { $regex: escapeRegex(parsed.q), $options: "i" };
    filter.$or = [
      { name: regex },
      { brand: regex },
      { category: regex },
      { description: regex },
    ];
  }
  if (parsed.category && parsed.category.toLowerCase() !== "all") {
    filter.category = parsed.category;
  }
  if (parsed.tag && parsed.tag.toLowerCase() !== "all") {
    filter.tags = { $in: [parsed.tag] };
  }

  const sortStage: Record<string, 1 | -1> =
    parsed.sort === "price-low-to-high"
      ? { price: 1, _id: 1 }
      : parsed.sort === "price-high-to-low"
        ? { price: -1, _id: 1 }
        : { createdAt: -1, _id: -1 };

  await connectToDatabase();
  const totalProducts = await Product.countDocuments(filter);
  const totalPages = Math.max(1, Math.ceil(totalProducts / parsed.limit));
  const safePage = Math.min(parsed.page, totalPages);

  const products = await Product.find(filter)
    .sort(sortStage)
    .skip((safePage - 1) * parsed.limit)
    .limit(parsed.limit);

  return {
    products: JSON.parse(JSON.stringify(products)) as IProduct[],
    totalProducts,
    totalPages,
    page: safePage,
    limit: parsed.limit,
    q: parsed.q,
    category: parsed.category || "all",
    tag: parsed.tag || "all",
    sort: parsed.sort,
  };
}

export async function getAllCategories() {
  await connectToDatabase();
  const categories = await Product.find({ isPublished: true }).distinct(
    "category"
  );
  return categories;
}
export async function getProductsForCard({
  tag,
  limit = 4,
}: {
  tag: string;
  limit?: number;
}) {
  await connectToDatabase();
  const products = await Product.find(
    { tags: { $in: [tag] }, isPublished: true },
    {
      name: 1,
      href: { $concat: ["/product/", "$slug"] },
      image: { $arrayElemAt: ["$images", 0] },
    }
  )
    .sort({ createdAt: "desc" })
    .limit(limit);
  return JSON.parse(JSON.stringify(products)) as {
    name: string;
    href: string;
    image: string;
  }[];
}

// GET PRODUCTS BY TAG
export async function getProductsByTag({
  tag,
  limit = 10,
}: {
  tag: string;
  limit?: number;
}) {
  await connectToDatabase();
  const products = await Product.find({
    tags: { $in: [tag] },
    isPublished: true,
  })
    .sort({ createdAt: "desc" })
    .limit(limit);
  return JSON.parse(JSON.stringify(products)) as IProduct[];
}

// GET ONE PRODUCT BY SLUG
export async function getProductBySlug(slug: string) {
  await connectToDatabase();
  const product = await Product.findOne({ slug, isPublished: true });
  if (!product) throw new Error("Product not found");
  return JSON.parse(JSON.stringify(product)) as IProduct;
}
// GET RELATED PRODUCTS: PRODUCTS WITH SAME CATEGORY
export async function getRelatedProductsByCategory({
  category,
  productId,
  limit = PAGE_SIZE,
  page = 1,
}: {
  category: string;
  productId: string;
  limit?: number;
  page: number;
}) {
  await connectToDatabase();
  const skipAmount = (Number(page) - 1) * limit;
  const conditions = {
    isPublished: true,
    category,
    _id: { $ne: productId },
  };
  const products = await Product.find(conditions)
    .sort({ numSales: "desc" })
    .skip(skipAmount)
    .limit(limit);
  const productsCount = await Product.countDocuments(conditions);
  return {
    data: JSON.parse(JSON.stringify(products)) as IProduct[],
    totalPages: Math.ceil(productsCount / limit),
  };
}
