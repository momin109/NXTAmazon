"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { MapPin, Pencil, Plus, Star, Trash2 } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { toast } from "@/hooks/use-toast";
import {
  addMyAddress,
  deleteMyAddress,
  setDefaultAddress,
  updateMyAddress,
  type SavedAddress,
} from "@/lib/actions/user.actions";
import {
  MAX_SAVED_ADDRESSES,
  SavedAddressInputSchema,
} from "@/lib/validator";

type AddressFormValues = z.infer<typeof SavedAddressInputSchema>;

const emptyAddress: AddressFormValues = {
  fullName: "",
  street: "",
  city: "",
  province: "",
  postalCode: "",
  country: "",
  phone: "",
  isDefault: false,
};

export default function AddressesManager({
  initialAddresses,
}: {
  initialAddresses: SavedAddress[];
}) {
  const router = useRouter();
  const [addresses, setAddresses] = useState<SavedAddress[]>(initialAddresses);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [showForm, setShowForm] = useState<boolean>(
    initialAddresses.length === 0
  );
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  const form = useForm<AddressFormValues>({
    resolver: zodResolver(SavedAddressInputSchema),
    defaultValues: emptyAddress,
  });

  const openAddForm = () => {
    setEditingId(null);
    form.reset(emptyAddress);
    setShowForm(true);
    setStatusMessage(null);
  };

  const openEditForm = (addr: SavedAddress) => {
    setEditingId(addr.id);
    form.reset({
      fullName: addr.fullName,
      street: addr.street,
      city: addr.city,
      province: addr.province,
      postalCode: addr.postalCode,
      country: addr.country,
      phone: addr.phone,
      isDefault: addr.isDefault,
    });
    setShowForm(true);
    setStatusMessage(null);
  };

  const onSubmit = async (values: AddressFormValues) => {
    setStatusMessage(null);
    const res = editingId
      ? await updateMyAddress(editingId, values)
      : await addMyAddress(values);

    if (!res.success || !res.data) {
      setStatusMessage({ type: "error", text: res.message });
      toast({ description: res.message, variant: "destructive" });
      return;
    }

    setAddresses(res.data);
    setShowForm(false);
    setEditingId(null);
    form.reset(emptyAddress);
    setStatusMessage({ type: "success", text: res.message });
    toast({ description: res.message });
    router.refresh();
  };

  const handleSetDefault = async (id: string) => {
    setBusyId(id);
    setStatusMessage(null);
    const res = await setDefaultAddress(id);
    setBusyId(null);
    if (!res.success || !res.data) {
      setStatusMessage({ type: "error", text: res.message });
      toast({ description: res.message, variant: "destructive" });
      return;
    }
    setAddresses(res.data);
    setStatusMessage({ type: "success", text: res.message });
    toast({ description: res.message });
    router.refresh();
  };

  const handleDelete = async (id: string) => {
    setBusyId(id);
    setStatusMessage(null);
    const res = await deleteMyAddress(id);
    setBusyId(null);
    setConfirmDeleteId(null);
    if (!res.success || !res.data) {
      setStatusMessage({ type: "error", text: res.message });
      toast({ description: res.message, variant: "destructive" });
      return;
    }
    setAddresses(res.data);
    if (editingId === id) {
      setEditingId(null);
      setShowForm(false);
    }
    setStatusMessage({ type: "success", text: res.message });
    toast({ description: res.message });
    router.refresh();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-sm text-muted-foreground">
          {addresses.length} of {MAX_SAVED_ADDRESSES} addresses saved
        </p>
        {!showForm && addresses.length < MAX_SAVED_ADDRESSES && (
          <Button onClick={openAddForm} className="w-full sm:w-auto">
            <Plus className="mr-2 h-4 w-4" />
            Add new address
          </Button>
        )}
      </div>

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

      {showForm && (
        <Card>
          <CardHeader>
            <CardTitle>
              {editingId ? "Edit Address" : "Add New Address"}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <Form {...form}>
              <form
                onSubmit={form.handleSubmit(onSubmit)}
                className="space-y-4"
              >
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <FormField
                    control={form.control}
                    name="fullName"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>Full Name</FormLabel>
                        <FormControl>
                          <Input placeholder="Enter full name" {...field} />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                  <FormField
                    control={form.control}
                    name="phone"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>Phone Number</FormLabel>
                        <FormControl>
                          <Input placeholder="Enter phone number" {...field} />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                </div>

                <FormField
                  control={form.control}
                  name="street"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Street Address</FormLabel>
                      <FormControl>
                        <Input placeholder="Street address, P.O. box" {...field} />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <FormField
                    control={form.control}
                    name="city"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>City</FormLabel>
                        <FormControl>
                          <Input placeholder="Enter city" {...field} />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                  <FormField
                    control={form.control}
                    name="province"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>State / Province</FormLabel>
                        <FormControl>
                          <Input placeholder="Enter state or province" {...field} />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <FormField
                    control={form.control}
                    name="postalCode"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>Postal Code</FormLabel>
                        <FormControl>
                          <Input placeholder="Enter postal code" {...field} />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                  <FormField
                    control={form.control}
                    name="country"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>Country</FormLabel>
                        <FormControl>
                          <Input placeholder="Enter country" {...field} />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                </div>

                <FormField
                  control={form.control}
                  name="isDefault"
                  render={({ field }) => (
                    <FormItem className="flex flex-row items-center gap-2 space-y-0">
                      <FormControl>
                        <input
                          id="address-is-default"
                          type="checkbox"
                          className="h-4 w-4 rounded border-input"
                          checked={Boolean(field.value)}
                          onChange={(e) => field.onChange(e.target.checked)}
                        />
                      </FormControl>
                      <FormLabel
                        htmlFor="address-is-default"
                        className="font-normal cursor-pointer"
                      >
                        Set as default shipping address
                      </FormLabel>
                    </FormItem>
                  )}
                />

                <div className="flex flex-col gap-2 sm:flex-row">
                  <Button
                    type="submit"
                    disabled={form.formState.isSubmitting}
                    className="w-full sm:w-auto"
                  >
                    {form.formState.isSubmitting
                      ? "Saving..."
                      : editingId
                        ? "Update address"
                        : "Save address"}
                  </Button>
                  {addresses.length > 0 && (
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => {
                        setShowForm(false);
                        setEditingId(null);
                      }}
                      className="w-full sm:w-auto"
                    >
                      Cancel
                    </Button>
                  )}
                </div>
              </form>
            </Form>
          </CardContent>
        </Card>
      )}

      {addresses.length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center justify-center py-10 text-center">
            <MapPin className="mb-3 h-8 w-8 text-muted-foreground" />
            <p className="text-sm text-muted-foreground">
              You have no saved addresses yet. Add one above to speed up checkout.
            </p>
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {addresses.map((addr) => (
            <Card
              key={addr.id}
              className={addr.isDefault ? "border-primary" : undefined}
            >
              <CardHeader className="flex flex-row items-start justify-between gap-2 pb-2">
                <CardTitle className="text-base font-semibold">
                  {addr.fullName}
                </CardTitle>
                {addr.isDefault && (
                  <Badge className="shrink-0">
                    <Star className="mr-1 h-3 w-3" />
                    Default
                  </Badge>
                )}
              </CardHeader>
              <CardContent className="space-y-3 text-sm">
                <div className="space-y-0.5 text-muted-foreground">
                  <p>{addr.street}</p>
                  <p>
                    {addr.city}, {addr.province} {addr.postalCode}
                  </p>
                  <p>{addr.country}</p>
                  <p>Phone: {addr.phone}</p>
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-2">
                  {!addr.isDefault && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={busyId === addr.id}
                      onClick={() => handleSetDefault(addr.id)}
                    >
                      {busyId === addr.id ? "Updating..." : "Set as default"}
                    </Button>
                  )}
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={busyId === addr.id}
                    onClick={() => openEditForm(addr)}
                  >
                    <Pencil className="mr-1 h-3.5 w-3.5" />
                    Edit
                  </Button>
                  {confirmDeleteId === addr.id ? (
                    <div className="flex items-center gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant="destructive"
                        disabled={busyId === addr.id}
                        onClick={() => handleDelete(addr.id)}
                      >
                        {busyId === addr.id ? "Deleting..." : "Confirm delete"}
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() => setConfirmDeleteId(null)}
                      >
                        Cancel
                      </Button>
                    </div>
                  ) : (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      disabled={busyId === addr.id}
                      onClick={() => setConfirmDeleteId(addr.id)}
                    >
                      <Trash2 className="mr-1 h-3.5 w-3.5 text-destructive" />
                      Delete
                    </Button>
                  )}
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
