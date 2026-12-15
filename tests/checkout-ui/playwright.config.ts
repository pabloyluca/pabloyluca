import { defineConfig } from "@playwright/test";
import base from "../../playwright.config";
const baseURL = "http://127.0.0.1:3289";
const webkit = process.env.PL_QA_WEBKIT === "1";
export default defineConfig({
  ...base, testDir: ".", testMatch: "checkout.browser.ts", outputDir: "../../.sandbox/checkout-ui",
  timeout: 160000, expect: { timeout: 30000 },
  use: { ...base.use, baseURL, trace: "off", ...(webkit ? {
    browserName:"webkit" as const, channel:undefined, isMobile:true, hasTouch:true,
    viewport:{width:390,height:844},
  } : {}) },
  webServer: {
    command: "node node_modules/next/dist/bin/next start --hostname 127.0.0.1 --port 3289",
    cwd: process.cwd(), url: baseURL, reuseExistingServer: false, timeout: 120000,
    env: {
      PABLO_DATA_DIR: "memory://", COMMERCE_MODE: "sandbox", APP_URL: baseURL,
      MP_ENVIRONMENT: "", ENABLE_REAL_PAYMENTS: "false", ENABLE_STRIPE_LIVE: "false",
    },
  },
});
