import { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";

import ProductForm from "@/components/admin/product-form";
import { AuthError, requirePermission } from "@/lib/auth/guards";

export const metadata: Metadata = {
  title: "Create Product",
};

export default async function AdminCreateProductPage() {
  try {
    await requirePermission("products:manage");
  } catch (err) {
    if (err instanceof AuthError && err.status === 401) {
      redirect("/sign-in?callbackUrl=/admin/products/create");
    }
    redirect("/");
  }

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
        <span className="font-medium text-foreground">Create Product</span>
      </nav>

      <h1 className="text-2xl font-bold tracking-tight">Create Product</h1>
      <ProductForm mode="create" />
    </div>
  );
}
