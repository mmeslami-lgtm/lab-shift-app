// Scanner (01.12.2026): ZXing-C++ als WebAssembly (Paket barcode-detector → zxing-wasm) liest kleine DataMatrix viel
// sicherer als ZXing-JS. Die .wasm-Datei wird beim Build nach public/zxing/ kopiert und von unserer eigenen Seite geladen
// (kein fremder Server, passt zur Content-Security-Policy). Fehlt sie, bleibt der Build trotzdem grün – die Kamera
// nimmt dann ZXing-JS wie bisher.
const fs = require("fs");
const path = require("path");
let src = null;
try { src = path.join(path.dirname(require.resolve("zxing-wasm/package.json")), "dist", "reader", "zxing_reader.wasm"); } catch (e) { /* weiter */ }
const extra = [
  path.join(process.cwd(), "node_modules", "zxing-wasm", "dist", "reader", "zxing_reader.wasm"),
  path.join(process.cwd(), "node_modules", "barcode-detector", "node_modules", "zxing-wasm", "dist", "reader", "zxing_reader.wasm"),
];
if (!src || !fs.existsSync(src)) src = extra.find((p) => fs.existsSync(p)) || null;
if (!src) { console.warn("[copy-zxing-wasm] zxing_reader.wasm nicht gefunden – Kamera nutzt ZXing-JS."); process.exit(0); }
try {
  const dir = path.join(process.cwd(), "public", "zxing");
  fs.mkdirSync(dir, { recursive: true });
  fs.copyFileSync(src, path.join(dir, "zxing_reader.wasm"));
  console.log("[copy-zxing-wasm] kopiert:", src, "→ public/zxing/zxing_reader.wasm");
} catch (e) { console.warn("[copy-zxing-wasm] Kopieren fehlgeschlagen:", e.message); }
