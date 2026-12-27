import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import path from "path";
import { shipped } from "./scripts/shipped.ts";

export default defineConfig({
  plugins: [react()],
  define: { SHIPPED: shipped() },
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: ["./src/test/setup.ts"],
    include: ["src/**/*.{test,spec}.{ts,tsx}"],
  },
  resolve: {
    alias: { "@": path.resolve(import.meta.dirname, "./src") },
  },
});
