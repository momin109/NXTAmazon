import { Metadata } from "next";
import Link from "next/link";

import ProductCard from "@/components/shared/product/product-card";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  getAllCategories,
  getAllProducts,
} from "@/lib/actions/product.actions";
import { cn } from "@/lib/utils";
import { PRODUCT_SEARCH_SORTS } from "@/lib/validator";

const SORT_LABELS: Record<(typeof PRODUCT_SEARCH_SORTS)[number], string> = {
  newest: "Newest",
  "price-low-to-high": "Price: Low to High",
  "price-high-to-low": "Price: High to Low",
};

function buildSearchHref(params: {
  q?: string;
  category?: string;
  tag?: string;
  sort?: string;
  page?: number;
}) {
  const qs = new URLSearchParams();
  if (params.q) qs.set("q", params.q);
  if (params.category && params.category !== "all") {
    qs.set("category", params.category);
  }
  if (params.tag && params.tag !== "all") {
    qs.set("tag", params.tag);
  }
  if (params.sort && params.sort !== "newest") {
    qs.set("sort", params.sort);
  }
  if (params.page && params.page > 1) {
    qs.set("page", String(params.page));
  }
  const query = qs.toString();
  return query ? `/search?${query}` : "/search";
}

export async function generateMetadata(props: {
  searchParams: Promise<{ q?: string; category?: string; tag?: string }>;
}): Promise<Metadata> {
  const { q, category, tag } = await props.searchParams;
  const parts: string[] = [];
  if (q?.trim()) parts.push(`"${q.trim()}"`);
  if (category && category !== "all") parts.push(category);
  if (tag && tag !== "all") parts.push(tag);
  return {
    title: parts.length > 0 ? `Search: ${parts.join(" · ")}` : "Search Products",
  };
}

export default async function SearchPage(props: {
  searchParams: Promise<{
    q?: string;
    category?: string;
    tag?: string;
    sort?: string;
    page?: string;
  }>;
}) {
  const searchParams = await props.searchParams;

  const [categories, data] = await Promise.all([
    getAllCategories(),
    getAllProducts({
      q: searchParams.q,
      category: searchParams.category,
      tag: searchParams.tag,
      sort: searchParams.sort,
      page: searchParams.page,
    }),
  ]);

  const hasActiveFilters =
    Boolean(data.q) ||
    data.category !== "all" ||
    data.tag !== "all" ||
    data.sort !== "newest";

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 border-b pb-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <h1 className="text-xl font-bold">
            {data.q ? `Search results for "${data.q}"` : "Browse Products"}
          </h1>
          <p className="text-sm text-muted-foreground">
            {data.totalProducts}{" "}
            {data.totalProducts === 1 ? "product" : "products"} found
            {data.category !== "all" ? ` in ${data.category}` : ""}
            {data.tag !== "all" ? ` · Tag: ${data.tag}` : ""}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-muted-foreground">Sort by:</span>
          {PRODUCT_SEARCH_SORTS.map((sortOption) => (
            <Link
              key={sortOption}
              href={buildSearchHref({
                q: data.q,
                category: data.category,
                tag: data.tag,
                sort: sortOption,
                page: 1,
              })}
              className={cn(
                buttonVariants({
                  variant: data.sort === sortOption ? "default" : "outline",
                  size: "sm",
                })
              )}
            >
              {SORT_LABELS[sortOption]}
            </Link>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-6 md:grid-cols-5">
        <aside className="space-y-4 md:col-span-1">
          <div className="space-y-2">
            <h2 className="text-sm font-semibold">Category</h2>
            <ul className="space-y-1 text-sm">
              <li>
                <Link
                  href={buildSearchHref({
                    q: data.q,
                    category: "all",
                    tag: data.tag,
                    sort: data.sort,
                    page: 1,
                  })}
                  className={cn(
                    "block rounded px-2 py-1 hover:bg-muted",
                    data.category === "all" && "bg-muted font-semibold"
                  )}
                >
                  All Categories
                </Link>
              </li>
              {categories.map((cat) => (
                <li key={cat}>
                  <Link
                    href={buildSearchHref({
                      q: data.q,
                      category: cat,
                      tag: data.tag,
                      sort: data.sort,
                      page: 1,
                    })}
                    className={cn(
                      "block rounded px-2 py-1 hover:bg-muted",
                      data.category === cat && "bg-muted font-semibold"
                    )}
                  >
                    {cat}
                  </Link>
                </li>
              ))}
            </ul>
          </div>

          {hasActiveFilters && (
            <Link
              href="/search"
              className={cn(
                buttonVariants({ variant: "outline", size: "sm" }),
                "w-full"
              )}
            >
              Clear filters
            </Link>
          )}
        </aside>

        <section className="space-y-6 md:col-span-4">
          {data.products.length === 0 ? (
            <Card>
              <CardContent className="py-12 text-center space-y-3">
                <p className="text-base font-medium">No products found</p>
                <p className="text-sm text-muted-foreground">
                  Try adjusting your search keywords or clearing active filters.
                </p>
                <Link
                  href="/search"
                  className={cn(buttonVariants({ variant: "outline" }))}
                >
                  Clear filters
                </Link>
              </CardContent>
            </Card>
          ) : (
            <>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {data.products.map((product) => (
                  <ProductCard key={product._id} product={product} />
                ))}
              </div>

              {data.totalPages > 1 && (
                <div className="flex items-center justify-between border-t pt-4">
                  <p className="text-sm text-muted-foreground">
                    Page {data.page} of {data.totalPages}
                  </p>
                  <div className="flex gap-2">
                    {data.page > 1 ? (
                      <Link
                        href={buildSearchHref({
                          q: data.q,
                          category: data.category,
                          tag: data.tag,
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
                        href={buildSearchHref({
                          q: data.q,
                          category: data.category,
                          tag: data.tag,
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
            </>
          )}
        </section>
      </div>
    </div>
  );
}
