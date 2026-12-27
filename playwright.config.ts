import { defineConfig } from "@playwright/test";

const baseURL = "http://127.0.0.1:3215";
export default defineConfig({
  testDir: "./e2e",
  workers: 1,
  forbidOnly: true,
  use: { baseURL, screenshot: "only-on-failure" },
  expect: { timeout: 10000 },
  projects: [
    { name: "desktop", use: { viewport: { width: 1400, height: 900 } } },
    {
      name: "phone",
      testMatch: /public.spec.ts/,
      use: {
        viewport: { width: 390, height: 844 },
        isMobile: true,
        hasTouch: true,
      },
    },
  ],
  webServer: [
    {
      command: "PORT=3215 npm run preview:portfolio",
      url: baseURL + "/api/ready",
    },
    {
      command: "node --import tsx e2e/workspace.ts",
      url: "http://127.0.0.1:3216/api/live",
      gracefulShutdown: { signal: "SIGTERM", timeout: 5000 },
    },
  ],
});
