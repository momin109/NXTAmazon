"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useSession } from "next-auth/react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import { toast } from "@/hooks/use-toast";
import { updateMyProfile } from "@/lib/actions/user.actions";
import { UserProfileUpdateSchema } from "@/lib/validator";

type ProfileFormValues = z.infer<typeof UserProfileUpdateSchema>;

export default function ProfileForm({
  initialName,
  email,
}: {
  initialName: string;
  email: string;
}) {
  const router = useRouter();
  const { update } = useSession();
  const [statusMessage, setStatusMessage] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  const form = useForm<ProfileFormValues>({
    resolver: zodResolver(UserProfileUpdateSchema),
    defaultValues: { name: initialName },
  });

  const onSubmit = async (values: ProfileFormValues) => {
    setStatusMessage(null);
    const res = await updateMyProfile({ name: values.name });
    if (!res.success || !res.data) {
      setStatusMessage({ type: "error", text: res.message });
      toast({ description: res.message, variant: "destructive" });
      return;
    }

    await update({ user: { name: res.data.name } });
    router.refresh();
    setStatusMessage({ type: "success", text: res.message });
    toast({ description: res.message });
  };

  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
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

        <FormItem>
          <FormLabel htmlFor="profile-email">Email</FormLabel>
          <Input
            id="profile-email"
            type="email"
            value={email}
            disabled
            readOnly
            className="bg-muted"
          />
          <p className="text-xs text-muted-foreground">
            Your email address cannot be changed here.
          </p>
        </FormItem>

        <FormField
          control={form.control}
          name="name"
          render={({ field }) => (
            <FormItem>
              <FormLabel>Name</FormLabel>
              <FormControl>
                <Input
                  placeholder="Enter your name"
                  autoComplete="name"
                  {...field}
                />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />

        <Button
          type="submit"
          disabled={form.formState.isSubmitting}
          className="w-full sm:w-auto"
        >
          {form.formState.isSubmitting ? "Saving..." : "Save changes"}
        </Button>
      </form>
    </Form>
  );
}
