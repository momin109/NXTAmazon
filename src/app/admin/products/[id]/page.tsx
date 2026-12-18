import { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";

import ProductForm from "@/components/admin/product-form";
import { getAdminProductById } from "@/lib/actions/admin/product.actions";
import { AuthError, requirePermission } from "@/lib/auth/guards";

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
      <nav
        aria-label="Breadcrumb"
        className="flex items-center gap-2 text-sm text-muted-foreground"
      >
        <Link href="/admin/products" className="hover:underline">
          Products
        </Link>
        <span>›</span>
        <span className="font-medium text-foreground">{product.name}</span>
      </nav>

      <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
        <h1 className="text-2xl font-bold tracking-tight">Edit Product</h1>
        <p className="text-xs text-muted-foreground">
          Sales: {product.numSales} · Rating: {product.avgRating.toFixed(1)} (
          {product.numReviews} reviews)
        </p>
      </div>

      <ProductForm mode="edit" initialProduct={product} />
    </div>
  );
}
