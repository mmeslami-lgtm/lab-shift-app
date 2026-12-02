// Barcode lesen (28.11.2026): QR / EAN / Code 128 / GS1 DataMatrix und GS1-128.
// Handscanner senden den Code wie eine Tastatur (+ Enter). GS1: Anwendungs-Kennzeichen (AI)
//   01 = GTIN (14), 17 = Verfall JJMMTT (TT 00 = Monatsende), 10 = Lot (variabel), 21 = Seriennummer (variabel), 11 = Herstelldatum.
// Trennzeichen zwischen variablen Feldern: GS (ASCII 29). Manche Scanner senden es nicht – dann wird geschätzt.

const GS = "\u001d";
const FIXED = { "00": 18, "01": 14, "02": 14, "11": 6, "12": 6, "13": 6, "15": 6, "16": 6, "17": 6, "20": 2 };
const VAR = ["10", "21", "22", "240", "241", "30", "37", "90", "91", "92", "93", "94", "95", "96", "97", "98", "99"];

function yymmdd(v) {
  if (!/^\d{6}$/.test(v)) return null;
  const y = 2000 + Number(v.slice(0, 2)), m = Number(v.slice(2, 4)); let dd = Number(v.slice(4, 6));
  if (m < 1 || m > 12) return null;
  if (dd === 0) dd = new Date(y, m, 0).getDate();
  return `${y}-${String(m).padStart(2, "0")}-${String(dd).padStart(2, "0")}`;
}

// 01.12.2026: Arzneimittel in Deutschland (securPharm) haben oft das IFA-Format (ISO 15434 / ASC MH10), nicht GS1:
//   [)> RS 06 GS 9N<PPN> GS 1T<Charge> GS D<Verfall JJMMTT> GS S<Seriennr.> RS EOT
//   9N = PPN (11 + PZN 8-stellig + 2 Prüfziffern), 1T = Lot, D = Verfall, S = Seriennummer, 8P = GTIN.
//   Als Code für den Artikel nehmen wir die PZN (gleich für alle Packungen), nicht den ganzen Text (Seriennummer!).
const RS = "\u001e", EOT = "\u0004";
function parseIfa(s, out) {
  let body = s.replace(/^\[\)>/, "").replace(new RegExp("^" + RS + "?06"), "").replace(new RegExp("[" + RS + EOT + "]+$"), "");
  let parts = body.split(new RegExp("[" + GS + RS + "]")).filter(Boolean);
  if (parts.length <= 1) {
    // Handscanner ohne Trennzeichen: übliche Reihenfolge 9N … 1T … D…… S…
    const m = body.match(/^9N(\d{12})(?:1T(.+?))?(?:D(\d{6}))?(?:S(.+))?$/);
    if (!m) return false;
    parts = ["9N" + m[1], m[2] && "1T" + m[2], m[3] && "D" + m[3], m[4] && "S" + m[4]].filter(Boolean);
  }
  let ok = false;
  for (const f of parts) {
    if (f.startsWith("9N")) { out.ppn = f.slice(2); if (/^11\d{10}$/.test(out.ppn)) out.pzn = out.ppn.slice(2, 10); ok = true; }
    else if (f.startsWith("8P")) { out.gtin = f.slice(2); ok = true; }
    else if (f.startsWith("1T")) out.lot = f.slice(2, 42);
    else if (f.startsWith("16D")) { /* Herstelldatum JJJJMMTT – nicht gebraucht */ }
    else if (f.startsWith("D")) out.expiry = yymmdd(f.slice(1, 7));
    else if (f.startsWith("S")) out.serial = f.slice(1, 41);
  }
  if (ok) { out.ifa = true; out.code = out.pzn || out.ppn || out.gtin; }
  return ok;
}

// liefert { raw, code, gs1, gtin, lot, expiry, serial } (+ ifa, ppn, pzn bei Arzneimitteln)
export function parseScan(input) {
  let raw = String(input || "").replace(/[\r\n]+$/g, "");
  let s = raw.replace(/^\][A-Za-z]\d/, ""); // AIM-Kennung (z. B. ]d2, ]C1, ]Q3)
  s = s.replace(/<GS>|\^\]|\{GS\}/gi, GS);
  s = s.replace(/<RS>|\{RS\}/gi, RS).replace(/<EOT>|\{EOT\}/gi, EOT); // Klartext-Form mancher Leser (ZXing-C++ HRI)
  s = s.replace(new RegExp("^" + GS + "+"), ""); // Kamera-Leser (ZXing) liefert das erste FNC1 manchmal als GS
  const out = { raw, code: s.replace(new RegExp(GS, "g"), "").trim(), gs1: false, gtin: null, lot: null, expiry: null, serial: null };
  if (/^\[\)>/.test(s) || /^9N11\d{10}/.test(s)) { if (parseIfa(s, out)) return out; }
  // Klartext-Form: (01)04012345678901(17)270214(10)A2317
  if (/^\(\d{2,4}\)/.test(s)) {
    const re = /\((\d{2,4})\)([^(]*)/g; let m;
    while ((m = re.exec(s))) set(out, m[1], m[2].trim());
    out.gs1 = !!out.gtin; out.partial = !out.gtin && !!(out.lot || out.expiry); return out;
  }
  // 01.12.2026: Zweit-Barcode nur mit Verfall/Lot (ohne GTIN), z. B. „17JJMMTT 10Lot“ oder „10Lot GS 17JJMMTT“
  if (!/^(01|02)\d{14}/.test(s)) {
    const lotOnly = /^(17|11)\d{6}(10|21)./.test(s) || (/^(10|21)[^\u001d]+\u001d(17|11)\d{6}/.test(s));
    if (!lotOnly) return out; // kein GS1 → normaler Code
    out.partial = true;
  }
  let i = 0, guard = 0;
  while (i < s.length && guard++ < 20) {
    if (s[i] === GS) { i++; continue; }
    const ai2 = s.slice(i, i + 2), ai3 = s.slice(i, i + 3);
    if (FIXED[ai2]) { set(out, ai2, s.slice(i + 2, i + 2 + FIXED[ai2])); i += 2 + FIXED[ai2]; continue; }
    const ai = VAR.includes(ai3) ? ai3 : VAR.includes(ai2) ? ai2 : null;
    if (!ai) break;
    let j = s.indexOf(GS, i + ai.length);
    if (j < 0) {
      // kein Trennzeichen: Feld endet vor „17JJMMTT“ / „11JJMMTT“ ganz am Ende, sonst am Ende
      const rest = s.slice(i + ai.length); const m = rest.match(/^(.+)(1[17]\d{6})$/);
      j = m && yymmdd(m[2].slice(2)) ? i + ai.length + m[1].length : s.length;
    }
    set(out, ai, s.slice(i + ai.length, j)); i = j;
  }
  out.gs1 = !!out.gtin;
  if (out.partial && !out.lot && !out.expiry) out.partial = false;
  return out;
}
// 01.12.2026: gelesenen Code sichtbar machen (Steuerzeichen als ‹GS› usw.) – für die Fehlersuche im Scanner
export const showRaw = (raw) => String(raw || "").replace(/\u001d/g, "‹GS›").replace(/\u001e/g, "‹RS›").replace(/\u0004/g, "‹EOT›").replace(/[\u0000-\u001f]/g, (c) => `‹${c.charCodeAt(0)}›`);
function set(o, ai, v) {
  if (ai === "01" || ai === "02") o.gtin = v;
  else if (ai === "17") o.expiry = yymmdd(v);
  else if (ai === "10") o.lot = v.slice(0, 40);
  else if (ai === "21") o.serial = v.slice(0, 40);
}
// GTIN-14 ↔ EAN-13 / EAN-8 vergleichen (führende Nullen egal)
export const sameGtin = (a, b) => !!a && !!b && /^\d+$/.test(a) && /^\d+$/.test(b) && a.replace(/^0+/, "") === b.replace(/^0+/, "");
