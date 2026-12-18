"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";

import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { toast } from "@/hooks/use-toast";
import {
  createAdminProduct,
  updateAdminProduct,
  type AdminProductDetail,
} from "@/lib/actions/admin/product.actions";
import { toSlug } from "@/lib/utils";
import {
  AdminProductInputSchema,
  AdminProductUpdateSchema,
} from "@/lib/validator";

const ProductFormClientSchema = z.object({
  name: z.string().trim().min(3, "Name must be at least 3 characters").max(200),
  slug: z.string().trim().min(3, "Slug must be at least 3 characters").max(200),
  category: z.string().trim().min(1, "Category is required").max(80),
  brand: z.string().trim().min(1, "Brand is required").max(80),
  description: z.string().trim().min(1, "Description is required").max(5000),
  price: z.number().nonnegative("Price must be non-negative"),
  listPrice: z.number().nonnegative("List price must be non-negative"),
  countInStock: z
    .number()
    .int()
    .nonnegative("Count in stock must be a non-negative integer"),
  imagesText: z.string().trim().min(1, "At least one image URL/path is required"),
  tagsText: z.string().optional(),
  colorsText: z.string().optional(),
  sizesText: z.string().optional(),
  isPublished: z.boolean(),
});

type ProductFormValues = z.infer<typeof ProductFormClientSchema>;

function splitCsvOrLines(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(/[\n,]+/)
    .map((v) => v.trim())
    .filter(Boolean);
}

export default function ProductForm({
  mode,
  initialProduct,
}: {
  mode: "create" | "edit";
  initialProduct?: AdminProductDetail;
}) {
  const router = useRouter();
  const [slugTouched, setSlugTouched] = useState(mode === "edit");
  const [statusMessage, setStatusMessage] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  const form = useForm<ProductFormValues>({
    resolver: zodResolver(ProductFormClientSchema),
    defaultValues: initialProduct
      ? {
          name: initialProduct.name,
          slug: initialProduct.slug,
          category: initialProduct.category,
          brand: initialProduct.brand,
          description: initialProduct.description,
          price: initialProduct.price,
          listPrice: initialProduct.listPrice,
          countInStock: initialProduct.countInStock,
          imagesText: initialProduct.images.join("\n"),
          tagsText: initialProduct.tags.join(", "),
          colorsText: initialProduct.colors.join(", "),
          sizesText: initialProduct.sizes.join(", "),
          isPublished: initialProduct.isPublished,
        }
      : {
          name: "",
          slug: "",
          category: "",
          brand: "",
          description: "",
          price: 0,
          listPrice: 0,
          countInStock: 0,
          imagesText: "/images/p11-1.jpg",
          tagsText: "new-arrival",
          colorsText: "White, Black",
          sizesText: "S, M, L",
          isPublished: false,
        },
  });

  const onSubmit = async (values: ProductFormValues) => {
    setStatusMessage(null);
    const basePayload = {
      name: values.name,
      slug: values.slug.trim().toLowerCase(),
      category: values.category,
      brand: values.brand,
      description: values.description,
      price: Number(values.price.toFixed(2)),
      listPrice: Number(values.listPrice.toFixed(2)),
      images: splitCsvOrLines(values.imagesText),
      tags: splitCsvOrLines(values.tagsText),
      colors: splitCsvOrLines(values.colorsText),
      sizes: splitCsvOrLines(values.sizesText),
      isPublished: values.isPublished,
    };

    const payload =
      mode === "create"
        ? { ...basePayload, countInStock: values.countInStock }
        : basePayload;

    const clientCheck =
      mode === "create"
        ? AdminProductInputSchema.safeParse(payload)
        : AdminProductUpdateSchema.safeParse(payload);
    if (!clientCheck.success) {
      const msg = clientCheck.error.issues.map((i) => i.message).join(". ");
      setStatusMessage({ type: "error", text: msg });
      toast({ description: msg, variant: "destructive" });
      return;
    }

    const res =
      mode === "create"
        ? await createAdminProduct(payload)
        : await updateAdminProduct(initialProduct!._id, payload);

    if (!res.success) {
      setStatusMessage({ type: "error", text: res.message });
      toast({ description: res.message, variant: "destructive" });
      return;
    }

    toast({ description: res.message });
    setStatusMessage({ type: "success", text: res.message });
    router.push("/admin/products");
    router.refresh();
  };

  return (
    <Card>
      <CardContent className="p-6">
        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-5">
            {statusMessage && (
              <p
                role={statusMessage.type === "error" ? "alert" : "status"}
                className={
                  statusMessage.type === "error"
                    ? "rounded-md border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive"
                    : "rounded-md border border-green-600/30 bg-green-600/10 p-3 text-sm text-green-700"
                }
              >
                {statusMessage.text}
              </p>
            )}

            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <FormField
                control={form.control}
                name="name"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Name</FormLabel>
                    <FormControl>
                      <Input
                        placeholder="Product name"
                        {...field}
                        onChange={(e) => {
                          field.onChange(e);
                          if (!slugTouched) {
                            form.setValue("slug", toSlug(e.target.value));
                          }
                        }}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="slug"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Slug</FormLabel>
                    <FormControl>
                      <Input
                        placeholder="product-slug"
                        {...field}
                        onChange={(e) => {
                          setSlugTouched(true);
                          field.onChange(e);
                        }}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <FormField
                control={form.control}
                name="category"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Category</FormLabel>
                    <FormControl>
                      <Input placeholder="e.g., Shoes, T-Shirts" {...field} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="brand"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Brand</FormLabel>
                    <FormControl>
                      <Input placeholder="Brand name" {...field} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <FormField
                control={form.control}
                name="price"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Price (USD)</FormLabel>
                    <FormControl>
                      <Input
                        type="number"
                        step="0.01"
                        min="0"
                        {...field}
                        onChange={(e) =>
                          field.onChange(
                            e.target.value === "" ? 0 : Number(e.target.value)
                          )
                        }
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="listPrice"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>List Price (USD)</FormLabel>
                    <FormControl>
                      <Input
                        type="number"
                        step="0.01"
                        min="0"
                        {...field}
                        onChange={(e) =>
                          field.onChange(
                            e.target.value === "" ? 0 : Number(e.target.value)
                          )
                        }
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="countInStock"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Count In Stock</FormLabel>
                    <FormControl>
                      <Input
                        type="number"
                        step="1"
                        min="0"
                        readOnly={mode === "edit"}
                        disabled={mode === "edit"}
                        className={mode === "edit" ? "bg-muted" : undefined}
                        {...field}
                        onChange={(e) =>
                          field.onChange(
                            e.target.value === "" ? 0 : Number(e.target.value)
                          )
                        }
                      />
                    </FormControl>
                    {mode === "edit" && (
                      <p className="text-xs text-muted-foreground">
                        Stock is managed separately via atomic +/- adjustments on the Products list.
                      </p>
                    )}
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>

            <FormField
              control={form.control}
              name="description"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Description</FormLabel>
                  <FormControl>
                    <textarea
                      rows={4}
                      className="flex w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                      placeholder="Product description"
                      {...field}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="imagesText"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>
                    Images (one per line or comma-separated: `/images/...` or `https://...`)
                  </FormLabel>
                  <FormControl>
                    <textarea
                      rows={3}
                      className="flex w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                      {...field}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
              <FormField
                control={form.control}
                name="tagsText"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Tags (comma-separated)</FormLabel>
                    <FormControl>
                      <Input placeholder="new-arrival, featured" {...field} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="colorsText"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Colors (comma-separated)</FormLabel>
                    <FormControl>
                      <Input placeholder="White, Black" {...field} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="sizesText"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Sizes (comma-separated)</FormLabel>
                    <FormControl>
                      <Input placeholder="S, M, L" {...field} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>

            <FormField
              control={form.control}
              name="isPublished"
              render={({ field }) => (
                <FormItem className="flex flex-row items-center gap-2 space-y-0">
                  <FormControl>
                    <input
                      id="product-is-published"
                      type="checkbox"
                      className="h-4 w-4 rounded border-input"
                      checked={Boolean(field.value)}
                      onChange={(e) => field.onChange(e.target.checked)}
                    />
                  </FormControl>
                  <FormLabel
                    htmlFor="product-is-published"
                    className="cursor-pointer font-normal"
                  >
                    Published (visible on storefront)
                  </FormLabel>
                </FormItem>
              )}
            />

            <div className="flex flex-col gap-2 sm:flex-row">
              <Button
                type="submit"
                disabled={form.formState.isSubmitting}
                className="w-full sm:w-auto"
              >
                {form.formState.isSubmitting
                  ? "Saving..."
                  : mode === "create"
                    ? "Create product"
                    : "Save changes"}
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => router.push("/admin/products")}
                className="w-full sm:w-auto"
              >
                Cancel
              </Button>
            </div>
          </form>
        </Form>
      </CardContent>
    </Card>
  );
}
