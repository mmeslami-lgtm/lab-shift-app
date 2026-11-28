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

// liefert { raw, code, gs1, gtin, lot, expiry, serial }
export function parseScan(input) {
  let raw = String(input || "").replace(/[\r\n]+$/g, "");
  let s = raw.replace(/^\][A-Za-z]\d/, ""); // AIM-Kennung (z. B. ]d2, ]C1, ]Q3)
  s = s.replace(/<GS>|\^\]|\{GS\}/gi, GS);
  s = s.replace(new RegExp("^" + GS + "+"), ""); // Kamera-Leser (ZXing) liefert das erste FNC1 manchmal als GS
  const out = { raw, code: s.replace(new RegExp(GS, "g"), "").trim(), gs1: false, gtin: null, lot: null, expiry: null, serial: null };
  // Klartext-Form: (01)04012345678901(17)270214(10)A2317
  if (/^\(\d{2,4}\)/.test(s)) {
    const re = /\((\d{2,4})\)([^(]*)/g; let m;
    while ((m = re.exec(s))) set(out, m[1], m[2].trim());
    out.gs1 = !!out.gtin; return out;
  }
  if (!/^(01|02)\d{14}/.test(s)) return out; // kein GS1 → normaler Code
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
  return out;
}
function set(o, ai, v) {
  if (ai === "01" || ai === "02") o.gtin = v;
  else if (ai === "17") o.expiry = yymmdd(v);
  else if (ai === "10") o.lot = v.slice(0, 40);
  else if (ai === "21") o.serial = v.slice(0, 40);
}
// GTIN-14 ↔ EAN-13 / EAN-8 vergleichen (führende Nullen egal)
export const sameGtin = (a, b) => !!a && !!b && /^\d+$/.test(a) && /^\d+$/.test(b) && a.replace(/^0+/, "") === b.replace(/^0+/, "");
