import { resolve } from "node:path";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { nodePolyfills } from "vite-plugin-node-polyfills";

const shim = (name: string) => resolve(__dirname, "node_modules/vite-plugin-node-polyfills/shims", name);

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    nodePolyfills({ include: ["buffer", "crypto", "stream", "util", "events", "process", "vm"] }),
  ],
  resolve: {
    alias: {
      // The SDK is linked from ../off-chain; polyfill shims injected into its
      // dependencies must resolve from this app.
      "vite-plugin-node-polyfills/shims/buffer": shim("buffer"),
      "vite-plugin-node-polyfills/shims/global": shim("global"),
      "vite-plugin-node-polyfills/shims/process": shim("process"),
    },
    // ...and share this app's single copy of Mesh.
    dedupe: ["@meshsdk/core", "@meshsdk/common", "@meshsdk/transaction", "@meshsdk/wallet", "@meshsdk/core-cst"],
  },
  server: { port: 5173, fs: { allow: [".."] } },
  build: { target: "es2022", chunkSizeWarningLimit: 8000 },
});
