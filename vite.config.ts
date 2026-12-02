import { resolve } from "node:path"
import tailwindcss from "@tailwindcss/vite"
import react from "@vitejs/plugin-react"
import { defineConfig } from "vite"

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: { assetsInlineLimit: 1000000 },
  server: {
    proxy: {
      "/admin/api": {
        target: process.env.SELFCLOAK_WORKER_URL || "http://127.0.0.1:8787",
        changeOrigin: false,
      },
    },
  },
  resolve: {
    alias: {
      "@": resolve(import.meta.dirname, "./src"),
    },
  },
})
