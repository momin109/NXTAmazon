import { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Package, Plus } from "lucide-react";

import ProductRowActions from "@/components/admin/product-row-actions";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  getAdminProductCategories,
  getAdminProducts,
} from "@/lib/actions/admin/product.actions";
import { AuthError, requirePermission } from "@/lib/auth/guards";
import { cn, formatCurrency } from "@/lib/utils";
import {
  ADMIN_PRODUCT_PUBLISH_FILTERS,
  ADMIN_PRODUCT_SORTS,
  ADMIN_PRODUCT_STOCK_FILTERS,
} from "@/lib/validator";

export const metadata: Metadata = {
  title: "Admin Products",
};

function buildProductsHref(params: {
  q?: string;
  category?: string;
  published?: string;
  stock?: string;
  sort?: string;
  page?: number;
}) {
  const qs = new URLSearchParams();
  if (params.q) qs.set("q", params.q);
  if (params.category && params.category !== "all") {
    qs.set("category", params.category);
  }
  if (params.published && params.published !== "all") {
    qs.set("published", params.published);
  }
  if (params.stock && params.stock !== "all") {
    qs.set("stock", params.stock);
  }
  if (params.sort && params.sort !== "newest") {
    qs.set("sort", params.sort);
  }
  if (params.page && params.page > 1) {
    qs.set("page", String(params.page));
  }
  const query = qs.toString();
  return query ? `/admin/products?${query}` : "/admin/products";
}

export default async function AdminProductsPage(props: {
  searchParams: Promise<{
    q?: string;
    category?: string;
    published?: string;
    stock?: string;
    sort?: string;
    page?: string;
  }>;
}) {
  try {
    await requirePermission("products:manage");
  } catch (err) {
    if (err instanceof AuthError && err.status === 401) {
      redirect("/sign-in?callbackUrl=/admin/products");
    }
    redirect("/");
  }

  const searchParams = await props.searchParams;
  const [categories, data] = await Promise.all([
    getAdminProductCategories(),
    getAdminProducts({
      q: searchParams.q,
      category: searchParams.category,
      published: searchParams.published,
      stock: searchParams.stock,
      sort: searchParams.sort,
      page: searchParams.page,
    }),
  ]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Products</h1>
          <p className="text-sm text-muted-foreground">
            {data.totalProducts}{" "}
            {data.totalProducts === 1 ? "product" : "products"} in catalog
          </p>
        </div>
        <Link
          href="/admin/products/create"
          className={cn(
            buttonVariants({ variant: "default" }),
            "gap-2 self-start sm:self-auto"
          )}
        >
          <Plus className="h-4 w-4" />
          <span>Create Product</span>
        </Link>
      </div>

      <Card className="rounded-xl shadow-xs">
        <CardContent className="p-4">
          <form
            action="/admin/products"
            method="GET"
            className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-6"
          >
            <Input
              name="q"
              defaultValue={data.q}
              placeholder="Search name, brand, slug..."
              className="lg:col-span-2"
            />
            <select
              name="category"
              defaultValue={data.category}
              aria-label="Filter by category"
              className="h-9 rounded-md border border-input bg-background px-3 text-sm"
            >
              <option value="all">All Categories</option>
              {categories.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>
            <select
              name="published"
              defaultValue={data.published}
              aria-label="Filter by publication status"
              className="h-9 rounded-md border border-input bg-background px-3 text-sm"
            >
              {ADMIN_PRODUCT_PUBLISH_FILTERS.map((p) => (
                <option key={p} value={p}>
                  {p === "all"
                    ? "All Statuses"
                    : p === "published"
                      ? "Published"
                      : "Draft"}
                </option>
              ))}
            </select>
            <select
              name="stock"
              defaultValue={data.stock}
              aria-label="Filter by stock level"
              className="h-9 rounded-md border border-input bg-background px-3 text-sm"
            >
              {ADMIN_PRODUCT_STOCK_FILTERS.map((s) => (
                <option key={s} value={s}>
                  {s === "all"
                    ? "All Stock"
                    : s === "low"
                      ? "Low Stock (1-5)"
                      : "Out of Stock (0)"}
                </option>
              ))}
            </select>
            <div className="flex gap-2">
              <select
                name="sort"
                defaultValue={data.sort}
                aria-label="Sort products"
                className="h-9 flex-1 rounded-md border border-input bg-background px-3 text-sm"
              >
                {ADMIN_PRODUCT_SORTS.map((s) => (
                  <option key={s} value={s}>
                    {s === "newest"
                      ? "Newest"
                      : s === "price-low-to-high"
                        ? "Price: Low"
                        : s === "price-high-to-low"
                          ? "Price: High"
                          : "Stock: Low"}
                  </option>
                ))}
              </select>
              <Button type="submit" size="sm" className="h-9 px-4">
                Apply
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      {data.products.length === 0 ? (
        <Card className="rounded-xl shadow-xs">
          <CardContent className="flex flex-col items-center gap-3 py-12 text-center">
            <Package className="h-8 w-8 text-muted-foreground" />
            <p className="text-sm text-muted-foreground">
              No products match the current filters.
            </p>
            <Link
              href="/admin/products"
              className={cn(buttonVariants({ variant: "outline", size: "sm" }))}
            >
              Clear filters
            </Link>
          </CardContent>
        </Card>
      ) : (
        <Card className="overflow-hidden rounded-xl shadow-xs">
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow className="bg-muted/40 hover:bg-muted/40">
                  <TableHead className="pl-6">Product</TableHead>
                  <TableHead>Category</TableHead>
                  <TableHead>Price</TableHead>
                  <TableHead>Stock</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="pr-6 text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.products.map((product) => (
                  <TableRow key={product._id} className="hover:bg-muted/30">
                    <TableCell className="pl-6">
                      <div className="flex items-center gap-3">
                        <Image
                          src={product.image}
                          alt={product.name}
                          width={44}
                          height={44}
                          className="h-11 w-11 shrink-0 rounded-lg border bg-background object-contain p-0.5"
                        />
                        <div className="min-w-0">
                          <Link
                            href={`/admin/products/${product._id}`}
                            className="block max-w-[240px] truncate font-medium hover:underline"
                          >
                            {product.name}
                          </Link>
                          <div className="max-w-[240px] truncate text-xs text-muted-foreground">
                            {product.brand} · {product.slug}
                          </div>
                        </div>
                      </div>
                    </TableCell>
                    <TableCell className="text-sm">{product.category}</TableCell>
                    <TableCell className="font-semibold tabular-nums">
                      {formatCurrency(product.price)}
                    </TableCell>
                    <TableCell>
                      <Badge
                        variant={
                          product.countInStock === 0
                            ? "destructive"
                            : product.countInStock <= 5
                              ? "secondary"
                              : "outline"
                        }
                        className="tabular-nums"
                      >
                        {product.countInStock}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      <Badge
                        variant={product.isPublished ? "default" : "secondary"}
                      >
                        {product.isPublished ? "Published" : "Draft"}
                      </Badge>
                    </TableCell>
                    <TableCell className="pr-6 text-right">
                      <ProductRowActions
                        productId={product._id}
                        isPublished={product.isPublished}
                      />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </Card>
      )}

      {data.totalPages > 1 && (
        <div className="flex items-center justify-between rounded-xl border bg-card px-4 py-3 shadow-xs">
          <p className="text-sm text-muted-foreground">
            Page <span className="font-medium text-foreground">{data.page}</span>{" "}
            of{" "}
            <span className="font-medium text-foreground">
              {data.totalPages}
            </span>
          </p>
          <div className="flex gap-2">
            {data.page > 1 ? (
              <Link
                href={buildProductsHref({
                  q: data.q,
                  category: data.category,
                  published: data.published,
                  stock: data.stock,
                  sort: data.sort,
                  page: data.page - 1,
                })}
                className={cn(
                  buttonVariants({ variant: "outline", size: "sm" })
                )}
              >
                Previous
              </Link>
            ) : (
              <span
                className={cn(
                  buttonVariants({ variant: "outline", size: "sm" }),
                  "pointer-events-none opacity-50"
                )}
              >
                Previous
              </span>
            )}
            {data.page < data.totalPages ? (
              <Link
                href={buildProductsHref({
                  q: data.q,
                  category: data.category,
                  published: data.published,
                  stock: data.stock,
                  sort: data.sort,
                  page: data.page + 1,
                })}
                className={cn(
                  buttonVariants({ variant: "outline", size: "sm" })
                )}
              >
                Next
              </Link>
            ) : (
              <span
                className={cn(
                  buttonVariants({ variant: "outline", size: "sm" }),
                  "pointer-events-none opacity-50"
                )}
              >
                Next
              </span>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
