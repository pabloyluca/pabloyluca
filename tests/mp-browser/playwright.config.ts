import { defineConfig } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import base from "../../playwright.config";
const fixtureSecret = process.env.MP_QA_SIGNATURE || randomUUID();
process.env.MP_QA_SIGNATURE = fixtureSecret;

const agentToken = process.env.PL_QA_PRINT_TOKEN || randomUUID();
process.env.PL_QA_PRINT_TOKEN = agentToken;
export default defineConfig({
  ...base,
  testDir: ".",
  testMatch: "bricks.browser.ts",
  outputDir: "../../test-results/mp-browser",
  use: { ...base.use, baseURL: "http://localhost:3224", trace: "off" },
  webServer: {
    command:
      "node --require ./tests/mp-browser/provider.cjs node_modules/next/dist/bin/next start --hostname localhost --port 3224",
    cwd: resolve("."),
    url: "http://localhost:3224",
    reuseExistingServer: false,
    env: {
      COMMERCE_MODE: "sandbox",
      PABLO_DATA_DIR: "memory://",
      APP_URL: "https://checkout.example.invalid",
      MP_CHECKOUT_FLOW: "bricks",
      PRINT_AGENT_TOKEN: agentToken,
      MP_ENVIRONMENT: "test",
      MP_TEST_ACCESS_TOKEN:
        (process.env.PL_QA_BRICK_WRONG_PAIR === "1" ? "APP_USR-" : "TEST-") +
        randomUUID(),
      MP_TEST_PUBLIC_KEY: "TEST-" + randomUUID(),
      MP_TEST_COLLECTOR_ID: "55",
      MP_TEST_WEBHOOK_SECRET: fixtureSecret,
      ENABLE_REAL_PAYMENTS: "false",
    },
  },
});
