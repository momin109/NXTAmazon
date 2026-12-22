import { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowLeft } from "lucide-react";

import ProductForm from "@/components/admin/product-form";
import { buttonVariants } from "@/components/ui/button";
import { AuthError, requirePermission } from "@/lib/auth/guards";
import { cn } from "@/lib/utils";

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
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Create Product</h1>
          <p className="text-sm text-muted-foreground">
            Add a new product to the catalog with pricing, inventory, and media.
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

      <ProductForm mode="create" />
    </div>
  );
}
