import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import path from "node:path";
// @ts-expect-error type error without @types/node package
import process from "node:process";
const host = process.env.TAURI_DEV_HOST;

// Builds with the live Dashboard shader (VITE_DASH_SHADER=live) bundle TypeGPU inside `shaders`, which probes
// `new Function` once to JIT its buffer writers. The CSP has no unsafe-eval, so the probe only logs a
// violation; with the JIT off the probe never runs and the plain writers are used. shaders 5.0.1 has no
// public switch for this. Fails the build if an upgrade moves the line.
const shadersWithoutJit = {
  name: "shaders-without-jit",
  transform(code: string, id: string) {
    if (!id.replace(/\\/g, "/").includes("/node_modules/shaders/dist/core/index.js")) return;
    const auto = 'var jitPreference = "auto";';
    if (!code.includes(auto)) throw new Error("shaders: TypeGPU jitPreference moved; update shadersWithoutJit in vite.config.ts");
    return code.replace(auto, 'var jitPreference = "disabled";');
  },
};

// https://vite.dev/config/
export default defineConfig(() => ({
  plugins: [react(), tailwindcss(), shadersWithoutJit],
  resolve: { alias: { "@": path.resolve(import.meta.dirname, "./src") } },

  build: {
    rolldownOptions: {
      input: {
        main: path.resolve(import.meta.dirname, "index.html"),
        remote: path.resolve(import.meta.dirname, "remote.html"),
        "full-app": path.resolve(import.meta.dirname, "full-app.html"),
        "tray-menu": path.resolve(import.meta.dirname, "tray-menu.html"),
      },
    },
  },

  // Vite options tailored for Tauri development and only applied in `tauri dev` or `tauri build`
  //
  // 1. prevent Vite from obscuring rust errors
  clearScreen: false,
  // 2. tauri expects a fixed port, fail if that port is not available
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host
      ? {
          protocol: "ws",
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      // 3. tell Vite to ignore watching `src-tauri`
      ignored: ["**/src-tauri/**"],
    },
  },
}));
