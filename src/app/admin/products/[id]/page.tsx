import { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArrowLeft } from "lucide-react";

import ProductForm from "@/components/admin/product-form";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { getAdminProductById } from "@/lib/actions/admin/product.actions";
import { AuthError, requirePermission } from "@/lib/auth/guards";
import { cn } from "@/lib/utils";

export const metadata: Metadata = {
  title: "Edit Product",
};

export default async function AdminEditProductPage(props: {
  params: Promise<{ id: string }>;
}) {
  try {
    await requirePermission("products:manage");
  } catch (err) {
    if (err instanceof AuthError && err.status === 401) {
      redirect("/sign-in?callbackUrl=/admin/products");
    }
    redirect("/");
  }

  const { id } = await props.params;
  const product = await getAdminProductById(id);
  if (!product) notFound();

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-bold tracking-tight">Edit Product</h1>
            <Badge variant={product.isPublished ? "default" : "secondary"}>
              {product.isPublished ? "Published" : "Draft"}
            </Badge>
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            {product.name} · Sales: {product.numSales} · Rating:{" "}
            {product.avgRating.toFixed(1)} ({product.numReviews} reviews)
          </p>
        </div>
        <Link
          href="/admin/products"
          className={cn(
            buttonVariants({ variant: "outline", size: "sm" }),
            "gap-1.5 self-start sm:self-auto"
          )}
        >
          <ArrowLeft className="h-4 w-4" />
          <span>Back to Products</span>
        </Link>
      </div>

      <ProductForm mode="edit" initialProduct={product} />
    </div>
  );
}
