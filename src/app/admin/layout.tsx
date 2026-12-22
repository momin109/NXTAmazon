import { redirect } from "next/navigation";

import AdminShell from "@/components/admin/admin-shell";
import { AuthError, requirePermission } from "@/lib/auth/guards";
import { APP_NAME } from "@/lib/constants";
import { connectToDatabase } from "@/lib/db";
import AdminAlert from "@/lib/db/models/admin-alert.model";
import { hasPermission } from "@/lib/rbac";

export default async function AdminLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  let user;
  try {
    user = await requirePermission("admin:access");
  } catch (err) {
    if (err instanceof AuthError && err.status === 401) {
      redirect("/sign-in?callbackUrl=/admin/overview");
    }
    redirect("/");
  }

  let openAlertsCount = 0;
  if (hasPermission(user.role, "alerts:view")) {
    await connectToDatabase();
    openAlertsCount = await AdminAlert.countDocuments({ status: "open" });
  }

  return (
    <AdminShell
      appName={APP_NAME}
      user={{ name: user.name, role: user.role }}
      openAlertsCount={openAlertsCount}
    >
      {children}
    </AdminShell>
  );
}
