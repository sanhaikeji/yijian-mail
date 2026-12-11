import { defineConfig } from "vite";

export default defineConfig({
  root: ".",
  publicDir: "public",
  build: {
    outDir: "dist",
    emptyOutDir: true,
    rollupOptions: {
      input: "index.html",
    },
  },
  server: {
    port: 4317,
    strictPort: true,
    host: "127.0.0.1",
  },
  preview: {
    port: 4318,
    strictPort: true,
    host: "127.0.0.1",
  },
});