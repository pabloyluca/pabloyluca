import { defineConfig } from "@playwright/test";
import base from "../../playwright.config";

const baseURL = "http://127.0.0.1:3248";
export default defineConfig({
  ...base, testDir: ".", testMatch: "studio.browser.ts", outputDir: "../../.sandbox/mia-studio",
  timeout: 160000, expect: { timeout: 30000 },
  use: { ...base.use, baseURL, trace: "off" },
  webServer: {
    command: "node node_modules/next/dist/bin/next start --hostname 127.0.0.1 --port 3248",
    cwd: process.cwd(), url: baseURL, reuseExistingServer: false, timeout: 120000,
    env: {
      PABLO_DATA_DIR: "memory://", COMMERCE_MODE: "sandbox", APP_URL: baseURL,
      PABLO_UPLOAD_DIR: process.cwd() + "/.sandbox/mia-uploads", PIZZA_MIA_ENABLED: "true",
      MP_ENVIRONMENT: "", ENABLE_REAL_PAYMENTS: "false", ENABLE_STRIPE_LIVE: "false",
    },
  },
});
