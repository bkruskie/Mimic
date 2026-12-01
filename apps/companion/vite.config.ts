import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";
import { VitePWA } from "vite-plugin-pwa";

/**
 * PDF.js (studio only, for PDF handouts) fetches a few files by name at run time: decoders for some scanned images,
 * a colour profile, and their licences. They are served from pdfjs/ beside the pages, copied from pdfjs-dist as it
 * is installed, and are never precached for players (see the workbox settings below).
 */
const PDFJS_FILES: Record<string, string> = {
  "jbig2.wasm": "wasm/jbig2.wasm",
  "openjpeg.wasm": "wasm/openjpeg.wasm",
  "qcms_bg.wasm": "wasm/qcms_bg.wasm",
  "CGATS001Compat-v2-micro.icc": "iccs/CGATS001Compat-v2-micro.icc",
  "LICENSE": "LICENSE",
  "LICENSE_JBIG2": "wasm/LICENSE_JBIG2",
  "LICENSE_OPENJPEG": "wasm/LICENSE_OPENJPEG",
  "LICENSE_QCMS": "wasm/LICENSE_QCMS",
  "LICENSE_ICC": "iccs/LICENSE",
};
function pdfjsFiles(): Plugin {
  const root = dirname(createRequire(import.meta.url).resolve("pdfjs-dist/package.json"));
  const read = (name: string) => readFileSync(join(root, PDFJS_FILES[name]!));
  return {
    name: "mimicbox-pdfjs-files",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const name = /\/pdfjs\/([\w.-]+)$/.exec(req.url?.split("?")[0] ?? "")?.[1];
        if (!name || !PDFJS_FILES[name]) return next();
        res.setHeader("content-type", name.endsWith(".wasm") ? "application/wasm" : "application/octet-stream");
        res.end(read(name));
      });
    },
    generateBundle() {
      for (const name of Object.keys(PDFJS_FILES)) this.emitFile({ type: "asset", fileName: `pdfjs/${name}`, source: read(name) });
    },
  };
}

export default defineConfig({
  // Relative paths so the built app runs from any folder or host (Cloudflare Pages, a USB stick, a preview link).
  base: "./",
  plugins: [
    react(),
    pdfjsFiles(),
    VitePWA({
      registerType: "autoUpdate",
      injectRegister: false,
      manifest: {
        name: "Mimic Box",
        short_name: "Mimic Box",
        description: "A free character sheet that lives on your device.",
        theme_color: "#241A26",
        background_color: "#241A26",
        display: "standalone",
        orientation: "portrait",
        start_url: ".",
        scope: ".",
        icons: [
          { src: "icon-192.png", sizes: "192x192", type: "image/png" },
          { src: "icon-512.png", sizes: "512x512", type: "image/png" },
          { src: "icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
          { src: "icon.svg", sizes: "any", type: "image/svg+xml" },
        ],
      },
      workbox: {
        // Precache everything, including the spell list and the 3D dice (three.js and dice/*.bin), so the sheet works fully
        // offline after the first visit.
        globPatterns: ["**/*.{js,css,html,svg,png,woff2,json,bin}"],
        // Except the DM's bestiary and the demo campaign: players never need them. The studio fetches them when it's
        // online, and this keeps them on the DM's device for play without internet.
        // And PDF.js, which only the studio uses, to turn a DM's PDF handouts into pictures: the studio fetches it
        // in the background while online (prefetchPdfReader) and it is kept the same way.
        globIgnores: ["**/monsters-*.js", "**/demoCampaign-*.js", "**/pdfjsReader-*.js", "**/pdf.worker*.js", "pdfjs/**"],
        runtimeCaching: [
          {
            urlPattern: ({ url }) => /\/assets\/monsters-[^/]*\.js$/.test(url.pathname),
            handler: "CacheFirst",
            options: { cacheName: "mimicbox-bestiary", expiration: { maxEntries: 4 } },
          },
          {
            urlPattern: ({ url }) => /\/assets\/demoCampaign-[^/]*\.js$/.test(url.pathname),
            handler: "CacheFirst",
            options: { cacheName: "mimicbox-demo", expiration: { maxEntries: 2 } },
          },
          {
            urlPattern: ({ url }) => /\/assets\/(pdfjsReader|pdf\.worker)[^/]*\.js$/.test(url.pathname) || /\/pdfjs\/[\w.-]+$/.test(url.pathname),
            handler: "CacheFirst",
            options: { cacheName: "mimicbox-pdf", expiration: { maxEntries: 16 } },
          },
        ],
        maximumFileSizeToCacheInBytes: 4 * 1024 * 1024,
        navigateFallback: "index.html",
        navigateFallbackDenylist: [/studio\.html/, /display\.html/],
        // A self-hosted relay is given as ?relay=…; the page is the same one, so serve it from the cache offline too.
        ignoreURLParametersMatching: [/^utm_/, /^fbclid$/, /^relay$/],
      },
    }),
  ],
  // PDF.js's worker is an ES module.
  worker: { format: "es" },
  build: {
    target: "es2022",
    sourcemap: true,
    // Three pages, three bundles: players never download the DM's code.
    rollupOptions: {
      input: {
        index: "index.html",
        studio: "studio.html",
        display: "display.html",
      },
    },
  },
});
