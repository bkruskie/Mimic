/**
 * The PDF reader behind PDF handouts: PDF.js (pdfjs-dist, Apache-2.0, see NOTICE.md), loaded only in the studio
 * and only when it's needed (pdfPages.ts). It draws each page onto a canvas and keeps the picture; nothing else of
 * the PDF is used. Scripts never run (PDF.js runs no document scripts unless a viewer turns its sandbox on, and
 * this has none), links and form fields are only drawn, hidden layers stay hidden, and the PDF never leaves here.
 *
 * Its decoders for some scanned images (JBIG2, JPEG 2000) and its colour profiles are served beside the app under
 * pdfjs/ (see vite.config.ts) and cached for offline use like the reader itself.
 */
import { getDocument, GlobalWorkerOptions, VerbosityLevel, type PDFDocumentLoadingTask, type PDFDocumentProxy } from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?worker&url";
import { PdfReadError, type PdfDocument, type PdfReader } from "./pdfPages";

GlobalWorkerOptions.workerSrc = workerUrl;

/** Files PDF.js fetches by name from pdfjs/: the same list vite.config.ts copies there. */
export const PDFJS_FILES = ["jbig2.wasm", "openjpeg.wasm", "qcms_bg.wasm", "CGATS001Compat-v2-micro.icc"] as const;
const filesUrl = () => new URL("pdfjs/", document.baseURI).href;

/** JPEG qualities to try, best first, until a page fits the size a handout picture may be. */
const QUALITIES = [0.85, 0.7, 0.55];
const IMAGE_MAX_CHARS = 4_000_000;
/** Small pages are drawn up to this many times their size, and no more. */
const MAX_SCALE = 4;

function wrap(pdf: PDFDocumentProxy, task: PDFDocumentLoadingTask): PdfDocument {
  return {
    pageCount: pdf.numPages,
    async renderPage(n, maxEdge) {
      const page = await pdf.getPage(n);
      try {
        const base = page.getViewport({ scale: 1 });
        const scale = Math.min(MAX_SCALE, maxEdge / Math.max(base.width, base.height));
        const viewport = page.getViewport({ scale });
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.floor(viewport.width));
        canvas.height = Math.max(1, Math.floor(viewport.height));
        await page.render({ canvas, viewport, background: "#ffffff" }).promise;
        let data = "";
        for (const q of QUALITIES) {
          data = canvas.toDataURL("image/jpeg", q);
          if (data.length <= IMAGE_MAX_CHARS) break;
        }
        canvas.width = canvas.height = 0;
        return data;
      } finally {
        page.cleanup();
      }
    },
    close: () => task.destroy(),
  };
}

export const pdfjsReader: PdfReader = {
  async open(data) {
    const task = getDocument({
      data,
      wasmUrl: filesUrl(),
      iccUrl: filesUrl(),
      enableXfa: false,
      verbosity: VerbosityLevel.ERRORS,
    });
    try {
      return wrap(await task.promise, task);
    } catch (e) {
      void task.destroy();
      throw new PdfReadError((e as Error)?.name === "PasswordException" ? "password" : "broken", (e as Error)?.message);
    }
  },
};

/** Fetches the reader's worker and files, so the offline cache has them before the DM needs them. */
export async function warmUp(): Promise<void> {
  await Promise.all([workerUrl, ...PDFJS_FILES.map((f) => filesUrl() + f)].map((u) => fetch(u).then((r) => r.arrayBuffer())));
}
