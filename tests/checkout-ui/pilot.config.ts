import { randomUUID } from "node:crypto";
import { defineConfig } from "@playwright/test";
import base from "../../playwright.config";

const baseURL = "http://127.0.0.1:3291";
const secret = process.env.PL_QA_WEBHOOK ??= randomUUID();
const printer = process.env.PL_QA_PRINT_TOKEN ??= randomUUID();
const expiry = new Date(Date.now() + 3600000).toISOString().replace(/\.\d+Z$/, "Z");
const local = () => randomUUID().replaceAll("-", "");
export default defineConfig({
  ...base, testDir: ".", testMatch: "pilot.browser.ts", outputDir: "../../.sandbox/pilot",
  use: { ...base.use, baseURL, trace:"off", screenshot:"off" },
  webServer: {
    command: "node --require ./tests/checkout-ui/stripe.cjs node_modules/next/dist/bin/next start --hostname 127.0.0.1 --port 3291",
    cwd: process.cwd(), url:baseURL, reuseExistingServer:false,
    env: {
      COMMERCE_MODE:"sandbox", APP_URL:"https://localhost:3291", PABLO_DATA_DIR:"memory://",
      PRINT_AGENT_TOKEN:printer, MP_ENVIRONMENT:"", ENABLE_REAL_PAYMENTS:"false",
      ENABLE_STRIPE_LIVE:"pilot:00000000-0000-4000-8000-000000000001:"+expiry,
      STRIPE_TEST_PUBLIC_KEY:"pk_test_"+local(), STRIPE_TEST_SECRET_KEY:"rk_test_"+local(),
      STRIPE_TEST_ACCOUNT_ID:"acct_"+local(), STRIPE_TEST_WEBHOOK_SECRET:"whsec_"+secret,
    },
  },
});
