import { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Users } from "lucide-react";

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
import { getAdminUsers } from "@/lib/actions/admin/user.actions";
import { AuthError, requirePermission } from "@/lib/auth/guards";
import { cn, formatDateTime } from "@/lib/utils";
import {
  ADMIN_USER_ROLE_FILTERS,
  ADMIN_USER_SORTS,
  ADMIN_USER_STATUS_FILTERS,
} from "@/lib/validator";

export const metadata: Metadata = {
  title: "Admin Customers",
};

function buildCustomersHref(params: {
  q?: string;
  role?: string;
  status?: string;
  sort?: string;
  page?: number;
}) {
  const qs = new URLSearchParams();
  if (params.q) qs.set("q", params.q);
  if (params.role && params.role !== "all") qs.set("role", params.role);
  if (params.status && params.status !== "all") qs.set("status", params.status);
  if (params.sort && params.sort !== "newest") qs.set("sort", params.sort);
  if (params.page && params.page > 1) qs.set("page", String(params.page));
  const query = qs.toString();
  return query ? `/admin/customers?${query}` : "/admin/customers";
}

function roleLabel(role: string) {
  return role === "User" ? "Customer" : role;
}

export default async function AdminCustomersPage(props: {
  searchParams: Promise<{
    q?: string;
    role?: string;
    status?: string;
    sort?: string;
    page?: string;
  }>;
}) {
  try {
    await requirePermission("users:view");
  } catch (err) {
    if (err instanceof AuthError && err.status === 401) {
      redirect("/sign-in?callbackUrl=/admin/customers");
    }
    redirect("/");
  }

  const searchParams = await props.searchParams;
  const data = await getAdminUsers({
    q: searchParams.q,
    role: searchParams.role,
    status: searchParams.status,
    sort: searchParams.sort,
    page: searchParams.page,
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Customers</h1>
          <p className="text-sm text-muted-foreground">
            {data.totalUsers} {data.totalUsers === 1 ? "account" : "accounts"}{" "}
            found
          </p>
        </div>
        {(data.q ||
          data.role !== "all" ||
          data.status !== "all" ||
          data.sort !== "newest") && (
          <Link
            href="/admin/customers"
            className={cn(
              buttonVariants({ variant: "outline", size: "sm" }),
              "self-start sm:self-auto"
            )}
          >
            Clear filters
          </Link>
        )}
      </div>

      <Card className="rounded-xl shadow-xs">
        <CardContent className="p-4">
          <form
            action="/admin/customers"
            method="GET"
            className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-6"
          >
            <Input
              name="q"
              defaultValue={data.q}
              placeholder="Search name or email..."
              className="lg:col-span-2"
            />
            <select
              name="role"
              defaultValue={data.role}
              aria-label="Filter by role"
              className="h-9 rounded-md border border-input bg-background px-3 text-sm"
            >
              {ADMIN_USER_ROLE_FILTERS.map((r) => (
                <option key={r} value={r}>
                  {r === "all" ? "All Roles" : roleLabel(r)}
                </option>
              ))}
            </select>
            <select
              name="status"
              defaultValue={data.status}
              aria-label="Filter by account status"
              className="h-9 rounded-md border border-input bg-background px-3 text-sm"
            >
              {ADMIN_USER_STATUS_FILTERS.map((s) => (
                <option key={s} value={s}>
                  {s === "all"
                    ? "All Statuses"
                    : s === "active"
                      ? "Active"
                      : "Blocked"}
                </option>
              ))}
            </select>
            <select
              name="sort"
              defaultValue={data.sort}
              aria-label="Sort accounts"
              className="h-9 rounded-md border border-input bg-background px-3 text-sm"
            >
              {ADMIN_USER_SORTS.map((s) => (
                <option key={s} value={s}>
                  {s === "newest" ? "Newest" : "Oldest"}
                </option>
              ))}
            </select>
            <Button type="submit" size="sm" className="h-9 px-4">
              Apply
            </Button>
          </form>
        </CardContent>
      </Card>

      {data.users.length === 0 ? (
        <Card className="rounded-xl shadow-xs">
          <CardContent className="flex flex-col items-center gap-3 py-12 text-center">
            <Users className="h-8 w-8 text-muted-foreground" />
            <p className="text-sm text-muted-foreground">
              No accounts match the current filters.
            </p>
            <Link
              href="/admin/customers"
              className={cn(buttonVariants({ variant: "outline", size: "sm" }))}
            >
              Clear filters
            </Link>
          </CardContent>
        </Card>
      ) : (
        <>
          <Card className="overflow-hidden rounded-xl shadow-xs">
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow className="bg-muted/40 hover:bg-muted/40">
                    <TableHead className="pl-6">Name</TableHead>
                    <TableHead>Email</TableHead>
                    <TableHead>Role</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Registered</TableHead>
                    <TableHead>Orders</TableHead>
                    <TableHead className="pr-6 text-right">Action</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.users.map((u) => (
                    <TableRow key={u._id} className="hover:bg-muted/30">
                      <TableCell className="pl-6 font-medium">
                        <Link
                          href={`/admin/customers/${u._id}`}
                          className="hover:underline"
                        >
                          {u.name}
                        </Link>
                      </TableCell>
                      <TableCell className="text-sm text-muted-foreground">
                        {u.email}
                      </TableCell>
                      <TableCell>
                        <Badge
                          variant={u.role === "Admin" ? "default" : "outline"}
                        >
                          {roleLabel(u.role)}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <Badge
                          variant={u.isBlocked ? "destructive" : "secondary"}
                        >
                          {u.isBlocked ? "Blocked" : "Active"}
                        </Badge>
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-xs text-muted-foreground">
                        {u.createdAt
                          ? formatDateTime(new Date(u.createdAt)).dateOnly
                          : "—"}
                      </TableCell>
                      <TableCell className="tabular-nums">
                        {u.orderCount}
                      </TableCell>
                      <TableCell className="pr-6 text-right">
                        <Link
                          href={`/admin/customers/${u._id}`}
                          className={cn(
                            buttonVariants({ variant: "outline", size: "sm" })
                          )}
                        >
                          Details
                        </Link>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </Card>

          {data.totalPages > 1 && (
            <div className="flex items-center justify-between rounded-xl border bg-card px-4 py-3 shadow-xs">
              <p className="text-sm text-muted-foreground">
                Page{" "}
                <span className="font-medium text-foreground">{data.page}</span>{" "}
                of{" "}
                <span className="font-medium text-foreground">
                  {data.totalPages}
                </span>
              </p>
              <div className="flex gap-2">
                {data.page > 1 ? (
                  <Link
                    href={buildCustomersHref({
                      q: data.q,
                      role: data.role,
                      status: data.status,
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
                    href={buildCustomersHref({
                      q: data.q,
                      role: data.role,
                      status: data.status,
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
    </div>
  );
}
