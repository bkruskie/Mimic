#!/usr/bin/env node
/**
 * Writes letter.pdf, the browser tests' PDF handout: three pages of text, made here from scratch so the fixture is
 * original and its every byte is known. Run it again after changing the text:
 *
 *   node tests/e2e/fixtures/make-pdf.mjs
 */
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const pages = [
  ["The ferryman's letter", "Page one.", "Meet me at the Sunken Bell at midnight.", "Come alone, and bring the brass key."],
  ["The ferryman's letter", "Page two.", "The tide turns at the second bell.", "Wait by the third piling from the north."],
  ["The ferryman's letter", "Page three.", "Burn this letter once you have read it.", "Signed, a friend on the water."],
];

const escape = (s) => s.replace(/[\\()]/g, (c) => `\\${c}`);
const objects = [];
const add = (body) => objects.push(body); // the new object's number

const catalog = add(""); // filled in below, once the page tree's number is known
const font = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
const tree = objects.length + 1 + pages.length * 2;
const kids = [];
for (const [title, ...lines] of pages) {
  const text = [`BT /F1 28 Tf 72 700 Td (${escape(title)}) Tj ET`, ...lines.map((l, i) => `BT /F1 16 Tf 72 ${640 - i * 28} Td (${escape(l)}) Tj ET`)].join("\n");
  const content = add(`<< /Length ${Buffer.byteLength(text, "latin1")} >>\nstream\n${text}\nendstream`);
  kids.push(add(`<< /Type /Page /Parent ${tree} 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 ${font} 0 R >> >> /Contents ${content} 0 R >>`));
}
add(`<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(" ")}] /Count ${kids.length} >>`);
objects[catalog - 1] = `<< /Type /Catalog /Pages ${tree} 0 R >>`;

let out = "%PDF-1.4\n%\xe2\xe3\xcf\xd3\n";
const offsets = objects.map((body, i) => {
  const at = Buffer.byteLength(out, "latin1");
  out += `${i + 1} 0 obj\n${body}\nendobj\n`;
  return at;
});
const xref = Buffer.byteLength(out, "latin1");
out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
out += `trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;

writeFileSync(join(dirname(fileURLToPath(import.meta.url)), "letter.pdf"), Buffer.from(out, "latin1"));
