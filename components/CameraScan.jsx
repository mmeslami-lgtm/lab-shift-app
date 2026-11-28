"use client";
// Kamera-Scanner fürs Lager (29.11.2026, gemeinsam für „Scannen“ und das Barcode-Feld beim Artikel).
// 1. Wenn der Browser einen eingebauten Barcode-Leser hat (Chrome/Android) und der DataMatrix kann: der.
// 2. Sonst (iPhone/Safari, Firefox …): ZXing (@zxing/library, MIT) – liest DataMatrix (GS1), QR, EAN-13/8, UPC,
//    Code 128/39, ITF. Wird erst beim Öffnen der Kamera geladen.
// GS1-DataMatrix: ZXing liefert die Trennzeichen (FNC1) als GS – lib/gs1.js liest GTIN, Lot und Verfall daraus.
import React, { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { tx } from "../lib/i18n";

async function makeZxing() {
  const ZX = await import("@zxing/library");
  const hints = new Map();
  const F = ZX.BarcodeFormat;
  hints.set(ZX.DecodeHintType.POSSIBLE_FORMATS, [F.DATA_MATRIX, F.QR_CODE, F.EAN_13, F.EAN_8, F.UPC_A, F.UPC_E, F.CODE_128, F.CODE_39, F.ITF].filter((x) => x !== undefined));
  hints.set(ZX.DecodeHintType.TRY_HARDER, true);
  const reader = new ZX.MultiFormatReader();
  reader.setHints(hints);
  const canvas = document.createElement("canvas");
  const c2d = canvas.getContext("2d", { willReadFrequently: true });
  return (video) => {
    const vw = video.videoWidth, vh = video.videoHeight;
    if (!vw || !vh) return null;
    // mittlerer Ausschnitt (wo der Rahmen ist), höchstens 900 px breit – schneller und genauer
    const cw = Math.round(vw * 0.8), ch = Math.round(vh * 0.8), sx = Math.round((vw - cw) / 2), sy = Math.round((vh - ch) / 2);
    const scale = Math.min(1, 900 / cw);
    const w = Math.round(cw * scale), h = Math.round(ch * scale);
    canvas.width = w; canvas.height = h;
    c2d.drawImage(video, sx, sy, cw, ch, 0, 0, w, h);
    let src;
    if (ZX.HTMLCanvasElementLuminanceSource) src = new ZX.HTMLCanvasElementLuminanceSource(canvas);
    else {
      const px = c2d.getImageData(0, 0, w, h).data; const lum = new Uint8ClampedArray(w * h);
      for (let i = 0, j = 0; j < lum.length; i += 4, j++) lum[j] = (px[i] * 299 + px[i + 1] * 587 + px[i + 2] * 114) / 1000;
      src = new ZX.RGBLuminanceSource(lum, w, h);
    }
    // decodeWithState behält die Hinweise (Formate, TRY_HARDER); decode() ohne Hinweise würde sie zurücksetzen
    try { const r = reader.decodeWithState(new ZX.BinaryBitmap(new ZX.HybridBinarizer(src))); return r ? r.getText() : null; }
    catch (e) { return null; } // nichts gefunden in diesem Bild
  };
}

export default function CameraScan({ onCode, onClose }) {
  const video = useRef(null);
  const [err, setErr] = useState(null);
  const [hint, setHint] = useState(null);
  const cb = useRef(onCode); cb.current = onCode; // neuer onCode startet die Kamera nicht neu
  useEffect(() => {
    let alive = true, stream = null, timer = null, detector = null, zx = null;
    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment", width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false });
        if (!alive) return;
        video.current.srcObject = stream; await video.current.play();
        if ("BarcodeDetector" in window) {
          try {
            const want = ["qr_code", "data_matrix", "ean_13", "ean_8", "code_128", "upc_a", "upc_e", "code_39", "itf"];
            const have = window.BarcodeDetector.getSupportedFormats ? await window.BarcodeDetector.getSupportedFormats() : want;
            if (have.includes("data_matrix")) detector = new window.BarcodeDetector({ formats: want.filter((f) => have.includes(f)) });
          } catch (e) { detector = null; }
        }
        if (!detector) {
          try { zx = await makeZxing(); } catch (e) { zx = null; setHint(tx("Der Barcode-Leser konnte nicht geladen werden. Bitte die Seite neu laden oder einen Handscanner nutzen.")); }
        }
        const tick = async () => {
          if (!alive || !video.current) return;
          try {
            if (detector) {
              const r = await detector.detect(video.current);
              if (r && r[0] && r[0].rawValue) { cb.current(r[0].rawValue); return; }
            } else if (zx) {
              const t = zx(video.current);
              if (t) { cb.current(t); return; }
            }
          } catch (e) { /* weiter versuchen */ }
          timer = setTimeout(tick, detector ? 180 : 120);
        };
        tick();
      } catch (e) { setErr(tx("Kamera nicht verfügbar. Bitte den Zugriff auf die Kamera erlauben.")); }
    })();
    return () => { alive = false; clearTimeout(timer); if (stream) stream.getTracks().forEach((t) => t.stop()); };
  }, []);
  return (
    <div className="fixed inset-0 z-[60] flex flex-col bg-black/90 p-4" role="dialog" aria-modal="true" aria-label={tx("Kamera")} data-camera>
      <div className="mb-2 flex items-center justify-between text-white"><span className="font-semibold">{tx("Code in den Rahmen halten")}</span>
        <button type="button" onClick={onClose} aria-label={tx("Schließen")} className="rounded-lg p-2 hover:bg-white/10"><X size={22} /></button></div>
      <div className="relative mx-auto w-full max-w-md overflow-hidden rounded-xl">
        <video ref={video} playsInline muted className="block w-full" />
        <div className="pointer-events-none absolute inset-[10%] rounded-xl border-4 border-teal-400/80" />
      </div>
      <p className="mt-3 text-center text-xs text-slate-300">{tx("Tipp: 15–25 cm Abstand, gutes Licht, Code gerade halten. Kleine DataMatrix-Codes: Handy langsam näher bringen.")}</p>
      {err && <p className="mt-2 text-center text-sm text-rose-300">{err}</p>}
      {hint && <p className="mt-2 text-center text-xs text-amber-300">{hint}</p>}
    </div>
  );
}
