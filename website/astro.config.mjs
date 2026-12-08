import { defineConfig } from "astro/config";
import react from "@astrojs/react";
import tailwindcss from "@tailwindcss/vite";
import path from "node:path";

const repoRoot = path.resolve(import.meta.dirname, "..");
const appSource = path.join(repoRoot, "src");

export default defineConfig({
  output: "static",
  devToolbar: { enabled: false },
  integrations: [react()],
  vite: {
    plugins: [
      {
        name: "swapper-app-image-urls",
        enforce: "pre",
        resolveId(source, importer) {
          if (!importer || !/\.[jt]sx?$/.test(importer) || !/\.(?:png|jpe?g|webp|svg)$/.test(source)) return;
          const fromApp = path.relative(appSource, importer);
          if (fromApp.startsWith("..") || path.isAbsolute(fromApp)) return;
          // Shared desktop components expect Vite URL strings, not Astro image metadata.
          return this.resolve(`${source}?url`, importer, { skipSelf: true });
        },
      },
      tailwindcss(),
    ],
    resolve: {
      alias: {
        "@": appSource,
      },
      dedupe: ["react", "react-dom"],
    },
    server: {
      fs: {
        allow: [repoRoot],
      },
    },
  },
});
