/** All money is integer cents. Purchases are positive on an Order; Monarch spend is negative. */
export type Cents = number;
export type Retailer = "walmart" | "samsclub";
export type IsoDate = string; // YYYY-MM-DD

export interface OrderLine {
  id: string;
  productId: string;
  name: string;
  quantity: number;
  /** Line total after item-level discounts, before tax. */
  amount: Cents;
  /** Retailer department / category label, used for category mapping. */
  department: string;
}

export interface Shipment {
  id: string;
  /** Amount charged for this shipment, incl. its share of tax. */
  charged: Cents;
  lineIds: string[];
}

export type PaymentMethod = "card" | "giftcard" | "ebt" | "rewards" | "other";
export interface Payment {
  method: PaymentMethod;
  amount: Cents;
}

export interface Order {
  retailer: Retailer;
  id: string;
  url: string;
  kind: "purchase" | "refund";
  channel: "online" | "instore";
  orderDate: IsoDate;
  lines: OrderLine[];
  tax: Cents;
  tip: Cents;
  fees: Cents;
  /** Order-level promotions, as a negative number (0 when none). */
  discounts: Cents;
  /** Grand total of the order (lines + tax + tip + fees + discounts). */
  total: Cents;
  shipments?: Shipment[];
  /** Payment breakdown, when the retailer exposes it. */
  payments?: Payment[];
}

export interface Transaction {
  id: string;
  accountId: string;
  merchantName: string;
  /** Monarch convention: spend negative, credits positive. */
  amount: Cents;
  date: IsoDate;
  categoryId: string;
  notes: string;
  tagIds: string[];
}
