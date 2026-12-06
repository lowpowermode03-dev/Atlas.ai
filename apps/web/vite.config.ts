import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: {
    host: true,
    port: 5173,
    strictPort: false,
    allowedHosts: true,
    proxy: {
      "/api": {
        target: process.env.ATLAS_API_URL || "http://localhost:4000",
        changeOrigin: true,
      },
    },
  },
  preview: { host: true, allowedHosts: true },
  build: { outDir: "dist", sourcemap: false },
});
