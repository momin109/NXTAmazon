"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";

import { Button, buttonVariants } from "@/components/ui/button";
import { toast } from "@/hooks/use-toast";
import {
  adjustAdminProductStock,
  toggleAdminProductPublish,
} from "@/lib/actions/admin/product.actions";
import { cn } from "@/lib/utils";

export default function ProductRowActions({
  productId,
  isPublished,
}: {
  productId: string;
  isPublished: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  const handleTogglePublish = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const res = await toggleAdminProductPublish(productId);
      toast({
        description: res.message,
        variant: res.success ? "default" : "destructive",
      });
      if (res.success) router.refresh();
    } finally {
      setBusy(false);
    }
  };

  const handleStockDelta = async (delta: number) => {
    if (busy) return;
    setBusy(true);
    try {
      const res = await adjustAdminProductStock({ productId, delta });
      toast({
        description: res.message,
        variant: res.success ? "default" : "destructive",
      });
      if (res.success) router.refresh();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-wrap items-center justify-end gap-1.5">
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={busy}
        onClick={() => handleStockDelta(-1)}
        title="Decrease stock by 1"
      >
        -1
      </Button>
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={busy}
        onClick={() => handleStockDelta(1)}
        title="Increase stock by 1"
      >
        +1
      </Button>
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={busy}
        onClick={handleTogglePublish}
      >
        {isPublished ? "Unpublish" : "Publish"}
      </Button>
      <Link
        href={`/admin/products/${productId}`}
        className={cn(buttonVariants({ variant: "outline", size: "sm" }))}
      >
        Edit
      </Link>
    </div>
  );
}
