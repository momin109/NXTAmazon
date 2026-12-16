import { Resend } from "resend";
import PurchaseReceiptEmail from "./purchase-receipt";
import { IOrder } from "@/lib/db/models/order.model";
import { SENDER_EMAIL, SENDER_NAME } from "@/lib/constants";

// Created lazily so a missing RESEND_API_KEY fails the e-mail send (which callers handle),
// not the import of every module that uses e-mail.
const getResend = () => new Resend(process.env.RESEND_API_KEY as string);

export const sendPurchaseReceipt = async ({ order }: { order: IOrder }) => {
  // The SDK reports failures in `error` instead of throwing: surface them (callers handle the throw).
  const { error } = await getResend().emails.send({
    from: `${SENDER_NAME} <${SENDER_EMAIL}>`,
    to: (order.user as { email: string }).email,
    subject: `Order  Confirmation`,
    react: <PurchaseReceiptEmail order={order} />,
  });
  if (error) throw new Error(error.message);
};

export const sendAdminAlert = async ({
  to,
  subject,
  text,
}: {
  to: string[];
  subject: string;
  text: string;
}) => {
  const { error } = await getResend().emails.send({
    from: `${SENDER_NAME} <${SENDER_EMAIL}>`,
    to,
    subject,
    text,
  });
  if (error) throw new Error(error.message);
};
