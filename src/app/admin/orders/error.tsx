"use client";

import Link from "next/link";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { cn } from "@/lib/utils";

export default function AdminOrdersError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <Card className="mx-auto max-w-lg">
      <CardContent className="py-10 text-center space-y-4">
        <h1 className="text-xl font-bold">Unable to load orders</h1>
        <p className="text-sm text-muted-foreground">
          An error occurred while loading the admin order list.
        </p>
        <div className="flex justify-center gap-3">
          <Button onClick={reset}>Try again</Button>
          <Link
            href="/admin/overview"
            className={cn(buttonVariants({ variant: "outline" }))}
          >
            Back to overview
          </Link>
        </div>
      </CardContent>
    </Card>
  );
}
