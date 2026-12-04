"use client";
// Kamera-Scanner fürs Lager (29.11.2026, gemeinsam für „Scannen“ und das Barcode-Feld beim Artikel).
// 1. Wenn der Browser einen eingebauten Barcode-Leser hat (Chrome/Android) und der DataMatrix kann: der.
// 2. Sonst (iPhone/Safari, Firefox …) – 01.12.2026: ZXing-C++ als WebAssembly (Paket barcode-detector, MIT). Liest kleine,
//    glänzende DataMatrix deutlich sicherer. Die .wasm-Datei liegt auf unserer eigenen Seite (/zxing/, beim Build kopiert).
// 3. Klappt das nicht (Datei fehlt, alter Browser): ZXing-JS (@zxing/library, MIT) wie bisher.
//    Alle Leser lesen DataMatrix (GS1), QR, EAN-13/8, UPC, Code 128/39, ITF und werden erst beim Öffnen der Kamera geladen.
// GS1-DataMatrix: ZXing liefert die Trennzeichen (FNC1) als GS – lib/gs1.js liest GTIN, Lot und Verfall daraus.
import React, { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { tx } from "../lib/i18n";

// 03.12.2026: mehr Formate (Codabar, Code 93, PDF417, Aztec, GS1 DataBar …) – nur die, die der Leser wirklich kann
const FORMATS = ["data_matrix", "qr_code", "ean_13", "ean_8", "code_128", "upc_a", "upc_e", "code_39", "itf", "code_93", "codabar", "pdf417", "aztec", "databar", "databar_expanded", "databar_limited", "micro_qr_code"];
const onlySupported = async (D) => { try { const have = D.getSupportedFormats ? await D.getSupportedFormats() : null; return have && have.length ? FORMATS.filter((f) => have.includes(f)) : FORMATS.slice(0, 9); } catch (e) { return FORMATS.slice(0, 9); } };

// ZXing-C++ (WebAssembly). Wirft einen Fehler, wenn die .wasm-Datei nicht geladen werden kann → dann ZXing-JS.
let wasmPromise = null;
async function makeWasm() {
  if (!wasmPromise) wasmPromise = (async () => {
    const m = await import("barcode-detector/ponyfill");
    m.prepareZXingModule({ overrides: { locateFile: (p, prefix) => (p.endsWith(".wasm") ? "/zxing/" + p : prefix + p) } });
    let det;
    try { det = new m.BarcodeDetector({ formats: await onlySupported(m.BarcodeDetector) }); } catch (e) { det = new m.BarcodeDetector({ formats: FORMATS.slice(0, 9) }); }
    const probe = document.createElement("canvas"); probe.width = 16; probe.height = 16;
    await det.detect(probe); // lädt das Modul; Fehler hier = Datei fehlt / Browser kann kein wasm
    const canvas = document.createElement("canvas");
    const c2d = canvas.getContext("2d", { willReadFrequently: true });
    const first = (r) => (r && r[0] && r[0].rawValue) || null;
    // Ausschnitt (vergrößert) als Canvas – winzige DataMatrix bekommen so mehr Pixel je Modul
    // rot = true: um 90° gedreht – für senkrecht aufgeklebte Strichcodes (z. B. Roche-Flaschen)
    const crop = async (el, ew, eh, part, max, cx = 0.5, cy = 0.5, rot = false) => {
      const cw = Math.round(ew * part), ch = Math.round(eh * part);
      const sx = Math.max(0, Math.min(ew - cw, Math.round(ew * cx - cw / 2))), sy = Math.max(0, Math.min(eh - ch, Math.round(eh * cy - ch / 2)));
      const scale = Math.min(2.5, max / Math.max(cw, ch));
      const w = Math.max(1, Math.round(cw * scale)), h = Math.max(1, Math.round(ch * scale));
      canvas.width = rot ? h : w; canvas.height = rot ? w : h;
      c2d.imageSmoothingEnabled = scale <= 1;
      c2d.setTransform(1, 0, 0, 1, 0, 0);
      if (rot) { c2d.translate(h, 0); c2d.rotate(Math.PI / 2); }
      c2d.drawImage(el, sx, sy, cw, ch, 0, 0, w, h);
      c2d.setTransform(1, 0, 0, 1, 0, 0);
      return first(await det.detect(canvas));
    };
    let n = 0;
    // Video reihum: ganzes Bild, Mitte 50 % vergrößert, Mitte 30 % vergrößert, Mitte 50 % gedreht, Mitte 30 % gedreht
    const fromVideo = async (video) => {
      const vw = video.videoWidth, vh = video.videoHeight;
      if (!vw || !vh) return null;
      const k = n++ % 5;
      if (k === 0) return first(await det.detect(video));
      if (k === 1) return crop(video, vw, vh, 0.5, 1400);
      if (k === 2) return crop(video, vw, vh, 0.3, 1000);
      return k === 3 ? crop(video, vw, vh, 0.5, 1400, 0.5, 0.5, true) : crop(video, vw, vh, 0.3, 1000, 0.5, 0.5, true);
    };
    const fromImage = async (img) => {
      const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
      const t0 = first(await det.detect(img)); if (t0) return t0;
      const tries = [[0.6, 2000, 0.5, 0.5], [0.35, 1600, 0.5, 0.5]];
      for (const y of [0.25, 0.5, 0.75]) for (const x of [0.25, 0.5, 0.75]) tries.push([0.4, 1600, x, y]);
      for (const [part, max, x, y] of tries) { const t = await crop(img, iw, ih, part, max, x, y); if (t) return t; }
      for (const [part, max, x, y] of tries) { const t = await crop(img, iw, ih, part, max, x, y, true); if (t) return t; }
      return null;
    };
    return { fromVideo, fromImage };
  })().catch((e) => { wasmPromise = null; throw e; });
  return wasmPromise;
}

async function makeZxing() {
  const ZX = await import("@zxing/library");
  const F = ZX.BarcodeFormat;
  // 1. eigener DataMatrix-Leser (schnell, für GS1-Packungen), 2. alle anderen Formate (EAN, QR, Code 128 …)
  const dm = ZX.DataMatrixReader ? new ZX.DataMatrixReader() : null;
  const hints = new Map();
  hints.set(ZX.DecodeHintType.POSSIBLE_FORMATS, [F.QR_CODE, F.EAN_13, F.EAN_8, F.UPC_A, F.UPC_E, F.CODE_128, F.CODE_39, F.ITF, F.CODE_93, F.CODABAR, F.PDF_417, F.AZTEC, F.RSS_14, F.RSS_EXPANDED, ...(dm ? [] : [F.DATA_MATRIX])].filter((x) => x !== undefined));
  hints.set(ZX.DecodeHintType.TRY_HARDER, true);
  const multi = new ZX.MultiFormatReader();
  multi.setHints(hints);
  const dmHints = new Map([[ZX.DecodeHintType.TRY_HARDER, true]]);
  const canvas = document.createElement("canvas");
  const c2d = canvas.getContext("2d", { willReadFrequently: true });
  const bitmapOf = (w, h, glob) => {
    let src;
    if (ZX.HTMLCanvasElementLuminanceSource) src = new ZX.HTMLCanvasElementLuminanceSource(canvas);
    else {
      const px = c2d.getImageData(0, 0, w, h).data; const lum = new Uint8ClampedArray(w * h);
      for (let i = 0, j = 0; j < lum.length; i += 4, j++) lum[j] = (px[i] * 299 + px[i + 1] * 587 + px[i + 2] * 114) / 1000;
      src = new ZX.RGBLuminanceSource(lum, w, h);
    }
    // 30.11.2026: Hybrid für normales Licht; GlobalHistogram hilft bei sehr kleinen DataMatrix auf glänzender Folie
    return new ZX.BinaryBitmap(glob && ZX.GlobalHistogramBinarizer ? new ZX.GlobalHistogramBinarizer(src) : new ZX.HybridBinarizer(src));
  };
  // Ausschnitt aus Video oder Foto lesen: part = Anteil, (cx, cy) = Mitte des Ausschnitts (0..1), max = größte Breite in px.
  // Kleine Ausschnitte werden vergrößert (bis 2,5×) – winzige DataMatrix (5–8 mm) brauchen mehrere Pixel je Modul.
  const tryCrop = (el, ew, eh, part, max, withMulti, cx = 0.5, cy = 0.5, glob = false) => {
    const cw = Math.round(ew * part), ch = Math.round(eh * part);
    const sx = Math.max(0, Math.min(ew - cw, Math.round(ew * cx - cw / 2))), sy = Math.max(0, Math.min(eh - ch, Math.round(eh * cy - ch / 2)));
    const scale = Math.min(2.5, max / Math.max(cw, ch));
    const w = Math.max(1, Math.round(cw * scale)), h = Math.max(1, Math.round(ch * scale));
    canvas.width = w; canvas.height = h;
    c2d.imageSmoothingEnabled = scale <= 1;
    c2d.drawImage(el, sx, sy, cw, ch, 0, 0, w, h);
    const bmp = bitmapOf(w, h, glob);
    if (dm) { try { const r = dm.decode(bmp, dmHints); if (r) return r.getText(); } catch (e) { /* weiter */ } }
    // decodeWithState behält die Hinweise; decode() ohne Hinweise würde sie zurücksetzen
    if (withMulti) { try { const r = multi.decodeWithState(bmp); if (r) return r.getText(); } catch (e) { /* weiter */ } }
    return null;
  };
  let n = 0;
  const fromVideo = (video) => {
    const vw = video.videoWidth, vh = video.videoHeight;
    if (!vw || !vh) return null;
    // reihum (30.11.2026): Mitte, kleine Mitte vergrößert (winzige DataMatrix), weit (Barcodes), Mitte mit anderem Schwellwert,
    // dazu vier versetzte Felder – der Code muss nicht genau in der Mitte sein
    const V = [[0.5, 1400, false], [0.3, 1000, false], [0.85, 1100, true], [0.5, 1400, false, 0.5, 0.5, true], [0.3, 1000, false, 0.5, 0.5, true],
      [0.45, 1100, false, 0.35, 0.4], [0.45, 1100, false, 0.65, 0.4], [0.45, 1100, false, 0.35, 0.6], [0.45, 1100, false, 0.65, 0.6]];
    const v = V[n++ % V.length];
    return tryCrop(video, vw, vh, v[0], v[1], v[2], v[3], v[4], v[5]);
  };
  const fromImage = (img) => {
    const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
    const tries = [[1, 2000, 0.5, 0.5], [0.6, 2000, 0.5, 0.5], [0.35, 1600, 0.5, 0.5], [1, 1200, 0.5, 0.5]];
    // Foto: zusätzlich ein Raster aus überlappenden Feldern, jeweils vergrößert
    for (const y of [0.25, 0.5, 0.75]) for (const x of [0.25, 0.5, 0.75]) tries.push([0.4, 1600, x, y]);
    for (const glob of [false, true]) for (const [part, max, x, y] of tries) { const t = tryCrop(img, iw, ih, part, max, true, x, y, glob); if (t) return t; }
    return null;
  };
  return { fromVideo, fromImage };
}

export default function CameraScan({ onCode, onClose }) {
  const video = useRef(null);
  const [err, setErr] = useState(null);
  const [hint, setHint] = useState(null);
  const cb = useRef(onCode); cb.current = onCode; // neuer onCode startet die Kamera nicht neu
  const zxRef = useRef(null);
  const wasmRef = useRef(null);
  const [engine, setEngine] = useState("");
  const [photoMsg, setPhotoMsg] = useState(null);
  const trackRef = useRef(null);
  const [zoom, setZoom] = useState(null); // { min, max, value } wenn die Kamera Zoom kann
  const [run, setRun] = useState(0); // 01.12.2026: „Erneut versuchen“ und Neustart nach App-Wechsel
  const setZoomTo = async (z) => { const t = trackRef.current; if (!t || !zoom) return; const v = Math.max(zoom.min, Math.min(zoom.max, z)); try { await t.applyConstraints({ advanced: [{ zoom: v }] }); setZoom((p) => ({ ...p, value: v })); } catch (e) { /* nicht möglich */ } };
  // Foto statt Video (29.11.2026): das Handy macht ein scharfes Bild in voller Auflösung – liest kleine DataMatrix sicherer
  async function onPhoto(e) {
    const file = e.target.files && e.target.files[0]; e.target.value = "";
    if (!file) return;
    setPhotoMsg(tx("Foto wird gelesen …"));
    try {
      const url = URL.createObjectURL(file);
      const img = new Image();
      await new Promise((ok, bad) => { img.onload = ok; img.onerror = bad; img.src = url; });
      // erst ZXing-C++ (wasm), dann ZXing-JS
      let t = null;
      try { const w = wasmRef.current || (wasmRef.current = await makeWasm()); t = await w.fromImage(img); } catch (e) { /* kein wasm */ }
      if (!t) { const zx = zxRef.current || (zxRef.current = await makeZxing()); t = zx.fromImage(img); }
      URL.revokeObjectURL(url);
      if (t) { setPhotoMsg(null); cb.current(t); } else setPhotoMsg(tx("Im Foto wurde kein Code gefunden. Bitte näher heran und scharf fotografieren."));
    } catch (err) { setPhotoMsg(tx("Foto konnte nicht gelesen werden.")); }
  }
  // 01.12.2026: Kamera robuster – erst hohe Auflösung, dann einfacher; belegte Kamera wird kurz danach noch einmal versucht;
  // ein Strom, der erst nach dem Schließen ankommt, wird sofort beendet (sonst bleibt die Kamera belegt).
  async function openStream() {
    const tries = [
      { video: { facingMode: "environment", width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false },
      { video: { facingMode: "environment" }, audio: false },
      { video: true, audio: false },
    ];
    let last = null;
    for (let round = 0; round < 2; round++) {
      for (const c of tries) {
        try { return await navigator.mediaDevices.getUserMedia(c); } catch (e) {
          last = e;
          if (e && (e.name === "NotAllowedError" || e.name === "SecurityError")) throw e;
        }
      }
      if (last && (last.name === "NotReadableError" || last.name === "AbortError")) await new Promise((r) => setTimeout(r, 900)); else break;
    }
    throw last || new Error("camera");
  }
  function camError(e) {
    const n = e && e.name;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return tx("Dieser Browser kann die Kamera nicht öffnen. Bitte „Foto aufnehmen“ nutzen.");
    if (n === "NotAllowedError" || n === "SecurityError") return tx("Kein Zugriff auf die Kamera. Bitte den Zugriff in den Einstellungen erlauben und „Erneut versuchen“ tippen.");
    if (n === "NotReadableError" || n === "AbortError") return tx("Die Kamera wird gerade von einer anderen App benutzt. Bitte diese App schließen und „Erneut versuchen“ tippen.");
    if (n === "NotFoundError" || n === "OverconstrainedError") return tx("Keine passende Kamera gefunden. Bitte „Foto aufnehmen“ nutzen.");
    return tx("Kamera nicht verfügbar. Bitte „Erneut versuchen“ tippen oder „Foto aufnehmen“ nutzen.");
  }
  useEffect(() => {
    let alive = true, stream = null, timer = null, detector = null, zx = null, wasm = null;
    setErr(null);
    // Nach dem Wechsel in eine andere App beendet iOS den Kamerastrom → beim Zurückkommen neu starten
    const onVis = () => {
      if (document.visibilityState !== "visible" || !alive) return;
      const tr = stream && stream.getVideoTracks()[0];
      if (!tr || tr.readyState === "ended") setRun((x) => x + 1);
    };
    document.addEventListener("visibilitychange", onVis);
    (async () => {
      try {
        const s = await openStream();
        if (!alive) { s.getTracks().forEach((t) => t.stop()); return; }
        stream = s;
        video.current.srcObject = stream; await video.current.play();
        // 30.11.2026: Dauer-Fokus und Zoom (kleine Etiketten: mit 2× aus 20–25 cm Abstand scharf statt zu nah und unscharf)
        try {
          const tr = stream.getVideoTracks()[0]; trackRef.current = tr;
          const cap = tr.getCapabilities ? tr.getCapabilities() : {};
          if (cap.focusMode && cap.focusMode.includes("continuous")) await tr.applyConstraints({ advanced: [{ focusMode: "continuous" }] });
          if (cap.zoom && cap.zoom.max > (cap.zoom.min || 1)) {
            const start = Math.min(cap.zoom.max, Math.max(cap.zoom.min || 1, 2));
            try { await tr.applyConstraints({ advanced: [{ zoom: start }] }); } catch (e) { /* egal */ }
            if (alive) setZoom({ min: cap.zoom.min || 1, max: cap.zoom.max, value: start });
          }
        } catch (e) { /* Kamera ohne diese Einstellungen */ }
        if ("BarcodeDetector" in window) {
          try {
            const want = FORMATS;
            const have = window.BarcodeDetector.getSupportedFormats ? await window.BarcodeDetector.getSupportedFormats() : want.slice(0, 9);
            if (have.includes("data_matrix")) detector = new window.BarcodeDetector({ formats: want.filter((f) => have.includes(f)) });
          } catch (e) { detector = null; }
        }
        if (detector) setEngine("B");
        if (!detector) {
          try { wasm = wasmRef.current || (wasmRef.current = await makeWasm()); setEngine("W"); } catch (e) { wasm = null; }
        }
        if (!detector && !wasm) {
          try { zx = zxRef.current || (zxRef.current = await makeZxing()); setEngine("Z"); } catch (e) { zx = null; setHint(tx("Der Barcode-Leser konnte nicht geladen werden. Bitte die Seite neu laden oder einen Handscanner nutzen.")); }
        }
        const tick = async () => {
          if (!alive || !video.current) return;
          try {
            if (detector) {
              const r = await detector.detect(video.current);
              if (r && r[0] && r[0].rawValue) { cb.current(r[0].rawValue); return; }
            } else if (wasm) {
              const t = await wasm.fromVideo(video.current);
              if (t) { cb.current(t); return; }
            } else if (zx) {
              const t = zx.fromVideo(video.current);
              if (t) { cb.current(t); return; }
            }
          } catch (e) { /* weiter versuchen */ }
          timer = setTimeout(tick, detector ? 180 : 120);
        };
        tick();
      } catch (e) { if (alive) setErr(camError(e)); }
    })();
    return () => { alive = false; clearTimeout(timer); document.removeEventListener("visibilitychange", onVis); if (stream) stream.getTracks().forEach((t) => t.stop()); if (video.current) video.current.srcObject = null; };
  }, [run]);
  return (
    <div className="fixed inset-0 z-[60] flex flex-col overflow-y-auto overscroll-contain bg-black/90 p-4" role="dialog" aria-modal="true" aria-label={tx("Kamera")} data-camera>
      <div className="mb-2 flex items-center justify-between text-white"><span className="font-semibold">{tx("Code in den Rahmen halten")}</span>
        <button type="button" onClick={onClose} aria-label={tx("Schließen")} className="rounded-lg p-2 hover:bg-white/10"><X size={22} /></button></div>
      <div className="relative mx-auto w-full max-w-md overflow-hidden rounded-xl">
        {/* 01.12.2026: Hochkant-Video war auf dem Handy so hoch, dass „Foto aufnehmen“ unter dem Bildschirm lag → Höhe begrenzt */}
        <video ref={video} playsInline muted className="block max-h-[52vh] w-full object-cover" />
        <div className="pointer-events-none absolute inset-[10%] rounded-xl border-4 border-teal-400/80" />
      </div>
      {zoom && (
        <div className="mt-3 flex items-center justify-center gap-2" data-camera-zoom>
          <span className="text-xs text-slate-300">{tx("Zoom")}</span>
          {[1, 2, 3, 4].filter((z) => z >= zoom.min && z <= zoom.max).map((z) => (
            <button key={z} type="button" onClick={() => setZoomTo(z)} className={`rounded-full px-3 py-1 text-sm font-semibold ${Math.abs(zoom.value - z) < 0.05 ? "bg-teal-400 text-slate-900" : "bg-white/15 text-white"}`}>{z}×</button>
          ))}
        </div>
      )}
      <p className="mt-3 text-center text-xs text-slate-300">{zoom ? tx("Kleine Codes (z. B. auf Beuteln): 2× oder 3× wählen und das Handy 20–25 cm entfernt halten. Spiegelungen der Folie vermeiden (Beutel leicht schräg halten).") : tx("Tipp: 15–25 cm Abstand, gutes Licht, Code gerade halten. Kleine DataMatrix-Codes: Handy langsam näher bringen.")}</p>
      <div className="mt-3 flex flex-col items-center gap-1">
        <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg bg-white px-4 py-2 text-sm font-semibold text-slate-800" data-camera-photo>
          📸 {tx("Klappt nicht? Foto aufnehmen")}
          <input type="file" accept="image/*" capture="environment" className="hidden" onChange={onPhoto} />
        </label>
        {photoMsg && <p className="text-center text-xs text-amber-200">{photoMsg}</p>}
        {engine && <p className="text-[10px] text-slate-500">{engine === "Z" ? "ZXing" : engine === "W" ? "ZXing-C++" : "Browser"}</p>}
      </div>
      {err && (
        <div className="mt-2 text-center" data-camera-error>
          <p className="text-sm text-rose-300">{err}</p>
          <button type="button" onClick={() => setRun((x) => x + 1)} className="mt-2 rounded-xl bg-white/15 px-4 py-2 text-sm font-semibold text-white hover:bg-white/25">{tx("Erneut versuchen")}</button>
        </div>
      )}
      {hint && <p className="mt-2 text-center text-xs text-amber-300">{hint}</p>}
    </div>
  );
}
