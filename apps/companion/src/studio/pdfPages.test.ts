import { HANDOUT_IMAGE_EDGE, HANDOUT_PAGES_MAX, HANDOUT_PDF_MAX_BYTES } from "@mimicbox/table";
import { describe, expect, it } from "vitest";
import { isPdfFile, PDF_MESSAGES, pdfToPages, PdfPagesError, PdfReadError, type PdfReader } from "./pdfPages";

const JPEG = (n: number) => `data:image/jpeg;base64,${btoa(`page-${n}`)}`;
const pdf = (body = "") => new Blob([`%PDF-1.4\n${body}\n%%EOF`]);

/** A reader that pretends to open a PDF with `pages` pages, recording what it was asked. */
function fakeReader(pages: number, opts: { fail?: Error; render?: (n: number) => string } = {}) {
  const calls = { opened: 0, rendered: [] as [number, number][], closed: 0 };
  const reader: PdfReader = {
    async open() {
      calls.opened++;
      if (opts.fail) throw opts.fail;
      return {
        pageCount: pages,
        async renderPage(n, edge) {
          calls.rendered.push([n, edge]);
          return (opts.render ?? JPEG)(n);
        },
        async close() {
          calls.closed++;
        },
      };
    },
  };
  return { reader, calls };
}

describe("turning a PDF into handout pages", () => {
  it("draws every page in order, at the handout picture size, and closes the PDF", async () => {
    const { reader, calls } = fakeReader(3);
    const progress: string[] = [];
    const pages = await pdfToPages(pdf(), reader, (done, total) => progress.push(`${done}/${total}`));
    expect(pages).toEqual([JPEG(1), JPEG(2), JPEG(3)]);
    expect(calls.rendered).toEqual([1, 2, 3].map((n) => [n, HANDOUT_IMAGE_EDGE]));
    expect(progress).toEqual(["1/3", "2/3", "3/3"]);
    expect(calls.closed).toBe(1);
  });

  it("loads the reader only when it has a PDF to read", async () => {
    const { reader } = fakeReader(1);
    let loaded = 0;
    const load = async () => (loaded++, reader);
    await expect(pdfToPages(new Blob(["not a pdf"]), load)).rejects.toThrow(PDF_MESSAGES.broken);
    expect(loaded).toBe(0);
    expect(await pdfToPages(pdf(), load)).toHaveLength(1);
    expect(loaded).toBe(1);
  });

  it("says what to do when the reader can't be loaded, offline before it was ever fetched", async () => {
    await expect(pdfToPages(pdf(), () => Promise.reject(new TypeError("Failed to fetch dynamically imported module")))).rejects.toThrow(PDF_MESSAGES.readerMissing);
  });

  it(`takes up to ${HANDOUT_PAGES_MAX} pages, and refuses more with what to do`, async () => {
    expect(await pdfToPages(pdf(), fakeReader(HANDOUT_PAGES_MAX).reader)).toHaveLength(HANDOUT_PAGES_MAX);
    const { reader, calls } = fakeReader(HANDOUT_PAGES_MAX + 1);
    await expect(pdfToPages(pdf(), reader)).rejects.toThrow(`This PDF has ${HANDOUT_PAGES_MAX + 1} pages; a handout takes up to ${HANDOUT_PAGES_MAX}. Split it`);
    expect(calls.rendered).toEqual([]);
    expect(calls.closed).toBe(1);
  });

  it("refuses a file over the size limit before reading it", async () => {
    const { reader, calls } = fakeReader(1);
    const big = { size: HANDOUT_PDF_MAX_BYTES + 1, arrayBuffer: () => Promise.reject(new Error("read")) } as unknown as Blob;
    await expect(pdfToPages(big, reader)).rejects.toThrow("a handout takes PDFs up to 20 MB. Save a smaller copy");
    expect(calls.opened).toBe(0);
  });

  it("says plainly when a PDF is protected with a password", async () => {
    const { reader } = fakeReader(1, { fail: new PdfReadError("password") });
    await expect(pdfToPages(pdf(), reader)).rejects.toThrow("This PDF is protected with a password. Remove the password and try again.");
  });

  it("says plainly when a PDF is broken, empty or not a PDF at all, without crashing", async () => {
    await expect(pdfToPages(pdf(), fakeReader(1, { fail: new PdfReadError("broken") }).reader)).rejects.toThrow(PDF_MESSAGES.broken);
    await expect(pdfToPages(pdf(), fakeReader(1, { fail: new TypeError("x is undefined") }).reader)).rejects.toThrow(PDF_MESSAGES.broken);
    await expect(pdfToPages(new Blob(["<html>"]), fakeReader(1).reader)).rejects.toThrow(PDF_MESSAGES.broken);
    await expect(pdfToPages(pdf(), fakeReader(0).reader)).rejects.toThrow(PDF_MESSAGES.empty);
    // Every refusal is a PdfPagesError, so the editor shows its message.
    await expect(pdfToPages(pdf(), fakeReader(0).reader)).rejects.toBeInstanceOf(PdfPagesError);
  });

  it("names a page that can't be drawn, or comes out as something other than a picture, and still closes the PDF", async () => {
    const failing = fakeReader(3, {
      render: (n) => {
        if (n === 2) throw new Error("bad page");
        return JPEG(n);
      },
    });
    await expect(pdfToPages(pdf(), failing.reader)).rejects.toThrow(PDF_MESSAGES.pageFailed(2));
    expect(failing.calls.closed).toBe(1);
    const notAPicture = fakeReader(2, { render: (n) => (n === 2 ? "data:text/html;base64,PGI+" : JPEG(n)) });
    await expect(pdfToPages(pdf(), notAPicture.reader)).rejects.toThrow(PDF_MESSAGES.pageTooDetailed(2));
    const tooLarge = fakeReader(1, { render: () => `data:image/jpeg;base64,${"A".repeat(4_000_001)}` });
    await expect(pdfToPages(pdf(), tooLarge.reader)).rejects.toThrow(PDF_MESSAGES.pageTooDetailed(1));
  });

  it("tells a PDF from a picture by its type or its name", () => {
    expect(isPdfFile({ name: "letter.PDF", type: "" })).toBe(true);
    expect(isPdfFile({ name: "scan", type: "application/pdf" })).toBe(true);
    expect(isPdfFile({ name: "docks.png", type: "image/png" })).toBe(false);
  });
});
