import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
// @ts-expect-error plain ESM build script without types
import { buildManifest } from "./scripts/deployment.mjs";

/** In `vite dev` only: serve the same imd-deployment.json the build emits (asset list empty). */
const devManifest = (): Plugin => ({
  name: "imd-dev-manifest",
  apply: "serve",
  configureServer(server) {
    server.middlewares.use("/imd-deployment.json", (_req, res) => {
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify(buildManifest([])));
    });
  },
});

export default defineConfig({
  base: "./",
  plugins: [react(), devManifest()],
  build: {
    outDir: "dist",
    emptyOutDir: true,
    assetsInlineLimit: 0,
    chunkSizeWarningLimit: 1500,
    rollupOptions: { output: { manualChunks: (id) => (id.includes("node_modules/three") ? "three" : id.includes("node_modules") ? "vendor" : undefined) } },
  },
  test: { environment: "jsdom", testTimeout: 30_000, include: ["tests/**/*.test.{ts,tsx}"] },
} as never);
