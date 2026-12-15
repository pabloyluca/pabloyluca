/** Money is stored in integer MXN centavos. Times are ISO 8601 with timezone. */
export type Role = "OWNER" | "ADMIN" | "KITCHEN";
export const posMethods = { cash: "Efectivo", transfer: "Transferencia", card: "Tarjeta", mercadopago: "Mercado Pago" } as const;
export type PosMethod = keyof typeof posMethods;
export type Channel =
  | "pos"
  | "store"
  | "whatsapp"
  | "uber"
  | "rappi"
  | "didi"
  | "other";
export type Mode = "pickup" | "delivery";
export type OrderStatus =
  | "pending"
  | "confirmed"
  | "preparing"
  | "baking"
  | "ready"
  | "dispatched"
  | "delivered"
  | "picked_up"
  | "cancelled"
  | "review";
export interface Product {
  promoImage?: string;
  isNew?: boolean;
  slug?: string | null;
  sizeCm?: number;
  category?: string;
  cheeseMode?: "none" | "swap" | "native";
  dietClass?: "plant" | "option" | "vegan";
  dietVerified?: boolean;
  canSwap?: boolean;
  standardAvailable?: boolean;
  stockPortions?: { standard: import("./stock-availability").StockPortion[]; vegan?: import("./stock-availability").StockPortion[] };
  veganAvailable?: boolean;
  cheeseLabels?: string[];
  id: string;
  name: string;
  description: string;
  price: number;
  image: string;
  ingredients: string[];
  removable: string[];
  available: boolean;
  archived: boolean;
  position: number;
}
export interface Settings {
  miaRevision?: number;
  mia?: import("./pizza-mia").MiaConfig;
  heroVersions?: import("./hero").HeroVersions;
  directEnabled?: boolean;
  minimumWeb?: number;
  pickupMinutes?: number;
  deliveryMinutes?: number;
  pickupLocation?: string;
  veganSurcharge?: number;
  open: boolean;
  pickup: boolean;
  delivery: boolean;
  ovenMinutes: number;
  ovenCapacity: number;
  ovenCapacityConfigured?: boolean;
  temperature: number;
  maxActiveUnits: number;
  limitDough: boolean;
  homeTitle: string;
  homeDescription: string;
  banner: string;
  hours: string;
  businessName: string;
  notificationEmail: string;
  notifications: Record<string, boolean>;
}
export interface Zone {
  id: string;
  name: string;
  fee: number;
  postcodes: string[];
  enabled: boolean;
}
export interface Promotion {
  webOnly?: boolean;
  id: string;
  code: string;
  percent: number;
  enabled: boolean;
}
export interface Menu {
  mia?: import("./pizza-mia").MiaMenu;
  doughRefreshMs?: number | null;
  paymentNotice?: string;
  commercial?: import("./sales-channels").StorefrontChannels;
  products: Product[];
  settings: Pick<
    Settings,
    | "open"
    | "pickup"
    | "delivery"
    | "directEnabled" | "minimumWeb" | "pickupMinutes" | "deliveryMinutes" | "pickupLocation"
    | "veganSurcharge"
    | "homeTitle"
    | "homeDescription"
    | "banner"
    | "hours"
    | "businessName"
  > & { hero?: import("./hero").HeroContent };
  zones: Zone[];
  promotions: Promotion[];
}
export interface CartLine {
  mia?: import("./pizza-mia").MiaSelection;
  cheese?: "vegan";
  productId: string;
  quantity: number;
  removed: string[];
  note: string;
}
export interface CheckoutInput {
  expectedTotal?: number;
  items: CartLine[];
  name: string;
  phone: string;
  email?: string;
  mode: Mode;
  address?: string;
  postcode?: string;
  zoneId?: string;
  references?: string;
  notes?: string;
  promoCode?: string;
}
export interface CheckoutResult {
  flow?: "bricks" | "pro";
  id: string;
  token: string;
  number: number;
  total: number;
  subtotal: number;
  fee: number;
  discount: number;
  expiresAt: string;
  status: OrderStatus;
}
export interface Tracking {
  stripeAttempt: boolean;
  flow?: "bricks" | "pro";
  estimatedAt?: string | null;
  address: string;
  paid: number;
  products: {
    name: string;
    quantity: number;
    cheese: string | null;
    note: string;
    mia?: ReturnType<typeof import("./mia-preparation").miaSummary>;
  }[];
  paymentId: string|null;
  challenge: {externalResourceURL:string; creq:string}|null;
  attempt: boolean;
  refunded: number;
  eta: string|null;
  number: number;
  status: OrderStatus;
  mode: Mode;
  paymentStatus: string;
  updatedAt: string;
}
export interface Unit {
  productId?: string;
  mia?: import("./pizza-mia").MiaPart[];
  miaSizeCm?: number;
  miaFinance?: { version: string; basePrice: number; extraPrice: number; cost: number; partial: boolean };
  cheese?: "swap" | "native" | null;
  cheeseSupplement?: number;
  id: string;
  image?: string;
  name: string;
  removed: string[];
  note: string;
  status: "queued" | "baking" | "ready";
  startedAt: string | null;
  endsAt: string | null;
}
export interface KitchenOrder {
  channel?: string;
  externalPos?: { platform: import("./sales-channels").PlatformId; folio: string } | null;
  uber?: { code:string; readyAt:string | null; source:string; readySync:string | null } | null;
  id: string;
  number: number;
  status: OrderStatus;
  mode: Mode;
  paymentStatus: string;
  paidAt: string;
  stageEndedAt?: string | null;
  units: Unit[];
}
export interface KitchenData {
  orders: KitchenOrder[];
  settings: Pick<
    Settings,
    "ovenMinutes" | "ovenCapacity" | "temperature" | "open"
  >;
}
export type MotherFormula =
  | { kind: "masa"; version: string; balls: number; flourGrams: number; waterMl: number; waterC: number; yeastTsp: number; saltTbsp: number; hydration: number; ballGrams: number; targetCm: number; steps: string[] }
  | { kind: "salsa"; tomatoId: string; tomatoGrams: number; basilId: string; oilId: string; basilGrams: number | null; oilMl: number | null; yieldGrams: number | null };
export interface Ingredient {
  motherFormula?: MotherFormula | null;
  cheeseRole?: "base" | "vegan" | null;
  referencePrice?: number | null;
  id: string;
  name: string;
  unit: "g" | "ml" | "pz";
  stock: number;
  minimum: number;
  supplier: string;
  purchaseQuantity: number;
  purchasePrice: number;
  purchaseDate: string | null;
  purchaseUnit: string;
  presentation: string;
  unitCost: number | null;
}
export interface RecipeItem {
  ingredientId: string;
  quantity: number;
  unit: string;
  category: "masa" | "salsa" | "toppings" | "empaque" | "otros";
}
export interface Recipe {
  motherCost?: number;
  packagingCost?: number;
  toppingCost?: number;
  costUpdatedAt?: string | null;
  costPending?: boolean;
  productId: string;
  complete: boolean;
  items: RecipeItem[];
  cost: number | null;
  partialCost: number;
}
export interface Dough {
  revision: string;
  available: number;
  effectiveStatus: string;
  id: string;
  preparedAt: string;
  flour: number;
  hydration: number;
  yeast: number;
  salt: number;
  ballWeight: number;
  balls: number;
  remaining: number;
  held?: number;
  used?: number;
  waste?: number;
  fermentStart: string;
  fermentHours: number;
  expiresAt: string;
  status: string;
}
export interface Expense {
  id: string;
  name: string;
  category: string;
  amount: number;
  date: string;
  receipt: string;
}
export interface FinanceSale {
  id: string;
  date: string;
  channel: Channel;
  gross: number;
  discount: number;
  refund: number;
  fee: number | null;
  cost: number | null;
  units: number;
  productSales: { name: string; quantity: number; amount: number }[];
}
export interface ChannelConfig {
  presentation?: Partial<
    import("./sales-channels").DirectBanner &
      import("./sales-channels").PlatformCard
  >;
  productPrices?: Record<string, number>;
  id: Channel;
  name: string;
  commission: number | null;
}
export interface AdminOrder extends KitchenOrder {
  externalCommission?: number | null;
  incomeHistory?: {actor: string; date: string; previous: number; amount: number; reason: string}[];
  posReceipt?: { subtotal: number; discount: number; surcharge: number; method: PosMethod; operator: string } | null;
  total: number;
  name: string;
  phone: string;
  email: string;
  address: string;
  references: string;
  notes: string;
  createdAt: string;
}
export interface Movement {
  batchId?: string | null;
  id: string;
  ingredientId: string;
  type: string;
  quantity: number;
  date: string;
  reason: string;
}
export interface Purchase {
  id: string;
  ingredientId: string;
  quantity: number;
  unit: string;
  price: number;
  date: string;
  supplier: string;
}
export interface AdminData {
  mia?: { revision: number; config: import("./pizza-mia").MiaConfig; sandbox: boolean };
  doughRefreshMs?: number | null;
  uberReviews?: {id:string; code:string|null; issue:string}[];
  purchases: Purchase[];
  settings: Settings;
  products: Product[];
  zones: Zone[];
  promotions: Promotion[];
  orders: AdminOrder[];
  ingredients: Ingredient[];
  recipes: Recipe[];
  dough: Dough[];
  expenses: Expense[];
  sales: FinanceSale[];
  channels: ChannelConfig[];
  movements: Movement[];
}
export interface PaymentUpdate {
  provider?: "stripe" | "mercadopago";
  attemptId?: string;
  eventId: string;
  paymentId: string;
  orderId: string;
  status:
    | "approved"
    | "pending"
    | "rejected"
    | "cancelled"
    | "refunded"
    | "charged_back"
    | "processing"
    | "disputed";
  method?: string;
  taxes?: number;
  net?: number;
  creditedAt?: string;
  providerCreatedAt?: string;
  environment?: "test" | "production";
  challenge?: {externalResourceURL:string;creq:string};
  amount: number;
  currency: string;
  refunded?: number;
  fee?: number;
  updatedAt: string;
}
export interface Notification {
  id: string;
  type: string;
  to: string;
  subject: string;
  orderId: string | null;
  payload: {
    number?: number;
    token?: string;
    total?: number;
    mode?: Mode;
    products?: string[];
    detail?: string;
  };
  attempts: number;
  createdAt: string;
}
