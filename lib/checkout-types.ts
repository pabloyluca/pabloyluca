export type CheckoutFlags = Record<"express" | "apple_pay" | "google_pay" | "link" | "brick", boolean>;
export type ProviderStatus = {
  configured: boolean;
  connection: string;
  environment: string;
  methods: string[];
  domain: string;
  webhook: string | null;
  reconciliation: string | null;
  errors: string[];
};
export type PaymentControlData = {
  flags: CheckoutFlags;
  brickRequired: boolean;
  stripe: ProviderStatus;
  mercadopago: ProviderStatus;
  funnel: { started: number; completed: number; abandoned: number; seconds: number | null; available: number; cancelled: number; failed: number; selected: number; attempts: number };
  sales: { provider: string; method: string; device: string; count: number; gross: number; refunded: number; fee: number | null; net: number | null }[];
  transactions: {
    number: number; paid: string; provider: string; method: string; gross: number;
    fee: number | null; net: number | null; refunded: number; reconciliation: string;
  }[];
  reviews: { number: string; reason: string; provider: string }[];
};
