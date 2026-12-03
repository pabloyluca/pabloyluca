import { after } from "next/server";
import { drainUberEvents, syncUberReady } from "@/lib/domain/uber-orders";
import { printHandler } from "@/lib/integrations/print-agent";

export const POST = printHandler(false, () => after(async () => {
  await drainUberEvents();
  await syncUberReady();
}));
