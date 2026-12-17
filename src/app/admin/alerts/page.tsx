import { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";

import ResolveAlertButton from "@/components/admin/resolve-alert-button";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { getAdminAlerts } from "@/lib/actions/admin/dashboard.actions";
import { AuthError, requirePermission } from "@/lib/auth/guards";
import { hasPermission } from "@/lib/rbac";
import { cn, formatDateTime, formatId } from "@/lib/utils";
import { ADMIN_ALERT_STATUS_FILTERS } from "@/lib/validator";

export const metadata: Metadata = {
  title: "Admin Alerts",
};

function buildAlertsHref(params: { status?: string; page?: number }) {
  const qs = new URLSearchParams();
  if (params.status && params.status !== "open") qs.set("status", params.status);
  if (params.page && params.page > 1) qs.set("page", String(params.page));
  const query = qs.toString();
  return query ? `/admin/alerts?${query}` : "/admin/alerts";
}

export default async function AdminAlertsPage(props: {
  searchParams: Promise<{ status?: string; page?: string }>;
}) {
  let user;
  try {
    user = await requirePermission("alerts:view");
  } catch (err) {
    if (err instanceof AuthError && err.status === 401) {
      redirect("/sign-in?callbackUrl=/admin/alerts");
    }
    redirect("/");
  }

  const searchParams = await props.searchParams;
  const data = await getAdminAlerts({
    status: searchParams.status,
    page: searchParams.page,
  });
  const canManageAlerts = hasPermission(user.role, "alerts:manage");

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Admin Alerts</h1>
          <p className="text-sm text-muted-foreground">
            {data.totalAlerts} {data.totalAlerts === 1 ? "alert" : "alerts"} found
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {ADMIN_ALERT_STATUS_FILTERS.map((statusOption) => (
            <Link
              key={statusOption}
              href={buildAlertsHref({ status: statusOption, page: 1 })}
              className={cn(
                buttonVariants({
                  variant: data.status === statusOption ? "default" : "outline",
                  size: "sm",
                })
              )}
            >
              {statusOption.charAt(0).toUpperCase() + statusOption.slice(1)}
            </Link>
          ))}
        </div>
      </div>

      {data.alerts.length === 0 ? (
        <Card>
          <CardContent className="py-10 text-center text-sm text-muted-foreground">
            No alerts match the selected filter.
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-3">
          {data.alerts.map((alert) => (
            <Card key={alert._id}>
              <CardContent className="flex flex-col gap-4 p-4 sm:flex-row sm:items-start sm:justify-between">
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge
                      variant={
                        alert.severity === "critical"
                          ? "destructive"
                          : "secondary"
                      }
                    >
                      {alert.severity}
                    </Badge>
                    <Badge variant="outline">{alert.type}</Badge>
                    <Badge
                      variant={
                        alert.status === "open" ? "destructive" : "secondary"
                      }
                    >
                      {alert.status}
                    </Badge>
                    <span className="text-xs text-muted-foreground">
                      {formatDateTime(new Date(alert.createdAt)).dateTime}
                    </span>
                    {alert.orderId && (
                      <Link
                        href={`/account/orders/${alert.orderId}`}
                        className="font-mono text-xs text-primary hover:underline"
                      >
                        Order {formatId(alert.orderId)}
                      </Link>
                    )}
                  </div>
                  <p className="text-sm">{alert.message}</p>
                  {alert.status === "resolved" && alert.resolvedNote && (
                    <p className="text-xs text-muted-foreground">
                      Resolved by {alert.resolvedBy ?? "staff"}
                      {alert.resolvedAt
                        ? ` at ${formatDateTime(new Date(alert.resolvedAt)).dateTime}`
                        : ""}
                      : {alert.resolvedNote}
                    </p>
                  )}
                </div>

                {alert.status === "open" && canManageAlerts && (
                  <div className="shrink-0 sm:w-72">
                    <ResolveAlertButton alertId={alert._id} />
                  </div>
                )}
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {data.totalPages > 1 && (
        <div className="flex items-center justify-between border-t pt-4">
          <p className="text-sm text-muted-foreground">
            Page {data.page} of {data.totalPages}
          </p>
          <div className="flex gap-2">
            {data.page > 1 ? (
              <Link
                href={buildAlertsHref({
                  status: data.status,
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
                href={buildAlertsHref({
                  status: data.status,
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
