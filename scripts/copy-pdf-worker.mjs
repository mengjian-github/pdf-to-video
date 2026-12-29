// Copies the pdf.js worker (and, via copy-pdf-assets.mjs, its cmaps,
// standard fonts and wasm) from pdfjs-dist into public/pdfjs so the tool
// can load them from the site's own origin.
import { copyFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);

const outDir = join(process.cwd(), "public", "pdfjs");
mkdirSync(outDir, { recursive: true });

const candidates = [
  "pdfjs-dist/build/pdf.worker.min.mjs",
  "pdfjs-dist/legacy/build/pdf.worker.min.mjs",
];
for (const rel of candidates) {
  try {
    const src = require.resolve(rel, { paths: [process.cwd()] });
    copyFileSync(src, join(outDir, "pdf.worker.min.mjs"));
    console.log("copied pdf worker from", rel);
    process.exit(0);
  } catch {
    // try the next candidate
  }
}
console.error("pdf worker not found — looked in:", candidates.join(", "));
process.exit(1);
