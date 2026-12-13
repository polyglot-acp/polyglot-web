import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

const devProxyTarget = process.env.VITE_DEV_PROXY_TARGET?.trim();

export default defineConfig({
  plugins: [tailwindcss(), react()],
  server: devProxyTarget
    ? {
        proxy: {
          "/v1": {
            target: devProxyTarget,
            changeOrigin: true,
            secure: true,
            ws: true,
          },
        },
      }
    : undefined,
  build: {
    target: "es2022",
    sourcemap: false,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (
            id.includes("node_modules/react/") ||
            id.includes("node_modules/react-dom/") ||
            id.includes("node_modules/scheduler/")
          ) {
            return "react";
          }
          if (
            id.includes("node_modules/@radix-ui/") ||
            id.includes("node_modules/cmdk/") ||
            id.includes("node_modules/sonner/") ||
            id.includes("node_modules/motion/") ||
            id.includes("node_modules/framer-motion/")
          ) {
            return "ui-primitives";
          }
          if (
            id.includes("node_modules/marked/") ||
            id.includes("node_modules/dompurify/") ||
            id.includes("node_modules/katex/") ||
            id.includes("node_modules/highlight.js/") ||
            id.includes("node_modules/anser/")
          ) {
            return "markdown";
          }
        },
      },
    },
  },
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: "./src/test/setup.ts",
  },
});
