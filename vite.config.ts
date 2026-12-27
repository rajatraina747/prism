import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import path from "path";
import { shipped } from "./scripts/shipped.ts";

const isTauri = !!process.env.TAURI_ENV_PLATFORM;

export default defineConfig({
  // Use relative paths so Tauri can load assets from the local filesystem.
  // PAGES_BASE is the GitHub Pages demo's path (/prism/), set by deploy-web.yml.
  base: isTauri ? "./" : process.env.PAGES_BASE || "/",
  server: {
    // Loopback only: "::" served the source and the demo to the whole LAN,
    // and an older dev server let any website read its responses.
    host: "127.0.0.1",
    port: 8080,
    strictPort: true,
    hmr: {
      overlay: false,
    },
  },
  plugins: [react(), tailwindcss()],
  define: { SHIPPED: shipped() },
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "./src"),
    },
  },
  build: {
    // Tauri uses Chromium on Windows, WebKitGTK on Linux and the system's
    // WebKit on macOS. Tailwind 4 needs Safari 16.4, which is macOS 13.3
    // (bundle.macOS.minimumSystemVersion).
    target: isTauri ? "safari16.4" : "baseline-widely-available",
  },
  // Only VITE_ variables reach the page. TAURI_ was here too, which would
  // have inlined TAURI_SIGNING_PRIVATE_KEY (set in the release build's
  // environment) into the bundle the moment any code read import.meta.env
  // whole (REVIEW 2026-09-28). The page reads no TAURI_ variable.
  envPrefix: ["VITE_"],
});
