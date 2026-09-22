import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import path from "node:path";

const apiTarget = process.env.VITE_API_TARGET ?? "http://localhost:8010";

const clipboardSafeChunks: Plugin = {
  name: "dagflow-clipboard-safe-chunks",
  augmentChunkHash() {
    return "dagflow-clipboard-safe-v1";
  },
  generateBundle(_options, bundle) {
    for (const output of Object.values(bundle)) {
      if (output.type !== "chunk") continue;
      output.code = output.code.replace(
        /[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g,
        (character) => `\\x${character.charCodeAt(0).toString(16).padStart(2, "0")}`,
      );
    }
  },
};

export default defineConfig({
  // The post-minification hook prevents browser/Windows clipboards from
  // stripping invisible C0 bytes when generated chunks are recreated by hand.
  plugins: [react(), clipboardSafeChunks],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  server: {
    port: 5173,
    proxy: {
      "/api": {
        target: apiTarget,
        changeOrigin: true,
      },
    },
  },
  build: {
    target: "esnext",
    rollupOptions: {
      output: {
        manualChunks: {
          "vendor-react": ["react", "react-dom", "react-router-dom"],
          "vendor-query": ["@tanstack/react-query"],
          "vendor-flow": ["@xyflow/react"],
          "vendor-icons": ["lucide-react"],
        },
      },
    },
  },
  esbuild: {
    // The enterprise delivery path may recreate generated files through the
    // browser clipboard. ASCII output keeps control/bidi characters escaped
    // instead of emitting invisible bytes that Windows can strip on paste.
    charset: "ascii",
    drop: ["console", "debugger"],
  },
});
