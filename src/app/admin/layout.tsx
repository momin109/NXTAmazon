import Image from "next/image";
import Link from "next/link";
import { redirect } from "next/navigation";

import AdminNav from "@/components/admin/admin-nav";
import { Badge } from "@/components/ui/badge";
import { AuthError, requirePermission } from "@/lib/auth/guards";
import { APP_NAME } from "@/lib/constants";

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

  return (
    <div className="flex min-h-screen flex-col">
      <header className="border-b bg-background">
        <div className="mx-auto flex max-w-7xl flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-4">
            <Link href="/" className="flex items-center gap-2 font-bold text-lg">
              <Image
                src="/icons/logo.svg"
                width={32}
                height={32}
                alt={`${APP_NAME} logo`}
              />
              <span>{APP_NAME} Admin</span>
            </Link>
            <AdminNav role={user.role} />
          </div>
          <div className="flex items-center gap-3 text-xs text-muted-foreground">
            <span>{user.name}</span>
            <Badge variant="outline">{user.role}</Badge>
            <Link href="/" className="hover:underline">
              Storefront
            </Link>
          </div>
        </div>
      </header>
      <main className="mx-auto w-full max-w-7xl flex-1 p-4 md:p-6">
        {children}
      </main>
    </div>
  );
}
