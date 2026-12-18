"use server";

import { revalidatePath } from "next/cache";

import { requirePermission } from "@/lib/auth/guards";
import { connectToDatabase } from "@/lib/db";
import Product from "@/lib/db/models/product.model";
import { formatError, isObjectId, round2 } from "@/lib/utils";
import {
  ADMIN_PRODUCT_PUBLISH_FILTERS,
  ADMIN_PRODUCT_SORTS,
  ADMIN_PRODUCT_STOCK_FILTERS,
  AdjustStockInputSchema,
  AdminProductInputSchema,
  AdminProductsQuerySchema,
  AdminProductUpdateSchema,
} from "@/lib/validator";

const LOW_STOCK_THRESHOLD = 5;

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export type AdminProductListItem = {
  _id: string;
  name: string;
  slug: string;
  category: string;
  brand: string;
  image: string;
  price: number;
  listPrice: number;
  countInStock: number;
  numSales: number;
  isPublished: boolean;
  updatedAt: string;
};

export type AdminProductDetail = {
  _id: string;
  name: string;
  slug: string;
  category: string;
  images: string[];
  brand: string;
  description: string;
  price: number;
  listPrice: number;
  countInStock: number;
  tags: string[];
  colors: string[];
  sizes: string[];
  isPublished: boolean;
  avgRating: number;
  numReviews: number;
  numSales: number;
};

export async function getAdminProductCategories(): Promise<string[]> {
  await requirePermission("products:manage");
  await connectToDatabase();
  const categories = await Product.distinct("category");
  return categories.sort((a, b) => a.localeCompare(b));
}

export async function getAdminProducts(rawInput?: {
  q?: unknown;
  category?: unknown;
  published?: unknown;
  stock?: unknown;
  sort?: unknown;
  page?: unknown;
  limit?: unknown;
}): Promise<{
  products: AdminProductListItem[];
  totalProducts: number;
  totalPages: number;
  page: number;
  limit: number;
  q: string;
  category: string;
  published: (typeof ADMIN_PRODUCT_PUBLISH_FILTERS)[number];
  stock: (typeof ADMIN_PRODUCT_STOCK_FILTERS)[number];
  sort: (typeof ADMIN_PRODUCT_SORTS)[number];
}> {
  await requirePermission("products:manage");
  const parsed = AdminProductsQuerySchema.parse(rawInput ?? {});

  const filter: Record<string, unknown> = {};
  if (parsed.q) {
    const regex = { $regex: escapeRegex(parsed.q), $options: "i" };
    filter.$or = [{ name: regex }, { brand: regex }, { slug: regex }];
  }
  if (parsed.category && parsed.category.toLowerCase() !== "all") {
    filter.category = parsed.category;
  }
  if (parsed.published === "published") {
    filter.isPublished = true;
  } else if (parsed.published === "draft") {
    filter.isPublished = false;
  }
  if (parsed.stock === "out") {
    filter.countInStock = 0;
  } else if (parsed.stock === "low") {
    filter.countInStock = { $gt: 0, $lte: LOW_STOCK_THRESHOLD };
  }

  const sortStage: Record<string, 1 | -1> =
    parsed.sort === "price-low-to-high"
      ? { price: 1, _id: 1 }
      : parsed.sort === "price-high-to-low"
        ? { price: -1, _id: 1 }
        : parsed.sort === "stock-low-to-high"
          ? { countInStock: 1, _id: 1 }
          : { createdAt: -1, _id: -1 };

  await connectToDatabase();
  const totalProducts = await Product.countDocuments(filter);
  const totalPages = Math.max(1, Math.ceil(totalProducts / parsed.limit));
  const safePage = Math.min(parsed.page, totalPages);

  const docs = await Product.find(filter)
    .sort(sortStage)
    .skip((safePage - 1) * parsed.limit)
    .limit(parsed.limit)
    .select(
      "_id name slug category brand images price listPrice countInStock numSales isPublished updatedAt"
    );

  const products: AdminProductListItem[] = docs.map((p) => ({
    _id: String(p._id),
    name: p.name,
    slug: p.slug,
    category: p.category,
    brand: p.brand,
    image: p.images?.[0] || "/images/p11-1.jpg",
    price: p.price,
    listPrice: p.listPrice,
    countInStock: p.countInStock,
    numSales: p.numSales,
    isPublished: Boolean(p.isPublished),
    updatedAt: p.updatedAt ? new Date(p.updatedAt).toISOString() : "",
  }));

  return {
    products,
    totalProducts,
    totalPages,
    page: safePage,
    limit: parsed.limit,
    q: parsed.q,
    category: parsed.category || "all",
    published: parsed.published,
    stock: parsed.stock,
    sort: parsed.sort,
  };
}

export async function getAdminProductById(
  productId: string
): Promise<AdminProductDetail | null> {
  await requirePermission("products:manage");
  if (!isObjectId(productId)) return null;
  await connectToDatabase();
  const doc = await Product.findById(productId).select(
    "_id name slug category images brand description price listPrice countInStock tags colors sizes isPublished avgRating numReviews numSales"
  );
  if (!doc) return null;

  return {
    _id: String(doc._id),
    name: doc.name,
    slug: doc.slug,
    category: doc.category,
    images: doc.images ?? [],
    brand: doc.brand,
    description: doc.description ?? "",
    price: doc.price,
    listPrice: doc.listPrice,
    countInStock: doc.countInStock,
    tags: doc.tags ?? [],
    colors: doc.colors ?? [],
    sizes: doc.sizes ?? [],
    isPublished: Boolean(doc.isPublished),
    avgRating: doc.avgRating,
    numReviews: doc.numReviews,
    numSales: doc.numSales,
  };
}

export async function createAdminProduct(rawInput: unknown): Promise<{
  success: boolean;
  message: string;
  data?: { productId: string; slug: string };
}> {
  try {
    await requirePermission("products:manage");
    const parsed = AdminProductInputSchema.parse(rawInput);

    await connectToDatabase();
    const existing = await Product.findOne({ slug: parsed.slug }).select("_id");
    if (existing) {
      return { success: false, message: "A product with this slug already exists" };
    }

    const created = await Product.create({
      name: parsed.name,
      slug: parsed.slug,
      category: parsed.category,
      images: parsed.images,
      brand: parsed.brand,
      description: parsed.description,
      isPublished: parsed.isPublished,
      price: round2(parsed.price),
      listPrice: round2(parsed.listPrice),
      countInStock: parsed.countInStock,
      tags: parsed.tags,
      colors: parsed.colors,
      sizes: parsed.sizes,
    });

    revalidatePath("/admin/products");
    revalidatePath("/admin/overview");
    revalidatePath("/search");
    revalidatePath("/");

    return {
      success: true,
      message: "Product created successfully",
      data: { productId: String(created._id), slug: created.slug },
    };
  } catch (error) {
    return { success: false, message: formatError(error) };
  }
}

export async function updateAdminProduct(
  productId: string,
  rawInput: unknown
): Promise<{
  success: boolean;
  message: string;
  data?: { productId: string; slug: string };
}> {
  try {
    await requirePermission("products:manage");
    if (!isObjectId(productId)) {
      return { success: false, message: "Product not found" };
    }
    const parsed = AdminProductUpdateSchema.parse(rawInput);

    await connectToDatabase();
    const duplicate = await Product.findOne({
      slug: parsed.slug,
      _id: { $ne: productId },
    }).select("_id");
    if (duplicate) {
      return { success: false, message: "A product with this slug already exists" };
    }

    const existing = await Product.findById(productId).select("slug");
    if (!existing) {
      return { success: false, message: "Product not found" };
    }

    // countInStock is intentionally omitted so editing metadata never overwrites concurrent checkout reservations.
    const updated = await Product.findByIdAndUpdate(
      productId,
      {
        $set: {
          name: parsed.name,
          slug: parsed.slug,
          category: parsed.category,
          images: parsed.images,
          brand: parsed.brand,
          description: parsed.description,
          isPublished: parsed.isPublished,
          price: round2(parsed.price),
          listPrice: round2(parsed.listPrice),
          tags: parsed.tags,
          colors: parsed.colors,
          sizes: parsed.sizes,
        },
      },
      { new: true, runValidators: true }
    ).select("_id slug");

    if (!updated) {
      return { success: false, message: "Product not found" };
    }

    revalidatePath("/admin/products");
    revalidatePath(`/admin/products/${productId}`);
    revalidatePath("/admin/overview");
    revalidatePath(`/product/${existing.slug}`);
    revalidatePath(`/product/${updated.slug}`);
    revalidatePath("/search");
    revalidatePath("/");

    return {
      success: true,
      message: "Product updated successfully",
      data: { productId: String(updated._id), slug: updated.slug },
    };
  } catch (error) {
    return { success: false, message: formatError(error) };
  }
}

export async function toggleAdminProductPublish(productId: string): Promise<{
  success: boolean;
  message: string;
  isPublished?: boolean;
}> {
  try {
    await requirePermission("products:manage");
    if (!isObjectId(productId)) {
      return { success: false, message: "Product not found" };
    }

    await connectToDatabase();
    const current = await Product.findById(productId).select("isPublished slug");
    if (!current) {
      return { success: false, message: "Product not found" };
    }

    const nextPublished = !current.isPublished;
    await Product.updateOne(
      { _id: productId },
      { $set: { isPublished: nextPublished } }
    );

    revalidatePath("/admin/products");
    revalidatePath(`/admin/products/${productId}`);
    revalidatePath("/admin/overview");
    revalidatePath(`/product/${current.slug}`);
    revalidatePath("/search");
    revalidatePath("/");

    return {
      success: true,
      message: nextPublished ? "Product published" : "Product unpublished",
      isPublished: nextPublished,
    };
  } catch (error) {
    return { success: false, message: formatError(error) };
  }
}

/**
 * Atomically adjusts product stock by an integer delta without touching restockedOrders
 * or allowing countInStock to go negative under concurrent checkout reservations.
 */
export async function adjustAdminProductStock(rawInput: {
  productId: string;
  delta: number;
}): Promise<{ success: boolean; message: string; countInStock?: number }> {
  try {
    await requirePermission("products:manage");
    const parsed = AdjustStockInputSchema.parse(rawInput);

    await connectToDatabase();
    const filter: Record<string, unknown> = { _id: parsed.productId };
    if (parsed.delta < 0) {
      filter.countInStock = { $gte: Math.abs(parsed.delta) };
    }

    const updated = await Product.findOneAndUpdate(
      filter,
      { $inc: { countInStock: parsed.delta } },
      { new: true }
    ).select("countInStock slug");

    if (!updated) {
      const exists = await Product.exists({ _id: parsed.productId });
      return {
        success: false,
        message: exists
          ? "Cannot reduce stock below 0"
          : "Product not found",
      };
    }

    revalidatePath("/admin/products");
    revalidatePath(`/admin/products/${parsed.productId}`);
    revalidatePath("/admin/overview");
    revalidatePath(`/product/${updated.slug}`);

    return {
      success: true,
      message: `Stock updated to ${updated.countInStock}`,
      countInStock: updated.countInStock,
    };
  } catch (error) {
    return { success: false, message: formatError(error) };
  }
}
