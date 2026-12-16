import { AVAILABLE_DELIVERY_DATES, TAX_RATE } from "./constants";
import { round2 } from "./utils";

/**
 * Single source of truth for order totals. Used by the cart (display only)
 * and by the server when an order is created (authoritative).
 */
export function computePricing({
  items,
  hasShippingAddress,
  deliveryDateIndex,
}: {
  items: { price: number; quantity: number }[];
  hasShippingAddress: boolean;
  deliveryDateIndex?: number;
}) {
  const index =
    deliveryDateIndex === undefined
      ? AVAILABLE_DELIVERY_DATES.length - 1
      : deliveryDateIndex;
  const deliveryDate = AVAILABLE_DELIVERY_DATES[index];

  const itemsPrice = round2(
    items.reduce((acc, item) => acc + item.price * item.quantity, 0)
  );

  const shippingPrice =
    !hasShippingAddress || !deliveryDate
      ? undefined
      : deliveryDate.freeShippingMinPrice > 0 &&
          itemsPrice >= deliveryDate.freeShippingMinPrice
        ? 0
        : deliveryDate.shippingPrice;

  const taxPrice = !hasShippingAddress ? undefined : round2(itemsPrice * TAX_RATE);

  const totalPrice = round2(
    itemsPrice +
      (shippingPrice ? round2(shippingPrice) : 0) +
      (taxPrice ? round2(taxPrice) : 0)
  );

  return { deliveryDateIndex: index, itemsPrice, shippingPrice, taxPrice, totalPrice };
}
