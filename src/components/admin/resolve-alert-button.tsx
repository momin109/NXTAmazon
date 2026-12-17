"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "@/hooks/use-toast";
import { resolveAdminAlert } from "@/lib/actions/admin/dashboard.actions";

export default function ResolveAlertButton({ alertId }: { alertId: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleResolve = async () => {
    if (isSubmitting) return;
    setError(null);
    setIsSubmitting(true);
    try {
      const res = await resolveAdminAlert({ alertId, note });
      if (!res.success) {
        setError(res.message);
        toast({ description: res.message, variant: "destructive" });
        return;
      }
      toast({ description: res.message });
      setOpen(false);
      setNote("");
      router.refresh();
    } finally {
      setIsSubmitting(false);
    }
  };

  if (!open) {
    return (
      <Button
        type="button"
        size="sm"
        variant="outline"
        onClick={() => setOpen(true)}
      >
        Resolve
      </Button>
    );
  }

  return (
    <div className="space-y-2 rounded-md border p-2.5">
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
      <Input
        value={note}
        onChange={(e) => setNote(e.target.value)}
        placeholder="Resolution note (e.g., refunded in Stripe)"
        aria-label="Resolution note"
        disabled={isSubmitting}
      />
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          size="sm"
          disabled={isSubmitting || note.trim().length < 2}
          onClick={handleResolve}
        >
          {isSubmitting ? "Resolving..." : "Confirm resolve"}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={isSubmitting}
          onClick={() => {
            setOpen(false);
            setError(null);
          }}
        >
          Cancel
        </Button>
      </div>
    </div>
  );
}
