import type { OrderStatus } from "./contracts";

export type Address = {
  address: string;
  exterior: string;
  interior: string;
  postcode: string;
  references: string;
};
export type Preferences = { name: string; phone: string; addresses: Address[] };
export type CustomerProfile = Preferences & {
  email: string;
  orders: {
    id: string;
    number: number;
    date: string;
    status: OrderStatus;
    description: string;
  }[];
};
export type CustomerSession = {
  enabled: boolean;
  returning: boolean;
  profile: CustomerProfile | null;
};
