"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

import { Button } from "@/components/ui/button";
import { toast } from "@/hooks/use-toast";
import {
  setAdminUserBlocked,
  updateAdminUserRole,
} from "@/lib/actions/admin/user.actions";
import type { Role } from "@/lib/rbac";

export default function CustomerActionsPanel({
  userId,
  currentRole,
  isBlocked,
  isSelf,
}: {
  userId: string;
  currentRole: Role;
  isBlocked: boolean;
  isSelf: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const [confirmBlockOpen, setConfirmBlockOpen] = useState(false);
  const [pendingRole, setPendingRole] = useState<"User" | "Manager" | null>(
    null
  );

  if (isSelf) {
    return (
      <div className="border-t pt-4">
        <p className="text-xs text-muted-foreground">
          You cannot block or change the role of your own account.
        </p>
      </div>
    );
  }

  const run = async (fn: () => Promise<{ success: boolean; message: string }>) => {
    if (busy) return;
    setBusy(true);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const res = await fn();
      if (!res.success) {
        setErrorMessage(res.message);
        toast({ description: res.message, variant: "destructive" });
        return false;
      }
      setStatusMessage(res.message);
      toast({ description: res.message });
      router.refresh();
      return true;
    } finally {
      setBusy(false);
    }
  };

  const targetRoleForToggle: "User" | "Manager" | null =
    currentRole === "User"
      ? "Manager"
      : currentRole === "Manager"
        ? "User"
        : null;

  return (
    <div className="space-y-3 border-t pt-4">
      <h3 className="text-sm font-semibold">Account Controls</h3>

      {errorMessage && (
        <p
          role="alert"
          className="rounded-md border border-destructive/30 bg-destructive/10 p-2.5 text-xs text-destructive"
        >
          {errorMessage}
        </p>
      )}
      {statusMessage && (
        <p
          role="status"
          className="rounded-md border border-green-600/30 bg-green-600/10 p-2.5 text-xs text-green-700"
        >
          {statusMessage}
        </p>
      )}

      {confirmBlockOpen ? (
        <div className="space-y-2 rounded-md border border-destructive/30 bg-destructive/5 p-3">
          <p className="text-xs text-muted-foreground">
            {isBlocked
              ? "Unblock this account so the user can sign in again?"
              : "Block this account? The user will lose access immediately and cannot sign in."}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              size="sm"
              variant={isBlocked ? "default" : "destructive"}
              disabled={busy}
              onClick={async () => {
                const ok = await run(() =>
                  setAdminUserBlocked({ userId, isBlocked: !isBlocked })
                );
                if (ok) setConfirmBlockOpen(false);
              }}
            >
              {busy
                ? "Updating..."
                : isBlocked
                  ? "Confirm Unblock"
                  : "Confirm Block"}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={busy}
              onClick={() => setConfirmBlockOpen(false)}
            >
              Cancel
            </Button>
          </div>
        </div>
      ) : (
        <Button
          type="button"
          variant={isBlocked ? "outline" : "destructive"}
          className="w-full"
          disabled={busy}
          onClick={() => setConfirmBlockOpen(true)}
        >
          {isBlocked ? "Unblock Account" : "Block Account"}
        </Button>
      )}

      {targetRoleForToggle &&
        (pendingRole ? (
          <div className="space-y-2 rounded-md border p-3">
            <p className="text-xs text-muted-foreground">
              Change role to{" "}
              <span className="font-semibold text-foreground">
                {pendingRole === "User" ? "Customer (User)" : "Manager"}
              </span>
              ?
            </p>
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                size="sm"
                disabled={busy}
                onClick={async () => {
                  const ok = await run(() =>
                    updateAdminUserRole({ userId, role: pendingRole })
                  );
                  if (ok) setPendingRole(null);
                }}
              >
                {busy ? "Updating..." : "Confirm Role Change"}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={busy}
                onClick={() => setPendingRole(null)}
              >
                Cancel
              </Button>
            </div>
          </div>
        ) : (
          <Button
            type="button"
            variant="outline"
            className="w-full"
            disabled={busy}
            onClick={() => setPendingRole(targetRoleForToggle)}
          >
            {targetRoleForToggle === "Manager"
              ? "Promote to Manager"
              : "Set Role to Customer"}
          </Button>
        ))}
    </div>
  );
}
