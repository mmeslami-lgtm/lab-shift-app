"use client";
// Lager Stufe 2 (28.11.2026): Scannen mit Handscanner (arbeitet wie eine Tastatur) oder Kamera.
// QR, EAN, Code 128 und GS1 (GTIN + Lot + Verfall aus der Packung). Vier Arten:
//   Ausgang  – Ort (optional) und Artikel scannen, Menge, buchen (FEFO-Vorschlag)
//   Eingang  – Lieferant/Lieferschein, alle Artikel scannen → Einlagerliste nach Laufweg (jeder Ort einmal)
//   Umlagern – Von-Ort, Artikel, Menge, Ziel-Ort scannen
//   Info     – Ort oder Artikel scannen: was liegt wo
// Gemeinsam genutzt im Lager (Reiter „Scannen“) und auf /lager/scan für alle Mitarbeitenden.

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { tx, dmy } from "../lib/i18n";
import { parseScan, sameGtin, showRaw } from "../lib/gs1";
import CameraScan from "./CameraScan";
import { fmtQty, errText, ItemDialog, LocSelect, UnitChips, DocCamera, shrinkImage } from "./LagerView";
import { ScanLine, Camera, X, Minus, Plus, Snowflake, Printer, Check } from "lucide-react";
import { addPrintBar } from "../lib/printBar";

// 14.12.2026: Lot / Verfall vom Etikett lesen (KI) – für Packungen, deren Strichcode nur die Artikelnummer enthält (EAN-13/EAN-8).
// Mehrere Fotos möglich (z. B. Lot neben dem Strichcode, Datum auf dem Deckel): jedes Foto füllt nur leere Felder.
export function LabelRead({ ctx, onResult }) {
  const [cam, setCam] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState(null);
  const fileRef = useRef(null);
  async function read(blob) {
    setBusy(true); setNote(null);
    try {
      const small = await shrinkImage(blob, 1400, 0.8);
      const data = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(small); });
      const res = await fetch("/api/lager/etikett", { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${ctx.org.session && ctx.org.session.access_token}` }, body: JSON.stringify({ orgId: ctx.org.orgId, image: data }) });
      const j = await res.json().catch(() => ({}));
      if (!res.ok || !j.ok) setNote({ err: true, t: j.error || tx("Etikett konnte nicht gelesen werden – bitte manuell eintragen.") });
      else if (!j.lot && !j.expiry) setNote({ err: true, t: tx("Auf diesem Foto weder Lot noch Datum gefunden – anderes Foto (z. B. Deckel) oder manuell eintragen.") });
      else { onResult(j); setNote({ err: !j.sure, t: j.sure ? tx("Vom Etikett gelesen – bitte kurz prüfen.") : tx("Unsicher gelesen – bitte genau prüfen.") }); }
    } catch (e) { setNote({ err: true, t: tx("Etikett konnte nicht gelesen werden – bitte manuell eintragen.") }); }
    setBusy(false);
  }
  return (
    <span className="inline-flex flex-col">
      <button type="button" className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-teal-600 bg-white px-2.5 py-1 text-xs font-semibold text-teal-800 hover:bg-teal-50 disabled:opacity-50" disabled={busy} onClick={() => setCam(true)} data-label-read>
        <Camera size={14} />{busy ? tx("Wird gelesen …") : tx("Etikett lesen")}</button>
      {note && <span className={`mt-0.5 text-[11px] ${note.err ? "text-amber-700" : "text-emerald-700"}`}>{note.t}</span>}
      <input ref={fileRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => { const f = e.target.files && e.target.files[0]; e.target.value = ""; if (f) read(f); }} />
      {cam && <DocCamera single title={tx("Etikett lesen")} hint={tx("Die Stelle mit Lot und Datum (Etikett, Deckel, Boden) groß und scharf ins Bild nehmen, dann „Aufnehmen“.")}
        onClose={() => setCam(false)} onShot={(b) => read(b)} onFallback={() => { setCam(false); if (fileRef.current) fileRef.current.click(); }} />}
    </span>
  );
}

const inpBase = "border border-slate-300 rounded-lg px-2.5 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500 bg-white";
const inp = `w-full ${inpBase}`;
const btn = "inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition-colors disabled:opacity-50";
const btnPrimary = `${btn} bg-teal-600 hover:bg-teal-700 text-white`;
const btnLight = `${btn} border border-slate-300 bg-white hover:bg-slate-50 text-slate-700`;
const lbl = "block text-xs font-medium text-slate-600 mb-1";
const chip = "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs";
const MODES = [["out", "Ausgang"], ["in", "Eingang"], ["move", "Umlagern"], ["info", "Info"]];
const COLD = ["fridge", "freezer"];
const r2 = (n) => Math.round(n * 1000) / 1000;
const dmyIso = (iso) => (iso ? dmy(new Date(iso + "T12:00:00")) : "");
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const daysTo = (iso) => Math.round((new Date(iso + "T12:00:00") - new Date(today() + "T12:00:00")) / 86400000);
const beep = (ok) => { try { const A = window.AudioContext || window.webkitAudioContext; const a = new A(); const o = a.createOscillator(); const g = a.createGain(); o.frequency.value = ok ? 880 : 220; g.gain.value = 0.08; o.connect(g); g.connect(a.destination); o.start(); o.stop(a.currentTime + (ok ? 0.08 : 0.25)); setTimeout(() => a.close(), 400); } catch (e) { /* kein Ton */ } };

// Code → Ort / Artikel
function resolve(d, raw) {
  const p = parseScan(raw);
  const C = p.code.trim().toUpperCase();
  const loc = d.locs.find((l) => l.code === C);
  if (loc) return { type: "loc", loc, p };
  let item = d.items.find((i) => i.code === C), unit = null;
  if (!item) {
    const hit = d.codes.find((c) => c.code.toUpperCase() === C) || (p.gtin ? d.codes.find((c) => sameGtin(c.code, p.gtin)) : null) || (/^\d{8,14}$/.test(C) ? d.codes.find((c) => sameGtin(c.code, C)) : null);
    if (hit) { item = d.items.find((i) => i.id === hit.item_id); unit = hit.unit || null; }
  }
  if (item) return { type: "item", item, unit, p };
  if (p.partial) return { type: "lot", p }; // nur Lot / Verfall (Zweit-Barcode)
  return { type: "unknown", p, code: p.gtin || p.code };
}

// ---------- Offline (29.11.2026): Buchungen ohne Internet auf dem Gerät merken und später senden ----------
// Nur Buchungen (inv_book). Die Seite muss einmal mit Internet geöffnet worden sein (Artikel, Orte, Bestand).
const isNetErr = (e) => (typeof navigator !== "undefined" && navigator.onLine === false) || /failed to fetch|networkerror|load failed|network request failed|fetch failed/i.test(String((e && (e.message || e.details)) || e || ""));
function useInvQueue(sb, orgId, load) {
  const key = `dg-inv-queue:${orgId}`;
  const read = () => { try { return JSON.parse(window.localStorage.getItem(key) || "[]"); } catch (e) { return []; } };
  const [queue, setQueue] = useState(() => (typeof window === "undefined" ? [] : read()));
  const [failed, setFailed] = useState([]);
  const [online, setOnline] = useState(() => (typeof navigator === "undefined" ? true : navigator.onLine !== false));
  const syncing = useRef(false);
  const save = (list) => { try { window.localStorage.setItem(key, JSON.stringify(list)); } catch (e) { /* voll */ } setQueue(list); };
  const sync = useCallback(async () => {
    if (syncing.current || navigator.onLine === false) return;
    const list = read(); if (!list.length) return;
    syncing.current = true;
    let rest = [...list]; const bad = []; let sent = 0;
    for (const job of list) {
      const r = await sb.rpc("inv_book", job.args);
      if (r.error && isNetErr(r.error)) break; // immer noch offline – später weiter
      if (r.error) bad.push({ ...job, err: errText(r.error) }); else sent++;
      rest = rest.filter((x) => x.id !== job.id); save(rest);
    }
    syncing.current = false;
    if (bad.length) setFailed((f) => [...f, ...bad]);
    if (sent || bad.length) await load();
  }, [sb, key]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const on = () => { setOnline(true); sync(); };
    const off = () => setOnline(false);
    window.addEventListener("online", on); window.addEventListener("offline", off);
    const t = setInterval(() => { if (read().length) sync(); }, 20000);
    sync();
    return () => { window.removeEventListener("online", on); window.removeEventListener("offline", off); clearInterval(t); };
  }, [sync]); // eslint-disable-line react-hooks/exhaustive-deps
  // wie sb.rpc("inv_book", args) – ohne Internet: { queued: true }
  async function book(args, label) {
    const enqueue = () => { save([...read(), { id: Math.random().toString(36).slice(2), args, label, at: new Date().toISOString() }]); setOnline(false); return { queued: true }; };
    if (navigator.onLine === false) return enqueue();
    let r;
    try { r = await sb.rpc("inv_book", args); } catch (e) { return isNetErr(e) ? enqueue() : { error: e }; }
    if (r.error && isNetErr(r.error)) return enqueue();
    return r;
  }
  return { book, queue, failed, online, sync, dismiss: () => setFailed([]) };
}

// ---------- Kamera ----------

// =====================================================================================
export default function LagerScan({ ctx }) {
  const { org, sb, d, tree, load, canManage, mainId, mainPlaces } = ctx;
  // gleiche Lot schon im Bestand → Verfallsdatum von dort (kein Foto nötig)
  const lotExpiry = (itemId, lot) => { if (!lot) return ""; const st = d.stock.find((x) => x.item_id === itemId && String(x.lot || "").toUpperCase() === String(lot).toUpperCase() && x.expiry); return st ? st.expiry : ""; };
  const [mode, setMode] = useState("out");
  // Handy/Tablet (29.11.2026): Feld bleibt für Handscanner aktiv, aber ohne Bildschirm-Tastatur; ⌨ schaltet sie ein
  const touch = typeof window !== "undefined" && window.matchMedia && window.matchMedia("(pointer: coarse)").matches;
  const [typing, setTyping] = useState(false);
  const [val, setVal] = useState("");
  const [cam, setCam] = useState(false);
  const [msg, setMsg] = useState(null);
  const [lastRaw, setLastRaw] = useState(null); // 01.12.2026: „Was wurde gelesen?“
  const [loc, setLoc] = useState(null);       // aktueller Ort (Ausgang / Info / Umlagern: von)
  const [toLoc, setToLoc] = useState(null);   // Umlagern: Ziel
  const [cur, setCur] = useState(null);       // { item, unit, lot, expiry, qty, stockId }
  const [lines, setLines] = useState([]);     // Eingang: { key, item, lot, expiry, qty, unit }
  const linesRef = useRef(lines); linesRef.current = lines;
  const [hdr, setHdr] = useState({ supplier: "", delivery: "" });
  const [plan, setPlan] = useState(null);     // Einlagerliste
  const [newItem, setNewItem] = useState(null);
  const [busy, setBusy] = useState(false);
  const qb = useInvQueue(sb, org.orgId, load);
  const [fast, setFast] = useState(() => { try { return window.localStorage.getItem("dg-inv-fast") !== "0"; } catch (e) { return true; } });
  const [log, setLog] = useState([]); // Ausgang dieser Sitzung: { id, item, qty, loc, lot, expiry, rest, undone }
  const field = useRef(null);
  const focus = () => setTimeout(() => { if (field.current && !newItem) field.current.focus(); }, 30);
  useEffect(() => { focus(); }, [mode]); // eslint-disable-line react-hooks/exhaustive-deps
  const say = (kind, text) => { setMsg({ kind, text }); beep(kind !== "err"); };
  const stockOf = (itemId, locId) => d.stock.filter((s) => s.item_id === itemId && (!locId || s.location_id === locId))
    .sort((a, b) => String(a.expiry || "9999").localeCompare(String(b.expiry || "9999")) || (tree.rank.get(a.location_id) - tree.rank.get(b.location_id)));
  const defUnit = (it, codeUnit) => (it.unit_mode !== "both" ? "content" : codeUnit || it.out_unit || "content");
  const factor = (it, unit) => (it.unit_mode === "both" && unit === "pack" ? Math.max(1, it.pack_size) : 1);

  function setModeClean(m) { setMode(m); setCur(null); setMsg(null); setToLoc(null); if (m !== "in") setPlan(null); }

  // Wareneingang: Zeile hinzufügen (gleicher Artikel + Lot + Verfall = +1)
  // gleiche Zeilen (Artikel + Lot + Verfall + Einheit) zusammenfassen
  const mergeLines = (ls) => { const out = []; for (const x of ls) { const y = out.find((o) => o.item.id === x.item.id && (o.lot || "") === (x.lot || "") && (o.expiry || "") === (x.expiry || "") && o.unit === x.unit); if (y) y.qty += x.qty; else out.push({ ...x }); } return out; };
  const addInLine = (it, p, rUnit) => setLines((ls) => {
    const L = (p.lot || "").toUpperCase(), E = p.expiry || "";
    const u = it.unit_mode === "both" ? rUnit || "pack" : "content";
    // 01.12.2026: erst Artikel-Barcode (ohne Lot), dann Barcode mit Lot → dieselbe Zeile ergänzen statt einer zweiten Zeile
    if (L || E) {
      const k = ls.findIndex((x) => x.item.id === it.id && !x.lot && !x.expiry && x.unit === u);
      if (k >= 0) return mergeLines(ls.map((x, j) => (j === k ? { ...x, lot: L, expiry: E } : x)));
    }
    const i = ls.findIndex((x) => x.item.id === it.id && (x.lot || "") === L && (x.expiry || "") === E && x.unit === u);
    if (i >= 0) return ls.map((x, j) => (j === i ? { ...x, qty: x.qty + 1 } : x));
    return [{ key: Math.random().toString(36).slice(2), item: it, lot: L, expiry: E, qty: 1, unit: u }, ...ls];
  });
  // „Kein Bestand“ im Ausgang: mit einem Tipp als Wareneingang buchen (29.11.2026)
  function bookAsIn(a) {
    setMode("in"); setCur(null); setToLoc(null); setPlan(null);
    addInLine(a.it, a.p, a.unit);
    say("ok", `${tx("Wareneingang")}: ${a.it.name}${a.p.lot ? ` · Lot ${a.p.lot}` : ""}${a.p.expiry ? ` · ${dmyIso(a.p.expiry)}` : ""}`);
  }
  const handle = useCallback((raw) => {
    const r = resolve(d, raw);
    setVal(""); setLastRaw({ raw, p: r.p });
    // 01.12.2026: Barcode nur mit Lot/Verfall → zur letzten Zeile ohne Lot (Wareneingang)
    if (r.type === "lot") {
      const pl = r.p, L = (pl.lot || "").toUpperCase(), E = pl.expiry || "";
      const info = `${L ? `Lot ${L}` : ""}${L && E ? " · " : ""}${E ? dmyIso(E) : ""}`;
      if (mode !== "in") { say("warn", tx("Nur Lot/Verfall gelesen ({0}). Bitte zuerst den Artikel scannen.", info)); return; }
      const k = linesRef.current.findIndex((x) => !x.lot && !x.expiry);
      if (k < 0) { say("warn", tx("Nur Lot/Verfall gelesen ({0}). Bitte zuerst den Artikel scannen.", info)); return; }
      const key = linesRef.current[k].key, name = linesRef.current[k].item.name;
      setLines((ls) => mergeLines(ls.map((x) => (x.key === key ? { ...x, lot: L || x.lot, expiry: E || x.expiry } : x))));
      say("ok", `${name} · ${info}`);
      return;
    }
    if (r.type === "unknown") { say("err", tx("Unbekannter Code: {0}", r.code)); setNewItem(canManage ? { code: r.code, p: r.p } : null); return; }
    setNewItem(null);
    // Einlagerliste offen: Ort scannen = dort einlagern
    if (mode === "in" && plan && r.type === "loc") { const gs = plan.filter((x) => x.loc === r.loc.id && !x.done); if (gs.length) { bookGroup(gs); return; } say("err", tx("{0} ist nicht (mehr) auf der Liste.", tree.path(r.loc.id))); return; }
    if (r.type === "loc") {
      if (mode === "move" && cur) { setToLoc(r.loc.id); say("ok", tx("Ziel: {0}", tree.path(r.loc.id))); return; }
      if (mode === "in") { say("err", tx("Im Wareneingang bitte Artikel scannen – die Orte kommen danach auf der Einlagerliste.")); return; }
      setLoc(r.loc.id); setCur(null); say("ok", tx("Ort: {0}", tree.path(r.loc.id))); return;
    }
    const it = r.item; const p = r.p; const unit = defUnit(it, r.unit);
    if (mode === "in") {
      setPlan(null);
      addInLine(it, p, r.unit);
      say("ok", `${it.name}${p.lot ? ` · Lot ${p.lot}` : ""}${p.expiry ? ` · ${dmyIso(p.expiry)}` : ""}`); return;
    }
    if (mode === "info") { setCur({ item: it }); say("ok", it.name); return; }
    // Ausgang / Umlagern: gleicher Artikel nochmal = +1
    if (cur && cur.item.id === it.id && (!p.lot || (cur.lot || "") === p.lot.toUpperCase())) { setCur({ ...cur, qty: cur.qty + 1 }); say("ok", tx("{0}: Menge {1}", it.name, cur.qty + 1)); return; }
    const rows = stockOf(it.id, loc);
    if (!rows.length) {
      say("err", loc ? tx("{0} liegt nicht an {1}.", it.name, tree.path(loc)) : tx("{0}: kein Bestand.", it.name)); setCur(null);
      if (mode === "out" && !stockOf(it.id, null).length) setMsg((m) => ({ ...m, action: { it, p, unit: r.unit } })); // nirgends Bestand → evtl. neue Lieferung
      return;
    }
    const L = p.lot ? p.lot.toUpperCase() : null;
    const pick = (L && rows.find((s) => s.lot === L && (!p.expiry || s.expiry === p.expiry))) || rows[0];
    // Sofort buchen: jeder Scan = 1 – nur wenn eindeutig ist, von welchem Ort (Ort gescannt oder Artikel liegt nur an einem Ort)
    const places = new Set(rows.map((s) => s.location_id));
    if (mode === "out" && fast && (loc || places.size === 1) && (!L || pick.lot === L)) { quickOut(it, pick, unit); return; }
    setCur({ item: it, unit, qty: 1, stockId: pick.id, lot: L });
    if (L && pick.lot !== L) say("warn", tx("Lot {0} ist hier nicht im Bestand – bitte die Zeile prüfen.", L));
    else say("ok", `${it.name}${pick.lot ? ` · Lot ${pick.lot}` : ""}`);
  }, [d, mode, plan, cur, loc, canManage, tree, fast]); // eslint-disable-line react-hooks/exhaustive-deps

  async function quickOut(it, row, unit) {
    const q = r2(1 * factor(it, unit));
    if (Number(row.qty) < q) { say("err", tx("Nicht genug Bestand an diesem Ort (vorhanden: {0}).", fmtQty(it, row.qty))); return; }
    setBusy(true);
    const r = await qb.book({ p_org: org.orgId, p_kind: "out", p_item: it.id, p_qty: q, p_from: row.location_id, p_to: null, p_lot: row.lot, p_expiry: row.expiry, p_supplier: null, p_delivery: null, p_note: null, p_delta: null }, `− ${fmtQty(it, q)} ${it.name}`);
    setBusy(false);
    if (r.error) { say("err", errText(r.error)); return; }
    if (r.queued) row.qty = r2(Number(row.qty) - q); else await load(); // offline: Bestand auf dem Gerät mitzählen
    const e = { id: Math.random().toString(36).slice(2), item: it, qty: q, loc: row.location_id, lot: row.lot, expiry: row.expiry, rest: r.queued ? row.qty : r.data && r.data.qty, at: new Date(), queued: !!r.queued };
    setLog((l) => [e, ...l].slice(0, 50));
    setCur(null);
    say(r.queued ? "warn" : "ok", (r.queued ? "📴 " : "") + tx("− {0} {1} aus {2}{3} · Rest hier: {4}", fmtQty(it, q), it.name, tree.path(row.location_id), row.lot ? ` · Lot ${row.lot}` : "", fmtQty(it, e.rest)));
    focus();
  }
  async function undo(e) {
    setBusy(true);
    const r = await qb.book({ p_org: org.orgId, p_kind: "in", p_item: e.item.id, p_qty: e.qty, p_from: null, p_to: e.loc, p_lot: e.lot, p_expiry: e.expiry, p_supplier: null, p_delivery: null, p_note: tx("Rückgängig (Scan)"), p_delta: null }, `↩ ${e.item.name}`);
    setBusy(false);
    if (r.error) return say("err", errText(r.error));
    await load();
    setLog((l) => l.map((x) => (x.id === e.id ? { ...x, undone: true } : x)));
    say("ok", tx("Zurückgebucht ✓ {0} {1}", fmtQty(e.item, e.qty), e.item.name)); focus();
  }
  const onKey = (e) => { if (e.key === "Enter") { e.preventDefault(); const v = val.trim(); if (v) handle(v); } };

  async function bookCur() {
    if (!cur) return;
    const it = cur.item; const row = d.stock.find((s) => s.id === cur.stockId);
    if (!row) return say("err", tx("Bitte wählen, von wo (Ort / Lot)."));
    const q = r2(cur.qty * factor(it, cur.unit));
    if (!(q > 0)) return say("err", tx("Bitte eine gültige Menge eintragen."));
    if (mode === "move" && !toLoc) return say("err", tx("Jetzt den Ziel-Ort scannen."));
    setBusy(true);
    const r = await qb.book({ p_org: org.orgId, p_kind: mode, p_item: it.id, p_qty: q, p_from: row.location_id, p_to: mode === "move" ? toLoc : null, p_lot: row.lot, p_expiry: row.expiry, p_supplier: null, p_delivery: null, p_note: null, p_delta: null }, `${mode === "move" ? "→" : "−"} ${fmtQty(it, q)} ${it.name}`);
    setBusy(false);
    if (r.error) return say("err", errText(r.error));
    if (r.queued) { row.qty = r2(Number(row.qty) - q); setCur(null); setToLoc(null); say("warn", tx("📴 Ohne Internet gespeichert: {0} {1} – wird automatisch gesendet.", fmtQty(it, q), it.name)); focus(); return; }
    await load();
    if (mode === "out") setLog((l) => [{ id: Math.random().toString(36).slice(2), item: it, qty: q, loc: row.location_id, lot: row.lot, expiry: row.expiry, rest: r.data && r.data.qty, at: new Date() }, ...l].slice(0, 50));
    say("ok", mode === "move" ? tx("Umgelagert ✓ {0} → {1}", fmtQty(it, q), tree.path(toLoc)) : tx("− {0} {1} aus {2}{3} · Rest hier: {4}", fmtQty(it, q), it.name, tree.path(row.location_id), row.lot ? ` · Lot ${row.lot}` : "", fmtQty(it, r.data && r.data.qty)));
    setCur(null); setToLoc(null); focus();
  }

  // ---------- Einlagerliste: jeder Artikel an seine Hauptlagerplätze; jeder Ort einmal, in Laufweg-Reihenfolge ----------
  function makePlan() {
    for (const l of lines) {
      if (l.item.track_lot && !l.lot) return say("err", tx("{0}: bitte Lot eintragen.", l.item.name));
      if (l.item.track_expiry && !l.expiry) return say("err", tx("{0}: bitte Verfallsdatum eintragen.", l.item.name));
      if (!(l.qty > 0)) return say("err", tx("{0}: bitte eine gültige Menge eintragen.", l.item.name));
    }
    const planned = {}; // item|loc → schon zugeteilt
    const groups = new Map();
    const add = (locId, line, q) => {
      const k = locId || "none";
      if (!groups.has(k)) groups.set(k, { loc: locId, entries: [], done: false });
      groups.get(k).entries.push({ ...line, base: q });
      planned[line.item.id + "|" + locId] = (planned[line.item.id + "|" + locId] || 0) + q;
    };
    for (const l of lines) {
      let q = r2(l.qty * factor(l.item, l.unit));
      const mains = mainPlaces(l.item).slice().sort((a, b) => (tree.rank.get(a.location_id) ?? 1e9) - (tree.rank.get(b.location_id) ?? 1e9));
      if (!mains.length) { add(null, l, q); continue; }
      if (mains.length > 1) {
        for (const m of mains) {
          if (q <= 0) break;
          const have = d.stock.filter((s) => s.item_id === l.item.id && s.location_id === m.location_id).reduce((a, s) => a + Number(s.qty), 0) + (planned[l.item.id + "|" + m.location_id] || 0);
          const need = Math.max(0, r2(m.target_qty - have));
          const give = Math.min(need, q);
          if (give > 0) { add(m.location_id, l, give); q = r2(q - give); }
        }
      }
      if (q > 0) add((mains.find((m) => m.first) || mains[0]).location_id, l, q);
    }
    const out = [...groups.values()].sort((a, b) => (a.loc ? tree.rank.get(a.loc) ?? 1e9 : -1) - (b.loc ? tree.rank.get(b.loc) ?? 1e9 : -1));
    setPlan(out); setMsg(null);
  }
  const lotState = (l, locId) => {
    if (!l.item.track_lot || !l.lot) return null;
    const other = d.stock.filter((s) => s.item_id === l.item.id && s.location_id === locId && s.lot && s.lot !== l.lot);
    if (other.length) return ["mixed", tx("gemischt mit Lot {0} – ältere nach vorne", [...new Set(other.map((s) => s.lot))].join(", "))];
    if (d.stock.some((s) => s.item_id === l.item.id && s.lot === l.lot)) return ["same", tx("gleiches Lot wie im Bestand")];
    return ["new", tx("neues Lot")];
  };
  async function bookGroup(gIn) {
    const gs = Array.isArray(gIn) ? gIn : [gIn]; const g = gs[0];
    if (!g.loc) return say("err", tx("Für diese Artikel ist kein Hauptlagerplatz festgelegt – bitte einen Ort wählen."));
    setBusy(true);
    let queued = 0;
    for (const e of gs.flatMap((x) => x.entries)) {
      if (e.booked) continue;
      const r = await qb.book({ p_org: org.orgId, p_kind: "in", p_item: e.item.id, p_qty: e.base, p_from: null, p_to: g.loc, p_lot: e.lot, p_expiry: e.expiry || null, p_supplier: hdr.supplier || null, p_delivery: hdr.delivery || null, p_note: null, p_delta: null }, `+ ${fmtQty(e.item, e.base)} ${e.item.name}`);
      if (r.error) { setBusy(false); return say("err", `${e.item.name}: ${errText(r.error)}`); }
      if (r.queued) queued++;
      e.booked = true;
    }
    setBusy(false);
    const next = plan.map((x) => (gs.includes(x) ? { ...x, done: true } : x));
    setPlan(next);
    if (!queued) await load();
    const off = queued ? " · " + tx("📴 ohne Internet gespeichert – wird automatisch gesendet") : "";
    if (next.every((x) => x.done)) { say(queued ? "warn" : "ok", tx("Alles eingelagert ✓") + off); setLines([]); setHdr({ supplier: "", delivery: "" }); }
    else say(queued ? "warn" : "ok", tx("Eingelagert ✓ {0}", tree.path(g.loc)) + off);
    focus();
  }
  // 21.12.2026 (Wunsch Nutzer): Drucken = je Untereinheit ein eigenes Blatt mit allen ihren Artikeln; Bildschirm bleibt nach Ort.
  // Untereinheit eines Artikels an einem Ort: die, deren Hauptlager dieser Ort ist, sonst die erste des Artikels.
  const hasUnits = (ctx.units || []).length > 0;
  const unitAt = (item, locId) => { const us = (ctx.unitsOf ? ctx.unitsOf(item.id) : []).filter((u) => u.active); return us.find((u) => u.main_location_id && u.main_location_id === locId) || us[0] || null; };
  function csvPlan() {
    const q = (v) => `"${String(v == null ? "" : v).replace(/"/g, '""')}"`;
    const head = ["Nr.", tx("Ort"), tx("Artikel"), "Lot", tx("Verwendbar bis"), tx("Menge"), tx("erledigt")];
    const rows = plan.flatMap((g, i) => g.entries.map((e) => [i + 1, g.loc ? tree.path(g.loc) : "", e.item.name, e.lot, e.expiry ? dmyIso(e.expiry) : "", fmtQty(e.item, e.base), g.done ? "✓" : ""].map(q).join(";")));
    const blob = new Blob(["\ufeff" + [head.map(q).join(";"), ...rows].join("\r\n")], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = `${tx("Einlagerliste")}.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }
  function printPlan() {
    const w = window.open("", "_blank"); if (!w) return;
    const esc = (v) => String(v == null ? "" : v).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
    const tbl = (list) => list.map(({ g, i, entries }) => `<h2>${i + 1}. ${esc(g.loc ? tree.path(g.loc) : tx("– ohne Hauptlagerplatz –"))}</h2><table>${entries.map((e) => `<tr><td class="b">☐</td><td>${esc(e.item.name)}</td><td>${esc(e.lot ? "Lot " + e.lot : "")}</td><td>${esc(e.expiry ? dmyIso(e.expiry) : "")}</td><td class="q">${esc(fmtQty(e.item, e.base))}</td></tr>`).join("")}</table>`).join("");
    const head = `<h1>${esc(tx("Einlagerliste"))}</h1><p>${esc(org.orgName)} · ${esc(dmy(new Date()))}${hdr.supplier ? " · " + esc(hdr.supplier) : ""}${hdr.delivery ? " · " + esc(tx("Lieferschein-Nr.")) + " " + esc(hdr.delivery) : ""}</p>`;
    let rows;
    if (hasUnits) {
      // je Untereinheit ein Blatt (Reihenfolge wie in den Einstellungen, „ohne Untereinheit“ zuletzt); darin die Orte im Laufweg
      const pages = new Map();
      plan.forEach((g, i) => g.entries.forEach((e) => {
        const u = unitAt(e.item, g.loc); const k = u ? u.id : "none";
        if (!pages.has(k)) pages.set(k, { u, groups: new Map() });
        const pg = pages.get(k); if (!pg.groups.has(i)) pg.groups.set(i, { g, i, entries: [] });
        pg.groups.get(i).entries.push(e);
      }));
      rows = [...pages.values()].sort((a, b) => (a.u ? a.u.sort ?? 0 : 1e9) - (b.u ? b.u.sort ?? 0 : 1e9)).map((pg, n) => {
        const list = [...pg.groups.values()]; const cnt = list.reduce((t, x) => t + x.entries.length, 0);
        return `<section class="pg${n ? " brk" : ""}">${head}<div class="unit">${esc(pg.u ? pg.u.name : tx("ohne Untereinheit"))}<span>${esc(tx("{0} Artikel", cnt))}</span></div>${tbl(list)}</section>`;
      }).join("");
    } else rows = tbl(plan.map((g, i) => ({ g, i, entries: g.entries })));
    w.document.open();
    w.document.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(tx("Einlagerliste"))}</title><style>@page{size:A4;margin:14mm}body{font:10.5pt Arial,sans-serif;color:#0f172a}h1{font-size:15pt;margin:0 0 4px}p{color:#475569;margin:0 0 12px}.unit{display:flex;justify-content:space-between;align-items:baseline;font-size:16pt;font-weight:700;margin:6px 0 2px;padding:6px 10px;background:#e2e8f0;border-radius:4px}.unit span{font-size:10pt;font-weight:400;color:#475569}.brk{break-before:page;page-break-before:always}h2{font-size:11.5pt;margin:14px 0 4px;border-bottom:1.5px solid #0f172a;padding-bottom:2px}table{width:100%;border-collapse:collapse}td{padding:4px 6px;border-bottom:1px solid #e2e8f0}.b{width:16px}.q{text-align:right;font-weight:700;white-space:nowrap}</style></head><body>${hasUnits ? "" : head}${rows}<script>window.onload=function(){setTimeout(function(){window.print()},200)}</script></body></html>`);
    w.document.close(); addPrintBar(w);
  }

  const curRows = cur && mode !== "info" ? stockOf(cur.item.id, loc) : [];
  const fefo = cur && cur.item.fefo && curRows.length > 1 ? curRows.find((s) => s.expiry) : null;
  const tone = { ok: "bg-emerald-50 text-emerald-800 border-emerald-200", warn: "bg-amber-50 text-amber-800 border-amber-200", err: "bg-rose-50 text-rose-800 border-rose-200" };
  const unitSel = (it, value, onChange) => it.unit_mode === "both" && (
    <select className={inpBase} value={value} onChange={(e) => onChange(e.target.value)} aria-label={tx("Einheit")}>
      <option value="pack">{tx(it.pack_name)}</option><option value="content">{tx(it.content_name)}</option></select>
  );
  const unitName = (it) => (it.unit_mode === "content" ? tx(it.content_name) : it.unit_mode === "package" ? tx(it.pack_name) : "");
  const stepper = (value, onChange) => (
    <div className="flex items-center gap-1">
      <button type="button" className={`${btnLight} h-11 w-11 !px-0`} onClick={() => onChange(Math.max(1, value - 1))} aria-label={tx("weniger")}><Minus size={18} /></button>
      <input type="number" inputMode="decimal" min="0" step="any" className={`${inpBase} h-11 w-20 text-center text-lg font-semibold`} value={value} onChange={(e) => onChange(Math.max(0, Number(e.target.value) || 0))} aria-label={tx("Menge")} />
      <button type="button" className={`${btnLight} h-11 w-11 !px-0`} onClick={() => onChange(value + 1)} aria-label={tx("mehr")}><Plus size={18} /></button>
    </div>
  );

  return (
    <div className="max-w-3xl space-y-3" data-scan>
      {(!qb.online || qb.queue.length > 0) && (
        <div role="status" data-offline className={`flex flex-wrap items-center gap-2 rounded-lg border px-3 py-2 text-sm ${qb.online ? "border-sky-300 bg-sky-50 text-sky-900" : "border-amber-400 bg-amber-50 text-amber-900"}`}>
          <span className="font-semibold">{qb.online ? "🔄 " + tx("Wird gesendet …") : "📴 " + tx("Ohne Internet")}</span>
          <span className="flex-1">{qb.queue.length ? tx("{0} Buchungen auf diesem Gerät gespeichert – sie werden automatisch gesendet, sobald Internet da ist.", qb.queue.length) : tx("Scannen geht weiter. Buchungen werden auf dem Gerät gespeichert.")}</span>
          {qb.online && qb.queue.length > 0 && <button type="button" className="text-xs underline" onClick={qb.sync}>{tx("Jetzt senden")}</button>}
        </div>
      )}
      {qb.failed.length > 0 && (
        <div role="alert" className="rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-sm text-rose-900" data-offline-failed>
          <b>{tx("Diese Buchungen von unterwegs gingen nicht durch:")}</b>
          <ul className="mt-1 list-disc pl-5">{qb.failed.map((f) => <li key={f.id}>{f.label} – {f.err}</li>)}</ul>
          <button type="button" className="mt-1 text-xs underline" onClick={qb.dismiss}>{tx("Verstanden")}</button>
        </div>
      )}
      <div className="grid grid-cols-4 gap-1.5 sm:flex sm:flex-wrap" role="group" aria-label={tx("Art")}>
        {MODES.map(([k, l]) => <button key={k} type="button" aria-pressed={mode === k} onClick={() => setModeClean(k)} className={`min-h-[44px] rounded-full border px-1 text-sm font-semibold sm:px-4 ${mode === k ? "border-teal-600 bg-teal-600 text-white" : "border-slate-300 bg-white text-slate-700"}`}>{tx(l)}</button>)}
      </div>

      <div className="rounded-xl border-2 border-teal-500 bg-white p-3">
        <div className="flex items-center gap-2">
          <ScanLine size={22} className="shrink-0 text-teal-600" aria-hidden="true" />
          <input ref={field} data-scan-input inputMode={touch && !typing ? "none" : "text"} className="min-w-0 flex-1 border-0 bg-transparent py-2 text-lg focus:outline-none" placeholder={tx("Hier scannen (Handscanner) oder Code tippen + Enter")} value={val} onChange={(e) => setVal(e.target.value)} onKeyDown={onKey} autoComplete="off" autoCapitalize="off" spellCheck={false} aria-label={tx("Code")} />
          {touch && <button type="button" data-kbd className={`rounded-lg border px-2.5 py-2 text-lg ${typing ? "border-teal-500 bg-teal-50" : "border-slate-300 bg-white"}`} aria-pressed={typing} aria-label={tx("Tastatur")} onMouseDown={(e) => e.preventDefault()} onClick={() => { setTyping((t) => !t); setTimeout(() => { if (field.current) { field.current.blur(); field.current.focus(); } }, 30); }}>⌨</button>}
          <button type="button" className={btnPrimary} onClick={() => setCam(true)}><Camera size={18} />{tx("Kamera")}</button>
        </div>
        <p className="mt-1 text-[11px] text-slate-500">{mode === "out" ? (fast ? tx("Ort scannen (QR am Schrank/Kühlschrank), dann jeden entnommenen Artikel scannen – fertig.") : tx("Erst den Ort scannen (QR am Schrank/Kühlschrank), dann den Artikel. Gleichen Artikel nochmal scannen = +1.")) : mode === "in" ? tx("Alle gelieferten Artikel nacheinander scannen. Gleicher Code = +1. Danach „Einlagerliste“.") : mode === "move" ? tx("Von-Ort scannen, dann Artikel, dann den Ziel-Ort.") : tx("Ort oder Artikel scannen.")}</p>
      </div>
      {msg && <div role="status" className={`rounded-lg border px-3 py-2 text-sm font-medium ${tone[msg.kind]}`}>{msg.text}
        {msg.action && <button type="button" data-book-as-in className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-lg border border-emerald-400 bg-white px-3 py-2 text-sm font-semibold text-emerald-800 hover:bg-emerald-50" onClick={() => bookAsIn(msg.action)}><Plus size={15} />{tx("Stattdessen als Wareneingang buchen?")}</button>}</div>}
      {lastRaw && (
        <details className="text-xs text-slate-500" data-last-raw>
          <summary className="cursor-pointer select-none">{tx("Was wurde gelesen?")}</summary>
          <div className="mt-1 break-all rounded-lg bg-slate-50 px-2 py-1.5 font-mono text-[11px] text-slate-700">{showRaw(lastRaw.raw)}</div>
          <div className="mt-1">{[lastRaw.p.gtin && `GTIN ${lastRaw.p.gtin}`, lastRaw.p.pzn && `PZN ${lastRaw.p.pzn}`, lastRaw.p.lot && `Lot ${lastRaw.p.lot}`, lastRaw.p.expiry && `${tx("Verfall")} ${dmyIso(lastRaw.p.expiry)}`].filter(Boolean).join(" · ") || tx("Keine Lot- oder Verfallsangabe im Code.")}</div>
        </details>
      )}
      {newItem && canManage && <button type="button" className={btnLight} onClick={() => setNewItem({ ...newItem, open: true })}><Plus size={15} />{tx("Neuen Artikel mit Code {0} anlegen", newItem.code)}</button>}

      {mode === "out" && (
        <label className="flex items-center gap-2 text-sm text-slate-700"><input type="checkbox" checked={fast} onChange={(e) => { setFast(e.target.checked); try { window.localStorage.setItem("dg-inv-fast", e.target.checked ? "1" : "0"); } catch (x) { /* */ } focus(); }} />
          <span><b>{tx("Sofort buchen")}</b> – {tx("jeder Scan nimmt 1 heraus (Ort scannen, wenn der Artikel an mehreren Orten liegt)")}</span></label>
      )}
      {mode !== "in" && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="text-slate-600">{mode === "move" ? tx("Von:") : tx("Ort:")}</span>
          <div className="min-w-[220px] flex-1"><LocSelect tree={tree} value={loc} onChange={(v) => { setLoc(v); setCur(null); focus(); }} empty={tx("– alle Orte –")} /></div>
          {mode === "move" && <><span className="text-slate-600">{tx("Nach:")}</span><div className="min-w-[220px] flex-1"><LocSelect tree={tree} value={toLoc} onChange={(v) => { setToLoc(v); focus(); }} empty={tx("– Ziel scannen –")} /></div></>}
        </div>
      )}

      {/* Ausgang / Umlagern */}
      {cur && (mode === "out" || mode === "move") && (
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="flex items-start justify-between gap-2"><div><div className="text-lg font-semibold text-slate-800">{cur.item.name}{cur.item.cold && <Snowflake size={15} className="ml-1 inline-block align-[-2px] text-sky-600" aria-label="2–8 °C" />}<UnitChips ctx={ctx} itemId={cur.item.id} /></div><div className="font-mono text-xs text-slate-400">{cur.item.code}</div></div>
            <button type="button" className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100" onClick={() => { setCur(null); focus(); }} aria-label={tx("Schließen")}><X size={18} /></button></div>
          <div className="mt-2 space-y-1">
            {curRows.map((s) => (
              <label key={s.id} className={`flex cursor-pointer flex-wrap items-center gap-2 rounded-lg border px-3 py-2 text-sm ${cur.stockId === s.id ? "border-teal-500 bg-teal-50" : "border-slate-200"}`}>
                <input type="radio" name="scanrow" checked={cur.stockId === s.id} onChange={() => setCur({ ...cur, stockId: s.id })} />
                <span className="min-w-0 flex-1">{tree.path(s.location_id)}</span>
                {s.lot && <span className={`${chip} border-slate-300`}>Lot {s.lot}</span>}
                {s.expiry && <span className={`${chip} ${daysTo(s.expiry) < 0 ? "border-rose-300 text-rose-700" : "border-slate-300"}`}>{dmyIso(s.expiry)}</span>}
                {fefo && fefo.id === s.id && mode === "out" && <span className={`${chip} border-teal-500 bg-teal-600 text-white`}>{tx("zuerst nehmen (FEFO)")}</span>}
                <b>{fmtQty(cur.item, s.qty)}</b>
              </label>
            ))}
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {stepper(cur.qty, (v) => setCur({ ...cur, qty: v }))}
            {unitSel(cur.item, cur.unit, (v) => setCur({ ...cur, unit: v })) || <span className="text-sm text-slate-600">{unitName(cur.item)}</span>}
            {mode === "move" && <span className="text-sm text-slate-600">→ {toLoc ? tree.path(toLoc) : tx("Ziel-Ort scannen")}</span>}
            <button type="button" className={`${btnPrimary} ml-auto min-h-[44px] px-5 text-base`} onClick={bookCur} disabled={busy || (mode === "move" && !toLoc)}>{mode === "move" ? tx("Umlagern") : tx("− Ausgang buchen")}</button>
          </div>
        </div>
      )}

      {mode === "out" && log.length > 0 && (
        <div className="rounded-xl border border-slate-200 bg-white p-3" data-out-log>
          <div className="mb-1 text-sm font-semibold text-slate-800">{tx("Entnommen (diese Sitzung)")}</div>
          <ul className="space-y-1 text-sm">
            {log.map((e) => (
              <li key={e.id} className={`flex flex-wrap items-center gap-2 rounded-lg px-2 py-1 ${e.undone ? "text-slate-400 line-through" : ""}`}>
                <span className="w-11 shrink-0 text-xs text-slate-500">{String(e.at.getHours()).padStart(2, "0")}:{String(e.at.getMinutes()).padStart(2, "0")}</span>
                <b className="text-rose-700">−{fmtQty(e.item, e.qty)}</b>
                <span className="min-w-0 flex-1">{e.item.name}<UnitChips ctx={ctx} itemId={e.item.id} /><span className="block text-xs text-slate-500">{tx("aus")} {tree.path(e.loc)}{e.lot ? ` · Lot ${e.lot}` : ""}{e.expiry ? ` · ${dmyIso(e.expiry)}` : ""} · {tx("Rest: {0}", fmtQty(e.item, e.rest))}</span></span>
                {!e.undone && <button type="button" className="text-xs text-slate-500 underline" onClick={() => undo(e)} disabled={busy}>{tx("Rückgängig")}</button>}
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Info */}
      {mode === "info" && (loc || cur) && (
        <div className="rounded-xl border border-slate-200 bg-white p-4 text-sm">
          {cur ? (<>
            <div className="mb-2 text-lg font-semibold text-slate-800">{cur.item.name}<UnitChips ctx={ctx} itemId={cur.item.id} /></div>
            {stockOf(cur.item.id, null).map((s) => <div key={s.id} className="flex flex-wrap gap-2 border-b border-slate-100 py-1.5 last:border-0"><span className="min-w-0 flex-1">{tree.path(s.location_id)}</span>{s.lot && <span className={`${chip} border-slate-300`}>Lot {s.lot}</span>}{s.expiry && <span className={`${chip} border-slate-300`}>{dmyIso(s.expiry)}</span>}<b>{fmtQty(cur.item, s.qty)}</b></div>)}
            {!stockOf(cur.item.id, null).length && <p className="text-slate-500">{tx("Kein Bestand.")}</p>}
            {mainPlaces(cur.item).length > 0 && <p className="mt-2 text-xs text-slate-500">{tx("Hauptlagerplätze:")} {mainPlaces(cur.item).map((m) => tree.path(m.location_id)).join(" · ")}</p>}
          </>) : (<>
            <div className="mb-2 text-lg font-semibold text-slate-800">{tree.path(loc)}</div>
            {d.stock.filter((s) => s.location_id === loc).map((s) => { const it = d.items.find((i) => i.id === s.item_id); return <div key={s.id} className="flex flex-wrap gap-2 border-b border-slate-100 py-1.5 last:border-0"><span className="min-w-0 flex-1 font-medium">{it ? it.name : "?"}</span>{s.lot && <span className={`${chip} border-slate-300`}>Lot {s.lot}</span>}{s.expiry && <span className={`${chip} border-slate-300`}>{dmyIso(s.expiry)}</span>}<b>{fmtQty(it, s.qty)}</b></div>; })}
            {!d.stock.some((s) => s.location_id === loc) && <p className="text-slate-500">{tx("Hier liegt nichts.")}</p>}
          </>)}
        </div>
      )}

      {/* Eingang */}
      {mode === "in" && !plan && (
        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block"><span className={lbl}>{tx("Lieferant")}</span><input className={inp} value={hdr.supplier} onChange={(e) => setHdr({ ...hdr, supplier: e.target.value })} maxLength={120} /></label>
            <label className="block"><span className={lbl}>{tx("Lieferschein-Nr.")}</span><input className={inp} value={hdr.delivery} onChange={(e) => setHdr({ ...hdr, delivery: e.target.value })} maxLength={80} /></label>
          </div>
          {lines.map((l) => (
            <div key={l.key} className="rounded-xl border border-slate-200 bg-white p-3 text-sm">
              <div className="flex items-start justify-between gap-2"><b className="text-slate-800">{l.item.name}<UnitChips ctx={ctx} itemId={l.item.id} /></b>
                <button type="button" className="rounded p-1 text-slate-400 hover:bg-slate-100" onClick={() => setLines(lines.filter((x) => x !== l))} aria-label={tx("Entfernen")}><X size={16} /></button></div>
              <div className="mt-2 flex flex-wrap items-end gap-2">
                {stepper(l.qty, (v) => setLines(lines.map((x) => (x === l ? { ...x, qty: v } : x))))}
                {unitSel(l.item, l.unit, (v) => setLines(lines.map((x) => (x === l ? { ...x, unit: v } : x)))) || <span className="pb-3 text-slate-600">{unitName(l.item)}</span>}
                {l.item.track_lot && <label className="block"><span className={lbl}>Lot *</span><input className={`${inpBase} w-32`} value={l.lot} onChange={(e) => { const lot = e.target.value.toUpperCase(); setLines(lines.map((x) => (x === l ? { ...x, lot, expiry: x.expiry || lotExpiry(l.item.id, lot) } : x))); }} /></label>}
                {l.item.track_expiry && <label className="block"><span className={lbl}>{tx("Verwendbar bis")} *</span><input type="date" className={inpBase} value={l.expiry} onChange={(e) => setLines(lines.map((x) => (x === l ? { ...x, expiry: e.target.value } : x)))} /></label>}
                {ctx.docsAi && ((l.item.track_lot && !l.lot) || (l.item.track_expiry && !l.expiry)) && (
                  <LabelRead ctx={ctx} onResult={(r) => setLines((ls) => ls.map((x) => { if (x.key !== l.key) return x; const lot = x.lot || (r.lot ? String(r.lot).toUpperCase() : ""); return { ...x, lot, expiry: x.expiry || r.expiry || lotExpiry(l.item.id, lot) || "" }; }))} />)}
              </div>
              {l.item.unit_mode === "both" && <p className="mt-1 text-xs text-slate-500">= {fmtQty(l.item, r2(l.qty * factor(l.item, l.unit)))}</p>}
            </div>
          ))}
          {!lines.length && <p className="text-sm text-slate-500">{tx("Noch nichts gescannt.")}</p>}
          {lines.length > 0 && <div className="flex justify-end"><button type="button" className={`${btnPrimary} min-h-[44px] px-5 text-base`} onClick={makePlan}>{lines.length === 1 ? tx("Einlagerliste (1 Position)") : tx("Einlagerliste ({0} Positionen)", lines.length)}</button></div>}
        </div>
      )}
      {mode === "in" && plan && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <b className="text-slate-800">{tx("Einlagerliste")}</b>
            <span className="text-sm text-slate-500">{tx("{0} von {1} Orten erledigt", plan.filter((g) => g.done).length, plan.length)}</span>
            <button type="button" className={`${btnLight} ml-auto`} onClick={printPlan}><Printer size={15} />{tx("Drucken")}</button>
            <button type="button" className={btnLight} onClick={csvPlan}>{tx("Excel (CSV)")}</button>
            <button type="button" className={btnLight} onClick={() => setPlan(null)}>{tx("Zurück zur Liste")}</button>
          </div>
          <p className="text-xs text-slate-500">{tx("Reihenfolge = Laufweg: jeder Ort nur einmal. Am Ort den QR-Code scannen oder „Hier eingelagert“ drücken – dann wird gebucht.")}</p>
          {plan.map((g, i) => (
            <React.Fragment key={(g.loc || "none") + i}>
            <div className={`rounded-xl border p-3 ${g.done ? "border-emerald-200 bg-emerald-50" : "border-slate-200 bg-white"}`}>
              <div className="flex flex-wrap items-center gap-2">
                <span className="flex h-7 w-7 items-center justify-center rounded-full bg-slate-800 text-sm font-bold text-white">{i + 1}</span>
                {g.loc ? <b className="text-slate-800">{tree.path(g.loc)}</b> : <span className="min-w-[220px] flex-1"><LocSelect tree={tree} value={null} onChange={(v) => setPlan(plan.map((x) => (x === g ? { ...x, loc: v } : x)))} empty={tx("– ohne Hauptlagerplatz: Ort wählen –")} /></span>}
                {g.loc && tree.cold(g.loc) && <Snowflake size={15} className="text-sky-600" aria-label="❄" />}
                {g.done ? <span className="ml-auto inline-flex items-center gap-1 text-sm font-semibold text-emerald-700"><Check size={16} />{tx("eingelagert")}</span>
                  : <button type="button" className={`${btnPrimary} ml-auto`} onClick={() => bookGroup(g)} disabled={busy || !g.loc}><Check size={15} />{tx("Hier eingelagert")}</button>}
              </div>
              <ul className="mt-2 space-y-1 text-sm">
                {g.entries.map((e, j) => { const st = g.loc ? lotState(e, g.loc) : null; return (
                  <li key={j} className="flex flex-wrap items-center gap-2"><span className="min-w-0 flex-1">{e.item.name}<UnitChips ctx={ctx} itemId={e.item.id} />{e.item.cold && g.loc && !tree.cold(g.loc) ? <span className="ml-1 text-xs text-sky-700">❄ {tx("braucht 2–8 °C!")}</span> : null}</span>
                    {e.lot && <span className={`${chip} border-slate-300`}>Lot {e.lot}</span>}{e.expiry && <span className={`${chip} border-slate-300`}>{dmyIso(e.expiry)}</span>}
                    {st && <span className={`${chip} ${st[0] === "new" ? "border-emerald-300 text-emerald-800" : st[0] === "same" ? "border-sky-300 text-sky-800" : "border-amber-300 bg-amber-50 text-amber-800"}`}>{st[0] === "new" ? "🟢" : st[0] === "same" ? "🔵" : "🟠"} {st[1]}</span>}
                    <b>{fmtQty(e.item, e.base)}</b></li>); })}
              </ul>
            </div>
            </React.Fragment>
          ))}
        </div>
      )}

      {cam && <CameraScan onClose={() => { setCam(false); focus(); }} onCode={(c) => { setCam(false); handle(c); focus(); }} />}
      {newItem && newItem.open && <ItemDialog ctx={ctx} item={null} preset={{ code: newItem.code }} onClose={() => { setNewItem(null); focus(); }} onSaved={() => say("ok", tx("Artikel angelegt ✓ – jetzt nochmal scannen."))} />}
    </div>
  );
}
