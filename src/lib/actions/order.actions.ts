"use server";
import { Cart, OrderItem, ShippingAddress } from "@/types";
import { calculateFutureDate, formatError, isObjectId, round2 } from "../utils";
import {
  AVAILABLE_DELIVERY_DATES,
  AVAILABLE_PAYMENT_METHODS,
} from "../constants";
import { connectToDatabase } from "../db";
import {
  CreateOrderInputSchema,
  MyOrdersQuerySchema,
  OrderInputSchema,
  type ORDER_HISTORY_SORTS,
  type ORDER_HISTORY_STATUSES,
} from "../validator";
import Order, { IOrder } from "../db/models/order.model";
import Product from "../db/models/product.model";
import { paypal } from "../paypal";
import { sendPurchaseReceipt } from "../../../emails";
import { revalidatePath } from "next/cache";
import { computePricing } from "../order-pricing";
import { enforceRateLimit, RATE_LIMITS } from "../rate-limit";
import { reserveStock, restoreStock } from "../inventory";
import { cancelOrder } from "../order-lifecycle";
import { raiseAlert } from "../alerts";
import { amountMatchesOrder, markOrderPaid } from "../order-payment";
import {
  AuthUser,
  canAccessOrder,
  getCurrentUser,
  requireUser,
} from "../auth/guards";

/**
 * DISPLAY ONLY (used by the cart store to show running totals).
 * The authoritative calculation happens again on the server in createOrderFromCart.
 */
export const calcDeliveryDateAndPrice = async ({
  items,
  shippingAddress,
  deliveryDateIndex,
}: {
  deliveryDateIndex?: number;
  items: OrderItem[];
  shippingAddress?: ShippingAddress;
}) => {
  return {
    AVAILABLE_DELIVERY_DATES,
    ...computePricing({
      items,
      hasShippingAddress: !!shippingAddress,
      deliveryDateIndex,
    }),
  };
};

// Loads an order and makes sure the signed-in user may use it.
async function loadOrderForUser(
  orderId: string,
  user: AuthUser,
  { ownerOnly = false }: { ownerOnly?: boolean } = {},
) {
  if (!isObjectId(orderId)) throw new Error("Order not found");
  await connectToDatabase();
  const order = await Order.findById(orderId);
  // Same message for "missing" and "not yours": do not reveal which order IDs exist.
  if (!order) throw new Error("Order not found");
  const allowed = ownerOnly
    ? String(order.user) === user.id
    : canAccessOrder(order, user);
  if (!allowed) throw new Error("Order not found");
  return order;
}

export async function getOrderById(orderId: string): Promise<IOrder | null> {
  const user = await getCurrentUser();
  if (!user || !isObjectId(orderId)) return null;
  await connectToDatabase();
  const order = await Order.findById(orderId);
  if (!order || !canAccessOrder(order, user)) return null;
  return JSON.parse(JSON.stringify(order));
}

export type MyOrderSummary = {
  _id: string;
  createdAt: string;
  totalPrice: number;
  isPaid: boolean;
  paidAt?: string;
  isDelivered: boolean;
  deliveredAt?: string;
  isCancelled: boolean;
  isRefunded: boolean;
  refundAmount?: number;
  paymentMethod: string;
  paymentStatus?: string;
  itemCount: number;
};

export async function getMyOrders(rawInput?: {
  page?: unknown;
  limit?: unknown;
  status?: unknown;
  sort?: unknown;
}): Promise<{
  orders: MyOrderSummary[];
  page: number;
  limit: number;
  totalOrders: number;
  totalPages: number;
  status: (typeof ORDER_HISTORY_STATUSES)[number];
  sort: (typeof ORDER_HISTORY_SORTS)[number];
}> {
  const user = await requireUser();
  const parsed = MyOrdersQuerySchema.parse(rawInput ?? {});

  const filter: Record<string, unknown> = { user: user.id };
  switch (parsed.status) {
    case "paid":
      filter.isPaid = true;
      filter.isCancelled = { $ne: true };
      break;
    case "unpaid":
      filter.isPaid = false;
      filter.isCancelled = { $ne: true };
      break;
    case "processing":
      filter.isDelivered = false;
      filter.isCancelled = { $ne: true };
      break;
    case "delivered":
      filter.isDelivered = true;
      filter.isCancelled = { $ne: true };
      break;
    case "cancelled":
      filter.isCancelled = true;
      break;
    case "all":
    default:
      break;
  }

  await connectToDatabase();
  const totalOrders = await Order.countDocuments(filter);
  const totalPages = Math.max(1, Math.ceil(totalOrders / parsed.limit));
  const safePage = Math.min(parsed.page, totalPages);

  const docs = await Order.find(filter)
    .sort({ createdAt: parsed.sort === "oldest" ? 1 : -1 })
    .skip((safePage - 1) * parsed.limit)
    .limit(parsed.limit)
    .select(
      "_id createdAt totalPrice isPaid paidAt isDelivered deliveredAt isCancelled isRefunded refundAmount paymentMethod paymentResult.status items.quantity"
    );

  const orders: MyOrderSummary[] = docs.map((doc) => ({
    _id: String(doc._id),
    createdAt: doc.createdAt ? new Date(doc.createdAt).toISOString() : "",
    totalPrice: doc.totalPrice,
    isPaid: Boolean(doc.isPaid),
    paidAt: doc.paidAt ? new Date(doc.paidAt).toISOString() : undefined,
    isDelivered: Boolean(doc.isDelivered),
    deliveredAt: doc.deliveredAt
      ? new Date(doc.deliveredAt).toISOString()
      : undefined,
    isCancelled: Boolean(doc.isCancelled),
    isRefunded: Boolean(doc.isRefunded),
    refundAmount: doc.refundAmount,
    paymentMethod: doc.paymentMethod,
    paymentStatus: doc.paymentResult?.status,
    itemCount: (doc.items ?? []).reduce((sum, i) => sum + (i.quantity || 0), 0),
  }));

  return {
    orders,
    page: safePage,
    limit: parsed.limit,
    totalOrders,
    totalPages,
    status: parsed.status,
    sort: parsed.sort,
  };
}

export async function createPayPalOrder(orderId: string) {
  try {
    const user = await requireUser();
    await enforceRateLimit(RATE_LIMITS.payment(user.id));
    const order = await loadOrderForUser(orderId, user, { ownerOnly: true });
    if (order.isCancelled) throw new Error("This order was cancelled");
    if (order.paymentMethod !== "PayPal")
      throw new Error("This order is not payable with PayPal");
    if (order.isPaid) throw new Error("Order is already paid");

    // Amount comes from our database, never from the browser.
    const paypalOrder = await paypal.createOrder(order.totalPrice);
    order.paymentResult = {
      id: paypalOrder.id,
      email_address: "",
      status: "",
      pricePaid: "0",
    };
    await order.save();
    return {
      success: true,
      message: "PayPal order created successfully",
      data: paypalOrder.id as string,
    };
  } catch (err) {
    return { success: false, message: formatError(err) };
  }
}

export async function approvePayPalOrder(
  orderId: string,
  data: { orderID: string },
) {
  try {
    const user = await requireUser();
    await enforceRateLimit(RATE_LIMITS.payment(user.id));
    const order = await loadOrderForUser(orderId, user, { ownerOnly: true });

    if (order.isPaid)
      return { success: true, message: "This order is already paid" };
    if (order.isCancelled) throw new Error("This order was cancelled");
    if (order.paymentMethod !== "PayPal")
      throw new Error("This order is not payable with PayPal");
    // The PayPal order must be the one we created for THIS order.
    if (!data?.orderID || data.orderID !== order.paymentResult?.id)
      throw new Error("PayPal order does not match this order");

    const captureData = await paypal.capturePayment(data.orderID);
    const capture = captureData?.purchase_units?.[0]?.payments?.captures?.[0];
    if (
      !captureData ||
      captureData.id !== order.paymentResult?.id ||
      captureData.status !== "COMPLETED" ||
      capture?.status !== "COMPLETED"
    )
      throw new Error("Error in paypal payment");

    if (
      !amountMatchesOrder(
        order,
        capture.amount?.value,
        capture.amount?.currency_code,
      )
    ) {
      await raiseAlert({
        type: "payment_amount_mismatch",
        orderId: String(order._id),
        dedupeKey: `paypal_mismatch:${order._id}:${capture.id}`,
        message: `PayPal capture ${capture.id} for order ${order._id} was ${capture.amount?.value} ${capture.amount?.currency_code} but the order total is ${order.totalPrice} USD. The order was NOT marked paid; check PayPal and refund or fix manually.`,
      });
      throw new Error(
        "Payment amount does not match the order total. Please contact support.",
      );
    }

    const paidOrder = await markOrderPaid(order._id, {
      id: captureData.id,
      status: captureData.status,
      email_address: captureData.payer?.email_address ?? "",
      pricePaid: String(capture.amount.value),
    });

    if (paidOrder) {
      try {
        await sendPurchaseReceipt({ order: paidOrder });
      } catch (emailError) {
        // A failed e-mail must never turn a successful payment into an error.
        console.error("[payments] receipt email failed", emailError);
      }
    }
    revalidatePath(`/account/orders/${orderId}`);
    return {
      success: true,
      message: "Your order has been successfully paid by PayPal",
    };
  } catch (err) {
    return { success: false, message: formatError(err) };
  }
}

// CREATE
export const createOrder = async (clientSideCart: Cart) => {
  try {
    const user = await requireUser();
    await enforceRateLimit(RATE_LIMITS.placeOrder(user.id));
    await connectToDatabase();
    const createdOrder = await createOrderFromCart(clientSideCart, user.id);
    return {
      success: true,
      message: "Order placed successfully",
      data: { orderId: createdOrder._id.toString() },
    };
  } catch (error) {
    return { success: false, message: formatError(error) };
  }
};

/**
 * Builds an order from what the client sent, trusting only product ids, quantities,
 * variant choices, the address, payment method and delivery option.
 * Names, images, prices, shipping, tax, totals and the delivery date are all
 * (re)calculated here from database data.
 */
export const createOrderFromCart = async (
  clientSideCart: Cart,
  userId: string,
) => {
  const input = CreateOrderInputSchema.parse(clientSideCart);

  if (!AVAILABLE_PAYMENT_METHODS.some((pm) => pm.name === input.paymentMethod))
    throw new Error("Invalid payment method");

  const deliveryDateIndex =
    input.deliveryDateIndex ?? AVAILABLE_DELIVERY_DATES.length - 1;
  const deliveryOption = AVAILABLE_DELIVERY_DATES[deliveryDateIndex];
  if (!deliveryOption) throw new Error("Invalid delivery option");

  const productIds = [...new Set(input.items.map((i) => i.product))];
  const products = await Product.find({
    _id: { $in: productIds },
    isPublished: true,
  });
  const productById = new Map(products.map((p) => [p._id.toString(), p]));

  const quantityByProduct = new Map<string, number>();
  const items = input.items.map((item) => {
    const product = productById.get(item.product);
    if (!product)
      throw new Error("A product in your cart is no longer available");
    if (item.size && !product.sizes.includes(item.size))
      throw new Error(
        `Size "${item.size}" is not available for ${product.name}`,
      );
    if (item.color && !product.colors.includes(item.color))
      throw new Error(
        `Color "${item.color}" is not available for ${product.name}`,
      );
    quantityByProduct.set(
      item.product,
      (quantityByProduct.get(item.product) ?? 0) + item.quantity,
    );
    return {
      clientId: item.clientId,
      product: item.product,
      name: product.name,
      slug: product.slug,
      image: product.images[0],
      category: product.category,
      price: round2(product.price),
      countInStock: product.countInStock,
      quantity: item.quantity,
      size: item.size,
      color: item.color,
    };
  });

  // Stock is checked across all lines of the same product.
  for (const [productId, quantity] of quantityByProduct) {
    const product = productById.get(productId)!;
    if (product.countInStock < quantity)
      throw new Error(
        product.countInStock === 0
          ? `"${product.name}" is out of stock`
          : `Only ${product.countInStock} of "${product.name}" left in stock`,
      );
  }

  // Take the stock FIRST with atomic conditional updates (see src/lib/inventory.ts).
  // The check above is only for friendly messages; this is what prevents overselling.
  const reservation = await reserveStock(items);
  if (!reservation.ok) {
    const name = productById.get(reservation.productId)?.name ?? "A product";
    throw new Error(
      `"${name}" just sold out or does not have enough stock left. Please update your cart.`,
    );
  }

  const pricing = computePricing({
    items,
    hasShippingAddress: true,
    deliveryDateIndex,
  });

  let created;
  try {
    const order = OrderInputSchema.parse({
      user: userId,
      items,
      shippingAddress: input.shippingAddress,
      paymentMethod: input.paymentMethod,
      itemsPrice: pricing.itemsPrice,
      shippingPrice: pricing.shippingPrice,
      taxPrice: pricing.taxPrice,
      totalPrice: pricing.totalPrice,
      expectedDeliveryDate: calculateFutureDate(deliveryOption.daysToDeliver),
    });
    created = await Order.create({ ...order, stockReserved: true });
  } catch (error) {
    // Order could not be saved: give the reserved stock back.
    await restoreStock(items);
    throw error;
  }
  return created;
};

/**
 * A customer cancels their own order. Allowed while the order is unpaid and (for Cash on Delivery)
 * not yet confirmed by staff; everything else goes through support. See src/lib/order-lifecycle.ts.
 */
export async function cancelMyOrder(orderId: string) {
  try {
    const user = await requireUser();
    await enforceRateLimit(RATE_LIMITS.payment(user.id));
    const order = await loadOrderForUser(orderId, user, { ownerOnly: true });
    const result = await cancelOrder(String(order._id), {
      by: user.id,
      reason: "Cancelled by customer",
      requireUnconfirmedCod: true,
    });
    if (!result.ok) throw new Error(result.reason);
    revalidatePath(`/account/orders/${orderId}`);
    revalidatePath("/account/orders");
    return { success: true, message: "Your order has been cancelled" };
  } catch (err) {
    return { success: false, message: formatError(err) };
  }
}
