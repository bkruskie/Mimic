/**
 * PDF handouts: the DM attaches a PDF (a letter, a map key, a scanned page) and this turns it into page pictures
 * on the DM's computer. Players and the display only ever receive those pictures, through the same path as handout
 * pictures, so they need no PDF code and nothing inside a PDF (scripts, links, forms, hidden layers, metadata)
 * reaches them.
 *
 * The reading itself is behind `PdfReader`, so the limits and messages here are tested with a fake. The real one
 * (pdfjsReader.ts, PDF.js) is loaded only when a DM picks a PDF, and only in the studio.
 */
import { HANDOUT_IMAGE_EDGE, HANDOUT_PAGES_MAX, HANDOUT_PDF_MAX_BYTES, isImageData } from "@mimicbox/table";

/** An opened PDF. Pages count from 1. */
export interface PdfDocument {
  readonly pageCount: number;
  /** Draws a page as a JPEG data URL whose longest edge is at most `maxEdge` pixels. */
  renderPage(page: number, maxEdge: number): Promise<string>;
  close(): Promise<void>;
}

export interface PdfReader {
  /** Opens a PDF from its bytes; rejects with a PdfReadError when it is protected or can't be read. */
  open(data: Uint8Array): Promise<PdfDocument>;
}

/** What a reader reports when it can't open a PDF. */
export class PdfReadError extends Error {
  constructor(
    readonly reason: "password" | "broken",
    message: string = reason,
  ) {
    super(message);
    this.name = "PdfReadError";
  }
}

/** A PDF the studio won't turn into pages; the message is for the DM. */
export class PdfPagesError extends Error {
  override name = "PdfPagesError";
}

const MB = 1024 * 1024;
const megabytes = (bytes: number) => `${Math.max(1, Math.round(bytes / MB))} MB`;

export const PDF_MESSAGES = {
  password: "This PDF is protected with a password. Remove the password and try again.",
  broken: "This PDF couldn't be read. It may be damaged or not really a PDF. Save it again from the program that made it and try again.",
  empty: "This PDF has no pages. Choose another file.",
  readerMissing: "The PDF reader isn't on this computer yet. Open the studio once while connected to the internet, then try again.",
  tooBig: (bytes: number) => `This PDF is ${megabytes(bytes)}; a handout takes PDFs up to ${megabytes(HANDOUT_PDF_MAX_BYTES)}. Save a smaller copy, with fewer pages or smaller scans, and try again.`,
  tooManyPages: (pages: number) => `This PDF has ${pages} pages; a handout takes up to ${HANDOUT_PAGES_MAX}. Split it into handouts of ${HANDOUT_PAGES_MAX} pages or fewer and try again.`,
  pageFailed: (page: number) => `Page ${page} of this PDF couldn't be drawn. Save the PDF again from the program that made it and try again.`,
  pageTooDetailed: (page: number) => `Page ${page} of this PDF is too detailed to send to players. Save a copy with smaller scans and try again.`,
};

/** Whether a picked file is a PDF, by its type or its name. */
export const isPdfFile = (file: { name: string; type: string }) => file.type === "application/pdf" || /\.pdf$/i.test(file.name);

/** PDFs start with "%PDF-", allowing for a little junk before it, as readers do. */
function looksLikePdf(bytes: Uint8Array): boolean {
  const head = String.fromCharCode(...bytes.subarray(0, 1024));
  return head.includes("%PDF-");
}

/**
 * Turns a PDF into page pictures, in order: JPEG data URLs no larger than handout pictures. Refuses, with a
 * PdfPagesError saying what to do, a file over the size limit, a PDF with more pages than a handout takes, a
 * protected PDF and one that can't be read. `onProgress` hears after each page.
 */
export async function pdfToPages(
  file: Blob,
  reader: PdfReader | (() => Promise<PdfReader>),
  onProgress?: (done: number, total: number) => void,
): Promise<string[]> {
  if (file.size > HANDOUT_PDF_MAX_BYTES) throw new PdfPagesError(PDF_MESSAGES.tooBig(file.size));
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (!looksLikePdf(bytes)) throw new PdfPagesError(PDF_MESSAGES.broken);
  let r: PdfReader;
  try {
    r = typeof reader === "function" ? await reader() : reader;
  } catch {
    throw new PdfPagesError(PDF_MESSAGES.readerMissing);
  }
  let doc: PdfDocument;
  try {
    doc = await r.open(bytes);
  } catch (e) {
    throw new PdfPagesError(e instanceof PdfReadError && e.reason === "password" ? PDF_MESSAGES.password : PDF_MESSAGES.broken);
  }
  try {
    if (doc.pageCount < 1) throw new PdfPagesError(PDF_MESSAGES.empty);
    if (doc.pageCount > HANDOUT_PAGES_MAX) throw new PdfPagesError(PDF_MESSAGES.tooManyPages(doc.pageCount));
    const pages: string[] = [];
    for (let n = 1; n <= doc.pageCount; n++) {
      let data: string;
      try {
        data = await doc.renderPage(n, HANDOUT_IMAGE_EDGE);
      } catch {
        throw new PdfPagesError(PDF_MESSAGES.pageFailed(n));
      }
      if (!isImageData(data)) throw new PdfPagesError(PDF_MESSAGES.pageTooDetailed(n));
      pages.push(data);
      onProgress?.(n, doc.pageCount);
    }
    return pages;
  } finally {
    await doc.close().catch(() => undefined);
  }
}

/** The real reader, PDF.js, loaded the first time a DM picks a PDF. */
export const loadPdfReader = (): Promise<PdfReader> => import("./pdfjsReader").then((m) => m.pdfjsReader);

/** Fetches PDF.js in the background while online, so PDFs can be added on this computer without internet. */
export function prefetchPdfReader(): void {
  if (!navigator.onLine) return;
  const start = () => {
    if (navigator.onLine) void import("./pdfjsReader").then((m) => m.warmUp()).catch(() => undefined);
  };
  if ("requestIdleCallback" in window) window.requestIdleCallback(start, { timeout: 15000 });
  else setTimeout(start, 5000);
}
