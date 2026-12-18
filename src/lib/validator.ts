import { z } from "zod";
import { formatNumberWithDecimal } from "./utils";
import { ROLES } from "./rbac";

// Common
const Price = (field: string) =>
  z.coerce
    .number()
    .refine(
      (value) => /^\d+(\.\d{2})?$/.test(formatNumberWithDecimal(value)),
      `${field} must have exactly two decimal places (e.g., 49.99)`
    );
export const ProductInputSchema = z.object({
  name: z.string().min(3, "Name must be at least 3 characters"),
  slug: z.string().min(3, "Slug must be at least 3 characters"),
  category: z.string().min(1, "Category is required"),
  images: z.array(z.string()).min(1, "Product must have at least one image"),
  brand: z.string().min(1, "Brand is required"),
  description: z.string().min(1, "Description is required"),
  isPublished: z.boolean(),
  price: Price("Price"),
  listPrice: Price("List price"),
  countInStock: z.coerce
    .number()
    .int()
    .nonnegative("count in stock must be a non-negative number"),
  tags: z.array(z.string()).default([]),
  sizes: z.array(z.string()).default([]),
  colors: z.array(z.string()).default([]),
  avgRating: z.coerce
    .number()
    .min(0, "Average rating must be at least 0")
    .max(5, "Average rating must be at most 5"),
  numReviews: z.coerce
    .number()
    .int()
    .nonnegative("Number of reviews must be a non-negative number"),
  ratingDistribution: z
    .array(z.object({ rating: z.number(), count: z.number() }))
    .max(5),
  reviews: z.array(z.string()).default([]),
  numSales: z.coerce
    .number()
    .int()
    .nonnegative("Number of sales must be a non-negative number"),
});

export const PRODUCT_SEARCH_SORTS = [
  "newest",
  "price-low-to-high",
  "price-high-to-low",
] as const;

export const SearchProductsQuerySchema = z.object({
  q: z.string().trim().max(100).catch(""),
  category: z.string().trim().max(60).catch("all"),
  tag: z.string().trim().max(60).catch("all"),
  sort: z.enum(PRODUCT_SEARCH_SORTS).catch("newest"),
  page: z.coerce.number().int().min(1).max(1000).catch(1),
  limit: z.coerce.number().int().min(1).max(24).catch(9),
});

// Order Item
export const OrderItemSchema = z.object({
  clientId: z.string().min(1, "clientId is required"),
  product: z.string().min(1, "Product is required"),
  name: z.string().min(1, "Name is required"),
  slug: z.string().min(1, "Slug is required"),
  category: z.string().min(1, "Category is required"),
  quantity: z
    .number()
    .int()
    .nonnegative("Quantity must be a non-negative number"),
  countInStock: z
    .number()
    .int()
    .nonnegative("Quantity must be a non-negative number"),
  image: z.string().min(1, "Image is required"),
  price: Price("Price"),
  size: z.string().optional(),
  color: z.string().optional(),
});

export const MAX_SAVED_ADDRESSES = 10;

//cart
export const ShippingAddressSchema = z.object({
  fullName: z.string().trim().min(1, "Full name is required"),
  street: z.string().trim().min(1, "Address is required"),
  city: z.string().trim().min(1, "City is required"),
  postalCode: z.string().trim().min(1, "Postal code is required"),
  province: z.string().trim().min(1, "Province is required"),
  phone: z.string().trim().min(1, "Phone number is required"),
  country: z.string().trim().min(1, "Country is required"),
});

export const SavedAddressInputSchema = ShippingAddressSchema.extend({
  isDefault: z.boolean().optional(),
});

export const CartSchema = z.object({
  items: z
    .array(OrderItemSchema)
    .min(1, "Order must contain at least one item"),
  itemsPrice: z.number(),

  taxPrice: z.optional(z.number()),
  shippingPrice: z.optional(z.number()),
  totalPrice: z.number(),
  paymentMethod: z.optional(z.string()),
  shippingAddress: z.optional(ShippingAddressSchema),
  deliveryDateIndex: z.optional(z.number()),
  expectedDeliveryDate: z.optional(z.date()),
});

// USER
const UserName = z
  .string()
  .trim()
  .min(2, { message: "Username must be at least 2 characters" })
  .max(50, { message: "Username must be at most 50 characters" });
const Email = z.string().min(1, "Email is required").email("Email is invalid");
// Sign-in only checks presence, so accounts created under the old (weaker) rules can still log in.
const Password = z.string().min(1, "Password is required");
// Applied to every NEW password (sign-up, password change, admin-created users).
// max(72): bcrypt ignores everything after 72 bytes.
export const NewPassword = z
  .string()
  .min(8, "Password must be at least 8 characters")
  .max(72, "Password must be at most 72 characters")
  .regex(/[a-z]/, "Password must contain a lowercase letter")
  .regex(/[A-Z]/, "Password must contain an uppercase letter")
  .regex(/[0-9]/, "Password must contain a number");
const UserRole = z.enum(ROLES, { message: "Invalid role" });

export const UserInputSchema = z.object({
  name: UserName,
  email: Email,
  image: z.string().optional(),
  emailVerified: z.boolean(),
  role: UserRole,
  isBlocked: z.boolean().optional(),
  password: z.string().min(1, "Password is required"),
  paymentMethod: z.string().min(1, "Payment method is required"),
  address: z.object({
    fullName: z.string().min(1, "Full name is required"),
    street: z.string().min(1, "Street is required"),
    city: z.string().min(1, "City is required"),
    province: z.string().min(1, "Province is required"),
    postalCode: z.string().min(1, "Postal code is required"),
    country: z.string().min(1, "Country is required"),
    phone: z.string().min(1, "Phone number is required"),
  }),
});

export const UserSignInSchema = z.object({
  email: Email,
  password: Password,
});

export const UserSignUpSchema = UserSignInSchema.extend({
  name: UserName,
  password: NewPassword,
  confirmPassword: z.string().min(1, "Please confirm your password"),
}).refine((data) => data.password === data.confirmPassword, {
  message: "Passwords don't match",
  path: ["confirmPassword"],
});

export const UserProfileUpdateSchema = z.object({
  name: UserName,
});

export const ChangePasswordSchema = z
  .object({
    currentPassword: z.string().min(1, "Current password is required"),
    newPassword: NewPassword,
    confirmNewPassword: z.string().min(1, "Please confirm your new password"),
  })
  .refine((data) => data.newPassword === data.confirmNewPassword, {
    message: "Passwords don't match",
    path: ["confirmNewPassword"],
  });

const MongoId = z
  .string()
  .regex(/^[0-9a-fA-F]{24}$/, { message: "Invalid MongoDB ID" });

// What the client is allowed to send when placing an order.
// Prices, names, images and totals are deliberately NOT part of this schema:
// the server loads them from the database.
export const CreateOrderInputSchema = z.object({
  items: z
    .array(
      z.object({
        product: MongoId,
        clientId: z.string().min(1).max(100),
        quantity: z.number().int().min(1, "Quantity must be at least 1").max(100),
        size: z.string().max(50).optional(),
        color: z.string().max(50).optional(),
      })
    )
    .min(1, "Order must contain at least one item")
    .max(50),
  shippingAddress: ShippingAddressSchema,
  paymentMethod: z.string().min(1, "Payment method is required"),
  deliveryDateIndex: z.number().int().min(0).optional(),
});

export const ORDER_HISTORY_STATUSES = [
  "all",
  "paid",
  "unpaid",
  "processing",
  "delivered",
  "cancelled",
] as const;
export const ORDER_HISTORY_SORTS = ["newest", "oldest"] as const;

export const MyOrdersQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(1000).catch(1),
  limit: z.coerce.number().int().min(1).max(20).catch(10),
  status: z.enum(ORDER_HISTORY_STATUSES).catch("all"),
  sort: z.enum(ORDER_HISTORY_SORTS).catch("newest"),
});

export const ADMIN_ALERT_STATUS_FILTERS = ["open", "resolved", "all"] as const;

export const AdminAlertsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(1000).catch(1),
  limit: z.coerce.number().int().min(1).max(50).catch(15),
  status: z.enum(ADMIN_ALERT_STATUS_FILTERS).catch("open"),
});

export const ResolveAlertInputSchema = z.object({
  alertId: MongoId,
  note: z
    .string()
    .trim()
    .min(2, "Resolution note must be at least 2 characters")
    .max(500, "Resolution note must be at most 500 characters"),
});

export const ADMIN_PRODUCT_PUBLISH_FILTERS = [
  "all",
  "published",
  "draft",
] as const;
export const ADMIN_PRODUCT_STOCK_FILTERS = ["all", "low", "out"] as const;
export const ADMIN_PRODUCT_SORTS = [
  "newest",
  "price-low-to-high",
  "price-high-to-low",
  "stock-low-to-high",
] as const;

export const AdminProductsQuerySchema = z.object({
  q: z.string().trim().max(100).catch(""),
  category: z.string().trim().max(60).catch("all"),
  published: z.enum(ADMIN_PRODUCT_PUBLISH_FILTERS).catch("all"),
  stock: z.enum(ADMIN_PRODUCT_STOCK_FILTERS).catch("all"),
  sort: z.enum(ADMIN_PRODUCT_SORTS).catch("newest"),
  page: z.coerce.number().int().min(1).max(1000).catch(1),
  limit: z.coerce.number().int().min(1).max(50).catch(12),
});

function isSafeProductImageUrl(value: string): boolean {
  if (value.startsWith("/images/")) {
    if (value.length <= "/images/".length || value.includes("\\")) return false;
    const segments = value.split("/");
    return !segments.some((seg) => seg === "." || seg === "..");
  }
  try {
    const parsed = new URL(value);
    return parsed.protocol === "https:";
  } catch {
    return false;
  }
}

const SafeProductImageUrl = z
  .string()
  .trim()
  .min(1, "Image URL is required")
  .max(500, "Image URL is too long")
  .refine(
    isSafeProductImageUrl,
    "Image must be a /images/... path or an https:// URL"
  );

export const AdminProductInputSchema = z.object({
  name: z.string().trim().min(3, "Name must be at least 3 characters").max(200),
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .min(3, "Slug must be at least 3 characters")
    .max(200)
    .regex(
      /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
      "Slug may contain only lowercase letters, numbers, and hyphens"
    ),
  category: z.string().trim().min(1, "Category is required").max(80),
  images: z
    .array(SafeProductImageUrl)
    .min(1, "Product must have at least one image")
    .max(10, "At most 10 images are allowed"),
  brand: z.string().trim().min(1, "Brand is required").max(80),
  description: z.string().trim().min(1, "Description is required").max(5000),
  isPublished: z.boolean(),
  price: Price("Price").refine((v) => v >= 0, "Price must be non-negative"),
  listPrice: Price("List price").refine(
    (v) => v >= 0,
    "List price must be non-negative"
  ),
  countInStock: z.coerce
    .number()
    .int()
    .nonnegative("Count in stock must be a non-negative integer"),
  tags: z.array(z.string().trim().min(1).max(50)).max(20).default([]),
  colors: z.array(z.string().trim().min(1).max(40)).max(20).default([]),
  sizes: z.array(z.string().trim().min(1).max(40)).max(20).default([]),
});

export const AdminProductUpdateSchema = AdminProductInputSchema.omit({
  countInStock: true,
});

export const AdjustStockInputSchema = z.object({
  productId: MongoId,
  delta: z.coerce
    .number()
    .int()
    .min(-10000)
    .max(10000)
    .refine((v) => v !== 0, "Stock adjustment delta cannot be 0"),
});

export const ADMIN_ORDER_PAYMENT_FILTERS = [
  "all",
  "paid",
  "unpaid",
  "refunded",
  "failed",
] as const;

export const ADMIN_ORDER_STATUS_FILTERS = [
  "all",
  "processing",
  "cod-unconfirmed",
  "delivered",
  "cancelled",
  "stock-issue",
] as const;

export const ADMIN_ORDER_SORTS = [
  "newest",
  "oldest",
  "total-high",
  "total-low",
] as const;

const OptionalDateString = z
  .string()
  .trim()
  .refine((val) => {
    if (val === "") return true;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(val)) return false;
    const d = new Date(`${val}T00:00:00.000Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(val);
  }, "Invalid date format (expected YYYY-MM-DD)")
  .optional()
  .transform((v) => (v === "" ? undefined : v));

export const AdminOrdersQuerySchema = z
  .object({
    q: z.string().trim().max(100).catch(""),
    paymentStatus: z.enum(ADMIN_ORDER_PAYMENT_FILTERS).catch("all"),
    orderStatus: z.enum(ADMIN_ORDER_STATUS_FILTERS).catch("all"),
    dateFrom: OptionalDateString,
    dateTo: OptionalDateString,
    sort: z.enum(ADMIN_ORDER_SORTS).catch("newest"),
    page: z.coerce.number().int().min(1).max(1000).catch(1),
    limit: z.coerce.number().int().min(1).max(50).catch(15),
  })
  .refine(
    (data) => {
      if (data.dateFrom && data.dateTo) {
        return data.dateFrom <= data.dateTo;
      }
      return true;
    },
    {
      message: "Start date cannot be after end date",
      path: ["dateFrom"],
    }
  );

export const AdminOrderIdSchema = z.object({
  orderId: MongoId,
});

export const AdminCancelOrderSchema = z.object({
  orderId: MongoId,
  reason: z
    .string()
    .trim()
    .min(3, "Cancellation reason must be at least 3 characters")
    .max(500, "Cancellation reason must be at most 500 characters"),
  confirmPaidCancel: z.boolean().optional(),
});

export const AdminResolveStockIssueSchema = z.object({
  orderId: MongoId,
  note: z
    .string()
    .trim()
    .min(2, "Resolution note must be at least 2 characters")
    .max(500, "Resolution note must be at most 500 characters"),
  cancelOrder: z.boolean().default(false),
});

export const ADMIN_USER_ROLE_FILTERS = [
  "all",
  "User",
  "Manager",
  "Admin",
] as const;

export const ADMIN_USER_STATUS_FILTERS = ["all", "active", "blocked"] as const;

export const ADMIN_USER_SORTS = ["newest", "oldest"] as const;

export const AdminUsersQuerySchema = z.object({
  q: z.string().trim().max(100).catch(""),
  role: z.enum(ADMIN_USER_ROLE_FILTERS).catch("all"),
  status: z.enum(ADMIN_USER_STATUS_FILTERS).catch("all"),
  sort: z.enum(ADMIN_USER_SORTS).catch("newest"),
  page: z.coerce.number().int().min(1).max(1000).catch(1),
  limit: z.coerce.number().int().min(1).max(50).catch(15),
});

export const AdminUpdateUserRoleSchema = z.object({
  userId: MongoId,
  role: z.enum(["User", "Manager"], {
    message: "Role can only be changed between Customer (User) and Manager",
  }),
});

export const AdminToggleBlockUserSchema = z.object({
  userId: MongoId,
  isBlocked: z.boolean(),
});

// Order
export const OrderInputSchema = z.object({
  user: z.union([
    MongoId,
    z.object({
      name: z.string(),
      email: z.string().email(),
    }),
  ]),
  items: z
    .array(OrderItemSchema)
    .min(1, "Order must contain at least one item"),
  shippingAddress: ShippingAddressSchema,
  paymentMethod: z.string().min(1, "Payment method is required"),
  paymentResult: z
    .object({
      id: z.string(),
      status: z.string(),
      email_address: z.string(),
      pricePaid: z.string(),
    })
    .optional(),
  itemsPrice: Price("Items price"),
  shippingPrice: Price("Shipping price"),
  taxPrice: Price("Tax price"),
  totalPrice: Price("Total price"),
  expectedDeliveryDate: z
    .date()
    .refine(
      (value) => value > new Date(),
      "Expected delivery date must be in the future"
    ),
  isDelivered: z.boolean().default(false),
  deliveredAt: z.date().optional(),
  isPaid: z.boolean().default(false),
  paidAt: z.date().optional(),
});
