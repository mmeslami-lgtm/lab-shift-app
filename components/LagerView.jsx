"use client";
// Lager / Inventory – Stufe 1 (28.11.2026). Für alle Branchen: Krankenhaus, Praxis, Labor, Reinigung …
// Orte als Baum (Gebäude › Raum › Schrank/Kühlschrank) mit QR-Etikett, Artikel mit Zählweise (Packung / Inhalt / beides),
// Lot, Verfall, FEFO, 2–8 °C, Hauptlagerplatz mit Mindest-/Zielmenge. Buchen: Eingang, Ausgang, Umlagern, Korrektur.
// Mengen werden immer in der kleinsten Einheit gespeichert (bei „nur Packung“ = Packung).
// DB: docs/sql/67-lager-grundlagen.sql. Scannen und Einlagerliste folgen in Stufe 2.

import React, { useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { OrgContext } from "../lib/orgContext";
import PlannerShell from "./PlannerShell";
import { tx, dmy, txTo } from "../lib/i18n";
import { useLang } from "../lib/useLang";
import { qrSvg } from "../lib/qr";
import { parseScan } from "../lib/gs1";
import CameraScan from "./CameraScan";
import { loadLetterhead, footerParts } from "../lib/letterhead";
import { Package, Boxes, MapPin, ArrowLeftRight, History, Settings, LogOut, Plus, X, Printer, Snowflake, Search, AlertTriangle, ScanLine, Camera, BarChart3, PencilLine, Trash2, CalendarClock, ShoppingCart, Truck, FileText, MoreHorizontal } from "lucide-react";
import LagerScan, { LabelRead } from "./LagerScan";
import { addPrintBar } from "../lib/printBar";

const ROLE_LABEL = { owner: "Inhaber", supervisor: "Leitung", office: "Büro", planner: "Schichtplaner", employee: "Mitarbeitende" };
const LOC_KINDS = [["site", "Standort"], ["building", "Gebäude"], ["floor", "Etage"], ["room", "Raum"], ["cabinet", "Schrank"], ["shelf", "Regal / Fach"], ["fridge", "Kühlschrank"], ["freezer", "Tiefkühler"], ["other", "Sonstiges"]];
const COLD = ["fridge", "freezer"];
const UNIT_MODES = [["package", "Nur Packung", "z. B. Handschuhe: Ein- und Ausgang in Kartons"], ["content", "Nur Inhalt", "Ein- und Ausgang einzeln (Stück, Flasche …)"], ["both", "Beides", "z. B. Kontrollen: Eingang als Box, Ausgang als Vial"]];
const KINDS = [["in", "Eingang"], ["out", "Ausgang"], ["move", "Umlagern"], ["adjust", "Korrektur"]];

const inpBase = "border border-slate-300 rounded-lg px-2.5 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500 bg-white";
const inp = `w-full ${inpBase}`;
const btn = "inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition-colors disabled:opacity-50";
const btnPrimary = `${btn} bg-teal-600 hover:bg-teal-700 text-white`;
const btnLight = `${btn} border border-slate-300 bg-white hover:bg-slate-50 text-slate-700`;
const lbl = "block text-xs font-medium text-slate-600 mb-1";
const card = "rounded-xl border border-slate-200 bg-white p-4";
const chip = "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs";

const MOBILE_CSS = `
.lv-only-phone { display: none; }
  @media print { .dg-nav, .lv-tabbar, .lv-only-phone, [data-stat-tools] { display: none !important; } }
@media (max-width: 639px) {
  .lv-only-phone { display: flex; }
  .lv-root { padding: 8px 10px calc(84px + env(safe-area-inset-bottom)) !important; }
  .lv-root .dg-side { display: none; }
  .lv-root .dg-shell { padding: 4px 0 0; gap: 0; }
  .lv-root .dg-pagehead h1 { font-size: 22px; }
  .lv-root input, .lv-root select, .lv-root textarea { font-size: 16px !important; min-height: 42px; }
  .lv-root input[type="checkbox"], .lv-root input[type="radio"] { min-height: 0; width: 20px; height: 20px; }
  .lv-tabbar { position: fixed; left: 0; right: 0; bottom: 0; z-index: 45; display: flex; background: #fff; border-top: 1px solid #DFE4EC; padding-bottom: env(safe-area-inset-bottom); }
  .lv-tabbar button { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 2px; min-height: 60px; font-size: 11px; color: #5B6577; }
  .lv-tabbar button[aria-current="page"] { color: #243B6B; font-weight: 600; }
}`;

// ---------- Hilfen ----------
const num = (v) => { const n = Number(String(v == null ? "" : v).replace(",", ".")); return Number.isFinite(n) ? n : NaN; };
const r2 = (n) => Math.round(n * 1000) / 1000;
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const daysTo = (iso) => Math.round((new Date(iso + "T12:00:00") - new Date(today() + "T12:00:00")) / 86400000);
const dmyIso = (iso) => (iso ? dmy(new Date(iso + "T12:00:00")) : "");
export function errText(e) {
  const m = (e && (e.message || e.details)) || String(e || "");
  if (/inv_not_enough/.test(m)) return tx("Nicht genug Bestand an diesem Ort (vorhanden: {0}).", (e && e.details) || "0");
  if (/inv_lot_required/.test(m)) return tx("Für diesen Artikel bitte die Lot-Nummer eintragen.");
  if (/inv_expiry_required/.test(m)) return tx("Für diesen Artikel bitte das Verfallsdatum eintragen.");
  if (/inv_same_place/.test(m)) return tx("Von- und Nach-Ort sind gleich.");
  if (/inv_qty/.test(m)) return tx("Bitte eine gültige Menge eintragen.");
  if (/inv_reason_required/.test(m)) return tx("Bitte einen Grund eintragen.");
  if (/inv_already_voided/.test(m)) return tx("Diese Buchung ist schon storniert.");
  if (/inv_confirm_name/.test(m)) return tx("Der eingetippte Name passt nicht zum Artikel.");
  if (/inv_code_taken|duplicate key.*code|inv_codes_pkey/.test(m)) return tx("Dieser Code ist schon vergeben.");
  if (/inv_parent_loop/.test(m)) return tx("Ein Ort kann nicht in sich selbst liegen.");
  if (/foreign key|violates.*restrict|still referenced/.test(m)) return tx("Geht nicht: Hier liegt noch Bestand oder es gibt Unter-Orte.");
  if (/row-level security|permission denied|Keine Berechtigung/.test(m)) return tx("Dafür fehlt die Berechtigung.");
  if (/Testphase abgelaufen/.test(m)) return m;
  if (/relation .*inv_|function .*inv_|schema cache/.test(m)) return tx("Bitte zuerst Datenbank-Skript 67 ausführen.");
  return m;
}
// Menge anzeigen je nach Zählweise
export function fmtQty(it, q) {
  if (!it) return String(q);
  const n = r2(Number(q) || 0);
  if (it.unit_mode === "package") return `${n} ${tx(it.pack_name)}`;
  if (it.unit_mode === "content") return `${n} ${tx(it.content_name)}`;
  const s = Math.max(1, it.pack_size || 1); const p = Math.floor(n / s); const rest = r2(n - p * s);
  if (!p) return `${rest} ${tx(it.content_name)}`;
  return rest ? `${p} ${tx(it.pack_name)} + ${rest} ${tx(it.content_name)} (= ${n} ${tx(it.content_name)})` : `${p} ${tx(it.pack_name)} (= ${n} ${tx(it.content_name)})`;
}
// Ort-Baum: Pfad und Sortierschlüssel (Weg-Reihenfolge: Eltern zuerst, dann „Reihenfolge“, dann Name mit Zahlen)
export function useTree(locs) {
  return useMemo(() => {
    const by = new Map(locs.map((l) => [l.id, l]));
    const chain = (id) => { const out = []; let x = by.get(id), n = 0; while (x && n < 25) { out.unshift(x); x = by.get(x.parent_id); n++; } return out; };
    const path = (id) => chain(id).map((x) => x.name).join(" › ");
    const coll = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
    const kids = (pid) => locs.filter((l) => (l.parent_id || null) === (pid || null)).sort((a, b) => (a.sort - b.sort) || coll.compare(a.name, b.name));
    const order = []; const walk = (pid, depth) => { for (const l of kids(pid)) { order.push({ ...l, depth }); walk(l.id, depth + 1); } };
    walk(null, 0);
    const rank = new Map(order.map((l, i) => [l.id, i]));
    const cold = (id) => chain(id).some((x) => COLD.includes(x.kind));
    return { by, path, order, rank, kids, cold, chain };
  }, [locs]);
}

// Daten laden (auch für die Scan-Seite)
export function useInvData(org) {
  const sb = org.supabase;
  const [d, setD] = useState({ locs: [], items: [], codes: [], places: [], stock: [], settings: null, orders: [], units: [], itemUnits: [], suppliers: [], itemSups: [], pos: [] });
  const [loaded, setLoaded] = useState(false);
  const [loadErr, setLoadErr] = useState(null);
  const load = useCallback(async () => {
    const o = org.orgId;
    const [l, i, c, p, s, st, oo, un, iu, su, is, po] = await Promise.all([
      sb.from("inv_locations").select("*").eq("org_id", o),
      sb.from("inv_items").select("*").eq("org_id", o).order("name"),
      sb.from("inv_codes").select("*").eq("org_id", o),
      sb.from("inv_item_places").select("*").eq("org_id", o),
      sb.from("inv_stock").select("*").eq("org_id", o),
      sb.from("inv_settings").select("*").eq("org_id", o).maybeSingle(),
      sb.from("inv_orders").select("*").eq("org_id", o).is("closed_at", null), // Skript 69; fehlt die Tabelle: keine Bestellungen
      sb.from("inv_units").select("*").eq("org_id", o).order("sort"), // Skript 70: Untereinheiten
      sb.from("inv_item_units").select("*").eq("org_id", o),
      sb.from("inv_suppliers").select("*").eq("org_id", o).order("name"), // Skript 87: Lieferanten (auch archivierte – für den Verlauf)
      sb.from("inv_item_suppliers").select("*").eq("org_id", o),
      sb.from("inv_pos").select("*").eq("org_id", o).order("created_at", { ascending: false }).limit(1500), // Skript 91: Bestellungen (Kopf)
    ]);
    const err = [l, i, c, p, s, st].find((x) => x.error);
    const cacheKey = `dg-inv-cache:${o}`; // Offline (29.11.2026): letzter Stand auf dem Gerät
    if (err) {
      if (/failed to fetch|networkerror|load failed|network request failed|fetch failed/i.test(String(err.error && (err.error.message || err.error.details) || "")) || navigator.onLine === false) {
        try { const c0 = JSON.parse(window.localStorage.getItem(cacheKey) || "null"); if (c0) { setD(c0); setLoadErr(null); setLoaded(true); return; } } catch (e) { /* kein Stand */ }
      }
      setLoadErr(errText(err.error)); setLoaded(true); return;
    }
    const next = { locs: l.data || [], items: i.data || [], codes: c.data || [], places: p.data || [], stock: s.data || [], settings: st.data || null, orders: (oo.error ? [] : oo.data) || [],
      units: (un.error ? [] : un.data) || [], itemUnits: (iu.error ? [] : iu.data) || [], suppliers: (su.error ? [] : su.data) || [], itemSups: (is.error ? [] : is.data) || [], pos: (po.error ? [] : po.data) || [] };
    setD(next);
    try { window.localStorage.setItem(cacheKey, JSON.stringify(next)); } catch (e) { /* zu groß – dann eben ohne */ }
    setLoadErr(null); setLoaded(true);
  }, [sb, org.orgId]);
  useEffect(() => { load(); }, [load]);
  return { d, load, loaded, loadErr };
}
// gemeinsamer Kontext für alle Ansichten
export function makeCtx(org, d, tree, load) {
  // Hauptlager der Untereinheit (Skript 71): erste aktive Untereinheit des Artikels (Reihenfolge wie in den Einstellungen), die eins hat
  const unitMain = (itemId, unitIds) => {
    const ids = unitIds || (d.itemUnits || []).filter((x) => x.item_id === itemId).map((x) => x.unit_id);
    const u = (d.units || []).filter((x) => x.active && x.main_location_id && ids.includes(x.id)).sort((a, b) => a.sort - b.sort)[0];
    return u ? { id: u.main_location_id, unit: u } : null;
  };
  const mainId = (it) => (it && it.main_location_id) || (it && unitMain(it.id) && unitMain(it.id).id) || (d.settings && d.settings.main_location_id) || null;
  // alle Hauptlagerplätze eines Artikels: der erste + weitere (is_main), mit Mindest-/Zielmenge
  const mainPlaces = (it) => {
    if (!it) return [];
    const first = mainId(it);
    const out = first ? [{ location_id: first, min_qty: Number(it.min_qty) || 0, target_qty: Number(it.target_qty) || 0, first: true }] : [];
    for (const p of d.places.filter((x) => x.item_id === it.id && x.is_main && x.location_id !== first)) out.push({ location_id: p.location_id, min_qty: Number(p.min_qty) || 0, target_qty: Number(p.target_qty) || 0 });
    return out;
  };
  const prods = Array.isArray(org.products) ? org.products : [];
  return { org, sb: org.supabase, d, tree, load, canManage: ["owner", "supervisor", "office"].includes(org.role),
    pur: prods.includes("inv_purchasing"), docsAi: prods.includes("inv_docs_ai") /* Zusatzprodukte (SQL 92) */, isLead: ["owner", "supervisor"].includes(org.role), mainId, mainPlaces, unitMain, warnDays: (d.settings && d.settings.expiry_warn_days) || 30,
    units: (d.units || []).filter((u) => u.active), unitById: (id) => (d.units || []).find((u) => u.id === id) || null,
    unitsOf: (itemId) => (d.itemUnits || []).filter((x) => x.item_id === itemId).map((x) => (d.units || []).find((u) => u.id === x.unit_id)).filter(Boolean).sort((a, b) => a.sort - b.sort),
    inUnit: (itemId, unitId) => !unitId || (unitId === "none" ? !(d.itemUnits || []).some((x) => x.item_id === itemId) : (d.itemUnits || []).some((x) => x.item_id === itemId && x.unit_id === unitId)),
    orderOf: (itemId) => (d.orders || []).find((o) => o.item_id === itemId) || null,
    supById: (id) => (d.suppliers || []).find((x) => x.id === id) || null,
    activeSups: () => (d.suppliers || []).filter((x) => !x.archived_at),
    supsOf: (itemId) => (d.itemSups || []).filter((x) => x.item_id === itemId).sort((a, b) => (b.preferred ? 1 : 0) - (a.preferred ? 1 : 0)),
    prefSup: (itemId) => { const l = (d.itemSups || []).filter((x) => x.item_id === itemId); const p = l.find((x) => x.preferred) || l[0]; return p ? (d.suppliers || []).find((x) => x.id === p.supplier_id && !x.archived_at) || null : null; }, overdueDays: (d.settings && d.settings.order_overdue_days) || 7 };
}

export function Modal({ title, onClose, children, wide }) {
  useEffect(() => { const k = (e) => { if (e.key === "Escape") onClose(); }; window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k); }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-900/40 p-0 sm:p-6" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div role="dialog" aria-modal="true" aria-label={title} className={`w-full ${wide ? "max-w-3xl" : "max-w-xl"} min-h-full bg-white shadow-xl sm:min-h-0 sm:rounded-2xl`}>
        <div className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-slate-100 bg-white px-5 py-3 sm:rounded-t-2xl">
          <h2 className="text-lg font-semibold text-slate-800">{title}</h2>
          <button type="button" onClick={onClose} aria-label={tx("Schließen")} className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"><X size={18} /></button>
        </div>
        <div className="px-5 py-4">{children}</div>
      </div>
    </div>
  );
}
function Msg({ msg }) {
  if (!msg) return null;
  const cls = msg.kind === "ok" ? "bg-emerald-50 text-emerald-800" : msg.kind === "warn" ? "bg-amber-50 text-amber-800" : "bg-rose-50 text-rose-800";
  return <div role="status" className={`mt-3 rounded-lg px-3 py-2 text-sm ${cls}`}>{msg.text}</div>;
}
// Untereinheiten (Skript 70): Farben als feste Klassen (Tailwind braucht die vollen Namen)
const UNIT_COLORS = {
  slate: "border-slate-300 bg-slate-100 text-slate-700", teal: "border-teal-300 bg-teal-50 text-teal-800", sky: "border-sky-300 bg-sky-50 text-sky-800",
  violet: "border-violet-300 bg-violet-50 text-violet-800", rose: "border-rose-300 bg-rose-50 text-rose-800", amber: "border-amber-300 bg-amber-50 text-amber-800",
  emerald: "border-emerald-300 bg-emerald-50 text-emerald-800", orange: "border-orange-300 bg-orange-50 text-orange-800",
};
const UNIT_DOT = { slate: "bg-slate-500", teal: "bg-teal-500", sky: "bg-sky-500", violet: "bg-violet-500", rose: "bg-rose-500", amber: "bg-amber-500", emerald: "bg-emerald-500", orange: "bg-orange-500" };
export function UnitChips({ ctx, itemId }) {
  const us = ctx.unitsOf ? ctx.unitsOf(itemId) : [];
  if (!us.length) return null;
  return <span className="ml-1.5 inline-flex flex-wrap gap-1 align-middle">{us.map((u) => <UnitChip key={u.id} u={u} />)}</span>;
}
export function UnitChip({ u }) { return <span className={`${chip} ${UNIT_COLORS[u.color] || UNIT_COLORS.slate}`} data-unit-chip>{u.name}</span>; }
function UnitFilter({ ctx, value, onChange }) {
  if (!ctx.units.length) return null;
  return (
    <label className="flex items-center gap-1.5 text-sm text-slate-700"><span>{tx("Untereinheit")}:</span>
      <select className={`${inpBase} py-1`} value={value} onChange={(e) => onChange(e.target.value)} data-unit-filter>
        <option value="">{tx("– alle –")}</option>
        {ctx.units.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
        <option value="none">{tx("– ohne Untereinheit –")}</option>
      </select></label>
  );
}
export function LocSelect({ tree, value, onChange, empty, filter }) {
  return (
    <select className={inp} value={value || ""} onChange={(e) => onChange(e.target.value || null)}>
      <option value="">{empty || tx("– bitte wählen –")}</option>
      {tree.order.filter((l) => (l.active || l.id === value) && (!filter || filter(l))).map((l) => (
        <option key={l.id} value={l.id}>{"  ".repeat(l.depth)}{l.name}{COLD.includes(l.kind) ? " ❄" : ""}</option>
      ))}
    </select>
  );
}

// ---------- Etiketten drucken (QR + Text) ----------
// 29.11.2026: vor dem Drucken ein Fenster: Format (A4-Papier, Etikettenbögen, Etikettendrucker), Anzahl je Etikett,
// auf Bögen „erste n überspringen“ (angebrochener Bogen). Wahl wird im Browser gemerkt.
const LABEL_FORMATS = [
  { k: "a4", l: "A4-Papier – 2 Spalten (zum Ausschneiden)", page: "A4", margin: "10mm", cols: 2, w: null, h: 34, gap: 4, qr: 28, sheet: false },
  { k: "s24", l: "A4-Etikettenbogen – 24 Stück (70 × 37 mm)", page: "A4", margin: "0.5mm 0 0 0", cols: 3, w: 70, h: 37, gap: 0, qr: 27, sheet: true },
  { k: "s40", l: "A4-Etikettenbogen – 40 Stück (48,5 × 25,4 mm)", page: "A4", margin: "21.5mm 8mm 0 8mm", cols: 4, w: 48.5, h: 25.4, gap: 0, qr: 19, sheet: true, small: true },
  { k: "p57", l: "Etikettendrucker – 57 × 32 mm", page: "57mm 32mm", margin: "0", cols: 1, w: 57, h: 32, gap: 0, qr: 25, roll: true },
  { k: "p62", l: "Etikettendrucker – 62 × 29 mm (z. B. Brother)", page: "62mm 29mm", margin: "0", cols: 1, w: 62, h: 29, gap: 0, qr: 23, roll: true },
];
function printLabels(org, entries) {
  if (!entries || !entries.length) return;
  window.dispatchEvent(new CustomEvent("dg-labels", { detail: { org, entries } }));
}
async function doPrintLabels(org, entries, fmt, copies, skip) {
  const F = LABEL_FORMATS.find((x) => x.k === fmt) || LABEL_FORMATS[0];
  const w = window.open("", "_blank");
  if (!w) { window.alert(tx("Das Druckfenster wurde blockiert. Bitte Pop-ups für diese Seite erlauben.")); return; }
  const lh = await loadLetterhead(org.supabase, org.orgId);
  const esc = (v) => String(v == null ? "" : v).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const one = (e) => `<div class="lab"><div class="qr">${qrSvg(e.code, 110)}</div><div class="tx"><div class="nm">${esc(e.title)}</div>${e.sub && !F.small ? `<div class="sb">${esc(e.sub)}</div>` : ""}<div class="cd">${esc(e.code)}</div>${lh && lh.name && !F.small && !F.roll ? `<div class="fm">${esc(lh.name)}</div>` : ""}</div></div>`;
  const n = Math.max(1, Math.min(500, Math.round(copies) || 1));
  const cells = (F.sheet ? Array.from({ length: Math.max(0, Math.round(skip) || 0) }, () => '<div class="lab empty"></div>').join("") : "") + entries.map((e) => Array.from({ length: n }, () => one(e)).join("")).join("");
  const col = F.w ? `${F.w}mm` : "1fr";
  w.document.open();
  w.document.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(tx("Etiketten"))}</title><style>
    @page{size:${F.page};margin:${F.margin}}*{box-sizing:border-box}body{margin:0;font:10pt Arial,sans-serif;color:#0f172a}
    .grid{display:grid;grid-template-columns:repeat(${F.cols},${col});gap:${F.gap}mm}
    .lab{display:flex;gap:${F.small ? 1.5 : 3}mm;align-items:center;${F.sheet || F.roll ? "" : "border:1px dashed #94a3b8;border-radius:3mm;"}padding:${F.small ? "1.5mm" : "2.5mm"};break-inside:avoid;page-break-inside:avoid;height:${F.h}mm;overflow:hidden;${F.roll ? "page-break-after:always;break-after:page;" : ""}}
    .lab.empty{visibility:hidden}
    .qr svg{width:${F.qr}mm;height:${F.qr}mm;display:block}.tx{min-width:0;overflow:hidden}
    .nm{font-weight:700;font-size:${F.small ? 7.5 : 10.5}pt;line-height:1.15;max-height:${F.small ? 3 : 2.4}em;overflow:hidden}
    .sb{color:#475569;font-size:7.5pt;margin-top:.8mm;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    .cd{font:700 ${F.small ? 7 : 9.5}pt monospace;margin-top:1mm;letter-spacing:.03em}.fm{color:#94a3b8;font-size:6.5pt;margin-top:.8mm}
    </style></head><body><div class="grid">${cells}</div><script>window.onload=function(){setTimeout(function(){window.print()},250)}</script></body></html>`);
  w.document.close(); addPrintBar(w);
}
function LabelHost() {
  const [job, setJob] = useState(null);
  const saved = (() => { try { return JSON.parse(window.localStorage.getItem("dg-inv-labels") || "{}"); } catch (e) { return {}; } })();
  const [fmt, setFmt] = useState(saved.fmt || "a4");
  const [copies, setCopies] = useState("1");
  const [skip, setSkip] = useState("0");
  useEffect(() => {
    const on = (e) => { setJob(e.detail); setCopies("1"); setSkip("0"); };
    window.addEventListener("dg-labels", on);
    return () => window.removeEventListener("dg-labels", on);
  }, []);
  if (!job) return null;
  const F = LABEL_FORMATS.find((x) => x.k === fmt) || LABEL_FORMATS[0];
  const n = Math.max(1, Math.min(500, Math.round(num(copies)) || 1));
  const total = job.entries.length * n;
  function go() {
    try { window.localStorage.setItem("dg-inv-labels", JSON.stringify({ fmt })); } catch (e) { /* ignore */ }
    doPrintLabels(job.org, job.entries, fmt, n, F.sheet ? num(skip) : 0);
    setJob(null);
  }
  return (
    <Modal title={tx("Etiketten drucken")} onClose={() => setJob(null)}>
      <div className="space-y-3" data-label-dialog>
        <p className="text-sm text-slate-600">{job.entries.length === 1 ? tx("Etikett für: {0}", job.entries[0].title) : tx("{0} verschiedene Etiketten", job.entries.length)}</p>
        <label className="block"><span className={lbl}>{tx("Format")}</span>
          <select className={inp} value={fmt} onChange={(e) => setFmt(e.target.value)} data-label-format>
            {LABEL_FORMATS.map((x) => <option key={x.k} value={x.k}>{tx(x.l)}</option>)}
          </select></label>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block"><span className={lbl}>{tx("Anzahl je Etikett")}</span><input type="number" min="1" max="500" className={inp} value={copies} onChange={(e) => setCopies(e.target.value)} data-label-copies /></label>
          {F.sheet && <label className="block"><span className={lbl}>{tx("Angebrochener Bogen: erste … überspringen")}</span><input type="number" min="0" max={F.cols * 11} className={inp} value={skip} onChange={(e) => setSkip(e.target.value)} /></label>}
        </div>
        <p className="text-xs text-slate-500">{F.roll ? tx("Beim Drucken im Druckfenster den Etikettendrucker und die Papiergröße {0} wählen, Ränder: keine.", `${String(F.w).replace(".", ",")} × ${F.h} mm`) : F.sheet ? tx("Beim Drucken: Skalierung 100 % (nicht „an Seite anpassen“), Ränder: keine.") : tx("Auf normales Papier drucken und an der gestrichelten Linie ausschneiden.")}</p>
        <div className="flex items-center justify-end gap-2">
          <span className="mr-auto text-sm text-slate-600">{tx("Zusammen: {0} Etiketten", total)}</span>
          <button type="button" className={btnLight} onClick={() => setJob(null)}>{tx("Abbrechen")}</button>
          <button type="button" className={btnPrimary} onClick={go} data-label-print><Printer size={15} />{tx("Drucken")}</button>
        </div>
      </div>
    </Modal>
  );
}

// ---------- Bestandsliste: für einen Ort (mit Unter-Orten), einen Artikel oder alles – Drucken oder Excel (CSV) ----------
export function stockRows(ctx, { locId, itemId, unitId }) {
  const { d, tree } = ctx;
  const inSub = (id) => { if (!locId) return true; return tree.chain(id).some((x) => x.id === locId); };
  return d.stock.filter((s) => inSub(s.location_id) && (!itemId || s.item_id === itemId) && (!unitId || ctx.inUnit(s.item_id, unitId)))
    .map((s) => ({ s, it: d.items.find((i) => i.id === s.item_id) }))
    .filter((x) => x.it)
    .sort((a, b) => (tree.rank.get(a.s.location_id) - tree.rank.get(b.s.location_id)) || a.it.name.localeCompare(b.it.name) || String(a.s.expiry || "").localeCompare(String(b.s.expiry || "")));
}
function StockReport({ ctx, locId, itemId, unitId, onClose }) {
  const { org, tree, d } = ctx;
  const rows = stockRows(ctx, { locId, itemId, unitId });
  const unitName = unitId === "none" ? tx("ohne Untereinheit") : unitId ? (ctx.unitById(unitId) || {}).name : null;
  const title = (itemId ? (d.items.find((i) => i.id === itemId) || {}).name : locId ? tree.path(locId) : tx("Gesamter Bestand")) + (unitName ? ` · ${unitName}` : "");
  const stamp = () => { const t = new Date(); return `${dmy(t)} ${String(t.getHours()).padStart(2, "0")}:${String(t.getMinutes()).padStart(2, "0")}`; };
  function csv() {
    const q = (v) => `"${String(v == null ? "" : v).replace(/"/g, '""')}"`;
    const head = [tx("Ort"), tx("Code"), tx("Artikel"), tx("Artikel-Code"), "Lot", tx("Verwendbar bis"), tx("Menge"), tx("Einheit"), tx("Anzeige")];
    const lines = rows.map(({ s, it }) => [tree.path(s.location_id), (tree.by.get(s.location_id) || {}).code, it.name, it.code, s.lot, s.expiry ? dmyIso(s.expiry) : "", String(r2(Number(s.qty))).replace(".", ","), tx(it.content_name), fmtQty(it, s.qty)].map(q).join(";"));
    const blob = new Blob(["\ufeff" + [head.map(q).join(";"), ...lines].join("\r\n")], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = `${tx("Bestand")}-${String(title || "").replace(/[^\w\-äöüÄÖÜß]+/g, "_").slice(0, 40)}.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }
  async function print() {
    const w = window.open("", "_blank"); if (!w) return;
    const lh = await loadLetterhead(org.supabase, org.orgId);
    const esc = (v) => String(v == null ? "" : v).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
    let last = null; let body = "";
    for (const { s, it } of rows) {
      if (s.location_id !== last) { last = s.location_id; body += `<tr class="h"><td colspan="4">${esc(tree.path(s.location_id))}</td></tr>`; }
      body += `<tr><td>${esc(it.name)}</td><td>${esc(s.lot ? "Lot " + s.lot : "")}</td><td>${esc(s.expiry ? dmyIso(s.expiry) : "")}</td><td class="q">${esc(fmtQty(it, s.qty))}</td></tr>`;
    }
    w.document.open();
    w.document.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(tx("Bestandsliste"))}</title><style>@page{size:A4;margin:14mm}body{font:10pt Arial,sans-serif;color:#0f172a}.hd{display:flex;gap:12px;align-items:center;border-bottom:2px solid #0f172a;padding-bottom:6px;margin-bottom:10px}.hd img{max-height:14mm;max-width:45mm}h1{font-size:14pt;margin:0}p{margin:0;color:#475569}table{width:100%;border-collapse:collapse}td{padding:4px 6px;border-bottom:1px solid #e2e8f0}tr.h td{background:#f1f5f9;font-weight:700;border-bottom:1.5px solid #94a3b8}.q{text-align:right;font-weight:700;white-space:nowrap}</style></head><body><div class="hd">${lh && lh.logo ? `<img src="${lh.logo}" alt="">` : ""}<div><h1>${esc(tx("Bestandsliste"))}: ${esc(title)}</h1><p>${esc(org.orgName)} · ${esc(stamp())}</p></div></div><table>${body || `<tr><td>${esc(tx("Kein Bestand."))}</td></tr>`}</table><script>window.onload=function(){setTimeout(function(){window.print()},200)}</script></body></html>`);
    w.document.close(); addPrintBar(w);
  }
  return (
    <Modal title={tx("Bestandsliste: {0}", title)} onClose={onClose} wide>
      <div className="mb-3 flex flex-wrap gap-2">
        <button type="button" className={btnPrimary} onClick={print}><Printer size={15} />{tx("Drucken / PDF")}</button>
        <button type="button" className={btnLight} onClick={csv}>{tx("Excel (CSV)")}</button>
      </div>
      {!rows.length ? <p className="text-sm text-slate-500">{tx("Kein Bestand.")}</p> : (
        <div className="overflow-hidden rounded-xl border border-slate-200">
          {rows.map(({ s, it }, i) => (
            <div key={s.id} className="border-b border-slate-100 px-3 py-1.5 text-sm last:border-0">
              {(i === 0 || rows[i - 1].s.location_id !== s.location_id) && <div className="-mx-3 -mt-1.5 mb-1 bg-slate-50 px-3 py-1 text-xs font-semibold text-slate-600">{tree.path(s.location_id)}</div>}
              <div className="flex flex-wrap items-center gap-2"><span className="min-w-0 flex-1">{it.name}</span>{s.lot && <span className={`${chip} border-slate-300`}>Lot {s.lot}</span>}{s.expiry && <span className={`${chip} border-slate-300`}>{dmyIso(s.expiry)}</span>}<b>{fmtQty(it, s.qty)}</b></div>
            </div>
          ))}
        </div>
      )}
    </Modal>
  );
}

// =====================================================================================
export default function LagerView() {
  useLang();
  const org = useContext(OrgContext);
  const sb = org.supabase;
  const canManage = ["owner", "supervisor", "office"].includes(org.role);
  const [tab, setTab] = useState("scan");
  const { d, load, loaded, loadErr } = useInvData(org);
  const [bookPreset, setBookPreset] = useState(null);
  const tree = useTree(d.locs);

  const ctx = makeCtx(org, d, tree, load);
  const allAlerts = useMemo(() => buildAlerts(ctx), [d, tree]); // eslint-disable-line react-hooks/exhaustive-deps
  const alerts = allAlerts.filter((a) => !isExp(a)); // Hinweise: Mindestmenge, Kühlung
  const expAlerts = allAlerts.filter(isExp).sort((a, b) => a.days - b.days); // Verfall: eigener Menüpunkt
  const expLevel = expAlerts.length ? expAlerts[0].kind : null;
  const toOrderN = new Set(alerts.filter((a) => a.kind === "low" && a.main && !ctx.orderOf(a.item.id)).map((a) => a.item.id)).size;

  const [more, setMore] = useState(false);
  const allTabs = [[ScanLine, "Scannen", "scan"], [Boxes, "Bestand", "stock"], [CalendarClock, "Verfallsdatum", "expiry", expAlerts.length], [AlertTriangle, "Warnhinweise", "alerts", alerts.filter((a) => a.kind === "low").length],
    [ShoppingCart, "Bestellungen", "orders", toOrderN], ...(canManage && ctx.pur ? [[Truck, "Lieferanten", "suppliers"]] : []), ...(canManage && (ctx.pur || ctx.docsAi) ? [[FileText, "Belege", "docs"]] : []),
    [ArrowLeftRight, "Buchen", "book"], [Package, "Artikel", "items"], [MapPin, "Orte", "locs"], [History, "Verlauf", "moves"], ...(canManage ? [[BarChart3, "Statistik", "stats"], [Settings, "Einstellungen", "settings"]] : [])];
  const item = (Icon, label, key, badge) => (
    <button type="button" className={`dg-item${badge && tab !== key ? " dg-item-alert" : ""}`} aria-current={tab === key ? "page" : undefined} onClick={() => setTab(key)} title={badge ? tx("{0} Hinweise", badge) : undefined}>
      <Icon size={18} strokeWidth={1.9} aria-hidden="true" /><span className="dg-item-label">{tx(label)}</span>{badge ? <span className="dg-badge">{badge}</span> : null}
    </button>
  );
  const sidebar = (
    <nav aria-label={tx("Hauptmenü")} className="dg-nav">
      <div className="dg-brand">
        <span className="dg-mark" aria-hidden="true"><Boxes size={18} strokeWidth={2} /></span>
        <span className="dg-brand-text"><span className="dg-brand-name">Dienstigo</span><span className="dg-brand-org">{org.orgName} · {tx(ROLE_LABEL[org.role] || org.role)}</span></span>
      </div>
      <div className="dg-group">
        <div className="dg-group-label" data-lv-title style={{ fontSize: 19, fontWeight: 750, color: "#18233A", letterSpacing: -0.2, padding: "2px 12px 10px" }}>{tx("Lagerverwaltung")}</div>
        {item(ScanLine, "Scannen", "scan")}
        {item(Boxes, "Bestand", "stock")}
        <button type="button" className="dg-item" aria-current={tab === "expiry" ? "page" : undefined} onClick={() => setTab("expiry")} data-nav-expiry={expLevel || "none"}>
          <CalendarClock size={18} strokeWidth={1.9} aria-hidden="true" /><span className="dg-item-label">{tx("Verfallsdatum")}</span><ExpDots alerts={expAlerts} />
        </button>
        <button type="button" className="dg-item" aria-current={tab === "alerts" ? "page" : undefined} onClick={() => setTab("alerts")} data-nav-alerts>
          <AlertTriangle size={18} strokeWidth={1.9} aria-hidden="true" /><span className="dg-item-label">{tx("Warnhinweise")}</span><WarnDots alerts={alerts} orderOf={ctx.orderOf} />
        </button>
        <button type="button" className="dg-item" aria-current={tab === "orders" ? "page" : undefined} onClick={() => setTab("orders")} data-nav-orders>
          <ShoppingCart size={18} strokeWidth={1.9} aria-hidden="true" /><span className="dg-item-label">{tx("Bestellungen")}</span>
          <span className="ml-auto flex shrink-0 gap-[3px]">{[[toOrderN, "#DC2626", "#fff", "zu bestellen"], [new Set((d.orders || []).map((o) => o.po_id || o.id)).size, "#F59E0B", "#422006", "bestellt"]].map(([n, bg, fg, t]) => n ? <span key={t} title={`${n} ${tx(t)}`} style={{ minWidth: 19, height: 19, borderRadius: 10, background: bg, color: fg, fontSize: 11, fontWeight: 700, display: "inline-grid", placeItems: "center", padding: "0 5px" }}>{n}</span> : null)}</span>
        </button>
        {canManage && ctx.pur && item(Truck, "Lieferanten", "suppliers")}
        {canManage && (ctx.pur || ctx.docsAi) && item(FileText, "Belege", "docs")}
        {item(ArrowLeftRight, "Buchen", "book")}
        {item(Package, "Artikel", "items")}
        {item(MapPin, "Orte", "locs")}
        {item(History, "Verlauf", "moves")}
        {canManage && item(BarChart3, "Statistik", "stats")}
        {canManage && item(Settings, "Einstellungen", "settings")}
      </div>
      <div className="dg-bottom">
        <button type="button" className="dg-item" onClick={() => sb.auth.signOut()}><LogOut size={18} strokeWidth={1.9} aria-hidden="true" /><span className="dg-item-label">{tx("Abmelden")}</span></button>
      </div>
    </nav>
  );
  const HEAD = { scan: ["Scannen", "Mit Handscanner oder Kamera: Ausgang, Wareneingang mit Einlagerliste, Umlagern, Info."], stock: ["Bestand", "Was liegt wo – mit Hinweisen zu Mindestmenge und Verfall."], alerts: ["Warnhinweise", "Mindestmenge und Kühlung – mit „Zu bestellen“ und „Bestellt“."], orders: ["Bestellungen", "Was bestellt werden muss, was schon bestellt ist – und jeden Artikel einzeln bestellen."], suppliers: ["Lieferanten", "Kontakt, Kundennummer, Verlauf aller Bestellungen und Lieferungen, Reklamationen."], docs: ["Belege", "Lieferscheine und Bestellungen – geordnet nach Lieferant, Jahr und Monat. Lieferscheine scannen, vom Programm lesen lassen und mit der Bestellung abgleichen."], expiry: ["Verfallsdatum", "Rot = abgelaufen · Gelb = in höchstens 1 Woche · Lila = in höchstens 3 Wochen."], book: ["Buchen", "Eingang, Ausgang, Umlagern oder Korrektur."], items: ["Artikel", "Verbrauchsmaterial und Geräte – mit Zählweise, Lot und Verfall."], locs: ["Orte", "Gebäude, Räume, Schränke und Kühlschränke – jeder Ort mit QR-Etikett."], moves: ["Verlauf", "Alle Buchungen, neueste zuerst."], stats: ["Statistik", "Verbrauch für das ganze Labor, je Untereinheit und je Artikel."], settings: ["Einstellungen", "Hauptlager, Warnung vor Verfall, Bestellungen und Scanner-App."] };
  const [h1, sub] = HEAD[tab];
  const book = (preset) => { setBookPreset({ ...preset, t: Date.now() }); setTab("book"); window.scrollTo(0, 0); };

  return (
    <div className="lv-root dg-root min-h-screen bg-[#F4F6FA] p-3 sm:p-5">
      <style>{MOBILE_CSS}</style>
      <div className="lv-only-phone mb-1 items-center gap-2 px-1 pt-1">
        <span className="dg-mark" aria-hidden="true"><Boxes size={16} strokeWidth={2} /></span>
        <span className="min-w-0 flex-1 truncate text-sm text-slate-600"><b className="text-slate-800">Dienstigo</b> · {org.orgName} · {tx(ROLE_LABEL[org.role] || org.role)}</span>
        <button type="button" className="rounded-lg p-2 text-slate-500" onClick={() => sb.auth.signOut()} aria-label={tx("Abmelden")}><LogOut size={18} /></button>
      </div>
      <LabelHost />
      <PlannerShell sidebar={sidebar}>
        <header className="dg-pagehead"><div><h1>{tx(h1)}</h1><p>{tx(sub)}</p></div></header>
        {loadErr && <div role="alert" className="rounded-xl bg-rose-50 px-4 py-3 text-sm text-rose-800">{loadErr}</div>}
        {!loadErr && !loaded && <p className="text-sm text-slate-500">{tx("Lädt …")}</p>}
        {!loadErr && loaded && tab === "scan" && <LagerScan ctx={ctx} />}
        {!loadErr && loaded && tab === "stock" && <StockView ctx={ctx} alerts={alerts} expAlerts={expAlerts} goExpiry={() => { setTab("expiry"); window.scrollTo(0, 0); }} onBook={book} goItems={() => setTab("items")} goLocs={() => setTab("locs")} goAlerts={() => { setTab("alerts"); window.scrollTo(0, 0); }} goStats={() => { setTab("stats"); window.scrollTo(0, 0); }} />}
        {!loadErr && loaded && tab === "alerts" && <AlertsView ctx={ctx} alerts={alerts} goStock={() => setTab("stock")} />}
        {!loadErr && loaded && tab === "expiry" && <ExpiryView ctx={ctx} alerts={expAlerts} onBook={book} />}
        {!loadErr && loaded && tab === "orders" && <OrdersView ctx={ctx} alerts={alerts} />}
        {!loadErr && loaded && tab === "suppliers" && canManage && ctx.pur && <SuppliersView ctx={ctx} />}
        {!loadErr && loaded && tab === "docs" && canManage && (ctx.pur || ctx.docsAi) && <DocsView ctx={ctx} />}
        {!loadErr && loaded && tab === "book" && <BookView ctx={ctx} preset={bookPreset} />}
        {!loadErr && loaded && tab === "items" && <ItemsView ctx={ctx} onBook={book} />}
        {!loadErr && loaded && tab === "locs" && <LocsView ctx={ctx} />}
        {!loadErr && loaded && tab === "moves" && <MovesView ctx={ctx} />}
        {!loadErr && loaded && tab === "stats" && canManage && <StatsView ctx={ctx} alerts={alerts} />}
        {!loadErr && loaded && tab === "settings" && canManage && <SettingsView ctx={ctx} />}
      </PlannerShell>
      {/* Handy (12.12.2026): unten die wichtigsten Punkte, „Mehr“ öffnet alle Menüpunkte (auch Bestellungen, Lieferanten, Belege …) */}
      {more && (
        <div className="lv-only-phone fixed inset-0 z-[46] flex-col justify-end bg-slate-900/40" onClick={() => setMore(false)} data-lv-more>
          <div className="rounded-t-2xl bg-white px-3 pb-[calc(76px+env(safe-area-inset-bottom))] pt-3" onClick={(e) => e.stopPropagation()}>
            <div className="mb-2 px-1 text-sm font-semibold text-slate-700">{tx("Alle Bereiche")}</div>
            <div className="grid grid-cols-3 gap-2">
              {allTabs.map(([Icon, label, key, badge]) => (
                <button key={key} type="button" aria-current={tab === key ? "page" : undefined} onClick={() => { setTab(key); setMore(false); window.scrollTo(0, 0); }}
                  className={`relative flex min-h-[68px] flex-col items-center justify-center gap-1 rounded-xl border px-1 text-xs ${tab === key ? "border-[#243B6B] bg-[#243B6B] text-white" : "border-slate-200 bg-slate-50 text-slate-700"}`}>
                  <Icon size={20} aria-hidden="true" /><span className="text-center leading-tight">{tx(label)}</span>
                  {badge ? <span className="absolute right-1.5 top-1.5 grid h-[18px] min-w-[18px] place-items-center rounded-full bg-rose-600 px-1 text-[10px] font-bold text-white">{badge}</span> : null}
                </button>))}
            </div>
          </div>
        </div>)}
      {loaded && <DocDetailHost ctx={ctx} />}
      <nav className="lv-only-phone lv-tabbar" aria-label={tx("Hauptmenü")}>
        {[[ScanLine, "Scannen", "scan"], [Boxes, "Bestand", "stock"], [ShoppingCart, "Bestellungen", "orders", toOrderN], [ArrowLeftRight, "Buchen", "book"]].map(([Icon, label, key, badge]) => (
          <button key={key} type="button" className="relative" aria-current={tab === key && !more ? "page" : undefined} onClick={() => { setTab(key); setMore(false); window.scrollTo(0, 0); }}><Icon size={20} aria-hidden="true" /><span>{tx(label)}</span>
            {badge ? <span className="absolute right-[22%] top-1.5 grid h-[16px] min-w-[16px] place-items-center rounded-full bg-rose-600 px-1 text-[10px] font-bold text-white">{badge}</span> : null}</button>
        ))}
        <button type="button" aria-expanded={more} aria-current={more || !["scan", "stock", "orders", "book"].includes(tab) ? "page" : undefined} onClick={() => setMore(!more)} data-lv-more-btn>
          <MoreHorizontal size={20} aria-hidden="true" /><span>{tx("Mehr")}</span></button>
      </nav>
    </div>
  );
}

// ---------- Hinweise: Mindestmenge am Hauptlagerplatz, Verfall, Kühlung ----------
const EXP_WEEK = 7, EXP_SOON = 21;
export const isExp = (a) => a.kind === "expired" || a.kind === "week" || a.kind === "soon";
// Farbe des Menüpunkts „Verfall“: die dringendste Stufe
// Farbige Zahlen auf dem Knopf (Knopf selbst bleibt in seiner normalen Farbe)
const EXP_DOT = { expired: { bg: "#DC2626", fg: "#fff", t: "abgelaufen" }, week: { bg: "#F59E0B", fg: "#422006", t: "läuft in höchstens 1 Woche ab" }, soon: { bg: "#9333EA", fg: "#fff", t: "läuft in höchstens 3 Wochen ab" } };
// Warnhinweise: rot = Mindestmenge unterschritten (noch nicht bestellt), gelb = schon bestellt, blau = Kühlung
function WarnDots({ alerts, orderOf }) {
  const n = {
    low: alerts.filter((a) => a.kind === "low" && !(a.main && orderOf(a.item.id))).length,
    ord: alerts.filter((a) => a.kind === "low" && a.main && orderOf(a.item.id)).length,
    cold: alerts.filter((a) => a.kind === "cold").length,
  };
  const C = { low: ["#DC2626", "#fff", "Mindestmenge unterschritten"], ord: ["#F59E0B", "#422006", "bestellt"], cold: ["#0284C7", "#fff", "Kühlung prüfen"] };
  return (
    <span className="ml-auto flex shrink-0 gap-[3px]" data-warn-dots>
      {Object.keys(C).map((k) => n[k] ? <span key={k} data-warn-dot={k} title={`${n[k]} ${tx(C[k][2])}`} style={{ minWidth: 19, height: 19, borderRadius: 10, background: C[k][0], color: C[k][1], fontSize: 11, fontWeight: 700, display: "inline-grid", placeItems: "center", padding: "0 5px" }}>{n[k]}</span> : null)}
    </span>
  );
}
// 12.12.2026: Listen weiß, Farbe nur als kleiner Punkt am Zeilenanfang
const Dot = ({ c }) => <span aria-hidden="true" className="mt-1.5 inline-block h-2.5 w-2.5 shrink-0 self-start rounded-full" style={{ background: c }} />;
const DOT_C = { expired: "#DC2626", week: "#F59E0B", soon: "#9333EA", low: "#DC2626", ord: "#F59E0B", cold: "#0284C7" };
function ExpDots({ alerts }) {
  return (
    <span className="ml-auto flex shrink-0 gap-[3px]" data-exp-dots>
      {["expired", "week", "soon"].map((k) => { const n = alerts.filter((a) => a.kind === k).length; if (!n) return null; const c = EXP_DOT[k];
        return <span key={k} data-exp-dot={k} title={`${n} ${tx(c.t)}`} style={{ minWidth: 19, height: 19, borderRadius: 10, background: c.bg, color: c.fg, fontSize: 11, fontWeight: 700, display: "inline-grid", placeItems: "center", padding: "0 5px" }}>{n}</span>; })}
    </span>
  );
}
export function buildAlerts({ d, tree, mainId }) {
  const out = [];
  for (const it of d.items.filter((x) => x.active)) {
    const rows = d.stock.filter((s) => s.item_id === it.id);
    const main = mainId(it);
    if (it.min_qty > 0) {
      const atMain = rows.filter((s) => !main || s.location_id === main).reduce((a, s) => a + Number(s.qty), 0);
      if (atMain < it.min_qty) out.push({ kind: "low", main: true, item: it, text: tx("Mindestmenge unterschritten: {0} von mindestens {1}", fmtQty(it, atMain), fmtQty(it, it.min_qty)), where: main ? tree.path(main) : "" });
    }
    for (const p of d.places.filter((x) => x.item_id === it.id && x.min_qty > 0)) {
      const q = rows.filter((s) => s.location_id === p.location_id).reduce((a, s) => a + Number(s.qty), 0);
      if (q < p.min_qty) out.push({ kind: "low", item: it, text: tx("Mindestmenge unterschritten: {0} von mindestens {1}", fmtQty(it, q), fmtQty(it, p.min_qty)), where: tree.path(p.location_id) });
    }
    for (const s of rows.filter((x) => x.expiry)) {
      const n = daysTo(s.expiry);
      // 12.12.2026 (Wunsch): rot = abgelaufen, gelb = höchstens 1 Woche, lila = höchstens 3 Wochen
      const base = { item: it, days: n, expiry: s.expiry, lot: s.lot, qty: s.qty, where: tree.path(s.location_id) };
      if (n < 0) out.push({ ...base, kind: "expired", text: tx("Abgelaufen seit {0} · Lot {1} · {2}", dmyIso(s.expiry), s.lot || "–", fmtQty(it, s.qty)) });
      else if (n <= EXP_WEEK) out.push({ ...base, kind: "week", text: tx("Läuft in {0} Tagen ab ({1}) · Lot {2} · {3}", n, dmyIso(s.expiry), s.lot || "–", fmtQty(it, s.qty)) });
      else if (n <= EXP_SOON) out.push({ ...base, kind: "soon", text: tx("Läuft in {0} Tagen ab ({1}) · Lot {2} · {3}", n, dmyIso(s.expiry), s.lot || "–", fmtQty(it, s.qty)) });
    }
    if (it.cold) for (const s of rows) if (!tree.cold(s.location_id)) out.push({ kind: "cold", item: it, text: tx("2–8 °C, liegt aber nicht im Kühlschrank · {0}", fmtQty(it, s.qty)), where: tree.path(s.location_id) });
  }
  const rank = { expired: 0, cold: 1, low: 2, week: 3, soon: 4 };
  return out.sort((a, b) => rank[a.kind] - rank[b.kind]);
}

// ---------- Bestand ----------
function StockView({ ctx, alerts, expAlerts = [], goExpiry, onBook, goItems, goLocs, goAlerts, goStats }) {
  const { d, tree, mainId, orderOf } = ctx;
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(null);
  const [rep, setRep] = useState(null);
  const [ordDlg, setOrdDlg] = useState(null); // Artikel für „Bestellt“
  const [onlyOrders, setOnlyOrders] = useState(false);
  const [unitF, setUnitF] = useState("");
  const codesOf = (id) => d.codes.filter((c) => c.item_id === id).map((c) => c.code);
  const openOrders = (d.orders || []).length;
  const list = d.items.filter((it) => it.active && ctx.inUnit(it.id, unitF) && (!onlyOrders || orderOf(it.id)) && (!q || `${it.name} ${it.code} ${codesOf(it.id).join(" ")}`.toLowerCase().includes(q.toLowerCase())));
  if (!d.locs.length || !d.items.length) {
    return (
      <div className={card}>
        <div className="text-base font-semibold text-slate-800">{tx("So fangen Sie an")}</div>
        <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm text-slate-700">
          <li>{tx("Orte anlegen: Gebäude, Räume, Schränke, Kühlschränke.")} {!d.locs.length && <button type="button" className="text-teal-700 underline" onClick={goLocs}>{tx("Zu den Orten")}</button>}</li>
          <li>{tx("Artikel anlegen – mit Zählweise, Lot/Verfall und Hauptlagerplatz.")} {!d.items.length && <button type="button" className="text-teal-700 underline" onClick={goItems}>{tx("Zu den Artikeln")}</button>}</li>
          <li>{tx("Ware einbuchen: Buchen → Eingang.")}</li>
        </ol>
      </div>
    );
  }
  return (
    <div className="space-y-4">
      {expAlerts.length > 0 && (
        <button type="button" onClick={goExpiry} data-open-expiry className="flex w-full items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-left text-sm font-semibold text-slate-800 hover:bg-slate-50">
          <CalendarClock size={18} aria-hidden="true" />{tx("Verfallsdatum")}<ExpDots alerts={expAlerts} /><span aria-hidden="true">›</span>
        </button>)}
      {alerts.length > 0 && (
        <button type="button" onClick={goAlerts} data-open-alerts className="flex w-full items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-left text-sm font-semibold text-slate-800 hover:bg-slate-50">
          <AlertTriangle size={18} aria-hidden="true" />{tx("Warnhinweise")}<WarnDots alerts={alerts} orderOf={orderOf} /><span aria-hidden="true">›</span>
        </button>)}
      <div className="flex flex-wrap items-center gap-2">
      <div className="flex min-w-[240px] max-w-md flex-1 items-center gap-2 rounded-lg border border-slate-300 bg-white px-2.5 focus-within:ring-2 focus-within:ring-teal-500"><Search size={16} className="shrink-0 text-slate-400" aria-hidden="true" /><input className="w-full border-0 bg-transparent py-1.5 text-sm focus:outline-none" placeholder={tx("Artikel, Code oder Barcode suchen")} value={q} onChange={(e) => setQ(e.target.value)} aria-label={tx("Suchen")} /></div>
      <UnitFilter ctx={ctx} value={unitF} onChange={setUnitF} />
      <button type="button" className={btnLight} onClick={() => setRep({ unitId: unitF || null })}><Printer size={15} />{tx("Bestandsliste")}</button>
      {ctx.canManage && goStats && <button type="button" className={`${btnLight} lv-only-phone`} onClick={goStats} data-go-stats><BarChart3 size={15} />{tx("Statistik")}</button>}
      {openOrders > 0 && <label className="flex items-center gap-1.5 text-sm text-slate-700"><input type="checkbox" checked={onlyOrders} onChange={(e) => setOnlyOrders(e.target.checked)} />{tx("Offene Bestellungen ({0})", openOrders)}</label>}
      </div>
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        {list.map((it) => {
          const rows = d.stock.filter((s) => s.item_id === it.id).sort((a, b) => (tree.rank.get(a.location_id) - tree.rank.get(b.location_id)) || String(a.expiry || "9").localeCompare(String(b.expiry || "9")));
          const total = rows.reduce((a, s) => a + Number(s.qty), 0);
          const isOpen = open === it.id;
          return (
            <div key={it.id} className="border-b border-slate-100 last:border-0">
              <button type="button" className="flex w-full flex-wrap items-center gap-2 px-4 py-2.5 text-left hover:bg-slate-50" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : it.id)}>
                <span className="min-w-0 flex-1"><span className="font-medium text-slate-800">{it.name}</span>{it.cold && <Snowflake size={13} className="ml-1 inline-block align-[-2px] text-sky-600" aria-label="2–8 °C" />}<span className="ml-2 font-mono text-xs text-slate-400">{it.code}</span>{ctx.unitsOf(it.id).map((u) => <span key={u.id} className="ml-1.5"><UnitChip u={u} /></span>)}</span>
                {orderOf(it.id) && <span className={`${chip} border-amber-300 bg-amber-50 text-amber-800`} data-order-chip>🛒 {tx("bestellt {0}", dmyIso(orderOf(it.id).ordered_on))}</span>}
                <span className={`text-sm font-semibold ${total < it.min_qty ? (orderOf(it.id) ? "text-amber-700" : "text-rose-700") : "text-slate-700"}`}>{fmtQty(it, total)}</span>
              </button>
              {isOpen && (
                <div className="bg-slate-50 px-4 pb-3 pt-1 text-sm">
                  {!rows.length && <p className="py-1 text-slate-500">{tx("Kein Bestand.")}</p>}
                  {rows.map((s) => (
                    <div key={s.id} className="flex flex-wrap items-center gap-2 border-b border-slate-200 py-1.5 last:border-0">
                      <span className="min-w-0 flex-1">{tree.path(s.location_id)}{s.location_id === mainId(it) && <span className={`${chip} ml-1 border-teal-300 text-teal-800`}>{tx("Hauptlagerplatz")}</span>}</span>
                      {s.lot && <span className={`${chip} border-slate-300 text-slate-700`}>Lot {s.lot}</span>}
                      {s.expiry && <span className={`${chip} ${daysTo(s.expiry) < 0 ? "border-rose-300 bg-rose-50 text-rose-700" : daysTo(s.expiry) <= EXP_WEEK ? "border-amber-300 bg-amber-50 text-amber-800" : daysTo(s.expiry) <= EXP_SOON ? "border-purple-300 bg-purple-50 text-purple-800" : "border-slate-300 text-slate-700"}`}>{tx("verw. bis {0}", dmyIso(s.expiry))}</span>}
                      <b className="text-slate-800">{fmtQty(it, s.qty)}</b>
                      <button type="button" className="text-xs text-teal-700 underline" onClick={() => onBook({ kind: "out", itemId: it.id, stockId: s.id })}>{tx("Ausgang")}</button>
                      <button type="button" className="text-xs text-teal-700 underline" onClick={() => onBook({ kind: "move", itemId: it.id, stockId: s.id })}>{tx("Umlagern")}</button>
                    </div>
                  ))}
                  {orderOf(it.id) && <div className="mt-1 rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-amber-900"><OrderLine ctx={ctx} o={orderOf(it.id)} it={it} />{ctx.canManage && <button type="button" className="ml-2 text-xs underline" onClick={() => setOrdDlg({ it, o: orderOf(it.id) })}>{tx("Ändern")}</button>}</div>}
                  <div className="mt-2 flex flex-wrap gap-2"><button type="button" className={btnLight} onClick={() => onBook({ kind: "in", itemId: it.id })}><Plus size={14} />{tx("Eingang")}</button>
                    {ctx.canManage && !orderOf(it.id) && <button type="button" className={btnLight} onClick={() => setOrdDlg({ it })}>🛒 {tx("Zu bestellen")}</button>}
                    <button type="button" className={btnLight} onClick={() => setRep({ itemId: it.id })}><Printer size={14} />{tx("Bestandsliste")}</button></div>
                </div>
              )}
            </div>
          );
        })}
        {!list.length && <p className="px-4 py-3 text-sm text-slate-500">{tx("Nichts gefunden.")}</p>}
      </div>
      {rep && <StockReport ctx={ctx} locId={rep.locId} itemId={rep.itemId} unitId={rep.unitId} onClose={() => setRep(null)} />}
      {ordDlg && <OrderDialog ctx={ctx} it={ordDlg.it} o={ordDlg.o} onClose={() => setOrdDlg(null)} />}
    </div>
  );
}


// ---------- Hinweise (eigene Seite, 28.11.2026): „Zu bestellen“ → nach dem Speichern gelb „Bestellt“ ----------
// ---------- Verfall (12.12.2026): eigener Menüpunkt, sortiert nach Datum ----------
function ExpiryView({ ctx, alerts: all, onBook }) {
  const [unitF, setUnitF] = useState("");
  const alerts = all.filter((a) => ctx.inUnit(a.item.id, unitF));
  const GROUPS = [["expired", tx("Abgelaufen")], ["week", tx("Läuft in höchstens 1 Woche ab")], ["soon", tx("Läuft in höchstens 3 Wochen ab")]];
  return (
    <div className="space-y-4" data-expiry-view>
      <div className="flex flex-wrap items-center gap-2"><UnitFilter ctx={ctx} value={unitF} onChange={setUnitF} /></div>
      {!alerts.length && <div className={`${card} text-sm text-emerald-800`}>✓ {tx("Nichts läuft in den nächsten 3 Wochen ab.")}</div>}
      {alerts.length > 0 && <div className="overflow-hidden rounded-xl border border-slate-200 bg-white text-slate-800">
      {GROUPS.map(([k, title]) => {
        const list = alerts.filter((a) => a.kind === k);
        if (!list.length) return null;
        return (
          <section key={k} data-expiry-group={k}>
            <h2 className="border-b border-slate-100 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-500">{title} ({list.length})</h2>
            <ul>
              {list.map((a, i) => (
                <li key={i} className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-slate-100 px-3 py-2 text-sm last:border-0">
                  <Dot c={DOT_C[k]} />
                  <span className="w-28 shrink-0">{dmyIso(a.expiry)}<span className="block text-xs font-normal">{a.days < 0 ? tx("seit {0} Tagen", -a.days) : a.days === 0 ? tx("heute") : tx("noch {0} Tage", a.days)}</span></span>
                  <span className="min-w-0 flex-1"><span className="font-medium">{a.item.name}</span>{ctx.unitsOf(a.item.id).map((u) => <span key={u.id} className="ml-1.5"><UnitChip u={u} /></span>)} · {fmtQty(a.item, a.qty)}{a.lot ? ` · Lot ${a.lot}` : ""}
                    <span className="block text-xs text-slate-500">{a.where}</span></span>
                  {k === "expired" && <button type="button" className="rounded-lg border border-rose-400 bg-white px-2.5 py-1 text-xs font-semibold text-rose-700 hover:bg-rose-50" onClick={() => { const st = ctx.d.stock.find((x) => x.item_id === a.item.id && x.lot === a.lot && x.expiry === a.expiry); onBook({ kind: "out", itemId: a.item.id, stockId: st ? st.id : undefined }); }}>{tx("Ausbuchen")}</button>}
                </li>))}
            </ul>
          </section>);
      })}
      </div>}
    </div>
  );
}

function AlertsView({ ctx, alerts: allAlerts, goStock }) {
  const { orderOf } = ctx;
  const [ordDlg, setOrdDlg] = useState(null);
  const [fuSel, setFuSel] = useState([]); // angehakte Bestellungen (inv_orders.id) für eine Nachfrage
  const [fuDlg, setFuDlg] = useState(false);
  const [fuMsg, setFuMsg] = useState(null);
  const [only, setOnly] = useState("all");
  const [unitF, setUnitF] = useState("");
  const [listDlg, setListDlg] = useState(false);
  const alerts = allAlerts.filter((a) => ctx.inUnit(a.item.id, unitF));
  const isOrd = (a) => a.kind === "low" && a.main && orderOf(a.item.id);
  const isTo = (a) => a.kind === "low" && a.main && !orderOf(a.item.id);
  const FILTERS = [["all", tx("Alle ({0})", alerts.length)], ["to", tx("Zu bestellen ({0})", alerts.filter(isTo).length)], ["ord", tx("Bestellt ({0})", alerts.filter(isOrd).length)]];
  const shown = alerts.filter((a) => only === "all" || (only === "to" && isTo(a)) || (only === "ord" && isOrd(a)));
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={btnLight} onClick={goStock}>‹ {tx("Bestand")}</button>
        {FILTERS.map(([k, l]) => <button key={k} type="button" aria-pressed={only === k} onClick={() => setOnly(k)} className={`rounded-full border px-3 py-1 text-sm ${only === k ? "border-slate-800 bg-slate-800 text-white" : "border-slate-300 bg-white text-slate-700"}`}>{l}</button>)}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <UnitFilter ctx={ctx} value={unitF} onChange={setUnitF} />
        <button type="button" className={btnPrimary} data-order-list-btn disabled={!alerts.filter(isTo).length} onClick={() => setListDlg(true)}>🧾 {tx("Bestellliste ({0})", alerts.filter(isTo).length)}</button>
      </div>
      {!alerts.length && <div className={`${card} text-sm text-emerald-800`}>✓ {tx("Keine Hinweise – alles in Ordnung.")}</div>}
      {ctx.canManage && ctx.pur && alerts.some(isOrd) && (() => { const ordL = [...new Map(alerts.filter(isOrd).map((a) => { const o = orderOf(a.item.id); return [o.id, o]; })).values()];
        const lateL = ordL.filter((o) => -daysTo(o.ordered_on) >= ctx.overdueDays && !fuRecent(ctx, o.po_id)); return (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm" data-fu-bar>
          <span className="text-amber-900">{tx("Bestellte Artikel anhaken, um beim Lieferanten nachzufragen.")}</span>
          {lateL.length > 0 && <button type="button" className="text-xs underline" onClick={() => setFuSel(lateL.map((o) => o.id))} data-fu-late>{tx("Alle überfälligen anhaken ({0})", lateL.length)}</button>}
          {fuSel.length > 0 && <button type="button" className="text-xs underline" onClick={() => setFuSel([])}>{tx("Auswahl aufheben")}</button>}
          <button type="button" className={`${btnPrimary} ml-auto`} disabled={!fuSel.length} onClick={() => setFuDlg(true)} data-fu-open>✉ {tx("Nachfragen ({0})", fuSel.length)}</button>
        </div>); })()}
      <Msg msg={fuMsg} />
      <ul className={shown.length ? "overflow-hidden rounded-xl border border-slate-200 bg-white text-slate-800" : ""} aria-label={tx("Warnhinweise")}>
        {shown.map((a, i) => {
          const o = a.kind === "low" && a.main ? orderOf(a.item.id) : null;
          return (
            <li key={i} data-alert={a.kind} data-ordered={o ? "1" : undefined} className="flex flex-wrap items-center gap-x-2 gap-y-1 border-b border-slate-100 px-3 py-2 text-sm last:border-0">
              {o && ctx.canManage && ctx.pur ? <input type="checkbox" className="h-4 w-4" checked={fuSel.includes(o.id)} onChange={(e) => { if (e.target.checked) { const f = fuInfo(ctx, o.po_id); if (f && !window.confirm(f.text)) return; setFuSel([...fuSel, o.id]); } else setFuSel(fuSel.filter((x) => x !== o.id)); }} aria-label={a.item.name} data-fu-check /> : <Dot c={DOT_C[o ? "ord" : a.kind]} />}
              <span className="min-w-0 flex-1"><span className="font-medium">{a.item.name}</span>{ctx.unitsOf(a.item.id).map((u) => <span key={u.id} className="ml-1.5"><UnitChip u={u} /></span>)} · {a.text}{a.where ? <span className="text-xs text-slate-500"> · {a.where}</span> : null}
                {o && <OrderLine ctx={ctx} o={o} it={a.item} />}</span>
              {a.kind === "low" && a.main && (o
                ? <span className="flex items-center gap-2"><span className={`${chip} border-amber-500 bg-amber-200 font-semibold text-amber-900`}>🛒 {tx("Bestellt")}</span>{ctx.canManage && <button type="button" className="text-xs underline" onClick={() => setOrdDlg({ it: a.item, o })}>{tx("Ändern")}</button>}</span>
                : ctx.canManage
                  ? <button type="button" data-order-btn className="inline-flex items-center gap-1 rounded-lg border border-rose-400 bg-white px-2.5 py-1 text-xs font-semibold text-rose-700 hover:bg-rose-50" onClick={() => setOrdDlg({ it: a.item })}>🛒 {tx("Zu bestellen")}</button>
                  : <span className={`${chip} border-rose-300 text-rose-700`}>🛒 {tx("Zu bestellen")}</span>)}
            </li>
          );
        })}
      </ul>
      {ordDlg && <OrderDialog ctx={ctx} it={ordDlg.it} o={ordDlg.o} onClose={() => setOrdDlg(null)} />}
      {fuDlg && <FollowUpDialog ctx={ctx} lines={(ctx.d.orders || []).filter((o) => fuSel.includes(o.id))} onClose={() => setFuDlg(false)} onDone={(n) => { setFuDlg(false); setFuSel([]); setFuMsg({ kind: "ok", text: tx("{0} Nachfrage(n) gesendet.", n) }); ctx.load(); }} />}
      {listDlg && <OrderListDialog ctx={ctx} items={[...new Map(alerts.filter(isTo).map((a) => [a.item.id, a.item])).values()]} unitId={unitF} onClose={() => setListDlg(false)} />}
    </div>
  );
}

// ---------- Bestellliste (28.11.2026): alle „Zu bestellen“ einer Untereinheit – Menge bis zur Zielmenge, Lieferant vom letzten Eingang ----------
function OrderListDialog({ ctx, items, unitId, onClose }) {
  const { org, sb, d, load, mainPlaces } = ctx;
  const unitName = unitId === "none" ? tx("ohne Untereinheit") : unitId ? (ctx.unitById(unitId) || {}).name : tx("alle Untereinheiten");
  const atMain = (it) => { const ids = mainPlaces(it).map((p) => p.location_id); return d.stock.filter((s) => s.item_id === it.id && (!ids.length || ids.includes(s.location_id))).reduce((a, s) => a + Number(s.qty), 0); };
  const per = (it) => (it.unit_mode === "both" ? Math.max(1, it.pack_size) : 1); // Bestellung in Packungen bei „Beides“
  const suggest = (it) => { const goal = Number(it.target_qty) > 0 ? Number(it.target_qty) : Number(it.min_qty); return Math.max(1, Math.ceil((goal - atMain(it)) / per(it))); };
  const [rows, setRows] = useState(() => items.map((it) => ({ it, on: true, qty: String(suggest(it)), supplier: ctx.prefSup(it.id) ? ctx.prefSup(it.id).name : "" })));
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { // Lieferant vom letzten Wareneingang vorschlagen
    sb.from("inv_moves").select("item_id, supplier, at").eq("org_id", org.orgId).is("voided_at", null).eq("kind", "in").order("at", { ascending: false }).limit(1000).then((r) => {
      if (r.error || !r.data) return;
      setRows((p) => p.map((x) => { if (x.supplier) return x; const m = r.data.find((m) => m.item_id === x.it.id && m.supplier); return m ? { ...x, supplier: m.supplier } : x; }));
    });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const setRow = (i, k, v) => setRows((p) => p.map((x, j) => (j === i ? { ...x, [k]: v } : x)));
  const chosen = rows.filter((x) => x.on);
  const sorted = (list) => [...list].sort((a, b) => (a.supplier || "~").localeCompare(b.supplier || "~") || a.it.name.localeCompare(b.it.name));
  const stamp = () => { const t = new Date(); return `${dmy(t)} ${String(t.getHours()).padStart(2, "0")}:${String(t.getMinutes()).padStart(2, "0")}`; };
  async function print() {
    const w = window.open("", "_blank");
    if (!w) { window.alert(tx("Das Druckfenster wurde blockiert. Bitte Pop-ups für diese Seite erlauben.")); return; }
    const lh = await loadLetterhead(org.supabase, org.orgId);
    const esc = (v) => String(v == null ? "" : v).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
    const tr = sorted(chosen).map((x) => `<tr><td>${esc(x.it.name)}<div class="c">${esc(x.it.code)}</div></td><td>${esc(fmtQty(x.it, atMain(x.it)))}</td><td class="n"><b>${esc(x.qty)} ${esc(orderUnit(x.it))}</b></td><td>${esc(x.supplier)}</td><td class="box"></td></tr>`).join("");
    w.document.open();
    w.document.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(tx("Bestellliste"))}</title><style>
      @page{size:A4;margin:14mm}body{font:10.5pt Arial,sans-serif;color:#0f172a;margin:0}
      .hd{display:flex;justify-content:space-between;align-items:flex-start;border-bottom:2px solid #0f172a;padding-bottom:3mm;margin-bottom:5mm}
      .hd img{max-height:16mm;max-width:60mm}h1{font-size:17pt;margin:0}.sub{color:#475569;margin-top:1mm}
      table{width:100%;border-collapse:collapse}th{text-align:left;font-size:9pt;color:#475569;border-bottom:1px solid #94a3b8;padding:2mm}
      td{border-bottom:1px solid #e2e8f0;padding:2.2mm 2mm;vertical-align:top}.c{font:8.5pt monospace;color:#64748b}.n{white-space:nowrap}.box{width:8mm;border:1px solid #94a3b8}
      </style></head><body><div class="hd"><div><h1>${esc(tx("Bestellliste"))}</h1><div class="sub">${esc(unitName)} · ${esc(stamp())}</div></div>${lh && lh.logo ? `<img src="${lh.logo}" alt="">` : `<b>${esc(lh && lh.name)}</b>`}</div>
      <table><thead><tr><th>${esc(tx("Artikel"))}</th><th>${esc(tx("Bestand am Hauptlagerplatz"))}</th><th>${esc(tx("Bestellen"))}</th><th>${esc(tx("Lieferant"))}</th><th>✓</th></tr></thead><tbody>${tr}</tbody></table>
      <script>window.onload=function(){setTimeout(function(){window.print()},200)}</script></body></html>`);
    w.document.close(); addPrintBar(w);
  }
  function csv() {
    const q = (v) => `"${String(v == null ? "" : v).replace(/"/g, '""')}"`;
    const head = [tx("Untereinheit"), tx("Artikel"), tx("Artikel-Code"), tx("Bestand am Hauptlagerplatz"), tx("Bestellen"), tx("Einheit"), tx("Lieferant")];
    const lines = sorted(chosen).map((x) => [unitName, x.it.name, x.it.code, fmtQty(x.it, atMain(x.it)), x.qty.replace(".", ","), orderUnit(x.it), x.supplier].map(q).join(";"));
    const blob = new Blob(["\ufeff" + [head.map(q).join(";"), ...lines].join("\r\n")], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = `${tx("Bestellliste")}-${String(unitName || "").replace(/[^\w\-äöüÄÖÜß]+/g, "_").slice(0, 30)}.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }
  async function markAll() {
    setMsg(null);
    if (!chosen.length) return;
    for (const x of chosen) { const n = num(x.qty); if (!(n > 0)) return setMsg({ kind: "err", text: tx("Bitte bei „{0}“ eine Menge größer als 0 eintragen.", x.it.name) }); }
    setBusy(true);
    // je Lieferant eine Bestellung (SQL 91)
    const groups = new Map();
    for (const x of chosen) { const sp = ctx.activeSups().find((y) => y.name.toLowerCase() === x.supplier.trim().toLowerCase()); const key = sp ? sp.id : `n:${x.supplier.trim().toLowerCase()}`;
      if (!groups.has(key)) groups.set(key, { supplier_id: sp ? sp.id : null, supplier_name: sp ? sp.name : x.supplier.trim() || null, lines: [] }); groups.get(key).lines.push({ item_id: x.it.id, qty: num(x.qty) }); }
    for (const g of groups.values()) { const r = await addToSupplierPO(ctx, g.supplier_id, g.supplier_name, g.lines); if (r.error) { setBusy(false); return setMsg({ kind: "err", text: errText(r.error) }); } }
    setBusy(false);
    await load(); onClose();
  }
  return (
    <Modal title={tx("Bestellliste: {0}", unitName)} onClose={onClose} wide>
      <div className="space-y-3" data-order-list>
        <p className="text-sm text-slate-600">{tx("Vorschlag: bis zur Zielmenge am Hauptlagerplatz (sonst bis zur Mindestmenge). Menge und Lieferant können Sie ändern. Der Lieferant kommt vom letzten Wareneingang.")}</p>
        <div className="overflow-x-auto rounded-xl border border-slate-200">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs text-slate-500"><tr><th className="p-2"></th><th className="p-2">{tx("Artikel")}</th><th className="p-2">{tx("Bestand")}</th><th className="p-2">{tx("Bestellen")}</th><th className="p-2">{tx("Lieferant")}</th></tr></thead>
            <tbody>
              {rows.map((x, i) => (
                <tr key={x.it.id} className="border-t border-slate-100">
                  <td className="p-2"><input type="checkbox" checked={x.on} onChange={(e) => setRow(i, "on", e.target.checked)} aria-label={x.it.name} /></td>
                  <td className="p-2"><b className="text-slate-800">{x.it.name}</b><span className="ml-1 font-mono text-xs text-slate-400">{x.it.code}</span></td>
                  <td className="p-2 text-rose-700">{fmtQty(x.it, atMain(x.it))}</td>
                  <td className="p-2"><span className="flex items-center gap-1"><input inputMode="decimal" className={`${inpBase} w-20`} value={x.qty} onChange={(e) => setRow(i, "qty", e.target.value)} />{orderUnit(x.it)}</span></td>
                  <td className="p-2"><input className={`${inpBase} w-44`} maxLength={120} value={x.supplier} onChange={(e) => setRow(i, "supplier", e.target.value)} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <Msg msg={msg} />
        <div className="flex flex-wrap items-center justify-end gap-2">
          <button type="button" className={btnLight} disabled={!chosen.length} onClick={print}><Printer size={15} />{tx("Drucken / PDF")}</button>
          <button type="button" className={btnLight} disabled={!chosen.length} onClick={csv}>{tx("Excel (CSV)")}</button>
          {ctx.canManage && <button type="button" className={btnPrimary} disabled={busy || !chosen.length} onClick={markAll} data-mark-all>🛒 {tx("Alle als „Bestellt“ markieren ({0})", chosen.length)}</button>}
        </div>
      </div>
    </Modal>
  );
}

// ---------- Bestellt (Skript 69, 28.11.2026): offene Bestellung je Artikel; Wareneingang schließt sie automatisch ----------
const orderUnit = (it) => tx(it.unit_mode === "content" ? it.content_name : it.pack_name);
// Schon nachgefragt? Text für die Warnung beim Anhaken (null = noch nie / lange her ist trotzdem ein Hinweis wert)
function fuInfo(ctx, poId) {
  const p = poId && (ctx.d.pos || []).find((x) => x.id === poId);
  if (!p || !p.followup_at) return null;
  return { po: p, days: -daysTo(isoDay(p.followup_at)), text: tx("{0} wurde am {1} schon nachgefragt ({2}×). Trotzdem noch einmal nachfragen?", p.po_no, dmyIso(isoDay(p.followup_at)), p.followup_count || 1) };
}
const fuRecent = (ctx, poId) => { const f = fuInfo(ctx, poId); return !!(f && f.days < (ctx.overdueDays || 7)); };
function OrderLine({ ctx, o, it }) {
  const ago = -daysTo(o.ordered_on);
  const po = o.po_id && (ctx.d.pos || []).find((p) => p.id === o.po_id);
  const fuAgo = po && po.followup_at ? -daysTo(isoDay(po.followup_at)) : null;
  const late = ago >= ctx.overdueDays && !(fuAgo != null && fuAgo < ctx.overdueDays); // nach einer Nachfrage erst wieder nach overdueDays erinnern
  return (
    <span className="block text-xs" data-order-line>
      🛒 {tx("Bestellt am {0}", dmyIso(o.ordered_on))}
      {o.qty ? ` · ${String(r2(Number(o.qty))).replace(".", ",")} ${orderUnit(it)}` : ""}
      {o.supplier ? ` · ${o.supplier}` : ""}
      {o.created_by_name ? ` · ${tx("von {0}", o.created_by_name)}` : ""}
      {o.note ? <span className="italic"> · {o.note}</span> : null}
      {late && <b className="ml-1 text-orange-700" data-order-late>⏰ {tx("seit {0} Tagen bestellt – bitte nachfragen", ago)}</b>}
      {po && po.followup_at && <b className="ml-1 text-blue-700" data-order-fu>✉ {tx("nachgefragt am {0}", dmyIso(isoDay(po.followup_at)))}{po.followup_count > 1 ? ` (${po.followup_count}×)` : ""}</b>}
    </span>
  );
}
function OrderDialog({ ctx, it, o, onClose }) {
  const { org, sb, load } = ctx;
  // 12.12.2026: hat der Artikel mehrere Lieferanten, muss einer bewusst gewählt werden; bei genau einem wird er vorgeschlagen
  const links = ctx.supsOf(it.id).filter((l) => { const x = ctx.supById(l.supplier_id); return x && !x.archived_at; });
  const only = links.length === 1 ? ctx.supById(links[0].supplier_id) : null;
  const [f, setF] = useState({ ordered_on: (o && o.ordered_on) || today(), qty: o && o.qty ? String(r2(Number(o.qty))).replace(".", ",") : "", supplier: (o && o.supplier) || (only ? only.name : ""),
    supplier_id: (o && o.supplier_id) || (o ? "" : only ? only.id : ""), price: o && o.price != null ? String(o.price).replace(".", ",") : "", note: (o && o.note) || "", order_no: (o && o.order_no) || "" });
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (k, v) => setF((p) => ({ ...p, [k]: v }));
  async function save() {
    setMsg(null);
    const qn = f.qty.trim() ? num(f.qty) : null;
    if (qn !== null && !(qn > 0)) return setMsg({ kind: "err", text: tx("Bitte eine Menge größer als 0 eintragen.") });
    if (!f.ordered_on || f.ordered_on > today()) return setMsg({ kind: "err", text: tx("Das Bestelldatum darf nicht in der Zukunft liegen.") });
    if (links.length > 1 && !f.supplier_id) return setMsg({ kind: "err", text: tx("Dieser Artikel hat mehrere Lieferanten – bitte einen wählen.") });
    setBusy(true);
    const pn = f.price.trim() ? num(f.price) : null;
    if (pn !== null && !(pn >= 0)) { setBusy(false); return setMsg({ kind: "err", text: tx("Bitte einen gültigen Preis eintragen.") }); }
    const sp = ctx.supById(f.supplier_id);
    const row = { ordered_on: f.ordered_on, qty: qn, supplier_id: sp ? sp.id : null, supplier: sp ? sp.name : f.supplier.trim() || null, price: pn, note: f.note.trim() || null, order_no: f.order_no.trim() || (o ? o.order_no : null) };
    const r = o ? await sb.from("inv_orders").update(row).eq("id", o.id) : await sb.from("inv_orders").insert({ ...row, org_id: org.orgId, item_id: it.id });
    if (!r.error) await notePrice(sb, it.id, row.supplier_id, pn, qn);
    if (!r.error && o && o.po_id && sp) await sb.from("inv_pos").update({ supplier_id: sp.id }).eq("id", o.po_id).is("supplier_id", null); // alter Kopf ohne Lieferant
    setBusy(false);
    if (r.error) return setMsg({ kind: "err", text: errText(r.error) });
    await load(); onClose();
  }
  async function undo() {
    if (!window.confirm(tx("Bestellung zurücknehmen? Der Hinweis wird wieder rot."))) return;
    setBusy(true);
    const r = await sb.from("inv_orders").update({ closed_at: new Date().toISOString(), closed_reason: "cancelled" }).eq("id", o.id);
    setBusy(false);
    if (r.error) return setMsg({ kind: "err", text: errText(r.error) });
    await load(); onClose();
  }
  return (
    <Modal title={tx("Bestellt: {0}", it.name)} onClose={onClose}>
      <div className="space-y-3" data-order-dialog>
        <p className="text-sm text-slate-600">{tx("Der Hinweis wird gelb, damit alle sehen: ist bestellt. Beim Wareneingang dieses Artikels wird die Bestellung automatisch erledigt.")}</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block"><span className={lbl}>{tx("Bestellt am")}</span><input type="date" className={inp} value={f.ordered_on} max={today()} onChange={(e) => set("ordered_on", e.target.value)} /></label>
          <label className="block"><span className={lbl}>{tx("Menge ({0}) – optional", orderUnit(it))}</span><input inputMode="decimal" className={inp} value={f.qty} onChange={(e) => set("qty", e.target.value)} /></label>
          <label className="block sm:col-span-2"><span className={lbl}>{links.length > 1 ? tx("Lieferant * ({0} Lieferanten für diesen Artikel)", links.length) : tx("Lieferant – optional")}</span>
            {ctx.activeSups().length > 0
              ? <select className={inp} value={f.supplier_id} onChange={(e) => set("supplier_id", e.target.value)} data-order-sup>
                  <option value="">{links.length > 1 ? tx("– bitte wählen –") : tx("– ohne –")}</option>
                  {[...ctx.supsOf(it.id).map((l) => ctx.supById(l.supplier_id)).filter((x) => x && !x.archived_at), ...ctx.activeSups().filter((x) => !ctx.supsOf(it.id).some((l) => l.supplier_id === x.id))].map((x) => {
                    const l = ctx.supsOf(it.id).find((y) => y.supplier_id === x.id);
                    return <option key={x.id} value={x.id}>{l && l.preferred ? "★ " : ""}{x.name}{l && l.order_no ? ` · ${tx("Art.-Nr.")} ${l.order_no}` : ""}{!l ? ` (${tx("anderer Lieferant")})` : ""}</option>; })}
                </select>
              : <input className={inp} maxLength={120} value={f.supplier} onChange={(e) => set("supplier", e.target.value)} />}</label>
          <label className="block"><span className={lbl}>{tx("Bestell-Nr.")}</span><input className={inp} maxLength={40} value={f.order_no} onChange={(e) => set("order_no", e.target.value)} placeholder={tx("automatisch")} data-order-no /></label>
          <label className="block"><span className={lbl}>{tx("Preis gesamt (€) – optional")}</span><input inputMode="decimal" className={inp} value={f.price} onChange={(e) => set("price", e.target.value)} data-order-price /></label>
          <label className="block"><span className={lbl}>{tx("Notiz – optional")}</span><input className={inp} maxLength={300} value={f.note} onChange={(e) => set("note", e.target.value)} placeholder={tx("z. B. Bestell-Nr. oder Liefertermin")} /></label>
        </div>
        <Msg msg={msg} />
        <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
          {o && <button type="button" className="mr-auto text-sm text-rose-700 underline" disabled={busy} onClick={undo}>{tx("Bestellung zurücknehmen")}</button>}
          <button type="button" className={btnLight} onClick={onClose}>{tx("Abbrechen")}</button>
          <button type="button" className={btnPrimary} disabled={busy} onClick={save}>{tx("Speichern")}</button>
        </div>
      </div>
    </Modal>
  );
}

// ---------- Lieferanten, Bestellungen, Reklamationen (12.12.2026, Skript 87) ----------
const REK_KIND = [["damage", "Transportschaden", "Transport damage"], ["quantity", "Mengenabweichung", "Quantity discrepancy"], ["wrong", "Falschlieferung", "Wrong item delivered"], ["late", "Lieferverzug", "Late delivery"], ["expiry", "Restlaufzeit zu kurz", "Shelf life too short"], ["quality", "Qualitätsmangel", "Quality defect"], ["suggestion", "Verbesserungsvorschlag", "Suggestion for improvement"], ["other", "Sonstiges", "Other"]];
const REK_REMEDY = [["replace", "Ersatzlieferung", "a replacement delivery"], ["credit", "Gutschrift", "a credit note"], ["deliver", "Nachlieferung", "delivery of the missing quantity"], ["statement", "Stellungnahme", "your statement"], ["info", "Nur zur Kenntnis", "–"]];
const supName = (ctx, id, fallback) => { const x = id && ctx.supById(id); return x ? x.name : fallback || ""; };
const eur = (n) => (n == null || !Number.isFinite(Number(n)) ? "–" : Number(n).toLocaleString("de-DE", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " €");
// Letzter echter Preis je Bestelleinheit (aus Bestellung oder Angebot) – wird beim Artikel angezeigt, nicht von Hand eingegeben
async function notePrice(sb, itemId, supId, total, qty) {
  if (!supId || total == null || !(Number(qty) > 0)) return;
  try { await sb.from("inv_item_suppliers").update({ price: Math.round((Number(total) / Number(qty)) * 100) / 100 }).eq("item_id", itemId).eq("supplier_id", supId); } catch (e) { /* nur Anzeige */ }
}
const isoDay = (ts) => (ts ? String(ts).slice(0, 10) : "");
const leadDays = (o) => (o.received_at && o.ordered_on ? Math.max(0, Math.round((new Date(isoDay(o.received_at) + "T12:00:00") - new Date(o.ordered_on + "T12:00:00")) / 86400000)) : null);

// Formeller Text der Reklamation (DE oder EN, je nach Lieferant)
// E-Mails an Lieferanten immer in DEREN Sprache (nicht in der Sprache der Oberfläche): Datum und Einheiten
const dateL = (iso, en) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || "")); return m ? (en ? `${m[3]}/${m[2]}/${m[1]}` : `${m[3]}.${m[2]}.${m[1]}`) : ""; };
const unitL = (it, en) => (it ? txTo(en ? "en" : "de", it.unit_mode === "content" ? it.content_name : it.pack_name) : "");
const qtyL = (it, q, en) => { const n = String(r2(Number(q) || 0)).replace(".", en ? "." : ","); if (!it) return n; return `${n} ${txTo(en ? "en" : "de", it.unit_mode === "package" ? it.pack_name : it.content_name)}`; };
function complaintMail({ c, sup, item, move, orgName, userName, lang }) {
  const en = lang === "en";
  const k = REK_KIND.find((x) => x[0] === c.kind) || REK_KIND[7];
  const r = REK_REMEDY.find((x) => x[0] === c.remedy) || REK_REMEDY[4];
  const delDate = move ? dateL(isoDay(move.at), en) : null;
  const ref = c.ref_no || (en ? "(assigned when saved)" : "(wird beim Speichern vergeben)");
  const head = en
    ? `Complaint${delDate ? ` – delivery of ${delDate}` : ""}${move && move.delivery_note ? `, delivery note ${move.delivery_note}` : ""}${sup.customer_no ? ` · Customer no. ${sup.customer_no}` : ""}`
    : `Reklamation${delDate ? ` – Lieferung vom ${delDate}` : ""}${move && move.delivery_note ? `, Lieferschein ${move.delivery_note}` : ""}${sup.customer_no ? ` · Kunden-Nr. ${sup.customer_no}` : ""}`;
  const subject = c.kind === "suggestion" ? (en ? `Suggestion${sup.customer_no ? ` · Customer no. ${sup.customer_no}` : ""}` : `Verbesserungsvorschlag${sup.customer_no ? ` · Kunden-Nr. ${sup.customer_no}` : ""}`) : head;
  const rows = [];
  const add = (de, eng, v) => { if (v) rows.push(`${en ? eng : de} ${v}`); };
  add("Artikel:", "Item:", item ? `${item.name}${c.order_no ? (en ? ` (your item no. ${c.order_no})` : ` (Ihre Art.-Nr. ${c.order_no})`) : ""}` : null);
  add("Lot / Verfall:", "Lot / expiry:", move && (move.lot || move.expiry) ? `${move.lot || "–"} / ${move.expiry ? dateL(move.expiry, en) : "–"}` : null);
  add("Gelieferte Menge:", "Quantity delivered:", move && item ? qtyL(item, move.qty, en) : null);
  add("Betroffene Menge:", "Quantity affected:", c.affected);
  add("Art der Abweichung:", "Type of issue:", en ? k[2] : k[1]);
  add("Beschreibung:", "Description:", c.description);
  const ask = c.remedy === "info"
    ? (en ? "We are informing you of this for your records." : "Wir teilen Ihnen dies zur Kenntnis mit.")
    : (en ? `We kindly ask for ${r[2]}${c.due_on ? ` and a short reply by ${dateL(c.due_on, en)}` : ""}.` : `Wir bitten um ${r[1]}${c.due_on ? ` sowie um eine kurze Rückmeldung bis zum ${dateL(c.due_on, en)}` : ""}.`);
  const intro = c.kind === "suggestion"
    ? (en ? "we would like to share the following suggestion with you:" : "wir möchten Ihnen folgenden Verbesserungsvorschlag mitteilen:")
    : (en ? "during the goods receipt inspection of the above delivery we found the following issue:" : "bei der Wareneingangsprüfung der oben genannten Lieferung haben wir folgende Abweichung festgestellt:");
  const text = [
    en ? (sup.contact ? `Dear ${sup.contact},` : "Dear Sir or Madam,") : (sup.contact ? `Guten Tag ${sup.contact},` : "Sehr geehrte Damen und Herren,"),
    "", intro, "", ...rows, "", ask, `${en ? "Our reference" : "Unsere Referenz"}: ${ref}${sup.supplier_no ? (en ? ` · Your supplier no. with us: ${sup.supplier_no}` : ` · Ihre Lieferanten-Nr. bei uns: ${sup.supplier_no}`) : ""}`,
    "", en ? "Kind regards" : "Mit freundlichen Grüßen", userName || "", orgName || "",
  ].join("\n");
  return { subject, text };
}

function SupplierDialog({ ctx, sup, onClose, onSaved }) {
  const { org, sb, load } = ctx;
  const [f, setF] = useState({ name: "", customer_no: "", supplier_no: "", email: "", phone: "", contact: "", lang: "de", notes: "", vat_id: "", website: "", street: "", zip_city: "", country: "", contact_role: "", contact_email: "", contact_phone: "", ...(sup || {}) });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const set = (k, v) => setF((p) => ({ ...p, [k]: v }));
  async function save(e) {
    e.preventDefault();
    if (!String(f.name || "").trim()) return setMsg({ kind: "err", text: tx("Bitte den Namen eintragen.") });
    for (const k of ["email", "contact_email"]) if (f[k] && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(f[k]).trim())) return setMsg({ kind: "err", text: tx("Bitte eine gültige E-Mail-Adresse eintragen.") });
    setBusy(true);
    const row = { name: f.name, customer_no: f.customer_no, supplier_no: f.supplier_no, email: f.email, phone: f.phone, contact: f.contact, lang: f.lang, notes: f.notes,
      vat_id: f.vat_id, website: f.website, street: f.street, zip_city: f.zip_city, country: f.country, contact_role: f.contact_role, contact_email: f.contact_email, contact_phone: f.contact_phone };
    const r = sup ? await sb.from("inv_suppliers").update(row).eq("id", sup.id).select("id").single() : await sb.from("inv_suppliers").insert({ ...row, org_id: org.orgId }).select("id").single();
    setBusy(false);
    if (r.error) return setMsg({ kind: "err", text: /inv_suppliers_name|duplicate/i.test(r.error.message || "") ? tx("Diesen Lieferanten gibt es schon.") : errText(r.error) });
    await load(); onSaved(r.data.id);
  }
  const F = (k, label, props = {}) => <label className="block"><span className={lbl}>{tx(label)}</span><input className={inp} value={f[k] || ""} onChange={(e) => set(k, e.target.value)} {...props} /></label>;
  return (
    <Modal title={sup ? tx("Lieferant bearbeiten") : tx("Neuer Lieferant")} onClose={onClose}>
      <form onSubmit={save} className="space-y-3" data-supplier-form>
        <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">{tx("Firma")}</div>
        {F("name", "Firmenname *", { maxLength: 120, autoFocus: true })}
        <div className="grid gap-3 sm:grid-cols-2">
          {F("customer_no", "Unsere Kundennummer bei ihnen", { maxLength: 60 })}
          {F("supplier_no", "Lieferanten-Nr. (bei uns)", { maxLength: 60 })}
          {F("vat_id", "USt-IdNr. / TRN", { maxLength: 40 })}
          {F("website", "Webseite", { maxLength: 200 })}
        </div>
        <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">{tx("Adresse")}</div>
        {F("street", "Straße und Nr.", { maxLength: 160 })}
        <div className="grid gap-3 sm:grid-cols-2">
          {F("zip_city", "PLZ und Ort", { maxLength: 120 })}
          {F("country", "Land", { maxLength: 80 })}
        </div>
        <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">{tx("Kontakt der Firma")}</div>
        <div className="grid gap-3 sm:grid-cols-2">
          {F("email", "E-Mail (für Bestellungen und Reklamationen)", { type: "email", maxLength: 200 })}
          {F("phone", "Telefon", { maxLength: 60 })}
        </div>
        <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">{tx("Ansprechpartner:in")}</div>
        <div className="grid gap-3 sm:grid-cols-2">
          {F("contact", "Name", { maxLength: 120 })}
          {F("contact_role", "Funktion", { maxLength: 80 })}
          {F("contact_email", "Direkte E-Mail", { type: "email", maxLength: 200 })}
          {F("contact_phone", "Direkte Telefonnummer / Handy", { maxLength: 60 })}
          <label className="block"><span className={lbl}>{tx("Sprache für E-Mails")}</span><select className={inp} value={f.lang} onChange={(e) => set("lang", e.target.value)}><option value="de">Deutsch</option><option value="en">English</option></select></label>
        </div>
        <label className="block"><span className={lbl}>{tx("Notiz")}</span><textarea className={inp} rows={2} maxLength={1000} value={f.notes || ""} onChange={(e) => set("notes", e.target.value)} /></label>
        <Msg msg={msg} />
        <div className="flex justify-end gap-2"><button type="button" className={btnLight} onClick={onClose}>{tx("Abbrechen")}</button><button type="submit" className={btnPrimary} disabled={busy}>{busy ? tx("Speichert …") : tx("Speichern")}</button></div>
      </form>
    </Modal>
  );
}

// Reklamation / Rückmeldung an einen Lieferanten
function ComplaintDialog({ ctx, init, onClose, onSaved }) {
  const { org, sb, d } = ctx;
  const [f, setF] = useState({ supplier_id: init.supplier_id || "", item_id: init.item_id || "", kind: "damage", remedy: "replace", affected: "", due_on: "", description: "" });
  const [mail, setMail] = useState(null); // { subject, text } – bearbeitet
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const set = (k, v) => { setF((p) => ({ ...p, [k]: v })); setMail(null); };
  const sup = ctx.supById(f.supplier_id);
  const item = d.items.find((x) => x.id === f.item_id) || null;
  const move = init.move || null;
  const link = item && sup ? (d.itemSups || []).find((x) => x.item_id === item.id && x.supplier_id === sup.id) : null;
  const userName = (org.session && org.session.user && ((org.session.user.user_metadata || {}).full_name || org.session.user.email)) || "";
  const draft = sup ? complaintMail({ c: { ...f, order_no: link && link.order_no }, sup, item, move, orgName: org.orgName, userName, lang: sup.lang }) : null;
  const cur = mail || draft;
  async function save(send) {
    setMsg(null);
    if (!sup) return setMsg({ kind: "err", text: tx("Bitte einen Lieferanten wählen.") });
    if (!String(f.description).trim()) return setMsg({ kind: "err", text: tx("Bitte kurz beschreiben, was nicht gestimmt hat.") });
    if (send && !sup.email) return setMsg({ kind: "err", text: tx("Für diesen Lieferanten ist keine E-Mail-Adresse eingetragen.") });
    setBusy(true);
    const ins = await sb.from("inv_complaints").insert({ org_id: org.orgId, supplier_id: sup.id, item_id: item ? item.id : null, item_name: item ? item.name : null, move_id: move ? move.id : null,
      kind: f.kind, remedy: f.remedy, affected: f.affected.trim() || null, due_on: f.due_on || null, description: f.description.trim(), mail_subject: cur.subject, mail_text: cur.text }).select("id, ref_no").single();
    if (ins.error) { setBusy(false); return setMsg({ kind: "err", text: errText(ins.error) }); }
    // Referenz-Nr. kennt erst die Datenbank → in den Text einsetzen
    const fix = (t) => t.replace("(wird beim Speichern vergeben)", ins.data.ref_no).replace("(assigned when saved)", ins.data.ref_no);
    const subject = fix(cur.subject), text = fix(cur.text);
    await sb.from("inv_complaints").update({ mail_subject: subject, mail_text: text }).eq("id", ins.data.id);
    if (send) {
      const token = org.session && org.session.access_token;
      try {
        const res = await fetch("/api/lager/reklamation", { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: JSON.stringify({ id: ins.data.id, subject, text }) });
        const j = await res.json().catch(() => ({}));
        if (!res.ok || !j.ok) { setBusy(false); setMsg({ kind: "err", text: tx("Gespeichert ({0}), aber die E-Mail ging nicht raus: {1}", ins.data.ref_no, j.error || res.status) }); return; }
      } catch (e) { setBusy(false); setMsg({ kind: "err", text: tx("Gespeichert ({0}), aber die E-Mail ging nicht raus: {1}", ins.data.ref_no, String(e.message || e)) }); return; }
    }
    setBusy(false); onSaved(ins.data.ref_no, send);
  }
  return (
    <Modal title={tx("Reklamation / Rückmeldung an Lieferanten")} onClose={onClose} wide>
      <div className="space-y-3" data-complaint-form>
        {move && <p className="text-sm text-slate-600">{tx("Lieferung vom {0}", dmy(new Date(move.at)))}{item ? ` · ${item.name} · ${fmtQty(item, move.qty)}` : ""}{move.delivery_note ? ` · ${tx("LS")} ${move.delivery_note}` : ""}</p>}
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block"><span className={lbl}>{tx("Lieferant")} *</span>
            <select className={inp} value={f.supplier_id} onChange={(e) => set("supplier_id", e.target.value)} data-rek-sup>
              <option value="">{tx("– bitte wählen –")}</option>
              {ctx.activeSups().map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </select></label>
          <label className="block"><span className={lbl}>{tx("Artikel")}</span>
            <select className={inp} value={f.item_id} onChange={(e) => set("item_id", e.target.value)} disabled={!!move}>
              <option value="">{tx("– ohne Artikel –")}</option>
              {d.items.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </select></label>
          <label className="block"><span className={lbl}>{tx("Art der Abweichung")}</span>
            <select className={inp} value={f.kind} onChange={(e) => set("kind", e.target.value)} data-rek-kind>{REK_KIND.map(([k, de]) => <option key={k} value={k}>{tx(de)}</option>)}</select></label>
          <label className="block"><span className={lbl}>{tx("Gewünschte Lösung")}</span>
            <select className={inp} value={f.remedy} onChange={(e) => set("remedy", e.target.value)} data-rek-remedy>{REK_REMEDY.map(([k, de]) => <option key={k} value={k}>{tx(de)}</option>)}</select></label>
          <label className="block"><span className={lbl}>{tx("Betroffene Menge")}</span><input className={inp} maxLength={60} value={f.affected} onChange={(e) => set("affected", e.target.value)} placeholder={item ? tx("z. B. 3 {0}", orderUnit(item)) : ""} /></label>
          <label className="block"><span className={lbl}>{tx("Antwort erbeten bis")}</span><input type="date" className={inp} value={f.due_on} min={today()} onChange={(e) => set("due_on", e.target.value)} /></label>
        </div>
        <label className="block"><span className={lbl}>{tx("Beschreibung")} *</span><textarea className={inp} rows={3} maxLength={3000} value={f.description} onChange={(e) => set("description", e.target.value)} data-rek-desc /></label>
        {cur && (
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3" data-rek-preview>
            <div className="mb-1 text-xs text-slate-500">{tx("Vorschau der E-Mail – Sie können den Text ändern")}{sup.email ? ` · ${tx("An")}: ${sup.email}` : ""}</div>
            <input className={`${inp} mb-2 font-medium`} value={cur.subject} onChange={(e) => setMail({ ...cur, subject: e.target.value })} />
            <textarea className={`${inp} font-mono text-[12.5px]`} rows={14} value={cur.text} onChange={(e) => setMail({ ...cur, text: e.target.value })} />
            {mail && <button type="button" className="mt-1 text-xs text-slate-600 underline" onClick={() => setMail(null)}>{tx("Text neu aus den Angaben erstellen")}</button>}
          </div>)}
        <Msg msg={msg} />
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className={btnLight} onClick={onClose}>{tx("Abbrechen")}</button>
          <button type="button" className={btnLight} disabled={busy} onClick={() => save(false)} data-rek-save>{tx("Nur speichern")}</button>
          <button type="button" className={btnPrimary} disabled={busy || !sup || !sup.email} onClick={() => save(true)} title={sup && !sup.email ? tx("Für diesen Lieferanten ist keine E-Mail-Adresse eingetragen.") : undefined} data-rek-send>{busy ? tx("Sendet …") : tx("Speichern und per E-Mail senden")}</button>
        </div>
      </div>
    </Modal>
  );
}

function SuppliersView({ ctx }) {
  const { org, sb, d, load } = ctx;
  const [arch, setArch] = useState(false);
  const [openId, setOpenId] = useState(null);
  const [dlg, setDlg] = useState(null);
  const [q, setQ] = useState("");
  const list = (d.suppliers || []).filter((x) => !!x.archived_at === arch && (!q || x.name.toLowerCase().includes(q.toLowerCase())));
  const itemsOf = (id) => (d.itemSups || []).filter((x) => x.supplier_id === id).length;
  if (openId) return <SupplierPage ctx={ctx} id={openId} onBack={() => setOpenId(null)} />;
  return (
    <div className="space-y-3" data-suppliers-view>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" aria-pressed={!arch} onClick={() => setArch(false)} className={`rounded-full border px-3 py-1 text-sm ${!arch ? "border-slate-800 bg-slate-800 text-white" : "border-slate-300 bg-white text-slate-700"}`}>{tx("Aktiv ({0})", (d.suppliers || []).filter((x) => !x.archived_at).length)}</button>
        <button type="button" aria-pressed={arch} onClick={() => setArch(true)} className={`rounded-full border px-3 py-1 text-sm ${arch ? "border-slate-800 bg-slate-800 text-white" : "border-slate-300 bg-white text-slate-700"}`}>{tx("Archiv ({0})", (d.suppliers || []).filter((x) => x.archived_at).length)}</button>
        <input className={`${inpBase} w-56`} placeholder={tx("Suchen …")} value={q} onChange={(e) => setQ(e.target.value)} />
        {ctx.canManage && <button type="button" className={`${btnPrimary} ml-auto`} onClick={() => setDlg({})} data-add-supplier><Plus size={15} />{tx("Lieferant")}</button>}
      </div>
      {!list.length && <div className={`${card} text-sm text-slate-600`}>{arch ? tx("Keine archivierten Lieferanten.") : tx("Noch keine Lieferanten. Mit „+ Lieferant“ anlegen.")}</div>}
      {list.length > 0 && (
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
          {list.map((x) => (
            <button key={x.id} type="button" className="flex w-full items-center gap-3 border-b border-slate-100 px-4 py-2.5 text-left text-sm last:border-0 hover:bg-slate-50" onClick={() => setOpenId(x.id)} data-supplier-row>
              <span className="min-w-0 flex-1"><span className="font-medium text-slate-800">{x.name}</span>
                <span className="block text-xs text-slate-500">{[x.customer_no && `${tx("Kunden-Nr.")} ${x.customer_no}`, x.supplier_no && `${tx("Lief.-Nr.")} ${x.supplier_no}`, tx("{0} Artikel", itemsOf(x.id)), x.email].filter(Boolean).join(" · ")}</span></span>
              <span className="text-slate-400" aria-hidden="true">›</span>
            </button>))}
        </div>)}
      {dlg && <SupplierDialog ctx={ctx} onClose={() => setDlg(null)} onSaved={(id) => { setDlg(null); setOpenId(id); }} />}
    </div>
  );
}

function SupplierPage({ ctx, id, onBack }) {
  const { org, sb, d, load } = ctx;
  const sup = ctx.supById(id);
  const [orders, setOrders] = useState(null);
  const [moves, setMoves] = useState(null);
  const [rek, setRek] = useState(null);
  const [edit, setEdit] = useState(false);
  const [newRek, setNewRek] = useState(false);
  const [rev, setRev] = useState(0);
  const [msg, setMsg] = useState(null);
  useEffect(() => {
    let alive = true;
    Promise.all([
      sb.from("inv_orders").select("*").eq("org_id", org.orgId).eq("supplier_id", id).order("ordered_on", { ascending: false }).limit(500),
      sb.from("inv_moves").select("id, at, item_id, qty, lot, expiry, delivery_note, supplier, voided_at").eq("org_id", org.orgId).eq("kind", "in").eq("supplier_id", id).is("voided_at", null).order("at", { ascending: false }).limit(500),
      sb.from("inv_complaints").select("*").eq("org_id", org.orgId).eq("supplier_id", id).order("created_at", { ascending: false }),
    ]).then(([o, m, c]) => { if (!alive) return; setOrders(o.data || []); setMoves(m.data || []); setRek(c.data || []); });
    return () => { alive = false; };
  }, [sb, org.orgId, id, rev]);
  if (!sup) return <div className={card}>{tx("Lieferant nicht gefunden.")} <button type="button" className="underline" onClick={onBack}>{tx("Zurück")}</button></div>;
  const itemOf = (iid) => d.items.find((x) => x.id === iid);
  const yearAgo = new Date(Date.now() - 365 * 86400000).toISOString().slice(0, 10);
  const o12 = (orders || []).filter((o) => o.ordered_on >= yearAgo && o.closed_reason !== "cancelled");
  const got = o12.filter((o) => o.received_at);
  const avg = got.length ? Math.round(got.reduce((a, o) => a + leadDays(o), 0) / got.length) : null;
  const onTime = got.length ? Math.round((got.filter((o) => leadDays(o) <= (ctx.overdueDays || 7)).length / got.length) * 100) : null;
  const spend = o12.reduce((a, o) => a + (Number(o.price) || 0), 0);
  const rek12 = (rek || []).filter((c) => isoDay(c.created_at) >= yearAgo);
  const checked = rek12.filter((c) => c.status !== "open");
  // Lieferungen ohne Bestellung zusätzlich zeigen
  const orderMoves = new Set((orders || []).map((o) => o.received_move).filter(Boolean));
  const loose = (moves || []).filter((m) => !orderMoves.has(m.id));
  async function archive() {
    if (!window.confirm(sup.archived_at ? tx("„{0}“ wieder aktivieren?", sup.name) : tx("„{0}“ archivieren? Er wird nicht mehr vorgeschlagen, sein Verlauf bleibt erhalten.", sup.name))) return;
    const r = await sb.from("inv_suppliers").update({ archived_at: sup.archived_at ? null : new Date().toISOString() }).eq("id", sup.id);
    if (r.error) return setMsg({ kind: "err", text: /inv_suppliers_name|duplicate/i.test(r.error.message || "") ? tx("Es gibt schon einen aktiven Lieferanten mit diesem Namen.") : errText(r.error) });
    await load();
  }
  async function setStatus(c, status) {
    const r = await sb.from("inv_complaints").update({ status }).eq("id", c.id);
    if (r.error) return setMsg({ kind: "err", text: errText(r.error) });
    setRev((x) => x + 1);
  }
  const rows = [
    ...(orders || []).map((o) => ({ k: "o" + o.id, date: o.ordered_on, item: itemOf(o.item_id), qty: o.qty, o })),
    ...loose.map((m) => ({ k: "m" + m.id, date: isoDay(m.at), item: itemOf(m.item_id), qty: null, m })),
  ].sort((a, b) => (b.date || "").localeCompare(a.date || ""));
  const KIND_T = Object.fromEntries(REK_KIND.map(([k, de]) => [k, de]));
  function csv() {
    const q = (v) => `"${String(v == null ? "" : v).replace(/"/g, '""')}"`;
    const head = [tx("Bestellt am"), tx("Artikel"), tx("Menge bestellt"), tx("Geliefert am"), tx("Menge geliefert"), tx("Lieferzeit (Tage)"), tx("Preis (€)"), tx("Status")];
    const lines = rows.map((r) => r.o
      ? [dmyIso(r.date), r.item ? r.item.name : "?", r.o.qty == null ? "" : String(r2(r.o.qty)).replace(".", ","), r.o.received_at ? dmyIso(isoDay(r.o.received_at)) : "", r.o.received_qty == null ? "" : String(r2(r.o.received_qty)).replace(".", ","), leadDays(r.o) ?? "", r.o.price == null ? "" : String(r.o.price).replace(".", ","), r.o.closed_reason === "cancelled" ? tx("storniert") : r.o.received_at ? tx("geliefert") : tx("offen")]
      : ["", r.item ? r.item.name : "?", "", dmyIso(r.date), String(r2(r.m.qty)).replace(".", ","), "", "", tx("Lieferung ohne Bestellung")]);
    const blob = new Blob(["﻿" + [head.map(q).join(";"), ...lines.map((l) => l.map(q).join(";"))].join("\r\n")], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = `Lieferant-${sup.name.replace(/[^\w-]+/g, "_")}.csv`; a.click();
  }
  const dotC = { open: "#F59E0B", better: "#16A34A", not_better: "#DC2626" };
  return (
    <div className="space-y-4" data-supplier-page>
      <button type="button" className={btnLight} onClick={onBack}>‹ {tx("Lieferanten")}</button>
      <div className={card}>
        <div className="flex flex-wrap items-start gap-2">
          <div className="min-w-0 flex-1">
            <div className="text-lg font-semibold text-slate-800">{sup.name}{sup.archived_at && <span className={`${chip} ml-2 border-slate-300 text-slate-600`}>{tx("archiviert")}</span>}</div>
            <div className="text-sm text-slate-600">{[sup.customer_no && `${tx("Unsere Kunden-Nr.")}: ${sup.customer_no}`, sup.supplier_no && `${tx("Lieferanten-Nr.")}: ${sup.supplier_no}`].filter(Boolean).join(" · ")}</div>
            {(sup.street || sup.zip_city || sup.country) && <div className="text-xs text-slate-500">{[sup.street, sup.zip_city, sup.country].filter(Boolean).join(", ")}</div>}
            <div className="text-xs text-slate-500">{[sup.email, sup.phone, sup.website, sup.vat_id && `${tx("USt-IdNr.")} ${sup.vat_id}`, sup.lang === "en" ? "English" : "Deutsch"].filter(Boolean).join(" · ")}</div>
            {sup.contact && <div className="text-xs text-slate-600">{tx("Ansprechpartner:in")}: {[sup.contact, sup.contact_role, sup.contact_email, sup.contact_phone].filter(Boolean).join(" · ")}</div>}
            {sup.notes && <div className="mt-1 text-xs text-slate-500">{sup.notes}</div>}
          </div>
          {ctx.canManage && <div className="flex flex-wrap gap-2">
            <button type="button" className={btnLight} onClick={() => setEdit(true)}><PencilLine size={14} />{tx("Bearbeiten")}</button>
            <button type="button" className={btnLight} onClick={archive} data-supplier-archive>{sup.archived_at ? tx("Wieder aktivieren") : tx("Archivieren")}</button>
          </div>}
        </div>
        <Msg msg={msg} />
        <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4" data-supplier-kpis>
          {[[tx("Bestellungen (12 Monate)"), o12.length], [tx("Ø Lieferzeit"), avg == null ? "–" : tx("{0} Tage", avg)], [tx("Pünktlich (≤ {0} Tage)", ctx.overdueDays || 7), onTime == null ? "–" : `${onTime} %`], [tx("Einkauf (12 Monate)"), spend ? eur(spend) : "–"]].map(([l, v]) => (
            <div key={l} className="rounded-lg bg-slate-50 px-3 py-2"><div className="text-xs text-slate-500">{l}</div><div className="text-lg font-semibold text-slate-800">{v}</div></div>))}
        </div>
      </div>

      <div className={card}>
        <div className="mb-2 flex flex-wrap items-center gap-2"><span className="flex-1 text-sm font-semibold text-slate-800">{tx("Reklamationen und Rückmeldungen")}</span>
          {rek12.length > 0 && <span className="text-xs text-slate-500">{tx("12 Monate: {0} · besser geworden: {1} von {2}", rek12.length, checked.filter((c) => c.status === "better").length, checked.length)}</span>}
          {ctx.canManage && !sup.archived_at && <button type="button" className={btnLight} onClick={() => setNewRek(true)} data-new-complaint><Plus size={14} />{tx("Reklamation")}</button>}</div>
        {rek && !rek.length && <p className="text-sm text-slate-500">{tx("Noch keine.")}</p>}
        <ul>{(rek || []).map((c) => (
          <li key={c.id} className="flex flex-wrap items-start gap-x-3 gap-y-1 border-t border-slate-100 py-2 text-sm first:border-0" data-complaint-row={c.status}>
            <Dot c={dotC[c.status]} />
            <span className="min-w-0 flex-1"><span className="font-medium">{c.ref_no}</span> · {dmyIso(isoDay(c.created_at))} · {tx(KIND_T[c.kind] || c.kind)}{c.item_name ? ` · ${c.item_name}` : ""}
              {c.description && <span className="block text-slate-600">„{c.description.length > 160 ? c.description.slice(0, 160) + " …" : c.description}“</span>}
              <span className="block text-xs text-slate-500">{c.sent_at ? tx("per E-Mail gesendet am {0}", dmyIso(isoDay(c.sent_at))) : tx("nur gespeichert")} · {c.status === "open" ? tx("noch offen") : `${c.status === "better" ? tx("Besser geworden") : tx("Nicht besser")} – ${tx("geprüft {0} von {1}", dmyIso(isoDay(c.checked_at)), c.checked_by_name || "?")}`}</span></span>
            {ctx.canManage && (c.status === "open"
              ? <span className="flex flex-wrap gap-1.5"><button type="button" className="rounded-lg border border-emerald-300 bg-white px-2 py-1 text-xs text-emerald-700 hover:bg-emerald-50" onClick={() => setStatus(c, "better")} data-rek-better>✓ {tx("Besser geworden")}</button><button type="button" className="rounded-lg border border-rose-300 bg-white px-2 py-1 text-xs text-rose-700 hover:bg-rose-50" onClick={() => setStatus(c, "not_better")}>✗ {tx("Nicht besser")}</button></span>
              : <button type="button" className="text-xs text-slate-500 underline" onClick={() => setStatus(c, "open")}>{tx("wieder öffnen")}</button>)}
          </li>))}</ul>
      </div>

      <div className={card}>
        <div className="mb-2 flex flex-wrap items-center gap-2"><span className="flex-1 text-sm font-semibold text-slate-800">{tx("Verlauf: Bestellungen und Lieferungen")}</span>
          <button type="button" className={btnLight} onClick={csv} disabled={!rows.length}>{tx("Excel (CSV)")}</button></div>
        {orders && !rows.length && <p className="text-sm text-slate-500">{tx("Noch keine Bestellungen oder Lieferungen.")}</p>}
        {rows.length > 0 && <div className="overflow-x-auto"><table className="w-full text-sm" data-supplier-history>
          <thead className="text-left text-xs text-slate-500"><tr><th className="py-1 pr-3">{tx("Bestellt am")}</th><th className="pr-3">{tx("Artikel")}</th><th className="pr-3 text-right">{tx("Menge")}</th><th className="pr-3">{tx("Geliefert")}</th><th className="text-right">{tx("Preis")}</th></tr></thead>
          <tbody>{rows.map((r) => r.o ? (
            <tr key={r.k} className="border-t border-slate-100">
              <td className="py-1.5 pr-3">{dmyIso(r.date)}</td><td className="pr-3">{r.item ? r.item.name : "?"}</td>
              <td className="pr-3 text-right">{r.o.qty != null && r.item ? `${String(r2(r.o.qty)).replace(".", ",")} ${orderUnit(r.item)}` : "–"}</td>
              <td className="pr-3">{r.o.closed_reason === "cancelled" ? <span className="text-slate-400">{tx("storniert")}</span> : r.o.received_at
                ? <span className="inline-flex items-center gap-1.5"><Dot c={leadDays(r.o) <= (ctx.overdueDays || 7) ? "#16A34A" : "#DC2626"} />{dmyIso(isoDay(r.o.received_at))} ({tx("{0} T.", leadDays(r.o))}){r.o.qty != null && r.o.received_qty != null && Number(r.o.received_qty) < Number(r.o.qty) && r.item ? ` · ${tx("Teil: {0} von {1}", fmtQty(r.item, r.o.received_qty), fmtQty(r.item, r.o.qty))}` : ""}</span>
                : <span className="inline-flex items-center gap-1.5"><Dot c="#F59E0B" />{tx("offen")}</span>}</td>
              <td className="text-right">{r.o.price != null ? eur(r.o.price) : "–"}</td>
            </tr>) : (
            <tr key={r.k} className="border-t border-slate-100 text-slate-600">
              <td className="py-1.5 pr-3">–</td><td className="pr-3">{r.item ? r.item.name : "?"}</td><td className="pr-3 text-right">–</td>
              <td className="pr-3">{dmyIso(r.date)} · {r.item ? fmtQty(r.item, r.m.qty) : r.m.qty} <span className="text-xs text-slate-400">({tx("ohne Bestellung")})</span></td><td className="text-right">–</td>
            </tr>))}</tbody></table></div>}
      </div>
      {edit && <SupplierDialog ctx={ctx} sup={sup} onClose={() => setEdit(false)} onSaved={() => setEdit(false)} />}
      {newRek && <ComplaintDialog ctx={ctx} init={{ supplier_id: sup.id }} onClose={() => setNewRek(false)} onSaved={(ref, sent) => { setNewRek(false); setMsg({ kind: "ok", text: sent ? tx("{0} gespeichert und per E-Mail gesendet.", ref) : tx("{0} gespeichert.", ref) }); setRev((x) => x + 1); }} />}
    </div>
  );
}

// ---------- Bestellung als Beleg mit mehreren Positionen (12.12.2026, SQL 91) ----------
async function createPO(sb, orgId, head, lines) {
  const h = await sb.from("inv_pos").insert({ org_id: orgId, supplier_id: head.supplier_id || null, supplier_name: head.supplier_name || null, wanted_by: head.wanted_by || null, note: head.note || null, rfq_id: head.rfq_id || null }).select("*").single();
  if (h.error) return { error: h.error };
  if (lines.length) {
    const r = await sb.from("inv_orders").insert(lines.map((l) => ({ org_id: orgId, po_id: h.data.id, item_id: l.item_id, ordered_on: today(), qty: l.qty, price: l.price == null ? null : l.price, note: l.note || null, rfq_id: head.rfq_id || null })));
    if (r.error) return { error: r.error };
  }
  return { po: h.data };
}
// Positionen einer Bestellung (auch abgeschlossene) – aus der Datenbank
async function loadPoLines(sb, poId) {
  const r = await sb.from("inv_orders").select("*").eq("po_id", poId).order("created_at");
  return r.error ? [] : r.data || [];
}
// Zustand: offen / teilweise / vollständig / storniert
function poState(po, lines) {
  if (po.status === "cancelled") return "cancelled";
  const act = lines.filter((l) => l.closed_reason !== "cancelled");
  if (!act.length) return "cancelled";
  if (act.every((l) => l.closed_at)) return "done";
  if (act.some((l) => Number(l.received_qty || 0) > 0 || l.closed_at)) return "partial";
  return "open";
}
const PO_STATE = { open: ["offen", "bg-slate-100 text-slate-700"], partial: ["teilweise geliefert", "bg-amber-100 text-amber-900"], done: ["vollständig geliefert", "bg-emerald-100 text-emerald-800"], cancelled: ["storniert", "bg-rose-100 text-rose-800"] };
function PoBadge({ state }) { const [t, c] = PO_STATE[state] || PO_STATE.open; return <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${c}`} data-po-state={state}>{tx(t)}</span>; }

function poMail({ po, lines, items, sup, orgName, userName, lang, links }) {
  const en = lang === "en"; const itemOf = (id) => items.find((x) => x.id === id);
  const rows = lines.filter((l) => l.closed_reason !== "cancelled").map((l, i) => { const it = itemOf(l.item_id); const art = (links || []).find((x) => x.item_id === l.item_id && x.supplier_id === po.supplier_id);
    return `${i + 1}. ${it ? it.name : "?"}${art && art.order_no ? ` (${en ? "your item no." : "Ihre Art.-Nr."} ${art.order_no})` : ""} – ${String(r2(Number(l.qty || 0))).replace(".", en ? "." : ",")} ${unitL(it, en)}${l.price != null ? ` – ${eur(l.price)}` : ""}`; });
  const subject = en ? `Purchase order ${po.po_no}${sup && sup.customer_no ? ` · Customer no. ${sup.customer_no}` : ""}` : `Bestellung ${po.po_no}${sup && sup.customer_no ? ` · Kunden-Nr. ${sup.customer_no}` : ""}`;
  const text = [
    en ? (sup && sup.contact ? `Dear ${sup.contact},` : "Dear Sir or Madam,") : (sup && sup.contact ? `Guten Tag ${sup.contact},` : "Sehr geehrte Damen und Herren,"), "",
    en ? `we hereby order the following items (our order no. ${po.po_no}):` : `hiermit bestellen wir folgende Artikel (unsere Bestell-Nr. ${po.po_no}):`, "",
    ...rows, "",
    ...(po.wanted_by ? [en ? `Requested delivery date: ${dateL(po.wanted_by, en)}` : `Gewünschter Liefertermin: ${dateL(po.wanted_by, en)}`] : []),
    ...(po.note ? [`${en ? "Note:" : "Hinweis:"} ${po.note}`] : []),
    en ? `Please state our order no. ${po.po_no} on the delivery note and invoice.` : `Bitte geben Sie unsere Bestell-Nr. ${po.po_no} auf Lieferschein und Rechnung an.`,
    "", en ? "Kind regards" : "Mit freundlichen Grüßen", userName || "", orgName || "",
  ];
  return { subject, text: text.join("\n") };
}

async function printPO(ctx, po, lines) {
  const { org, d } = ctx;
  const w = window.open("", "_blank");
  if (!w) { window.alert(tx("Das Druckfenster wurde blockiert. Bitte Pop-ups für diese Seite erlauben.")); return; }
  const lh = await loadLetterhead(org.supabase, org.orgId);
  const sup = ctx.supById(po.supplier_id);
  const en = sup && sup.lang === "en"; const T = (k, ...a) => txTo(en ? "en" : "de", k, ...a); // Beleg in der Sprache des Lieferanten
  const esc = (v) => String(v == null ? "" : v).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const act = lines.filter((l) => l.closed_reason !== "cancelled");
  const withPrice = act.some((l) => l.price != null);
  const total = act.reduce((a, l) => a + (l.price != null ? Number(l.price) : 0), 0);
  const tr = act.map((l, i) => { const it = d.items.find((x) => x.id === l.item_id); const art = (d.itemSups || []).find((x) => x.item_id === l.item_id && x.supplier_id === po.supplier_id);
    return `<tr><td>${i + 1}</td><td>${esc(it ? it.name : "?")}${it && it.code ? `<div class="c">${esc(it.code)}</div>` : ""}</td><td>${esc(art && art.order_no ? art.order_no : "")}</td><td class="n">${esc(String(r2(Number(l.qty || 0))).replace(".", ","))} ${esc(it ? unitL(it, en) : "")}</td>${withPrice ? `<td class="n r">${l.price != null ? esc(eur(l.price)) : ""}</td>` : ""}</tr>`; }).join("");
  const supAddr = sup ? [sup.name, sup.contact ? `${T("z. Hd.")} ${sup.contact}` : "", sup.street, sup.zip_city, sup.country].filter(Boolean) : [po.supplier_name || ""];
  const foot = footerParts(lh, org.orgName).map(esc).join(" · ");
  w.document.open();
  w.document.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(po.po_no)}</title><style>
    @page{size:A4;margin:16mm 16mm 20mm}body{font:10.5pt Arial,sans-serif;color:#0f172a;margin:0}
    .hd{display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:10mm}.hd img{max-height:18mm;max-width:65mm}
    .addr{font-size:10pt;line-height:1.45;min-height:28mm}.meta{font-size:9.5pt;line-height:1.6;text-align:right}
    h1{font-size:16pt;margin:0 0 4mm}table{width:100%;border-collapse:collapse;margin-top:3mm}th{text-align:left;font-size:9pt;color:#475569;border-bottom:1px solid #94a3b8;padding:2mm}
    td{border-bottom:1px solid #e2e8f0;padding:2.2mm 2mm;vertical-align:top}.c{font:8.5pt monospace;color:#64748b}.n{white-space:nowrap}.r{text-align:right}
    .tot td{border:none;font-weight:bold}.note{margin-top:6mm;font-size:10pt}.ft{position:fixed;bottom:0;left:0;right:0;font-size:8pt;color:#64748b;border-top:1px solid #cbd5e1;padding-top:2mm}
    </style></head><body>
    <div class="hd"><div class="addr">${supAddr.map(esc).join("<br>")}</div><div>${lh && lh.logo ? `<img src="${lh.logo}" alt="">` : `<b>${esc((lh && lh.name) || org.orgName)}</b>`}
      <div class="meta">${esc(T("Bestell-Nr."))}: <b>${esc(po.po_no)}</b><br>${esc(T("Datum"))}: ${esc(dateL(po.ordered_on, en))}${sup && sup.customer_no ? `<br>${esc(T("Unsere Kunden-Nr."))}: ${esc(sup.customer_no)}` : ""}${po.wanted_by ? `<br>${esc(T("Liefertermin"))}: ${esc(dateL(po.wanted_by, en))}` : ""}</div></div></div>
    <h1>${esc(T("Bestellung"))} ${esc(po.po_no)}</h1>
    <table><thead><tr><th>#</th><th>${esc(T("Artikel"))}</th><th>${esc(T("Art.-Nr."))}</th><th>${esc(T("Menge"))}</th>${withPrice ? `<th class="r">${esc(T("Preis"))}</th>` : ""}</tr></thead><tbody>${tr}</tbody>
    ${withPrice ? `<tfoot><tr class="tot"><td></td><td></td><td></td><td class="r">${esc(T("Summe"))}</td><td class="n r">${esc(eur(total))}</td></tr></tfoot>` : ""}</table>
    ${po.note ? `<div class="note">${esc(po.note)}</div>` : ""}
    <div class="note">${esc(T("Bitte geben Sie unsere Bestell-Nr. {0} auf Lieferschein und Rechnung an.", po.po_no))}</div>
    <div class="ft">${foot}</div>
    <script>window.onload=function(){setTimeout(function(){window.print()},250)}</script></body></html>`);
  w.document.close(); addPrintBar(w);
}

// Mehrere Artikel auf einmal bestellen (12.12.2026): je Lieferant EINE Bestellung – in eine noch nicht gesendete Bestellung
// desselben Lieferanten hinein (gleicher Artikel: Menge wird addiert), sonst neue Bestellung. Senden danach nur, wenn gewünscht.
async function addToSupplierPO(ctx, supId, supName, lines) {
  const { org, sb, d } = ctx;
  const ex = (d.pos || []).find((p) => p.status === "open" && !p.sent_at && p.by_user && (supId ? p.supplier_id === supId : !p.supplier_id && (p.supplier_name || "") === (supName || "")));
  if (!ex) return createPO(sb, org.orgId, { supplier_id: supId || null, supplier_name: supId ? null : supName || null }, lines);
  const have = await loadPoLines(sb, ex.id);
  for (const l of lines) {
    const o = have.find((x) => x.item_id === l.item_id && !x.closed_at);
    const r = o ? await sb.from("inv_orders").update({ qty: r2(Number(o.qty || 0) + Number(l.qty)) }).eq("id", o.id)
      : await sb.from("inv_orders").insert({ org_id: org.orgId, po_id: ex.id, item_id: l.item_id, ordered_on: today(), qty: l.qty, price: l.price == null ? null : l.price });
    if (r.error) return { error: r.error };
  }
  return { po: ex, merged: true };
}

function MultiOrderDialog({ ctx, items, sugQty, onClose, onDone }) {
  const { d } = ctx;
  const [rows, setRows] = useState(() => items.map((it) => { const sp = ctx.prefSup(it.id); return { it, qty: String(sugQty(it)), sup: sp ? sp.id : "" }; }));
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const setRow = (id, p) => setRows((rs) => rs.map((r) => (r.it.id === id ? { ...r, ...p } : r)));
  const groups = new Map(); for (const r of rows) { if (!groups.has(r.sup)) groups.set(r.sup, []); groups.get(r.sup).push(r); }
  const target = (sid) => (sid ? (d.pos || []).find((p) => p.status === "open" && !p.sent_at && p.by_user && p.supplier_id === sid) : null);
  async function save() {
    setMsg(null);
    for (const r of rows) { if (!r.sup) return setMsg({ kind: "err", text: tx("Bitte für „{0}“ einen Lieferanten wählen.", r.it.name) }); if (!(num(r.qty) > 0)) return setMsg({ kind: "err", text: tx("Bitte bei „{0}“ eine Menge größer als 0 eintragen.", r.it.name) }); }
    setBusy(true); const out = [];
    for (const [sid, rs] of groups) {
      const res = await addToSupplierPO(ctx, sid, null, rs.map((r) => ({ item_id: r.it.id, qty: num(r.qty) })));
      if (res.error) { setBusy(false); return setMsg({ kind: "err", text: errText(res.error) }); }
      out.push(res.po);
    }
    setBusy(false); onDone(out);
  }
  return (
    <Modal title={tx("{0} Artikel bestellen", rows.length)} onClose={onClose} wide>
      <div className="space-y-3" data-multi-order>
        <p className="text-sm text-slate-600">{tx("Je Lieferant entsteht EINE Bestellung. Gibt es beim Lieferanten schon eine noch nicht gesendete Bestellung, kommen die Artikel dort hinzu. Gesendet wird erst, wenn Sie es möchten.")}</p>
        {[...groups.entries()].map(([sid, rs]) => { const sp = ctx.supById(sid); const t = target(sid); return (
          <div key={sid || "none"} className="rounded-xl border border-slate-200" data-multi-group>
            <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 bg-slate-50 px-3 py-2 text-sm">
              <span className="font-semibold">{sp ? sp.name : tx("Lieferant fehlt")}</span>
              {sid && <span className="text-xs text-slate-500">→ {t ? tx("kommt zu {0} (noch nicht gesendet)", t.po_no) : tx("neue Bestellung")}</span>}
            </div>
            <ul>{rs.map((r) => { const links = ctx.supsOf(r.it.id).map((l) => ctx.supById(l.supplier_id)).filter((x) => x && !x.archived_at); return (
              <li key={r.it.id} className="flex flex-wrap items-center gap-2 border-b border-slate-100 px-3 py-2 text-sm last:border-0">
                <span className="min-w-0 flex-1 font-medium">{r.it.name}</span>
                <select className={`${inpBase} w-44`} value={r.sup} onChange={(e) => setRow(r.it.id, { sup: e.target.value })} aria-label={tx("Lieferant")} data-multi-sup>
                  <option value="">{tx("– Lieferant wählen –")}</option>
                  {links.length > 0 && <optgroup label={tx("Für diesen Artikel")}>{links.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</optgroup>}
                  <optgroup label={tx("Alle Lieferanten")}>{ctx.activeSups().filter((x) => !links.some((y) => y.id === x.id)).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</optgroup>
                </select>
                <span className="flex items-center gap-1"><input className={`${inpBase} w-20`} inputMode="decimal" value={r.qty} onChange={(e) => setRow(r.it.id, { qty: e.target.value })} aria-label={tx("Menge")} /><span className="text-xs text-slate-500">{orderUnit(r.it)}</span></span>
              </li>); })}</ul>
          </div>); })}
        <Msg msg={msg} />
        <div className="flex justify-end gap-2">
          <button type="button" className={btnLight} onClick={onClose}>{tx("Abbrechen")}</button>
          <button type="button" className={btnPrimary} disabled={busy} onClick={save} data-multi-save>{busy ? tx("Speichert …") : tx("Speichern")}</button>
        </div>
      </div>
    </Modal>
  );
}

// Nachfrage bei überfälligen Bestellungen (12.12.2026, SQL 93): angehakte Positionen → je Lieferant EINE E-Mail
function followupMail({ sup, groups, items, orgName, userName }) {
  const en = sup && sup.lang === "en";
  const itemOf = (id) => items.find((x) => x.id === id);
  const nos = groups.map((g) => g.po_no).filter(Boolean);
  const lines = [];
  for (const g of groups) {
    lines.push(en ? `- Order ${g.po_no || ""} of ${dateL(g.ordered_on, true)}:` : `- Bestellung ${g.po_no || ""} vom ${dateL(g.ordered_on, false)}:`);
    for (const l of g.lines) { const it = itemOf(l.item_id); const rest = l.qty != null ? Math.max(0, Number(l.qty) - Number(l.received_qty || 0)) : null;
      lines.push(`   · ${it ? it.name : "?"}${rest != null ? ` – ${en ? "open" : "offen"} ${String(r2(rest)).replace(".", en ? "." : ",")} ${unitL(it, en)}` : ""}`); }
  }
  const subject = (en ? `Follow-up: order${nos.length > 1 ? "s" : ""} ${nos.join(", ")}` : `Nachfrage zu Bestellung${nos.length > 1 ? "en" : ""} ${nos.join(", ")}`) + (sup && sup.customer_no ? (en ? ` · Customer no. ${sup.customer_no}` : ` · Kunden-Nr. ${sup.customer_no}`) : "");
  const text = [
    en ? (sup && sup.contact ? `Dear ${sup.contact},` : "Dear Sir or Madam,") : (sup && sup.contact ? `Guten Tag ${sup.contact},` : "Sehr geehrte Damen und Herren,"), "",
    en ? "we have not yet received (all of) the following orders:" : "zu folgenden Bestellungen haben wir die Ware noch nicht (vollständig) erhalten:", "",
    ...lines, "",
    en ? "Please let us know the delivery date or deliver the open items as soon as possible." : "Bitte teilen Sie uns den Liefertermin mit bzw. liefern Sie die offene Ware schnellstmöglich.",
    "", en ? "Kind regards" : "Mit freundlichen Grüßen", userName || "", orgName || "",
  ].join("\n");
  return { subject, text };
}

function FollowUpDialog({ ctx, lines, onClose, onDone }) {
  const { org, d } = ctx;
  const userName = (org.session && org.session.user && ((org.session.user.user_metadata || {}).full_name || org.session.user.email)) || "";
  const bySup = new Map(); const noSup = [];
  for (const l of lines) { if (!l.supplier_id) { noSup.push(l); continue; } if (!bySup.has(l.supplier_id)) bySup.set(l.supplier_id, []); bySup.get(l.supplier_id).push(l); }
  const build = (sid, ls) => { const pm = new Map(); for (const l of ls) { const k = l.po_id || l.id; if (!pm.has(k)) pm.set(k, { po_id: l.po_id, po_no: l.order_no, ordered_on: l.ordered_on, lines: [] }); pm.get(k).lines.push(l); }
    const groups = [...pm.values()]; return { sid, groups, ...followupMail({ sup: ctx.supById(sid), groups, items: d.items, orgName: org.orgName, userName }) }; };
  // heute schon nachgefragt? → nicht vorausgewählt (doppeltes Senden vermeiden)
  const todayDone = (ls) => ls.some((l) => { const p = l.po_id && (d.pos || []).find((x) => x.id === l.po_id); return p && p.followup_at && isoDay(p.followup_at) === today(); });
  const [mails, setMails] = useState(() => [...bySup.entries()].map(([sid, ls]) => ({ ...build(sid, ls), today: todayDone(ls), on: !!(ctx.supById(sid) || {}).email && !todayDone(ls) })));
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const setM = (sid, p) => setMails((ms) => ms.map((m) => (m.sid === sid ? { ...m, ...p } : m)));
  async function send() {
    setMsg(null); const todo = mails.filter((m) => m.on);
    if (!todo.length) return setMsg({ kind: "err", text: tx("Bitte mindestens einen Lieferanten ankreuzen.") });
    const again = todo.flatMap((m) => m.groups.map((g) => fuInfo(ctx, g.po_id))).filter((f) => f && f.days < (ctx.overdueDays || 7));
    if (again.length && !window.confirm(tx("Achtung: Bei {0} wurde vor Kurzem schon nachgefragt. Die E-Mail geht dann noch einmal an den Lieferanten. Wirklich senden?", again.map((f) => f.po.po_no).join(", ")))) return;
    setBusy(true); const fails = [];
    for (const m of todo) { const sp = ctx.supById(m.sid);
      const e = await mailApi(org, { type: "followup", id: m.sid, pos: m.groups.map((g) => g.po_id).filter(Boolean), subject: m.subject, text: m.text });
      if (e) fails.push(`${sp ? sp.name : "?"}: ${e}`); }
    setBusy(false);
    if (fails.length) return setMsg({ kind: "err", text: tx("Nicht gesendet: {0}", fails.join("; ")) });
    onDone(todo.length);
  }
  return (
    <Modal title={tx("Beim Lieferanten nachfragen")} onClose={onClose} wide>
      <div className="space-y-3" data-followup>
        <p className="text-sm text-slate-600">{tx("Je Lieferant eine E-Mail mit allen angehakten Bestellungen. Text vor dem Senden änderbar. Antworten gehen an Ihre E-Mail-Adresse.")}</p>
        {noSup.length > 0 && <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">{tx("{0} Position(en) ohne Lieferant – dafür kann keine E-Mail gesendet werden.", noSup.length)}</p>}
        {mails.map((m) => { const sp = ctx.supById(m.sid); return (
          <div key={m.sid} className="rounded-xl border border-slate-200" data-followup-group>
            <label className="flex flex-wrap items-center gap-2 border-b border-slate-100 bg-slate-50 px-3 py-2 text-sm">
              <input type="checkbox" className="h-4 w-4" checked={m.on} disabled={!(sp && sp.email)} onChange={(e) => setM(m.sid, { on: e.target.checked })} />
              <span className="font-semibold">{sp ? sp.name : "?"}</span>
              <span className="text-xs text-slate-500">{sp && sp.email ? sp.email : tx("keine E-Mail")}</span>
              <span className="ml-auto text-xs text-slate-500">{m.groups.map((g) => g.po_no).join(", ")}</span>
              {m.today && <span className="w-full text-xs font-semibold text-amber-800">⚠ {tx("Heute schon nachgefragt – nur senden, wenn wirklich nötig.")}</span>}
            </label>
            {m.on && <div className="space-y-2 p-3">
              <input className={inp} value={m.subject} onChange={(e) => setM(m.sid, { subject: e.target.value })} />
              <textarea className={`${inp} min-h-[12rem] font-mono text-[12.5px]`} value={m.text} onChange={(e) => setM(m.sid, { text: e.target.value })} />
            </div>}
          </div>); })}
        <Msg msg={msg} />
        <div className="flex justify-end gap-2">
          <button type="button" className={btnLight} onClick={onClose}>{tx("Abbrechen")}</button>
          <button type="button" className={btnPrimary} disabled={busy || !mails.some((m) => m.on)} onClick={send} data-followup-send>{busy ? tx("Sendet …") : tx("Nachfrage senden ({0})", mails.filter((m) => m.on).length)}</button>
        </div>
      </div>
    </Modal>
  );
}

// Neue Bestellung / Bestellung bearbeiten
function PODialog({ ctx, po, init, suggest, onClose, onSaved }) {
  const { org, sb, d } = ctx;
  const [head, setHead] = useState({ supplier_id: (po && po.supplier_id) || (init && init.supplier_id) || "", wanted_by: (po && po.wanted_by) || "", note: (po && po.note) || "" });
  const [lines, setLines] = useState(() => (init && init.lines ? init.lines : []).map((l, k) => ({ k, id: null, item_id: l.item_id, qty: l.qty != null ? String(l.qty).replace(".", ",") : "", price: "" })));
  const [old, setOld] = useState([]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  useEffect(() => { if (!po) return; loadPoLines(sb, po.id).then((ls) => { setOld(ls); setLines(ls.filter((l) => l.closed_reason !== "cancelled").map((l) => ({ k: l.id, id: l.id, item_id: l.item_id, qty: l.qty != null ? String(r2(Number(l.qty))).replace(".", ",") : "", price: l.price != null ? String(l.price).replace(".", ",") : "", got: Number(l.received_qty || 0), closed: !!l.closed_at }))); }); }, [po, sb]);
  const supItems = head.supplier_id ? (d.itemSups || []).filter((x) => x.supplier_id === head.supplier_id).map((x) => x.item_id) : [];
  const act = d.items.filter((x) => x.active);
  const first = act.filter((x) => supItems.includes(x.id)), rest = act.filter((x) => !supItems.includes(x.id));
  const itemOf = (id) => d.items.find((x) => x.id === id);
  const setLine = (k, p) => setLines((ls) => ls.map((l) => (l.k === k ? { ...l, ...p } : l)));
  const openPOs = !po && head.supplier_id ? (d.pos || []).filter((x) => x.supplier_id === head.supplier_id && x.status === "open" && !x.sent_at) : [];
  // noch nicht gesendete Bestellung beim selben Lieferanten: neue Artikel standardmäßig dort anhängen (eine Bestellung pro Lieferant)
  const unsentOf = (sid) => (!po && sid ? (d.pos || []).filter((x) => x.supplier_id === sid && x.status === "open" && !x.sent_at) : []);
  const [addTo, setAddTo] = useState(() => { const u = unsentOf((init && init.supplier_id) || ""); return u.length ? u[0].id : ""; });
  const more = (suggest || []).filter((x) => head.supplier_id && x.supplier_id === head.supplier_id && !lines.some((l) => l.item_id === x.item_id));
  async function save() {
    setMsg(null);
    if (!head.supplier_id) return setMsg({ kind: "err", text: tx("Bitte einen Lieferanten wählen.") });
    const ls = lines.filter((l) => l.item_id);
    if (!ls.length) return setMsg({ kind: "err", text: tx("Bitte mindestens einen Artikel eintragen.") });
    for (const l of ls) { if (!(num(l.qty) > 0)) return setMsg({ kind: "err", text: tx("Bitte bei „{0}“ eine Menge größer als 0 eintragen.", (itemOf(l.item_id) || {}).name || "?") });
      if (l.price.trim() && !(num(l.price) >= 0)) return setMsg({ kind: "err", text: tx("Bitte einen gültigen Preis eintragen.") }); }
    const ids = ls.map((l) => l.item_id); if (new Set(ids).size !== ids.length) return setMsg({ kind: "err", text: tx("Jeder Artikel nur einmal pro Bestellung.") });
    setBusy(true);
    const price = (l) => (l.price.trim() ? num(l.price) : null);
    let poRow = po;
    if (!po && addTo) poRow = (d.pos || []).find((x) => x.id === addTo);
    if (!poRow) {
      const r = await createPO(sb, org.orgId, { supplier_id: head.supplier_id, wanted_by: head.wanted_by, note: head.note }, ls.map((l) => ({ item_id: l.item_id, qty: num(l.qty), price: price(l) })));
      setBusy(false);
      if (r.error) return setMsg({ kind: "err", text: errText(r.error) });
      for (const l of ls) await notePrice(sb, l.item_id, head.supplier_id, price(l), num(l.qty));
      return onSaved(r.po);
    }
    const u = po ? await sb.from("inv_pos").update({ supplier_id: head.supplier_id, wanted_by: head.wanted_by || null, note: head.note.trim() || null }).eq("id", poRow.id) : { error: null };
    if (u.error) { setBusy(false); return setMsg({ kind: "err", text: errText(u.error) }); }
    const have = po ? old : await loadPoLines(sb, poRow.id);
    for (const l of ls) {
      const ex = l.id ? have.find((x) => x.id === l.id) : have.find((x) => x.item_id === l.item_id && !x.closed_at);
      const r = ex ? await sb.from("inv_orders").update({ qty: num(l.qty), price: price(l) }).eq("id", ex.id)
        : await sb.from("inv_orders").insert({ org_id: org.orgId, po_id: poRow.id, item_id: l.item_id, ordered_on: today(), qty: num(l.qty), price: price(l) });
      if (r.error) { setBusy(false); return setMsg({ kind: "err", text: errText(r.error) }); }
      await notePrice(sb, l.item_id, head.supplier_id, price(l), num(l.qty));
    }
    if (po) for (const x of old.filter((x) => !x.closed_at && !ls.some((l) => l.id === x.id))) {
      if (Number(x.received_qty || 0) > 0) continue; // schon teilweise geliefert: bleibt
      await sb.from("inv_orders").update({ closed_at: new Date().toISOString(), closed_reason: "cancelled" }).eq("id", x.id);
    }
    setBusy(false); onSaved(poRow);
  }
  return (
    <Modal title={po ? tx("Bestellung {0} bearbeiten", po.po_no) : tx("Neue Bestellung")} onClose={onClose} wide>
      <div className="space-y-3" data-po-form>
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="block sm:col-span-2"><span className={lbl}>{tx("Lieferant")} *</span>
            <select className={inp} value={head.supplier_id} onChange={(e) => { setHead({ ...head, supplier_id: e.target.value }); const u = unsentOf(e.target.value); setAddTo(u.length ? u[0].id : ""); }} data-po-sup>
              <option value="">{tx("– bitte wählen –")}</option>{ctx.activeSups().map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
          <label className="block"><span className={lbl}>{tx("Gewünschter Liefertermin")}</span><input type="date" className={inp} value={head.wanted_by || ""} min={today()} onChange={(e) => setHead({ ...head, wanted_by: e.target.value })} /></label>
          {openPOs.length > 0 && <label className="block sm:col-span-3"><span className={lbl}>{tx("Es gibt schon eine noch nicht gesendete Bestellung bei diesem Lieferanten – dort hinzufügen?")}</span>
            <select className={inp} value={addTo} onChange={(e) => setAddTo(e.target.value)} data-po-addto><option value="">{tx("Nein – neue Bestellung")}</option>{openPOs.map((x) => <option key={x.id} value={x.id}>{x.po_no} · {dmyIso(x.ordered_on)}</option>)}</select></label>}
        </div>
        <div className="overflow-x-auto rounded-xl border border-slate-200">
          <table className="w-full text-sm" data-po-lines>
            <thead className="bg-slate-50 text-left text-xs text-slate-500"><tr><th className="p-2">{tx("Artikel")}</th><th className="p-2">{tx("Menge")}</th><th className="p-2">{tx("Preis gesamt (€) – optional")}</th><th></th></tr></thead>
            <tbody>{lines.map((l) => { const it = itemOf(l.item_id); return (
              <tr key={l.k} className="border-t border-slate-100">
                <td className="p-2"><select className={`${inpBase} w-full min-w-[12rem]`} value={l.item_id || ""} disabled={!!l.id} onChange={(e) => setLine(l.k, { item_id: e.target.value })} data-po-item>
                  <option value="">{tx("– Artikel wählen –")}</option>
                  {first.length > 0 && <optgroup label={tx("Von diesem Lieferanten")}>{first.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</optgroup>}
                  <optgroup label={first.length ? tx("Weitere Artikel") : tx("Artikel")}>{rest.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</optgroup></select>
                  {l.got > 0 && <div className="mt-0.5 text-xs text-amber-700">{tx("schon erhalten: {0}", String(r2(l.got)).replace(".", ","))}</div>}</td>
                <td className="p-2"><span className="flex items-center gap-1"><input className={`${inpBase} w-20`} inputMode="decimal" value={l.qty} onChange={(e) => setLine(l.k, { qty: e.target.value })} data-po-qty /><span className="text-xs text-slate-500">{it ? orderUnit(it) : ""}</span></span></td>
                <td className="p-2"><input className={`${inpBase} w-24`} inputMode="decimal" value={l.price} onChange={(e) => setLine(l.k, { price: e.target.value })} /></td>
                <td className="p-2">{!(l.got > 0) && <button type="button" className="text-slate-400 hover:text-rose-600" aria-label={tx("Entfernen")} onClick={() => setLines(lines.filter((x) => x.k !== l.k))}><X size={15} /></button>}</td>
              </tr>); })}</tbody>
          </table>
        </div>
        {more.length > 0 && (
          <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2" data-po-suggest>
            <div className="mb-1.5 text-xs font-medium text-rose-800">{tx("Auch von diesem Lieferanten zu bestellen – mit in diese Bestellung:")}</div>
            <div className="flex flex-wrap gap-1.5">
              {more.map((x) => { const it = itemOf(x.item_id); return it ? <button key={x.item_id} type="button" className="rounded-full border border-rose-300 bg-white px-2.5 py-1 text-xs text-rose-800 hover:bg-rose-100" onClick={() => setLines((ls) => [...ls, { k: Date.now() + Math.random(), id: null, item_id: x.item_id, qty: String(x.qty), price: "" }])} data-po-suggest-add>+ {it.name} ({x.qty} {orderUnit(it)})</button> : null; })}
              {more.length > 1 && <button type="button" className="rounded-full bg-rose-700 px-2.5 py-1 text-xs font-semibold text-white" onClick={() => setLines((ls) => [...ls, ...more.map((x, i) => ({ k: Date.now() + i, id: null, item_id: x.item_id, qty: String(x.qty), price: "" }))])} data-po-suggest-all>{tx("Alle hinzufügen")}</button>}
            </div>
          </div>)}
        <button type="button" className={btnLight} onClick={() => setLines([...lines, { k: Date.now(), id: null, item_id: "", qty: "", price: "" }])} data-po-add><Plus size={14} />{tx("Position")}</button>
        <label className="block"><span className={lbl}>{tx("Hinweis an den Lieferanten – optional")}</span><input className={inp} maxLength={1000} value={head.note} onChange={(e) => setHead({ ...head, note: e.target.value })} /></label>
        <Msg msg={msg} />
        <div className="flex justify-end gap-2">
          <button type="button" className={btnLight} onClick={onClose}>{tx("Abbrechen")}</button>
          <button type="button" className={btnPrimary} disabled={busy} onClick={save} data-po-save>{busy ? tx("Speichert …") : tx("Speichern")}</button>
        </div>
      </div>
    </Modal>
  );
}

// Bestellung ansehen: Positionen, Lieferstand, Lieferscheine, PDF, Senden
function PODetail({ ctx, po, onClose, onChanged, onEdit }) {
  const { org, sb, d } = ctx;
  const [lines, setLines] = useState(null);
  const [docs, setDocs] = useState([]);
  const [mail, setMail] = useState(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const [rev, setRev] = useState(0);
  useEffect(() => { let alive = true; loadPoLines(sb, po.id).then((ls) => { if (alive) setLines(ls); });
    sb.from("inv_delivery_docs").select("id, ls_no, ls_date, created_at, files, status").eq("po_id", po.id).order("created_at").then((r) => { if (alive) setDocs(r.error ? [] : r.data || []); });
    return () => { alive = false; }; }, [po.id, sb, rev]);
  const sup = ctx.supById(po.supplier_id);
  const userName = (org.session && org.session.user && ((org.session.user.user_metadata || {}).full_name || org.session.user.email)) || "";
  const itemOf = (id) => d.items.find((x) => x.id === id);
  const nf = (n) => String(r2(Number(n || 0))).replace(".", ",");
  const state = lines ? poState(po, lines) : "open";
  function startMail() { setMail(poMail({ po, lines: lines || [], items: d.items, sup, orgName: org.orgName, userName, lang: sup && sup.lang, links: d.itemSups })); }
  async function send() {
    setBusy(true); setMsg(null);
    const u = await sb.from("inv_pos").update({ mail_subject: mail.subject, mail_text: mail.text }).eq("id", po.id);
    const e = u.error ? errText(u.error) : await mailApi(org, { type: "po", id: po.id, subject: mail.subject, text: mail.text });
    setBusy(false);
    if (e) return setMsg({ kind: "err", text: e });
    setMail(null); setMsg({ kind: "ok", text: tx("Bestellung per E-Mail gesendet.") }); onChanged();
  }
  async function cancel() {
    if (!window.confirm(tx("Bestellung {0} stornieren? Schon gelieferte Positionen bleiben erhalten.", po.po_no))) return;
    const r = await sb.from("inv_pos").update({ status: "cancelled" }).eq("id", po.id);
    if (r.error) return setMsg({ kind: "err", text: errText(r.error) });
    onChanged(); onClose();
  }
  return (
    <Modal title={`${tx("Bestellung")} ${po.po_no}`} onClose={onClose} wide>
      <div className="space-y-3" data-po-detail>
        <div className="flex flex-wrap items-center gap-2 text-sm text-slate-600">
          <PoBadge state={state} /><span>{sup ? sup.name : po.supplier_name || "–"} · {tx("bestellt am {0}", dmyIso(po.ordered_on))}{po.wanted_by ? ` · ${tx("Liefertermin")} ${dmyIso(po.wanted_by)}` : ""}</span>
          <span className="text-xs text-slate-500">{po.sent_at ? `✉ ${tx("gesendet {0}", dmyIso(isoDay(po.sent_at)))}` : tx("noch nicht gesendet")}</span>
        </div>
        <div className="overflow-x-auto rounded-xl border border-slate-200">
          <table className="w-full text-sm" data-po-detail-lines>
            <thead className="bg-slate-50 text-left text-xs text-slate-500"><tr><th className="p-2">{tx("Artikel")}</th><th className="p-2 text-right">{tx("Bestellt")}</th><th className="p-2 text-right">{tx("Erhalten")}</th><th className="p-2 text-right">{tx("Offen")}</th><th className="p-2 text-right">{tx("Preis")}</th><th className="p-2"></th></tr></thead>
            <tbody>{(lines || []).map((l) => { const it = itemOf(l.item_id); const got = Number(l.received_qty || 0); const rest = l.qty != null ? Math.max(0, Number(l.qty) - got) : null;
              const st = l.closed_reason === "cancelled" && !got ? ["storniert", "text-rose-700"] : l.closed_at ? (rest > 0 ? ["abgeschlossen (Rest kommt nicht)", "text-slate-500"] : ["vollständig", "text-emerald-700"]) : got > 0 ? ["teilweise", "text-amber-700"] : ["offen", "text-slate-500"];
              return (<tr key={l.id} className="border-t border-slate-100"><td className="p-2">{it ? it.name : "?"}</td><td className="p-2 text-right">{nf(l.qty)} {it ? orderUnit(it) : ""}</td><td className="p-2 text-right">{nf(got)}</td>
                <td className={`p-2 text-right ${rest > 0 && !l.closed_at ? "font-semibold text-amber-700" : ""}`}>{rest == null ? "–" : nf(l.closed_at ? 0 : rest)}</td><td className="p-2 text-right">{l.price != null ? eur(l.price) : ""}</td><td className={`p-2 text-right text-xs ${st[1]}`}>{tx(st[0])}</td></tr>); })}</tbody>
          </table>
        </div>
        <div className="text-sm"><span className="text-xs font-medium text-slate-500">{tx("Lieferscheine")}: </span>
          {docs.length ? docs.map((x) => <button key={x.id} type="button" className="mr-2 underline" onClick={() => openDoc(sb, x.id)}>📄 {x.ls_no || tx("ohne Nr.")} ({dmyIso(x.ls_date || isoDay(x.created_at))})</button>) : <span className="text-slate-500">{tx("noch keine")}</span>}</div>
        {mail && (
          <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3" data-po-mail>
            <div className="text-xs text-slate-500">{tx("E-Mail an {0}", sup && sup.email ? `${sup.name} <${sup.email}>` : "?")}</div>
            <input className={inp} value={mail.subject} onChange={(e) => setMail({ ...mail, subject: e.target.value })} />
            <textarea className={`${inp} min-h-[14rem] font-mono text-[12.5px]`} value={mail.text} onChange={(e) => setMail({ ...mail, text: e.target.value })} />
            {!(sup && sup.email) && <p className="text-xs text-rose-700">{tx("Für diesen Lieferanten ist keine E-Mail-Adresse eingetragen (Menü „Lieferanten“).")}</p>}
            <div className="flex justify-end gap-2"><button type="button" className={btnLight} onClick={() => setMail(null)}>{tx("Abbrechen")}</button>
              <button type="button" className={btnPrimary} disabled={busy || !(sup && sup.email)} onClick={send} data-po-send>{busy ? tx("Sendet …") : tx("Senden")}</button></div>
          </div>)}
        <Msg msg={msg} />
        <div className="flex flex-wrap justify-end gap-2">
          {ctx.canManage && state !== "cancelled" && state !== "done" && <button type="button" className="mr-auto text-sm text-rose-700 underline" onClick={cancel}>{tx("Stornieren")}</button>}
          <button type="button" className={btnLight} onClick={() => lines && printPO(ctx, po, lines)} data-po-pdf>{tx("PDF / Drucken")}</button>
          {ctx.canManage && state !== "cancelled" && state !== "done" && <button type="button" className={btnLight} onClick={() => onEdit(po)}>{tx("Bearbeiten")}</button>}
          {ctx.canManage && state !== "cancelled" && !mail && <button type="button" className={btnPrimary} disabled={!lines} onClick={startMail} data-po-mail-open>✉ {po.sent_at ? tx("Erneut senden") : tx("An Lieferant senden")}</button>}
        </div>
      </div>
    </Modal>
  );
}

// Bestellungen (12.12.2026): aufklappbare Bereiche – Zu bestellen · Preisanfragen · Bestellt · Wareneingang
function Section({ id, title, dots, open, onToggle, children, extra }) {
  return (
    <section className="overflow-hidden rounded-xl border border-slate-200 bg-white" data-order-section={id}>
      <button type="button" className="flex w-full items-center gap-2 px-3 py-2.5 text-left" aria-expanded={open} onClick={onToggle}>
        <span className={`text-slate-500 transition-transform ${open ? "rotate-90" : ""}`} aria-hidden="true">›</span>
        <span className="flex-1 text-sm font-semibold text-slate-800">{title}</span>
        {extra}
        <span className="flex gap-[3px]">{dots.map(([n, bg, fg], i) => n ? <span key={i} style={{ minWidth: 19, height: 19, borderRadius: 10, background: bg, color: fg, fontSize: 11, fontWeight: 700, display: "inline-grid", placeItems: "center", padding: "0 5px" }}>{n}</span> : null)}</span>
      </button>
      {open && <div className="border-t border-slate-100">{children}</div>}
    </section>
  );
}

function rfqMail({ sup, item, qty, replyBy, note, ref, orgName, userName, lang, orderNo }) {
  const en = lang === "en";
  const unit = unitL(item, en);
  const lines = [
    en ? (sup.contact ? `Dear ${sup.contact},` : "Dear Sir or Madam,") : (sup.contact ? `Guten Tag ${sup.contact},` : "Sehr geehrte Damen und Herren,"), "",
    en ? "we kindly ask for your quotation for the following item:" : "wir bitten Sie um ein Angebot für folgenden Artikel:", "",
    `${en ? "Item:" : "Artikel:"} ${item ? item.name : "–"}${orderNo ? (en ? ` (your item no. ${orderNo})` : ` (Ihre Art.-Nr. ${orderNo})`) : ""}`,
    `${en ? "Quantity:" : "Menge:"} ${qty ? `${String(qty).replace(".", en ? "." : ",")} ${unit}` : "–"}`,
    ...(note ? [`${en ? "Note:" : "Hinweis:"} ${note}`] : []), "",
    en ? `Please let us know the total price, the delivery time and how long the offer is valid${replyBy ? `, if possible by ${dateL(replyBy, en)}` : ""}.`
       : `Bitte teilen Sie uns den Gesamtpreis, die Lieferzeit und die Gültigkeit Ihres Angebots mit${replyBy ? ` – wenn möglich bis zum ${dateL(replyBy, en)}` : ""}.`,
    `${en ? "Our reference" : "Unsere Referenz"}: ${ref || (en ? "(assigned when saved)" : "(wird beim Speichern vergeben)")}${sup.customer_no ? (en ? ` · Customer no. ${sup.customer_no}` : ` · Kunden-Nr. ${sup.customer_no}`) : ""}`,
    "", en ? "Kind regards" : "Mit freundlichen Grüßen", userName || "", orgName || "",
  ];
  const subject = en ? `Request for quotation – ${item ? item.name : ""}${sup.customer_no ? ` · Customer no. ${sup.customer_no}` : ""}` : `Preisanfrage – ${item ? item.name : ""}${sup.customer_no ? ` · Kunden-Nr. ${sup.customer_no}` : ""}`;
  return { subject, text: lines.join("\n") };
}
const fillRef = (t, ref) => t.replace("(wird beim Speichern vergeben)", ref).replace("(assigned when saved)", ref);
async function mailApi(org, body) {
  try {
    const res = await fetch("/api/lager/reklamation", { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${org.session && org.session.access_token}` }, body: JSON.stringify(body) });
    const j = await res.json().catch(() => ({}));
    return res.ok && j.ok ? null : j.error || String(res.status);
  } catch (e) { return String(e.message || e); }
}

function RfqDialog({ ctx, onClose, onSaved }) {
  const { org, sb, d } = ctx;
  const [itemId, setItemId] = useState("");
  const [qty, setQty] = useState("");
  const [replyBy, setReplyBy] = useState("");
  const [note, setNote] = useState("");
  const [sel, setSel] = useState([]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const item = d.items.find((x) => x.id === itemId) || null;
  const linked = item ? ctx.supsOf(item.id).map((l) => ctx.supById(l.supplier_id)).filter((x) => x && !x.archived_at) : [];
  const others = ctx.activeSups().filter((x) => !linked.some((y) => y.id === x.id));
  const userName = (org.session && org.session.user && ((org.session.user.user_metadata || {}).full_name || org.session.user.email)) || "";
  const pick = (id) => { setItemId(id); const l = id ? ctx.supsOf(id).map((x) => x.supplier_id) : []; setSel(l.filter((sid) => { const x = ctx.supById(sid); return x && !x.archived_at; })); };
  const prev = sel.length ? ctx.supById(sel[0]) : null;
  const mailOf = (sup, ref) => { const l = item && ctx.supsOf(item.id).find((x) => x.supplier_id === sup.id); return rfqMail({ sup, item, qty: num(qty), replyBy, note: note.trim(), ref, orgName: org.orgName, userName, lang: sup.lang, orderNo: l && l.order_no }); };
  async function save(send) {
    setMsg(null);
    if (!item) return setMsg({ kind: "err", text: tx("Bitte einen Artikel wählen.") });
    if (!(num(qty) > 0)) return setMsg({ kind: "err", text: tx("Bitte eine Menge größer als 0 eintragen.") });
    if (!sel.length) return setMsg({ kind: "err", text: tx("Bitte mindestens einen Lieferanten wählen.") });
    setBusy(true);
    const r = await sb.from("inv_rfqs").insert({ org_id: org.orgId, item_id: item.id, item_name: item.name, qty: num(qty), reply_by: replyBy || null, note: note.trim() || null }).select("id, ref_no").single();
    if (r.error) { setBusy(false); return setMsg({ kind: "err", text: errText(r.error) }); }
    const offs = sel.map((sid) => { const m = mailOf(ctx.supById(sid), r.data.ref_no); return { rfq_id: r.data.id, org_id: org.orgId, supplier_id: sid, mail_subject: fillRef(m.subject, r.data.ref_no), mail_text: fillRef(m.text, r.data.ref_no) }; });
    const o = await sb.from("inv_rfq_offers").insert(offs).select("id, supplier_id, mail_subject, mail_text");
    if (o.error) { setBusy(false); return setMsg({ kind: "err", text: errText(o.error) }); }
    const fails = [];
    if (send) for (const x of o.data || []) { const sp = ctx.supById(x.supplier_id); if (!sp || !sp.email) { fails.push(`${sp ? sp.name : "?"}: ${tx("keine E-Mail")}`); continue; } const e = await mailApi(org, { type: "rfq", id: x.id, subject: x.mail_subject, text: x.mail_text }); if (e) fails.push(`${sp.name}: ${e}`); }
    setBusy(false);
    onSaved(r.data.ref_no, send, fails);
  }
  return (
    <Modal title={tx("Neue Preisanfrage")} onClose={onClose} wide>
      <div className="space-y-3" data-rfq-form>
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="block sm:col-span-2"><span className={lbl}>{tx("Artikel")} *</span>
            <select className={inp} value={itemId} onChange={(e) => pick(e.target.value)} data-rfq-item><option value="">{tx("– Artikel wählen –")}</option>{d.items.filter((x) => x.active).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
          <label className="block"><span className={lbl}>{item ? tx("Menge ({0}) *", orderUnit(item)) : tx("Menge") + " *"}</span><input className={inp} inputMode="decimal" value={qty} onChange={(e) => setQty(e.target.value)} data-rfq-qty /></label>
          <label className="block"><span className={lbl}>{tx("Antwort erbeten bis")}</span><input type="date" className={inp} min={today()} value={replyBy} onChange={(e) => setReplyBy(e.target.value)} /></label>
          <label className="block sm:col-span-2"><span className={lbl}>{tx("Hinweis an die Lieferanten – optional")}</span><input className={inp} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} placeholder={tx("z. B. Lieferung bis Monatsende nötig")} /></label>
        </div>
        <div>
          <div className={lbl}>{tx("Anfragen bei")} *</div>
          {!ctx.activeSups().length && <p className="text-sm text-slate-500">{tx("Noch keine Lieferanten angelegt (Menü „Lieferanten“).")}</p>}
          <div className="flex flex-wrap gap-x-4 gap-y-1.5">
            {[...linked, ...others].map((x) => (
              <label key={x.id} className="flex items-center gap-1.5 text-sm"><input type="checkbox" checked={sel.includes(x.id)} onChange={(e) => setSel(e.target.checked ? [...sel, x.id] : sel.filter((y) => y !== x.id))} data-rfq-sup />
                {x.name}{linked.some((y) => y.id === x.id) ? <span className="text-xs text-slate-400">({tx("für diesen Artikel")})</span> : null}{!x.email ? <span className="text-xs text-rose-600">· {tx("keine E-Mail")}</span> : null}</label>))}
          </div>
        </div>
        {prev && item && (() => { const m = mailOf(prev, null); return (
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3" data-rfq-preview>
            <div className="mb-1 text-xs text-slate-500">{tx("Vorschau der E-Mail an {0} – jeder Lieferant bekommt seine eigene", prev.name)}</div>
            <div className="mb-1 text-sm font-medium">{m.subject}</div>
            <pre className="whitespace-pre-wrap text-[12.5px] text-slate-700">{m.text}</pre>
          </div>); })()}
        <Msg msg={msg} />
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className={btnLight} onClick={onClose}>{tx("Abbrechen")}</button>
          <button type="button" className={btnLight} disabled={busy} onClick={() => save(false)}>{tx("Nur anlegen")}</button>
          <button type="button" className={btnPrimary} disabled={busy} onClick={() => save(true)} data-rfq-send>{busy ? tx("Sendet …") : tx("Anlegen und per E-Mail senden")}</button>
        </div>
      </div>
    </Modal>
  );
}

function OfferDialog({ ctx, off, rfq, onClose, onDone }) {
  const { sb } = ctx;
  const sup = ctx.supById(off.supplier_id);
  const [f, setF] = useState({ price: off.price != null ? String(off.price).replace(".", ",") : "", lead: off.lead_days != null ? String(off.lead_days) : "", valid: off.valid_until || "", note: off.note || "" });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  async function save(declined) {
    const p = num(f.price);
    if (!declined && !(p >= 0)) return setMsg({ kind: "err", text: tx("Bitte einen gültigen Preis eintragen.") });
    setBusy(true);
    const r = await sb.from("inv_rfq_offers").update(declined ? { status: "declined", note: f.note.trim() || null }
      : { status: "offered", price: p, lead_days: f.lead.trim() ? Math.max(0, Math.round(num(f.lead))) : null, valid_until: f.valid || null, note: f.note.trim() || null }).eq("id", off.id);
    setBusy(false);
    if (r.error) return setMsg({ kind: "err", text: errText(r.error) });
    onDone();
  }
  return (
    <Modal title={tx("Angebot von {0}", sup ? sup.name : "?")} onClose={onClose}>
      <div className="space-y-3" data-offer-form>
        <p className="text-sm text-slate-600">{rfq.ref_no} · {rfq.item_name} · {String(r2(Number(rfq.qty))).replace(".", ",")}</p>
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="block"><span className={lbl}>{tx("Preis gesamt (€)")} *</span><input className={inp} inputMode="decimal" value={f.price} onChange={(e) => setF({ ...f, price: e.target.value })} data-offer-price /></label>
          <label className="block"><span className={lbl}>{tx("Lieferzeit (Tage)")}</span><input className={inp} inputMode="numeric" value={f.lead} onChange={(e) => setF({ ...f, lead: e.target.value })} /></label>
          <label className="block"><span className={lbl}>{tx("Gültig bis")}</span><input type="date" className={inp} value={f.valid} onChange={(e) => setF({ ...f, valid: e.target.value })} /></label>
        </div>
        <label className="block"><span className={lbl}>{tx("Notiz")}</span><input className={inp} maxLength={1000} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} placeholder={tx("z. B. Mindestbestellwert, Versandkosten")} /></label>
        <Msg msg={msg} />
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className="mr-auto text-sm text-rose-700 underline" disabled={busy} onClick={() => save(true)}>{tx("Kein Angebot / Absage")}</button>
          <button type="button" className={btnLight} onClick={onClose}>{tx("Abbrechen")}</button>
          <button type="button" className={btnPrimary} disabled={busy} onClick={() => save(false)} data-offer-save>{tx("Speichern")}</button>
        </div>
      </div>
    </Modal>
  );
}

function ReceiveDialog({ ctx, o, scanned, onClose, onDone, onComplaint }) {
  const { sb, d, mainId, tree } = ctx;
  const it = d.items.find((x) => x.id === o.item_id);
  const open0 = o.qty != null ? Math.max(0, r2(Number(o.qty) - Number(o.received_qty || 0))) : "";
  const [f, setF] = useState({ qty: open0 === "" ? "" : String(open0).replace(".", ","), ls: "", lot: "", exp: "", to: it ? mainId(it) : null, close: false, more: false, note: "" });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const sup = supName(ctx, o.supplier_id, o.supplier);
  async function go() {
    setMsg(null);
    const q = num(f.qty);
    if (!(q > 0)) return setMsg({ kind: "err", text: tx("Bitte eine Menge größer als 0 eintragen.") });
    if (!f.to) return setMsg({ kind: "err", text: tx("Bitte einen Lagerort wählen.") });
    if (it && it.track_lot && !f.lot.trim()) return setMsg({ kind: "err", text: tx("Bitte die Lot-Nummer eintragen.") });
    if (it && it.track_expiry && !f.exp) return setMsg({ kind: "err", text: tx("Bitte das Verfallsdatum eintragen.") });
    setBusy(true);
    const r = await sb.rpc("inv_receive", { p_order: o.id, p_qty: q, p_to: f.to, p_lot: f.lot.trim(), p_expiry: f.exp || null, p_delivery: f.ls.trim() || null, p_close: o.qty == null ? !f.more : f.close, p_note: f.note.trim() || null });
    setBusy(false);
    if (r.error) return setMsg({ kind: "err", text: errText(r.error) });
    onDone(r.data);
  }
  return (
    <Modal title={tx("Wareneingang · {0}", o.order_no || "")} onClose={onClose}>
      <div className="space-y-3" data-receive-form>
        {scanned > 0 && <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900" data-receive-scanned>{tx("Achtung: Für diesen Artikel gibt es {0} gescannte Lieferung(en) ohne Bestellung. Wurde die Ware schon gescannt, nicht hier einbuchen, sondern „Lieferschein zuordnen“ benutzen – sonst zählt der Bestand doppelt.", scanned)}</p>}
        <p className="text-sm text-slate-600">{it ? it.name : "?"}{sup ? ` · ${sup}` : ""}{o.qty != null && it ? ` · ${tx("bestellt {0} · bisher erhalten {1} · offen {2}", `${String(r2(o.qty)).replace(".", ",")} ${orderUnit(it)}`, String(r2(o.received_qty || 0)).replace(".", ","), String(open0).replace(".", ","))}` : ""}</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block"><span className={lbl}>{tx("Jetzt erhalten ({0})", it ? orderUnit(it) : "")} *</span><input className={inp} inputMode="decimal" value={f.qty} onChange={(e) => setF({ ...f, qty: e.target.value })} data-receive-qty /></label>
          <label className="block"><span className={lbl}>{tx("Lieferschein-Nr. (optional)")}</span><input className={inp} maxLength={120} value={f.ls} onChange={(e) => setF({ ...f, ls: e.target.value })} data-receive-ls /></label>
          {(!it || it.track_lot) && <label className="block"><span className={lbl}>Lot{it && it.track_lot ? " *" : ""}</span><input className={inp} value={f.lot} onChange={(e) => setF({ ...f, lot: e.target.value })} /></label>}
          {(!it || it.track_expiry) && <label className="block"><span className={lbl}>{tx("Verwendbar bis")}{it && it.track_expiry ? " *" : ""}</span><input type="date" className={inp} value={f.exp} onChange={(e) => setF({ ...f, exp: e.target.value })} /></label>}
          {ctx.docsAi && it && (it.track_lot || it.track_expiry) && (!f.lot || !f.exp) && <div className="sm:col-span-2"><LabelRead ctx={ctx} onResult={(r) => setF((p) => ({ ...p, lot: p.lot || r.lot || "", exp: p.exp || r.expiry || "" }))} /></div>}
          <label className="block sm:col-span-2"><span className={lbl}>{tx("Lagerort")}</span><LocSelect tree={tree} value={f.to} onChange={(v) => setF({ ...f, to: v })} /></label>
        </div>
        {o.qty != null ? <label className="flex items-center gap-2 text-sm text-slate-700"><input type="checkbox" checked={f.close} onChange={(e) => setF({ ...f, close: e.target.checked })} />{tx("Rest kommt nicht mehr – Bestellung abschließen")}</label>
          : <label className="flex items-center gap-2 text-sm text-slate-700"><input type="checkbox" checked={f.more} onChange={(e) => setF({ ...f, more: e.target.checked })} />{tx("Es kommt noch eine weitere Lieferung – Bestellung offen lassen")}</label>}
        <Msg msg={msg} />
        <div className="flex flex-wrap justify-end gap-2">
          {o.supplier_id && <button type="button" className={`${btnLight} mr-auto`} onClick={onComplaint}>{tx("Reklamation")}</button>}
          <button type="button" className={btnLight} onClick={onClose}>{tx("Abbrechen")}</button>
          <button type="button" className={btnPrimary} disabled={busy} onClick={go} data-receive-go>{busy ? tx("Speichert …") : tx("Einbuchen")}</button>
        </div>
      </div>
    </Modal>
  );
}

// Lieferschein zuordnen (SQL 89): gescannte Eingänge nachträglich einer Bestellung zuordnen – Bestand steigt NICHT noch einmal
function LinkDialog({ ctx, o, moves, onClose, onDone }) {
  const { sb, d } = ctx;
  const it = d.items.find((x) => x.id === o.item_id);
  const [ls, setLs] = useState("");
  const [sel, setSel] = useState([]);
  const [close, setClose] = useState(o.qty == null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const f = it && it.unit_mode === "both" && Number(it.pack_size) > 0 ? Number(it.pack_size) : 1;
  const picked = moves.filter((m) => sel.includes(m.id)).reduce((a, m) => a + Number(m.qty), 0) / f;
  const after = Number(o.received_qty || 0) + picked;
  const willClose = close || (o.qty != null && after >= Number(o.qty));
  const nf = (n) => String(r2(Number(n))).replace(".", ",");
  async function go() {
    setMsg(null);
    if (!sel.length) return setMsg({ kind: "err", text: tx("Bitte mindestens eine Lieferung ankreuzen.") });
    setBusy(true);
    const r = await sb.rpc("inv_link_moves", { p_order: o.id, p_moves: sel, p_delivery: ls.trim() || null, p_close: close });
    setBusy(false);
    if (r.error) return setMsg({ kind: "err", text: errText(r.error) });
    onDone(r.data);
  }
  return (
    <Modal title={tx("Lieferschein zuordnen")} onClose={onClose}>
      <div className="space-y-3" data-link-form>
        <p className="text-sm text-slate-600">{it ? it.name : "?"}{supName(ctx, o.supplier_id, o.supplier) ? ` · ${supName(ctx, o.supplier_id, o.supplier)}` : ""} · {o.order_no || ""}{o.qty != null && it ? ` · ${tx("bestellt {0} · bisher erhalten {1} · offen {2}", `${nf(o.qty)} ${orderUnit(it)}`, nf(o.received_qty || 0), nf(Math.max(0, Number(o.qty) - Number(o.received_qty || 0))))}` : ""}</p>
        <label className="block"><span className={lbl}>{tx("Lieferschein-Nr.")}</span><input className={inp} maxLength={120} value={ls} onChange={(e) => setLs(e.target.value)} data-link-ls /></label>
        <div>
          <div className={lbl}>{tx("Welche gescannten Lieferungen stehen auf diesem Lieferschein?")}</div>
          <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200">{moves.map((m) => (
            <li key={m.id}><label className="flex items-center gap-2 px-3 py-2 text-sm"><input type="checkbox" checked={sel.includes(m.id)} onChange={(e) => setSel(e.target.checked ? [...sel, m.id] : sel.filter((x) => x !== m.id))} data-link-move />
              <span className="flex-1">{dmyIso(isoDay(m.at))} · {it ? fmtQty(it, m.qty) : m.qty}{supName(ctx, m.supplier_id, m.supplier) ? ` · ${supName(ctx, m.supplier_id, m.supplier)}` : ""}</span>
              {m.delivery_note && <span className="text-xs text-slate-500">{tx("Lieferschein")} {m.delivery_note}</span>}</label></li>))}</ul>
          <p className="mt-1 text-xs text-slate-500">{tx("Der Bestand ändert sich dabei nicht – die Ware ist schon eingebucht.")}</p>
        </div>
        <label className="flex items-center gap-2 text-sm text-slate-700"><input type="checkbox" checked={close} onChange={(e) => setClose(e.target.checked)} />{tx("Bestellung danach abschließen (Rest kommt nicht mehr)")}</label>
        {sel.length > 0 && <p className="text-sm text-slate-600">{willClose ? tx("Die Bestellung wird abgeschlossen.") : o.qty != null ? tx("Danach noch offen: {0}", nf(Math.max(0, Number(o.qty) - after))) : ""}</p>}
        <Msg msg={msg} />
        <div className="flex justify-end gap-2">
          <button type="button" className={btnLight} onClick={onClose}>{tx("Abbrechen")}</button>
          <button type="button" className={btnPrimary} disabled={busy} onClick={go} data-link-go>{tx("Zuordnen")}</button>
        </div>
      </div>
    </Modal>
  );
}

export function OrdersView({ ctx, alerts }) {
  const { org, sb, d, orderOf, mainPlaces, load } = ctx;
  const [open, setOpen] = useState(() => ({ to: true, ord: true }));
  const tog = (k) => setOpen((p) => ({ ...p, [k]: !p[k] }));
  const [dlg, setDlg] = useState(null);
  const [pick, setPick] = useState(false);
  const [pickId, setPickId] = useState("");
  const [unitF, setUnitF] = useState("");
  const [listDlg, setListDlg] = useState(false);
  const [rfqNew, setRfqNew] = useState(false);
  const [offDlg, setOffDlg] = useState(null);
  const [recv, setRecv] = useState(null);
  const [linkO, setLinkO] = useState(null);
  const [scanDoc, setScanDoc] = useState(false);
  const [poDlg, setPoDlg] = useState(null); // { po?, init? }
  const [poView, setPoView] = useState(null);
  const [sel, setSel] = useState([]); // angehakte Artikel in „Zu bestellen“
  const [multi, setMulti] = useState(false);
  const [saved, setSaved] = useState(null); // gerade gespeicherte Bestellungen → „jetzt senden?“
  const [fuSel, setFuSel] = useState([]); // angehakte Bestellungen (po_id oder Zeilen-id) für eine Nachfrage
  const [fuDlg, setFuDlg] = useState(false);
  const [reviewDoc, setReviewDoc] = useState(null);
  const [rek, setRek] = useState(null);
  const [msg, setMsg] = useState(null);
  const [rfqs, setRfqs] = useState([]);
  const [offers, setOffers] = useState([]);
  const [recent, setRecent] = useState([]); // Wareneingänge der letzten 30 Tage (mit oder ohne Lieferschein)
  const [recentNo, setRecentNo] = useState({}); // order_id -> Bestell-Nr.
  const [rev, setRev] = useState(0);
  useEffect(() => {
    let alive = true;
    const since = new Date(Date.now() - 30 * 86400000).toISOString();
    Promise.all([
      sb.from("inv_rfqs").select("*").eq("org_id", org.orgId).eq("status", "open").order("created_at", { ascending: false }),
      sb.from("inv_rfq_offers").select("*").eq("org_id", org.orgId),
      sb.from("inv_moves").select("id, at, item_id, qty, supplier, supplier_id, order_id, delivery_note, doc_id, voided_at").eq("org_id", org.orgId).eq("kind", "in").is("voided_at", null).gte("at", since).order("at", { ascending: false }).limit(100),
      sb.from("inv_orders").select("id, order_no").eq("org_id", org.orgId).gte("ordered_on", new Date(Date.now() - 400 * 86400000).toISOString().slice(0, 10)),
    ]).then(([a, b, c, e]) => { if (!alive) return; setRfqs(a.error ? [] : a.data || []); setOffers(b.error ? [] : b.data || []);
      setRecent(c.error ? [] : c.data || []);
      setRecentNo(Object.fromEntries((e.error ? [] : e.data || []).map((o) => [o.id, o.order_no]))); });
    return () => { alive = false; };
  }, [sb, org.orgId, rev]);
  const reload = async () => { await load(); setRev((x) => x + 1); };
  const toOrder = [...new Map(alerts.filter((a) => a.kind === "low" && a.main && !orderOf(a.item.id) && ctx.inUnit(a.item.id, unitF)).map((a) => [a.item.id, a])).values()];
  const openO = (d.orders || []).filter((o) => ctx.inUnit(o.item_id, unitF)).sort((a, b) => (a.ordered_on || "").localeCompare(b.ordered_on || ""));
  const itemOf = (id) => d.items.find((x) => x.id === id);
  const atMain = (it) => { const ids = mainPlaces(it).map((p) => p.location_id); return d.stock.filter((s) => s.item_id === it.id && (!ids.length || ids.includes(s.location_id))).reduce((a, s) => a + Number(s.qty), 0); };
  const age = (o) => -daysTo(o.ordered_on);
  const nf = (n) => (n == null ? "–" : String(r2(Number(n))).replace(".", ","));
  async function award(rfq, off) {
    const sp = ctx.supById(off.supplier_id);
    if (!window.confirm(tx("{0} mit {1} beauftragen? Daraus wird eine Bestellung.", rfq.ref_no, sp ? sp.name : "?"))) return;
    const cp = await createPO(sb, org.orgId, { supplier_id: off.supplier_id, rfq_id: rfq.id, note: `${tx("Ihr Angebot zu unserer Anfrage")} ${rfq.ref_no}` }, [{ item_id: rfq.item_id, qty: rfq.qty, price: off.price }]);
    if (cp.error) return setMsg({ kind: "err", text: errText(cp.error) });
    const ln = await loadPoLines(sb, cp.po.id); const ins = { data: { id: ln[0] && ln[0].id, order_no: cp.po.po_no } };
    await notePrice(sb, rfq.item_id, off.supplier_id, off.price, rfq.qty);
    await sb.from("inv_rfq_offers").update({ status: "won" }).eq("id", off.id);
    await sb.from("inv_rfq_offers").update({ status: "lost" }).eq("rfq_id", rfq.id).neq("id", off.id).in("status", ["asked", "offered"]);
    await sb.from("inv_rfqs").update({ status: "ordered", order_id: ins.data.id }).eq("id", rfq.id);
    setMsg({ kind: "ok", text: tx("Bestellung {0} bei {1} angelegt.", ins.data.order_no, sp ? sp.name : "?") });
    setOpen((p) => ({ ...p, ord: true })); await reload();
  }
  async function closeRfq(rfq) {
    if (!window.confirm(tx("{0} ohne Bestellung schließen?", rfq.ref_no))) return;
    const r = await sb.from("inv_rfqs").update({ status: "closed" }).eq("id", rfq.id);
    if (r.error) return setMsg({ kind: "err", text: errText(r.error) });
    setRev((x) => x + 1);
  }
  // „noch nicht gesendet“ nur für Bestellungen, die im Programm angelegt wurden (alte Einzelbestellungen haben keinen Ersteller)
  const unsent = (o) => { const p = o.po_id && (d.pos || []).find((x) => x.id === o.po_id); return !!(ctx.pur && p && !p.sent_at && p.by_user && p.status === "open"); };
  const cand = (o) => recent.filter((m) => !m.order_id && m.item_id === o.item_id && isoDay(m.at) >= (o.ordered_on || ""));
  async function finish(o) {
    if (!window.confirm(tx("Bestellung {0} als vollständig erhalten abschließen?", o.order_no || ""))) return;
    const r = await sb.from("inv_orders").update({ closed_at: new Date().toISOString(), closed_reason: "received" }).eq("id", o.id);
    if (r.error) return setMsg({ kind: "err", text: errText(r.error) });
    setMsg({ kind: "ok", text: tx("Bestellung {0} abgeschlossen.", o.order_no || "") });
    await reload();
  }
  const [lsDlg, setLsDlg] = useState(null);
  function addLs(m) { setLsDlg({ m, v: "" }); }
  async function saveLs() {
    const { m, v } = lsDlg; if (!v.trim()) return;
    setLsDlg(null);
    const r = await sb.rpc("inv_set_delivery_note", { p_move: m.id, p_delivery: v.trim() });
    if (r.error) return setMsg({ kind: "err", text: errText(r.error) });
    await reload();
  }
  const rowCls = "flex flex-wrap items-center gap-x-2 gap-y-1 border-b border-slate-100 px-3 py-2 text-sm last:border-0";
  return (
    <div className="space-y-2.5" data-orders-view>
      <div className="flex flex-wrap items-center gap-2">
        <UnitFilter ctx={ctx} value={unitF} onChange={setUnitF} />
        {ctx.canManage && <div className="ml-auto flex flex-wrap gap-2">
          {ctx.docsAi && <button type="button" className={btnLight} onClick={() => setScanDoc(true)} data-orders-scan-doc><Camera size={15} />{tx("Lieferschein scannen")}</button>}
          {ctx.pur && <button type="button" className={btnLight} onClick={() => setRfqNew(true)} data-rfq-new><Plus size={15} />{tx("Preisanfrage")}</button>}
          <button type="button" className={btnLight} onClick={() => (ctx.pur ? setPoDlg({}) : setPick(true))} data-order-any><Plus size={15} />{ctx.pur ? tx("Neue Bestellung") : tx("Artikel bestellen")}</button>
          <button type="button" className={btnPrimary} disabled={!toOrder.length} onClick={() => setListDlg(true)}>🧾 {tx("Bestellliste ({0})", toOrder.length)}</button></div>}
      </div>
      <Msg msg={msg} />

      <Section id="to" title={tx("Zu bestellen")} dots={[[toOrder.length, "#DC2626", "#fff"]]} open={!!open.to} onToggle={() => tog("to")}>
        {toOrder.length ? <ul>{toOrder.map((a) => { const it = a.item; const sp = ctx.prefSup(it.id); const nSup = ctx.supsOf(it.id).length; return (
          <li key={it.id} className={rowCls} data-order-row>
            {ctx.canManage && ctx.pur ? <input type="checkbox" className="h-4 w-4" checked={sel.includes(it.id)} onChange={(e) => setSel(e.target.checked ? [...sel, it.id] : sel.filter((x) => x !== it.id))} aria-label={it.name} data-order-check /> : <Dot c={DOT_C.low} />}
            <span className="min-w-0 flex-1"><span className="font-medium">{it.name}</span> · {tx("{0} von mindestens {1}", fmtQty(it, atMain(it)), fmtQty(it, it.min_qty))}
              <span className="block text-xs text-slate-500">{nSup > 1 ? tx("{0} Lieferanten", nSup) : sp ? `${tx("Lieferant")}: ${sp.name}` : tx("kein Lieferant hinterlegt")}</span></span>
            {ctx.canManage ? <button type="button" data-order-btn className="inline-flex items-center gap-1 rounded-lg border border-rose-400 bg-white px-2.5 py-1 text-xs font-semibold text-rose-700 hover:bg-rose-50" onClick={() => { if (!ctx.pur) { setDlg({ it }); return; } const sp = ctx.prefSup(it.id); const goal = Number(it.target_qty) > 0 ? Number(it.target_qty) : Number(it.min_qty); const per = it.unit_mode === "both" ? Math.max(1, it.pack_size) : 1;
              setPoDlg({ init: { supplier_id: sp ? sp.id : "", lines: [{ item_id: it.id, qty: Math.max(1, Math.ceil((goal - atMain(it)) / per)) }] } }); }}>🛒 {tx("Bestellen")}</button>
              : <span className={`${chip} border-rose-300 text-rose-700`}>🛒 {tx("Zu bestellen")}</span>}
          </li>); })}</ul> : <p className="px-3 py-2.5 text-sm text-emerald-800">✓ {tx("Nichts zu bestellen – alles über der Mindestmenge.")}</p>}
        {ctx.canManage && ctx.pur && toOrder.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 bg-slate-50 px-3 py-2" data-order-multi-bar>
            <label className="flex items-center gap-1.5 text-xs text-slate-600"><input type="checkbox" className="h-4 w-4" checked={sel.length === toOrder.length} onChange={(e) => setSel(e.target.checked ? toOrder.map((a) => a.item.id) : [])} />{tx("Alle")}</label>
            <span className="text-xs text-slate-500">{tx("Artikel anhaken – je Lieferant wird eine Bestellung gesammelt.")}</span>
            <button type="button" className={`${btnPrimary} ml-auto`} disabled={!sel.length} onClick={() => setMulti(true)} data-order-multi>🛒 {tx("Angehakte bestellen ({0})", sel.length)}</button>
          </div>)}
      </Section>

      {ctx.pur && <Section id="rfq" title={tx("Preisanfragen")} dots={[[rfqs.length, "#7C3AED", "#fff"]]} open={!!open.rfq} onToggle={() => tog("rfq")}>
        {!rfqs.length && <p className="px-3 py-2.5 text-sm text-slate-500">{tx("Keine offenen Preisanfragen.")}</p>}
        {rfqs.map((q) => { const offs = offers.filter((o) => o.rfq_id === q.id); const priced = offs.filter((o) => o.status === "offered" && o.price != null);
          const cheap = priced.length > 1 ? Math.min(...priced.map((o) => Number(o.price))) : null; const fastL = priced.filter((o) => o.lead_days != null); const fast = fastL.length > 1 ? Math.min(...fastL.map((o) => o.lead_days)) : null;
          const it = itemOf(q.item_id); return (
          <div key={q.id} className="border-b border-slate-100 px-3 py-2.5 last:border-0" data-rfq-row>
            <div className="flex flex-wrap items-center gap-2 text-sm"><span className="font-medium">{q.ref_no}</span> · {q.item_name} · {nf(q.qty)} {it ? orderUnit(it) : ""}
              <span className="text-xs text-slate-500">· {tx("angefragt {0} bei {1} Lieferanten", dmyIso(isoDay(q.created_at)), offs.length)}{q.reply_by ? ` · ${tx("Antwort bis {0}", dmyIso(q.reply_by))}` : ""}</span>
              {ctx.canManage && <button type="button" className="ml-auto text-xs text-slate-500 underline" onClick={() => closeRfq(q)}>{tx("Anfrage schließen")}</button>}</div>
            <div className="mt-1.5 overflow-x-auto"><table className="w-full text-sm">
              <thead className="text-left text-xs text-slate-500"><tr><th className="py-1 pr-3">{tx("Lieferant")}</th><th className="pr-3 text-right">{tx("Preis gesamt")}</th><th className="pr-3 text-right">{tx("Lieferzeit")}</th><th className="pr-3">{tx("Gültig bis")}</th><th></th></tr></thead>
              <tbody>{offs.map((o) => { const sp = ctx.supById(o.supplier_id); return (
                <tr key={o.id} className="border-t border-slate-100">
                  <td className="py-1.5 pr-3">{sp ? sp.name : "?"}{o.sent_at ? "" : <span className="ml-1 text-xs text-slate-400">({tx("nicht gesendet")})</span>}</td>
                  <td className="pr-3 text-right">{o.status === "offered" ? <>{eur(o.price)}{cheap != null && Number(o.price) === cheap && <span className="ml-1 text-[11px] font-semibold text-emerald-700">{tx("günstigster")}</span>}</> : o.status === "declined" ? <span className="text-slate-400">{tx("Absage")}</span> : "–"}</td>
                  <td className="pr-3 text-right">{o.status === "offered" && o.lead_days != null ? <>{tx("{0} Tage", o.lead_days)}{fast != null && o.lead_days === fast && <span className="ml-1 text-[11px] font-semibold text-emerald-700">{tx("schnellster")}</span>}</> : "–"}</td>
                  <td className="pr-3">{o.status === "offered" ? (o.valid_until ? dmyIso(o.valid_until) : "–") : o.status === "asked" ? <span className="text-xs text-slate-500">{tx("noch keine Antwort")}</span> : ""}</td>
                  <td className="whitespace-nowrap text-right">{ctx.canManage && <span className="inline-flex gap-1.5">
                    <button type="button" className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs" onClick={() => setOffDlg({ off: o, rfq: q })} data-offer-open>{o.status === "asked" ? tx("Angebot eintragen") : tx("Ändern")}</button>
                    {o.status === "offered" && <button type="button" className="rounded-lg bg-teal-700 px-2 py-1 text-xs font-semibold text-white hover:bg-teal-800" onClick={() => award(q, o)} data-offer-award>{tx("Beauftragen")}</button>}</span>}</td>
                </tr>); })}</tbody></table></div>
          </div>); })}
      </Section>}

      <Section id="ord" title={tx("Bestellt")} dots={[[new Set(openO.map((o) => o.po_id || o.id)).size, "#F59E0B", "#422006"]]} open={!!open.ord} onToggle={() => tog("ord")}>
        {openO.length ? <ul>{[...new Map(openO.map((o) => [o.po_id || o.id, o])).values()].sort((a, b) => { // noch nicht gesendete zuerst, dann neueste zuerst
            const ua = unsent(a) ? 0 : 1, ub = unsent(b) ? 0 : 1; return ua - ub || String(b.ordered_on || "").localeCompare(String(a.ordered_on || "")) || String(b.order_no || "").localeCompare(String(a.order_no || "")); }).map((o0) => {
          const po = (d.pos || []).find((x) => x.id === o0.po_id); const ls = openO.filter((o) => (o.po_id || o.id) === (o0.po_id || o0.id)); const late = age(o0) > (ctx.overdueDays || 7) && !fuRecent(ctx, o0.po_id);
          const state = ls.some((o) => Number(o.received_qty || 0) > 0) ? "partial" : "open";
          return (
          <li key={o0.po_id || o0.id} className="border-b border-slate-100 px-3 py-2 last:border-0" data-po-card>
            <div className="flex flex-wrap items-center gap-2 text-sm">
              {ctx.canManage && ctx.pur && (!po || po.sent_at || !po.by_user) ? <input type="checkbox" className="h-4 w-4" checked={fuSel.includes(o0.po_id || o0.id)} onChange={(e) => { const k = o0.po_id || o0.id; if (e.target.checked) { const f = fuInfo(ctx, o0.po_id); if (f && !window.confirm(f.text)) return; setFuSel([...fuSel, k]); } else setFuSel(fuSel.filter((x) => x !== k)); }} aria-label={o0.order_no || ""} data-fu-check /> : <Dot c={DOT_C.ord} />}<button type="button" className="font-semibold hover:underline" onClick={() => { if (ctx.pur && po) setPoView(po); else { const it = itemOf(o0.item_id); if (it && ctx.canManage) setDlg({ it, o: o0 }); } }} data-po-open>{o0.order_no || "–"}</button>
              <span className="text-slate-600">{supName(ctx, o0.supplier_id, o0.supplier) || tx("ohne Lieferant")}</span><PoBadge state={state} />
              {po && (po.sent_at ? <span className="text-xs text-slate-500">✉ {tx("gesendet")}</span> : ctx.pur && po.by_user && <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-900">{tx("noch nicht gesendet")}</span>)}
              <span className="ml-auto text-xs text-slate-500">{tx("bestellt am {0}", dmyIso(o0.ordered_on))} ({tx("vor {0} Tagen", age(o0))})</span>
              {late && <span className="text-xs font-semibold text-amber-700">{tx("überfällig")}</span>}
              {po && po.followup_at && <span className="text-xs font-semibold text-blue-700">✉ {tx("nachgefragt am {0}", dmyIso(isoDay(po.followup_at)))}{po.followup_count > 1 ? ` (${po.followup_count}×)` : ""}</span>}
            </div>
            <ul className="mt-1 pl-5 text-sm text-slate-700">{ls.map((o) => { const it = itemOf(o.item_id); return it ? <li key={o.id}>{it.name}{o.qty != null ? ` · ${nf(o.qty)} ${orderUnit(it)}` : ""}{Number(o.received_qty || 0) > 0 ? <span className="text-xs text-amber-700"> · {tx("erhalten {0}", nf(o.received_qty))}</span> : null}</li> : null; })}</ul>
          </li>); })}</ul> : <p className="px-3 py-2.5 text-sm text-slate-500">{tx("Keine offenen Bestellungen.")}</p>}
        {ctx.canManage && ctx.pur && openO.length > 0 && (() => { const keys = [...new Set(openO.map((o) => o.po_id || o.id))]; const lateK = [...new Set(openO.filter((o) => age(o) > (ctx.overdueDays || 7) && !fuRecent(ctx, o.po_id)).map((o) => o.po_id || o.id))]; return (
          <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 bg-slate-50 px-3 py-2" data-fu-bar>
            <span className="text-xs text-slate-500">{tx("Gesendete Bestellungen anhaken, um beim Lieferanten nachzufragen.")}</span>
            {lateK.length > 0 && <button type="button" className="text-xs underline" onClick={() => setFuSel(lateK.filter((k) => keys.includes(k)))} data-fu-late>{tx("Alle überfälligen anhaken ({0})", lateK.length)}</button>}
            <button type="button" className={`${btnPrimary} ml-auto`} disabled={!fuSel.length} onClick={() => setFuDlg(true)} data-fu-open>✉ {tx("Nachfragen ({0})", fuSel.length)}</button>
          </div>); })()}
      </Section>

      {ctx.pur && <Section id="in" title={tx("Wareneingang")} dots={[[recent.filter((m) => !m.delivery_note).length, "#64748B", "#fff"]]} open={!!open.in} onToggle={() => tog("in")} extra={openO.length ? <span className="text-xs text-slate-500">{tx("{0} Lieferungen erwartet", openO.length)}</span> : null}>
        {openO.length ? <div className="overflow-x-auto"><table className="w-full text-sm" data-receive-table>
          <thead className="bg-slate-50 text-left text-xs text-slate-500"><tr><th className="px-3 py-1.5">{tx("Bestell-Nr.")}</th><th className="pr-3">{tx("Lieferant")}</th><th className="pr-3">{tx("Artikel")}</th><th className="pr-3 text-right">{tx("Bestellt")}</th><th className="pr-3 text-right">{tx("Erhalten")}</th><th className="pr-3 text-right">{tx("Offen")}</th><th></th></tr></thead>
          <tbody>{openO.map((o) => { const it = itemOf(o.item_id); if (!it) return null; const rest = o.qty != null ? Math.max(0, r2(Number(o.qty) - Number(o.received_qty || 0))) : null; return (
            <tr key={o.id} className="border-t border-slate-100">
              <td className="px-3 py-2">{o.order_no || "–"}</td><td className="pr-3">{supName(ctx, o.supplier_id, o.supplier) || "–"}</td><td className="pr-3">{it.name}</td>
              <td className="pr-3 text-right">{nf(o.qty)}</td><td className="pr-3 text-right">{nf(o.received_qty || 0)}</td><td className={`pr-3 text-right ${o.received_qty ? "font-semibold text-amber-700" : ""}`}>{rest == null ? "–" : nf(rest)}</td>
              <td className="whitespace-nowrap pr-3 text-right">{ctx.canManage && <span className="inline-flex items-center gap-2">
                {Number(o.received_qty || 0) > 0 && <button type="button" className="text-xs underline" onClick={() => finish(o)} data-receive-finish>{tx("Abschließen")}</button>}
                {cand(o).length > 0 && <button type="button" className="rounded-lg border border-teal-700 bg-white px-2.5 py-1 text-xs font-semibold text-teal-800 hover:bg-teal-50" onClick={() => setLinkO(o)} data-link-open>{tx("Lieferschein zuordnen")}</button>}
                <button type="button" className="rounded-lg bg-teal-700 px-2.5 py-1 text-xs font-semibold text-white hover:bg-teal-800" onClick={() => setRecv(o)} data-receive-open>{tx("Empfangen")}</button></span>}</td>
            </tr>); })}</tbody></table></div> : <p className="px-3 py-2.5 text-sm text-slate-500">{tx("Keine Lieferung erwartet.")}</p>}
        {recent.length > 0 && (
          <div className="border-t border-slate-200 bg-slate-50/60 px-3 py-2" data-recent-in>
            <div className="mb-1 text-xs font-semibold text-slate-600">{tx("Erhalten (letzte 30 Tage)")}</div>
            <ul>{recent.map((m) => { const it = itemOf(m.item_id); return (
              <li key={m.id} className="flex flex-wrap items-center gap-x-2 gap-y-0.5 border-b border-slate-100 py-1.5 text-sm last:border-0"><Dot c={m.delivery_note ? "#10B981" : "#64748B"} />
                <span className="min-w-0 flex-1">{dmyIso(isoDay(m.at))} · {it ? `${it.name} · ${fmtQty(it, m.qty)}` : "?"}{supName(ctx, m.supplier_id, m.supplier) ? ` · ${supName(ctx, m.supplier_id, m.supplier)}` : ""}{m.order_id && recentNo[m.order_id] ? ` · ${recentNo[m.order_id]}` : ""}</span>
                {m.doc_id && <button type="button" className="text-xs underline" onClick={() => openDoc(sb, m.doc_id)} title={tx("Gescannten Lieferschein öffnen")} data-open-doc>📄</button>}
                {m.delivery_note ? <span className="text-xs text-slate-500">{tx("Lieferschein")} {m.delivery_note}</span>
                  : <span className="inline-flex items-center gap-2"><span className="text-xs text-slate-500">{tx("Lieferschein fehlt")}</span>{ctx.canManage && <button type="button" className="text-xs underline" onClick={() => addLs(m)} data-add-ls>{tx("nachtragen")}</button>}</span>}</li>); })}</ul>
            <p className="mt-1 text-xs text-slate-500">{tx("Versehentlich doppelt eingebucht? Unter „Verlauf“ die Buchung stornieren.")}</p>
          </div>)}
      </Section>}

      {pick && (
        <Modal title={tx("Artikel bestellen")} onClose={() => setPick(false)}>
          <div className="space-y-3">
            <p className="text-sm text-slate-600">{tx("Jeden Artikel bestellen – auch wenn die Mindestmenge noch nicht erreicht ist.")}</p>
            <select className={inp} value={pickId} onChange={(e) => setPickId(e.target.value)} data-order-pick>
              <option value="">{tx("– Artikel wählen –")}</option>
              {d.items.filter((x) => x.active && !orderOf(x.id)).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </select>
            <div className="flex justify-end gap-2"><button type="button" className={btnLight} onClick={() => setPick(false)}>{tx("Abbrechen")}</button>
              <button type="button" className={btnPrimary} disabled={!pickId} onClick={() => { setPick(false); setDlg({ it: itemOf(pickId) }); setPickId(""); }}>{tx("Weiter")}</button></div>
          </div>
        </Modal>)}
      {dlg && <OrderDialog ctx={ctx} it={dlg.it} o={dlg.o} onClose={() => { setDlg(null); setRev((x) => x + 1); }} />}
      {listDlg && <OrderListDialog ctx={ctx} items={toOrder.map((a) => a.item)} unitId={unitF} onClose={() => setListDlg(false)} />}
      {rfqNew && <RfqDialog ctx={ctx} onClose={() => setRfqNew(false)} onSaved={(ref, sent, fails) => { setRfqNew(false); setOpen((p) => ({ ...p, rfq: true })); setMsg(fails.length ? { kind: "warn", text: tx("{0} angelegt. Nicht gesendet: {1}", ref, fails.join("; ")) } : { kind: "ok", text: sent ? tx("{0} angelegt und per E-Mail gesendet.", ref) : tx("{0} angelegt.", ref) }); setRev((x) => x + 1); }} />}
      {offDlg && <OfferDialog ctx={ctx} off={offDlg.off} rfq={offDlg.rfq} onClose={() => setOffDlg(null)} onDone={() => { setOffDlg(null); setRev((x) => x + 1); }} />}
      {fuDlg && <FollowUpDialog ctx={ctx} lines={openO.filter((o) => fuSel.includes(o.po_id || o.id))} onClose={() => setFuDlg(false)} onDone={(n) => { setFuDlg(false); setFuSel([]); setMsg({ kind: "ok", text: tx("{0} Nachfrage(n) gesendet.", n) }); reload(); }} />}
      {multi && <MultiOrderDialog ctx={ctx} items={toOrder.filter((a) => sel.includes(a.item.id)).map((a) => a.item)} sugQty={(it) => { const goal = Number(it.target_qty) > 0 ? Number(it.target_qty) : Number(it.min_qty); const per = it.unit_mode === "both" ? Math.max(1, it.pack_size) : 1; return Math.max(1, Math.ceil((goal - atMain(it)) / per)); }}
        onClose={() => setMulti(false)} onDone={(pos) => { setMulti(false); setSel([]); setOpen((p) => ({ ...p, ord: true })); reload().then(() => setSaved(pos)); }} />}
      {saved && (
        <Modal title={tx("Gespeichert")} onClose={() => setSaved(null)}>
          <div className="space-y-3" data-order-saved>
            <p className="text-sm text-slate-600">{tx("Die Artikel sind in diesen Bestellungen gesammelt. Sie können sie jetzt senden – oder später, wenn noch etwas dazukommt.")}</p>
            <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200">{saved.map((p) => { const cur = (d.pos || []).find((x) => x.id === p.id) || p; return (
              <li key={p.id} className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm"><span className="font-semibold">{cur.po_no}</span><span className="text-slate-600">{(ctx.supById(cur.supplier_id) || {}).name || cur.supplier_name || ""}</span>
                <button type="button" className={`${btnLight} ml-auto`} onClick={() => { setSaved(null); setPoView(cur); }} data-order-saved-open>{tx("Ansehen / senden")}</button></li>); })}</ul>
            <div className="flex justify-end"><button type="button" className={btnPrimary} onClick={() => setSaved(null)}>{tx("Später senden")}</button></div>
          </div>
        </Modal>)}
      {poDlg && <PODialog ctx={ctx} po={poDlg.po} init={poDlg.init} suggest={toOrder.map((a) => { const it = a.item; const sp = ctx.prefSup(it.id); const goal = Number(it.target_qty) > 0 ? Number(it.target_qty) : Number(it.min_qty); const per = it.unit_mode === "both" ? Math.max(1, it.pack_size) : 1; return { item_id: it.id, supplier_id: sp ? sp.id : null, qty: Math.max(1, Math.ceil((goal - atMain(it)) / per)) }; })} onClose={() => setPoDlg(null)} onSaved={(po) => { setPoDlg(null); setOpen((p) => ({ ...p, ord: true })); setMsg({ kind: "ok", text: tx("Bestellung {0} gespeichert.", po.po_no) }); reload().then(() => setPoView(po)); }} />}
      {poView && <PODetail ctx={ctx} po={(d.pos || []).find((x) => x.id === poView.id) || poView} onClose={() => setPoView(null)} onChanged={() => reload()} onEdit={(po) => { setPoView(null); setPoDlg({ po }); }} />}
      {lsDlg && (
        <Modal title={tx("Lieferschein nachtragen")} onClose={() => setLsDlg(null)}>
          <div className="space-y-3" data-ls-form>
            <p className="text-sm text-slate-600">{tx("Lieferschein-Nr. für die Lieferung vom {0}:", dmyIso(isoDay(lsDlg.m.at)))}</p>
            <input className={inp} autoFocus maxLength={120} value={lsDlg.v} onChange={(e) => setLsDlg({ ...lsDlg, v: e.target.value })} onKeyDown={(e) => { if (e.key === "Enter") saveLs(); }} data-ls-input />
            <div className="flex justify-end gap-2"><button type="button" className={btnLight} onClick={() => setLsDlg(null)}>{tx("Abbrechen")}</button>
              <button type="button" className={btnPrimary} disabled={!lsDlg.v.trim()} onClick={saveLs} data-ls-save>{tx("Speichern")}</button></div>
          </div>
        </Modal>)}
      {scanDoc && <ScanDocDialog ctx={ctx} onClose={() => setScanDoc(false)} onRead={(doc, ai) => { setScanDoc(false); setReviewDoc({ doc, ai }); }} />}
      {reviewDoc && <ReviewDocDialog ctx={ctx} doc={reviewDoc.doc} ai={reviewDoc.ai} onClose={() => setReviewDoc(null)} onDone={() => { setReviewDoc(null); setMsg({ kind: "ok", text: tx("Lieferschein abgelegt.") }); reload(); }} />}
      {linkO && <LinkDialog ctx={ctx} o={linkO} moves={cand(linkO)} onClose={() => setLinkO(null)}
        onDone={(res) => { setLinkO(null); setMsg({ kind: "ok", text: res && res.closed ? tx("Zugeordnet – Bestellung abgeschlossen.") : tx("Zugeordnet – Rest bleibt offen.") }); reload(); }} />}
      {recv && <ReceiveDialog ctx={ctx} o={recv} scanned={cand(recv).length} onClose={() => setRecv(null)} onComplaint={() => { setRek({ supplier_id: recv.supplier_id, item_id: recv.item_id }); }}
        onDone={(res) => { setRecv(null); setMsg({ kind: "ok", text: res && res.closed ? tx("Eingebucht – Bestellung abgeschlossen.") : tx("Eingebucht – Rest bleibt offen.") }); reload(); }} />}
      {rek && <ComplaintDialog ctx={ctx} init={rek} onClose={() => setRek(null)} onSaved={(ref, sent) => { setRek(null); setMsg({ kind: "ok", text: sent ? tx("{0} gespeichert und per E-Mail gesendet.", ref) : tx("{0} gespeichert.", ref) }); }} />}
    </div>
  );
}

// Artikel → Lieferanten (mehrere, einer bevorzugt)
function ItemSuppliersEdit({ ctx, rows, setRows, ro }) {
  const act = ctx.activeSups();
  const setRow = (i, k, v) => setRows(rows.map((r, j) => (j === i ? { ...r, [k]: v } : k === "preferred" && v ? { ...r, preferred: false } : r)));
  return (
    <div className="sm:col-span-3" data-item-suppliers>
      <div className="mb-1 text-xs font-medium text-slate-600">{tx("Lieferanten")} <span className="font-normal text-slate-400">{tx("– ★ = bevorzugt, wird bei Bestellung und Wareneingang vorgeschlagen")}</span></div>
      {!act.length && !rows.length && <p className="text-xs text-slate-500">{tx("Noch keine Lieferanten angelegt (Menü „Lieferanten“).")}</p>}
      {rows.map((r, i) => (
        <div key={i} className="mb-1.5 flex flex-wrap items-center gap-2">
          <button type="button" disabled={ro} className={`text-lg leading-none ${r.preferred ? "text-amber-500" : "text-slate-300"}`} aria-label={tx("bevorzugt")} aria-pressed={!!r.preferred} onClick={() => setRow(i, "preferred", !r.preferred)}>{r.preferred ? "★" : "☆"}</button>
          <select className={`${inpBase} w-48`} disabled={ro} value={r.supplier_id} onChange={(e) => setRow(i, "supplier_id", e.target.value)}>
            <option value="">{tx("– Lieferant –")}</option>
            {(ctx.d.suppliers || []).filter((x) => !x.archived_at || x.id === r.supplier_id).map((x) => <option key={x.id} value={x.id}>{x.name}{x.archived_at ? ` (${tx("archiviert")})` : ""}</option>)}
          </select>
          <input className={`${inpBase} w-36`} disabled={ro} placeholder={tx("Art.-Nr. beim Lieferanten")} maxLength={80} value={r.order_no || ""} onChange={(e) => setRow(i, "order_no", e.target.value)} />
          <span className="text-xs text-slate-500" data-last-price>{r.price != null ? tx("zuletzt {0} je Bestelleinheit", eur(r.price)) : tx("noch kein Preis – kommt aus Angebot oder Bestellung")}</span>
          {!ro && <button type="button" className="text-slate-400 hover:text-rose-600" aria-label={tx("Entfernen")} onClick={() => setRows(rows.filter((_, j) => j !== i))}><X size={15} /></button>}
        </div>))}
      {!ro && act.length > 0 && <button type="button" className={btnLight} onClick={() => setRows([...rows, { supplier_id: "", order_no: "", price: null, preferred: !rows.length }])}><Plus size={14} />{tx("Lieferant zuordnen")}</button>}
    </div>
  );
}

// ---------- Lieferscheine scannen, lesen lassen, bestätigen, ablegen (12.12.2026, SQL 90) ----------
const LS_BUCKET = "lieferscheine";
const MAX_SIDE = 2200;
async function loadImg(src) { return await new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = rej; im.src = src; }); }
// Bild verkleinern (max. 2200 px) und als JPEG – Handyfotos sind sonst zu groß
export async function shrinkImage(blob, max = MAX_SIDE, q = 0.86) {
  const url = URL.createObjectURL(blob);
  try {
    const im = await loadImg(url); const k = Math.min(1, max / Math.max(im.naturalWidth, im.naturalHeight));
    const c = document.createElement("canvas"); c.width = Math.round(im.naturalWidth * k); c.height = Math.round(im.naturalHeight * k);
    c.getContext("2d").drawImage(im, 0, 0, c.width, c.height);
    return await new Promise((res) => c.toBlob((b) => res(b || blob), "image/jpeg", q));
  } finally { URL.revokeObjectURL(url); }
}
// Perspektive entzerren: 4 Ecken (oben links, oben rechts, unten rechts, unten links) → Rechteck
function homography(src, dst) {
  const A = [], b = [];
  for (let i = 0; i < 4; i++) { const [x, y] = src[i], [u, v] = dst[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.push(u); A.push([0, 0, 0, x, y, 1, -v * x, -v * y]); b.push(v); }
  for (let i = 0; i < 8; i++) { let p = i; for (let r = i + 1; r < 8; r++) if (Math.abs(A[r][i]) > Math.abs(A[p][i])) p = r;
    [A[i], A[p]] = [A[p], A[i]]; [b[i], b[p]] = [b[p], b[i]];
    for (let r = 0; r < 8; r++) if (r !== i) { const f = A[r][i] / A[i][i]; for (let c = i; c < 8; c++) A[r][c] -= f * A[i][c]; b[r] -= f * b[i]; } }
  const h = b.map((v, i) => v / A[i][i]); return [...h, 1];
}
async function warpImage(blob, q) {
  const url = URL.createObjectURL(blob);
  try {
    const im = await loadImg(url); const W = im.naturalWidth, H = im.naturalHeight;
    const sc = document.createElement("canvas"); sc.width = W; sc.height = H; const sx = sc.getContext("2d"); sx.drawImage(im, 0, 0);
    const src = sx.getImageData(0, 0, W, H).data;
    const P = q.map(([x, y]) => [x * W, y * H]); const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
    let w = Math.round((dist(P[0], P[1]) + dist(P[3], P[2])) / 2), h = Math.round((dist(P[0], P[3]) + dist(P[1], P[2])) / 2);
    const k = Math.min(1, MAX_SIDE / Math.max(w, h)); w = Math.max(10, Math.round(w * k)); h = Math.max(10, Math.round(h * k));
    const M = homography([[0, 0], [w, 0], [w, h], [0, h]], P); // Ziel → Quelle
    const oc = document.createElement("canvas"); oc.width = w; oc.height = h; const ox = oc.getContext("2d"); const out = ox.createImageData(w, h); const o = out.data;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const z = M[6] * x + M[7] * y + 1; const u = (M[0] * x + M[1] * y + M[2]) / z, v = (M[3] * x + M[4] * y + M[5]) / z;
      const ix = Math.min(W - 1, Math.max(0, u | 0)), iy = Math.min(H - 1, Math.max(0, v | 0)); const si = (iy * W + ix) * 4, di = (y * w + x) * 4;
      o[di] = src[si]; o[di + 1] = src[si + 1]; o[di + 2] = src[si + 2]; o[di + 3] = 255;
    }
    ox.putImageData(out, 0, 0);
    return await new Promise((res) => oc.toBlob((b) => res(b), "image/jpeg", 0.88));
  } finally { URL.revokeObjectURL(url); }
}
// Ecken des Blattes grob finden: helles Papier vor dunklerem Hintergrund (sonst Rand 3 %)
async function guessCorners(blob) {
  const def = [[0.03, 0.03], [0.97, 0.03], [0.97, 0.97], [0.03, 0.97]];
  const url = URL.createObjectURL(blob);
  try {
    const im = await loadImg(url); const k = 160 / Math.max(im.naturalWidth, im.naturalHeight);
    const w = Math.max(8, Math.round(im.naturalWidth * k)), h = Math.max(8, Math.round(im.naturalHeight * k));
    const c = document.createElement("canvas"); c.width = w; c.height = h; const x = c.getContext("2d"); x.drawImage(im, 0, 0, w, h);
    const px = x.getImageData(0, 0, w, h).data; const L = new Float32Array(w * h); let sum = 0;
    for (let i = 0; i < w * h; i++) { L[i] = 0.3 * px[i * 4] + 0.59 * px[i * 4 + 1] + 0.11 * px[i * 4 + 2]; sum += L[i]; }
    const sorted = Array.from(L).sort((a, b) => a - b); const thr = (sorted[Math.floor(sorted.length * 0.2)] + sorted[Math.floor(sorted.length * 0.9)]) / 2;
    let n = 0; const best = [[Infinity], [-Infinity], [-Infinity], [Infinity]]; const pts = [null, null, null, null];
    for (let yy = 0; yy < h; yy++) for (let xx = 0; xx < w; xx++) { if (L[yy * w + xx] < thr) continue; n++;
      const a = xx + yy, b = xx - yy;
      if (a < best[0][0]) { best[0] = [a]; pts[0] = [xx, yy]; } if (b > best[1][0]) { best[1] = [b]; pts[1] = [xx, yy]; }
      if (a > best[2][0]) { best[2] = [a]; pts[2] = [xx, yy]; } if (b < best[3][0]) { best[3] = [b]; pts[3] = [xx, yy]; } }
    if (n < w * h * 0.15 || n > w * h * 0.97 || pts.some((p) => !p)) return def;
    return pts.map(([a, b]) => [a / w, b / h]);
  } catch (e) { return def; } finally { URL.revokeObjectURL(url); }
}
function CropEditor({ page, onDone, onCancel }) {
  const [q, setQ] = useState([[0.03, 0.03], [0.97, 0.03], [0.97, 0.97], [0.03, 0.97]]);
  useEffect(() => { let alive = true; guessCorners(page.blob).then((c) => { if (alive) setQ(c); }); return () => { alive = false; }; }, [page.blob]);
  const [busy, setBusy] = useState(false);
  const box = useRef(null); const drag = useRef(-1);
  const move = (e) => { if (drag.current < 0 || !box.current) return; const r = box.current.getBoundingClientRect();
    const x = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y = Math.min(1, Math.max(0, (e.clientY - r.top) / r.height));
    setQ((p) => p.map((c, i) => (i === drag.current ? [x, y] : c))); };
  return (
    <Modal title={tx("Zuschneiden")} onClose={onCancel}>
      <div className="space-y-3" data-crop>
        <p className="text-sm text-slate-600">{tx("Die vier Punkte auf die Ecken des Lieferscheins ziehen. Das Bild wird gerade gerückt.")}</p>
        <div ref={box} className="relative mx-auto max-w-full touch-none select-none" style={{ width: "fit-content" }} onPointerMove={move} onPointerUp={() => { drag.current = -1; }} onPointerLeave={() => { drag.current = -1; }}>
          <img src={page.url} alt="" className="block max-h-[60vh] max-w-full" draggable={false} />
          <svg className="pointer-events-none absolute inset-0 h-full w-full" viewBox="0 0 100 100" preserveAspectRatio="none"><polygon points={q.map(([x, y]) => `${x * 100},${y * 100}`).join(" ")} fill="rgba(13,148,136,.12)" stroke="#0d9488" strokeWidth="0.6" vectorEffect="non-scaling-stroke" /></svg>
          {q.map(([x, y], i) => <span key={i} role="slider" aria-label={tx("Ecke {0}", i + 1)} aria-valuenow={Math.round(x * 100)} tabIndex={0} onPointerDown={(e) => { drag.current = i; e.currentTarget.parentElement.setPointerCapture && e.currentTarget.parentElement.setPointerCapture(e.pointerId); }}
            className="absolute h-7 w-7 -translate-x-1/2 -translate-y-1/2 cursor-grab rounded-full border-2 border-white bg-teal-600 shadow" style={{ left: `${x * 100}%`, top: `${y * 100}%` }} />)}
        </div>
        <div className="flex justify-end gap-2">
          <button type="button" className={btnLight} onClick={onCancel}>{tx("Abbrechen")}</button>
          <button type="button" className={btnPrimary} disabled={busy} onClick={async () => { setBusy(true); const b = await warpImage(page.blob, q); setBusy(false); if (b) onDone(b); }} data-crop-go>{busy ? tx("Einen Moment …") : tx("Übernehmen")}</button>
        </div>
      </div>
    </Modal>
  );
}

// Kamera direkt im Programm (Handy und Computer): Live-Bild, „Aufnehmen“ – mehrere Seiten hintereinander
export function DocCamera({ onShot, onClose, onFallback, title, hint, single }) {
  const vid = useRef(null); const stream = useRef(null);
  const [err, setErr] = useState(null); const [n, setN] = useState(0); const [flash, setFlash] = useState(false);
  useEffect(() => {
    let alive = true;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { setErr("nocam"); return undefined; }
    // wie beim Barcode-Scanner: erst hohe Auflösung, dann einfacher, dann irgendeine Kamera; belegte Kamera kurz danach noch einmal
    const tries = [
      { video: { facingMode: "environment", width: { ideal: 2560 }, height: { ideal: 1920 } }, audio: false },
      { video: { facingMode: "environment" }, audio: false },
      { video: true, audio: false },
    ];
    (async () => {
      let last = null;
      for (let round = 0; round < 2 && alive; round++) {
        for (const c of tries) {
          try {
            const st = await navigator.mediaDevices.getUserMedia(c);
            if (!alive) { st.getTracks().forEach((t) => t.stop()); return; }
            stream.current = st;
            if (vid.current) { vid.current.srcObject = st; try { await vid.current.play(); } catch (e) { /* iOS: startet beim Antippen */ } }
            return;
          } catch (e) { last = e; if (e && (e.name === "NotAllowedError" || e.name === "SecurityError")) { if (alive) setErr("denied"); return; } }
        }
        if (last && (last.name === "NotReadableError" || last.name === "AbortError")) await new Promise((r) => setTimeout(r, 900)); else break;
      }
      if (alive) setErr(last && last.name === "NotReadableError" ? "busy" : `nocam:${(last && last.name) || ""}`);
    })();
    return () => { alive = false; if (stream.current) stream.current.getTracks().forEach((t) => t.stop()); };
  }, []);
  function shoot() {
    const v = vid.current; if (!v || !v.videoWidth) return;
    const c = document.createElement("canvas"); c.width = v.videoWidth; c.height = v.videoHeight; c.getContext("2d").drawImage(v, 0, 0);
    c.toBlob((b) => { if (b) { onShot(b); setN((x) => x + 1); setFlash(true); setTimeout(() => setFlash(false), 180); if (single) onClose(); } }, "image/jpeg", 0.9);
  }
  return (
    <Modal title={title || tx("Lieferschein scannen")} onClose={onClose}>
      <div className="space-y-3" data-doc-camera>
        {err ? (
          <div className="space-y-2 rounded-xl bg-amber-50 px-3 py-3 text-sm text-amber-900">
            <p>{err === "denied" ? tx("Der Zugriff auf die Kamera wurde nicht erlaubt. Bitte im Browser die Kamera für diese Seite erlauben.") : err === "busy" ? tx("Die Kamera wird gerade von einer anderen App benutzt. Bitte die andere App schließen und erneut versuchen.") : tx("Keine Kamera gefunden.")}{String(err).startsWith("nocam:") && err.length > 6 ? <span className="block text-xs opacity-70">({err.slice(6)})</span> : null}</p>
            <button type="button" className={btnLight} onClick={onFallback}>{tx("Foto oder Datei wählen")}</button>
          </div>
        ) : (
          <div className="relative overflow-hidden rounded-xl bg-black">
            <video ref={vid} playsInline muted autoPlay className="block max-h-[65vh] w-full object-contain" onClick={() => vid.current && vid.current.play().catch(() => {})} />
            <div className="pointer-events-none absolute inset-[6%] rounded-lg border-2 border-dashed border-white/70" />
            {flash && <div className="absolute inset-0 bg-white/70" />}
          </div>)}
        <p className="text-xs text-slate-500">{hint || tx("Lieferschein flach hinlegen, ganz ins Bild nehmen, gutes Licht. Danach „Aufnehmen“ – für jede Seite einmal.")}</p>
        <div className="flex items-center justify-end gap-2">
          {n > 0 && <span className="mr-auto text-sm text-emerald-700">✓ {tx("{0} Seite(n) aufgenommen", n)}</span>}
          <button type="button" className={btnLight} onClick={onClose}>{n ? tx("Fertig") : tx("Abbrechen")}</button>
          {!err && <button type="button" className={btnPrimary} onClick={shoot} data-cam-shot><Camera size={16} />{tx("Aufnehmen")}</button>}
        </div>
      </div>
    </Modal>
  );
}

async function signedUrl(sb, path) {
  try { const r = await sb.storage.from(LS_BUCKET).createSignedUrl(path, 900); return r.error ? null : r.data && r.data.signedUrl; } catch (e) { return null; }
}
// Lieferschein ansehen: öffnet überall dieselbe Ansicht (DocDetailHost in LagerView / LagerScanPage)
function openDoc(sb, docId) { if (typeof window !== "undefined" && docId) window.dispatchEvent(new CustomEvent("dg-open-doc", { detail: docId })); }
export function DocDetailHost({ ctx }) {
  const [id, setId] = useState(null);
  useEffect(() => { const h = (e) => setId(e.detail); window.addEventListener("dg-open-doc", h); return () => window.removeEventListener("dg-open-doc", h); }, []);
  return id ? <DocDetail ctx={ctx} docId={id} onClose={() => setId(null)} /> : null;
}
function DocDetail({ ctx, docId, onClose }) {
  const { sb, d } = ctx;
  const [doc, setDoc] = useState(null);
  const [moves, setMoves] = useState([]);
  const [urls, setUrls] = useState([]);
  const [add, setAdd] = useState(false);
  const [rev, setRev] = useState(0);
  useEffect(() => { let alive = true;
    sb.from("inv_delivery_docs").select("*").eq("id", docId).maybeSingle().then(async (r) => { if (!alive) return; const x = r.data || null; setDoc(x);
      const u = x ? await Promise.all((x.files || []).map((f) => signedUrl(sb, f))) : []; if (alive) setUrls(u); });
    sb.from("inv_moves").select("id, at, item_id, qty, lot, expiry, voided_at").eq("doc_id", docId).then((r) => { if (alive) setMoves(r.error ? [] : r.data || []); });
    return () => { alive = false; }; }, [docId, sb, rev]);
  const sup = doc && ctx.supById(doc.supplier_id);
  const po = doc && doc.po_id && (d.pos || []).find((p) => p.id === doc.po_id);
  return (
    <Modal title={doc ? `${tx("Lieferschein")} ${doc.ls_no || tx("ohne Nr.")}` : tx("Lieferschein")} onClose={onClose} wide>
      {!doc ? <p className="text-sm text-slate-500">{tx("Lädt …")}</p> : (
        <div className="space-y-3" data-doc-detail>
          <div className="text-sm text-slate-600">{[sup ? sup.name : doc.supplier_name, doc.ls_date ? dmyIso(doc.ls_date) : dmyIso(isoDay(doc.created_at)), po ? `${tx("Bestellung")} ${po.po_no}` : null, doc.confirmed_by_name ? tx("bestätigt von {0}", doc.confirmed_by_name) : tx("noch nicht bestätigt")].filter(Boolean).join(" · ")}</div>
          {moves.length > 0 && <table className="w-full text-sm"><thead className="text-left text-xs text-slate-500"><tr><th className="py-1">{tx("Artikel")}</th><th className="text-right">{tx("Menge")}</th><th className="pl-3">Lot</th><th className="pl-3">{tx("Verwendbar bis")}</th></tr></thead>
            <tbody>{moves.map((m) => { const it = d.items.find((x) => x.id === m.item_id); return <tr key={m.id} className={`border-t border-slate-100 ${m.voided_at ? "text-slate-400 line-through" : ""}`}><td className="py-1">{it ? it.name : "?"}</td><td className="text-right">{it ? fmtQty(it, m.qty) : m.qty}</td><td className="pl-3">{m.lot || ""}</td><td className="pl-3">{m.expiry ? dmyIso(m.expiry) : ""}</td></tr>; })}</tbody></table>}
          {(doc.files || []).length ? (
            <div className="space-y-2">{(doc.files || []).map((f, i) => { const u = urls[i]; return (
              <div key={f} className="overflow-hidden rounded-xl border border-slate-200 bg-slate-50">
                {!u ? <div className="grid h-40 place-items-center text-sm text-slate-500">{tx("Lädt …")}</div>
                  : f.endsWith(".pdf") ? <iframe title={tx("Lieferschein")} src={u} className="h-[60vh] w-full" /> : <img src={u} alt={tx("Seite {0}", i + 1)} className="max-h-[70vh] w-full object-contain" />}
                {u && <div className="border-t border-slate-200 bg-white px-3 py-1.5 text-right"><a href={u} target="_blank" rel="noopener noreferrer" className="text-xs underline">{tx("In neuem Fenster öffnen / herunterladen")}</a></div>}
              </div>); })}</div>
          ) : (
            <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 px-3 py-4 text-center text-sm text-slate-600" data-doc-noscan>
              {tx("Kein Scan vorhanden – dieser Lieferschein wurde manuell eingetragen.")}
            </div>)}
          <div className="flex flex-wrap justify-end gap-2">
            {ctx.canManage && <button type="button" className={btnLight} onClick={() => setAdd(true)} data-doc-addscan><Camera size={15} />{(doc.files || []).length ? tx("Seite hinzufügen") : tx("Scan hinzufügen")}</button>}
            <button type="button" className={btnPrimary} onClick={onClose}>{tx("Schließen")}</button>
          </div>
        </div>)}
      {add && doc && <ScanDocDialog ctx={ctx} attachDoc={doc} onClose={() => setAdd(false)} onRead={() => { setAdd(false); setRev((x) => x + 1); }} />}
    </Modal>
  );
}

function ScanDocDialog({ ctx, attachDoc, onClose, onRead }) {
  const { org, sb } = ctx;
  const [pages, setPages] = useState([]); // { kind, blob, url, name }
  const [crop, setCrop] = useState(null);
  const [camOn, setCamOn] = useState(false);
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState(null);
  const camRef = useRef(null), fileRef = useRef(null);
  useEffect(() => () => pages.forEach((p) => p.url && URL.revokeObjectURL(p.url)), []); // eslint-disable-line react-hooks/exhaustive-deps
  async function add(list) {
    const next = [];
    for (const f of Array.from(list || [])) {
      if (f.type === "application/pdf") { if (f.size > 20 * 1048576) { setMsg({ kind: "err", text: tx("Die PDF ist größer als 20 MB.") }); continue; } next.push({ kind: "pdf", blob: f, url: null, name: f.name }); }
      else if (/^image\//.test(f.type)) { const b = await shrinkImage(f); next.push({ kind: "img", blob: b, url: URL.createObjectURL(b), name: f.name }); }
    }
    setPages((p) => [...p, ...next].slice(0, 12));
  }
  async function go(read) {
    setMsg(null);
    if (!pages.length && (read || attachDoc)) return setMsg({ kind: "err", text: tx("Bitte zuerst den Lieferschein scannen oder eine Datei wählen.") });
    setBusy(tx("Wird hochgeladen …"));
    let doc = attachDoc ? { ...attachDoc } : null;
    if (!doc) { const ins = await sb.from("inv_delivery_docs").insert({ org_id: org.orgId }).select("*").single();
      if (ins.error) { setBusy(""); return setMsg({ kind: "err", text: errText(ins.error) }); } doc = ins.data; }
    const files = attachDoc ? [...(attachDoc.files || [])] : []; const off = files.length;
    for (let i = 0; i < pages.length; i++) {
      const p = pages[i]; const path = `${org.orgId}/${doc.id}/${String(off + i + 1).padStart(2, "0")}${attachDoc ? `-${Date.now().toString(36)}` : ""}.${p.kind === "pdf" ? "pdf" : "jpg"}`;
      const up = await sb.storage.from(LS_BUCKET).upload(path, p.blob, { contentType: p.kind === "pdf" ? "application/pdf" : "image/jpeg", upsert: false });
      if (up.error) { setBusy(""); return setMsg({ kind: "err", text: errText(up.error) }); }
      files.push(path);
    }
    if (files.length) { const u = await sb.from("inv_delivery_docs").update({ files }).eq("id", doc.id); if (u.error) { setBusy(""); return setMsg({ kind: "err", text: errText(u.error) }); } }
    doc.files = files;
    if (attachDoc) { setBusy(""); onRead(doc, null); return; }
    let ai = null;
    if (read) {
      setBusy(tx("Der Lieferschein wird gelesen …"));
      try {
        const res = await fetch("/api/lager/lieferschein", { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${org.session && org.session.access_token}` }, body: JSON.stringify({ id: doc.id }) });
        const j = await res.json().catch(() => ({}));
        if (res.ok && j.ok) ai = j.ai; else setMsg({ kind: "warn", text: (j.error || tx("Lesen nicht möglich")) + " – " + tx("bitte manuell eintragen.") });
      } catch (e) { setMsg({ kind: "warn", text: tx("Lesen nicht möglich") + " – " + tx("bitte manuell eintragen.") }); }
    }
    setBusy("");
    onRead(doc, ai);
  }
  return (
    <Modal title={tx("Lieferschein scannen")} onClose={onClose}>
      <div className="space-y-3" data-scan-doc>
        <p className="text-sm text-slate-600">{tx("Lieferschein fotografieren oder als PDF/Bild wählen. Mehrere Seiten möglich. Danach liest das Programm die Daten – Sie prüfen und bestätigen.")}</p>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={btnPrimary} onClick={() => setCamOn(true)} data-scan-cam><Camera size={16} />{tx("Seite scannen")}</button>
          <button type="button" className={btnLight} onClick={() => fileRef.current && fileRef.current.click()} data-scan-file>{tx("PDF oder Bild wählen")}</button>
          <input ref={camRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => { add(e.target.files); e.target.value = ""; }} data-scan-cam-input />
          <input ref={fileRef} type="file" accept="image/*,application/pdf" multiple className="hidden" onChange={(e) => { add(e.target.files); e.target.value = ""; }} data-scan-file-input />
        </div>
        {pages.length > 0 && <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4" data-scan-pages>{pages.map((p, i) => (
          <li key={i} className="rounded-lg border border-slate-200 bg-white p-1.5 text-center text-xs">
            {p.kind === "img" ? <img src={p.url} alt={tx("Seite {0}", i + 1)} className="mx-auto h-24 object-contain" /> : <div className="grid h-24 place-items-center text-slate-500">PDF<br />{p.name}</div>}
            <div className="mt-1 flex justify-center gap-2">
              {p.kind === "img" && <button type="button" className="underline" onClick={() => setCrop(i)}>{tx("Zuschneiden")}</button>}
              <button type="button" className="text-rose-700 underline" onClick={() => setPages(pages.filter((_, j) => j !== i))}>{tx("Entfernen")}</button>
            </div></li>))}</ul>}
        <p className="text-xs text-slate-500">{tx("Tipp: Auf dem iPhone bietet „Dateien“ → „Dokumente scannen“ einen Scan mit automatischem Zuschnitt; die PDF dann hier wählen.")}</p>
        <Msg msg={msg} />
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className={btnLight} onClick={onClose}>{tx("Abbrechen")}</button>
          {!attachDoc && <button type="button" className={btnLight} disabled={!!busy} onClick={() => go(false)} data-scan-manual>{pages.length ? tx("Nur ablegen, manuell eintragen") : tx("Ohne Scan manuell eintragen")}</button>}
          {attachDoc ? <button type="button" className={btnPrimary} disabled={!!busy} onClick={() => go(false)} data-scan-attach>{busy || tx("Scan speichern")}</button> : <button type="button" className={btnPrimary} disabled={!!busy} onClick={() => go(true)} data-scan-read>{busy || tx("Lesen lassen")}</button>}
        </div>
      </div>
      {camOn && <DocCamera onClose={() => setCamOn(false)} onShot={(b) => add([new File([b], "scan.jpg", { type: "image/jpeg" })])} onFallback={() => { setCamOn(false); if (camRef.current) camRef.current.click(); }} />}
      {crop != null && pages[crop] && <CropEditor page={pages[crop]} onCancel={() => setCrop(null)} onDone={(b) => { setPages(pages.map((p, j) => { if (j !== crop) return p; if (p.url) URL.revokeObjectURL(p.url); return { ...p, blob: b, url: URL.createObjectURL(b) }; })); setCrop(null); }} />}
    </Modal>
  );
}

// Prüfen und bestätigen
function ReviewDocDialog({ ctx, doc, ai, onClose, onDone }) {
  const { org, sb, d, mainId, tree } = ctx;
  const a = ai || doc.ai || { lines: [] };
  const [urls, setUrls] = useState([]);
  const [page, setPage] = useState(0);
  const [head, setHead] = useState({ supplier_id: doc.supplier_id || a.supplier_id || "", ls_no: doc.ls_no || a.delivery_note_no || "", ls_date: doc.ls_date || a.date || today() });
  const [moves, setMoves] = useState([]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const itemOf = (id) => d.items.find((x) => x.id === id);
  const per = (it) => (it && it.unit_mode === "both" && Number(it.pack_size) > 0 ? Number(it.pack_size) : 1);
  const toOU = (l, it) => { if (l.qty == null || !it) return l.qty == null ? "" : String(l.qty); const q = Number(l.qty); return String(r2(it.unit_mode === "both" && l.unit_kind === "content" ? q / per(it) : q)).replace(".", ","); };
  const [rows, setRows] = useState(() => !(a.lines || []).length ? [{ k: 1, text: "", art_no: "", item_id: "", qty: "", lot: "", exp: "", sure: true, to: null, pick: null, order: undefined }] : (a.lines || []).map((l, k) => ({ k, text: l.text || "", art_no: l.art_no || "", item_id: l.item_id || "", qty: toOU(l, itemOf(l.item_id)), lot: l.lot || "", exp: l.expiry || "", sure: !!l.sure, to: null, pick: null, order: undefined })));
  useEffect(() => { let alive = true; Promise.all((doc.files || []).map((f) => signedUrl(sb, f))).then((u) => { if (alive) setUrls(u); }); return () => { alive = false; }; }, [doc.files, sb]);
  useEffect(() => { let alive = true; const since = new Date(Date.now() - 45 * 86400000).toISOString();
    sb.from("inv_moves").select("id, at, item_id, qty, supplier, supplier_id, order_id, doc_id, delivery_note, voided_at").eq("org_id", org.orgId).eq("kind", "in").is("voided_at", null).is("doc_id", null).gte("at", since).order("at", { ascending: false }).limit(300)
      .then((r) => { if (alive) setMoves(r.error ? [] : r.data || []); }); return () => { alive = false; }; }, [sb, org.orgId]);
  const sup = ctx.supById(head.supplier_id);
  const normNo = (x) => String(x || "").replace(/\s+/g, "").toLowerCase();
  const refs = (a.order_refs || []).map(normNo);
  // Abgleich mit der Bestellung (SQL 91): Bestell-Nr. vom Lieferschein → Bestellung
  const matchPo = (d.pos || []).find((p) => p.po_no && refs.includes(normNo(p.po_no))) || null;
  const [poId, setPoId] = useState(doc.po_id || (matchPo ? matchPo.id : ""));
  const [poLines, setPoLines] = useState([]);
  useEffect(() => { let alive = true; if (!poId) { setPoLines([]); return undefined; } loadPoLines(sb, poId).then((ls) => { if (alive) setPoLines(ls); }); return () => { alive = false; }; }, [poId, sb]);
  const poRow = (d.pos || []).find((p) => p.id === poId) || null;
  const poChoices = (d.pos || []).filter((p) => p.status === "open" && (!head.supplier_id || p.supplier_id === head.supplier_id || p.id === poId)).slice(0, 60);
  const ordersFor = (itemId) => (d.orders || []).filter((o) => o.item_id === itemId);
  const bestOrder = (itemId) => { const os = ordersFor(itemId); return (poId && os.find((o) => o.po_id === poId)) || os.find((o) => o.order_no && refs.includes(normNo(o.order_no))) || os.find((o) => head.supplier_id && o.supplier_id === head.supplier_id) || os[0] || null; };
  const candOf = (itemId) => moves.filter((m) => m.item_id === itemId);
  const setRow = (k, p) => setRows((rs) => rs.map((r) => (r.k === k ? { ...r, ...p } : r)));
  const view = rows.map((r) => { const it = itemOf(r.item_id); const cand = it ? candOf(it.id) : [];
    const pick = r.pick || (cand.length ? [cand[0].id] : []); const ord = r.order === undefined ? (it ? (bestOrder(it.id) || {}).id || "" : "") : r.order;
    return { ...r, it, cand, pick, ord, mode: cand.length && pick.length ? "attach" : "book", to: r.to || (it ? mainId(it) : null) }; });
  async function confirm() {
    setMsg(null);
    if (!view.length) return setMsg({ kind: "err", text: tx("Keine Positionen – bitte mindestens eine Position eintragen.") });
    for (const r of view) {
      if (!r.it) return setMsg({ kind: "err", text: tx("Bitte für jede Position einen Artikel wählen: {0}", r.text || "?") });
      if (r.mode === "book") {
        if (!(num(r.qty) > 0)) return setMsg({ kind: "err", text: tx("Bitte eine Menge eintragen: {0}", r.it.name) });
        if (r.it.track_lot && !r.lot.trim()) return setMsg({ kind: "err", text: tx("Bitte die Lot-Nummer eintragen: {0}", r.it.name) });
        if (r.it.track_expiry && !r.exp) return setMsg({ kind: "err", text: tx("Bitte das Verfallsdatum eintragen: {0}", r.it.name) });
        if (!r.to) return setMsg({ kind: "err", text: tx("Bitte einen Lagerort wählen.") });
      }
    }
    setBusy(true);
    const ls = head.ls_no.trim() || null; let firstOrder = null;
    try {
      for (const r of view) {
        let ids = [];
        if (r.mode === "attach") {
          ids = r.pick;
          if (r.ord) { const x = await sb.rpc("inv_link_moves", { p_order: r.ord, p_moves: ids.filter((id) => { const m = moves.find((y) => y.id === id); return m && !m.order_id; }), p_delivery: ls, p_close: false });
            if (x.error && !/inv_no_moves/.test(x.error.message || "")) throw x.error; }
        } else {
          const x = r.ord ? await sb.rpc("inv_receive", { p_order: r.ord, p_qty: num(r.qty), p_to: r.to, p_lot: r.lot.trim(), p_expiry: r.exp || null, p_delivery: ls, p_close: false, p_note: null })
            : await sb.rpc("inv_book", { p_org: org.orgId, p_kind: "in", p_item: r.it.id, p_qty: num(r.qty) * per(r.it), p_from: null, p_to: r.to, p_lot: r.lot.trim(), p_expiry: r.exp || null, p_supplier: sup ? sup.name : (a.supplier_name || null), p_delivery: ls, p_note: null, p_delta: null });
          if (x.error) throw x.error;
          const last = await sb.from("inv_moves").select("id").eq("org_id", org.orgId).eq("item_id", r.it.id).eq("kind", "in").is("doc_id", null).order("at", { ascending: false }).limit(1);
          ids = (last.data || []).map((m) => m.id);
        }
        if (r.ord && !firstOrder) firstOrder = r.ord;
        if (ids.length) { const at = await sb.rpc("inv_doc_attach", { p_doc: doc.id, p_moves: ids }); if (at.error) throw at.error; }
      }
      const up = await sb.from("inv_delivery_docs").update({ status: "confirmed", supplier_id: sup ? sup.id : null, supplier_name: sup ? sup.name : (a.supplier_name || null), ls_no: ls, ls_date: head.ls_date || null, order_id: firstOrder, po_id: poId || null }).eq("id", doc.id);
      if (up.error) throw up.error;
    } catch (e) { setBusy(false); return setMsg({ kind: "err", text: errText(e) }); }
    setBusy(false); onDone();
  }
  async function discard() {
    if (!window.confirm(tx("Entwurf löschen? Die gescannte Datei wird entfernt."))) return;
    if ((doc.files || []).length) await sb.storage.from(LS_BUCKET).remove(doc.files);
    await sb.from("inv_delivery_docs").delete().eq("id", doc.id);
    onDone();
  }
  const cur = urls[page]; const curPath = (doc.files || [])[page] || "";
  return (
    <Modal title={tx("Lieferschein prüfen")} onClose={onClose} wide>
      <div className="grid gap-4 md:grid-cols-2" data-review-doc>
        <div>
          <div className="overflow-hidden rounded-xl border border-slate-200 bg-slate-50">
            {!(doc.files || []).length ? <div className="grid h-40 place-items-center px-4 text-center text-sm text-slate-500">{tx("Kein Scan – Daten manuell eintragen. Den Lieferschein bitte später noch scannen.")}</div>
              : !cur ? <div className="grid h-72 place-items-center text-sm text-slate-500">{tx("Lädt …")}</div>
              : curPath.endsWith(".pdf") ? <iframe title={tx("Lieferschein")} src={cur} className="h-[60vh] w-full" />
              : <a href={cur} target="_blank" rel="noopener noreferrer"><img src={cur} alt={tx("Lieferschein")} className="max-h-[60vh] w-full object-contain" /></a>}
          </div>
          {urls.length > 1 && <div className="mt-1.5 flex gap-1.5">{urls.map((_, i) => <button key={i} type="button" className={`rounded-md border px-2 py-0.5 text-xs ${i === page ? "border-teal-700 bg-teal-50" : "border-slate-300"}`} onClick={() => setPage(i)}>{i + 1}</button>)}</div>}
          {a.remarks && <p className="mt-2 rounded-lg bg-amber-50 px-2.5 py-1.5 text-xs text-amber-900">{a.remarks}</p>}
          {ai && ai.is_delivery_note === false && <p className="mt-2 rounded-lg bg-rose-50 px-2.5 py-1.5 text-xs text-rose-800">{tx("Das sieht nicht wie ein Lieferschein aus.")}</p>}
        </div>
        <div className="space-y-3">
          <div className="grid gap-2 sm:grid-cols-3">
            <label className="block sm:col-span-3"><span className={lbl}>{tx("Lieferant")}</span>
              <select className={inp} value={head.supplier_id} onChange={(e) => setHead({ ...head, supplier_id: e.target.value })} data-review-sup>
                <option value="">{a.supplier_name ? `– ${a.supplier_name} (${tx("nicht in der Liste")}) –` : tx("– ohne –")}</option>
                {ctx.activeSups().map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
            <label className="block sm:col-span-2"><span className={lbl}>{tx("Lieferschein-Nr.")}</span><input className={inp} maxLength={120} value={head.ls_no} onChange={(e) => setHead({ ...head, ls_no: e.target.value })} data-review-ls /></label>
            <label className="block"><span className={lbl}>{tx("Datum")}</span><input type="date" className={inp} value={head.ls_date || ""} onChange={(e) => setHead({ ...head, ls_date: e.target.value })} /></label>
          </div>
          <label className="block"><span className={lbl}>{tx("Bestellung (Abgleich)")}</span>
            <select className={inp} value={poId} onChange={(e) => { setPoId(e.target.value); setRows((rs) => rs.map((r) => ({ ...r, order: undefined }))); }} data-review-po>
              <option value="">{tx("– keine Bestellung –")}</option>
              {poChoices.map((p) => <option key={p.id} value={p.id}>{p.po_no} · {p.supplier_name || ""} · {dmyIso(p.ordered_on)}{matchPo && p.id === matchPo.id ? ` ✓ ${tx("auf dem Lieferschein")}` : ""}</option>)}</select></label>
          {poRow && poLines.length > 0 && (() => {
            const nowOf = (itemId) => view.filter((r) => r.it && r.it.id === itemId).reduce((acc, r) => acc + (r.mode === "attach" ? r.pick.reduce((x, id) => { const m = moves.find((y) => y.id === id); return x + (m ? Number(m.qty) / per(r.it) : 0); }, 0) : (num(r.qty) || 0)), 0);
            const act = poLines.filter((l) => !(l.closed_reason === "cancelled" && !Number(l.received_qty || 0)));
            const extra = view.filter((r) => r.it && !act.some((l) => l.item_id === r.it.id));
            const nf2 = (n) => String(r2(n)).replace(".", ",");
            return (
              <div className="overflow-x-auto rounded-xl border border-slate-200" data-review-compare>
                <div className="bg-slate-50 px-2.5 py-1.5 text-xs font-semibold text-slate-600">{tx("Abgleich mit {0}", poRow.po_no)}</div>
                <table className="w-full text-xs">
                  <thead className="text-left text-slate-500"><tr><th className="px-2 py-1">{tx("Artikel")}</th><th className="px-2 text-right">{tx("Bestellt")}</th><th className="px-2 text-right">{tx("Früher")}</th><th className="px-2 text-right">{tx("Jetzt")}</th><th className="px-2 text-right">{tx("Offen")}</th><th className="px-2"></th></tr></thead>
                  <tbody>{act.map((l) => { const it = itemOf(l.item_id); const before = Number(l.received_qty || 0); const now = nowOf(l.item_id); const q = Number(l.qty || 0); const open = Math.max(0, q - before - now);
                    const st = before + now > q ? ["zu viel", "text-rose-700"] : open <= 0 ? ["vollständig", "text-emerald-700"] : before + now > 0 ? ["teilweise", "text-amber-700"] : ["fehlt", "text-slate-500"];
                    return <tr key={l.id} className="border-t border-slate-100"><td className="px-2 py-1">{it ? it.name : "?"}</td><td className="px-2 text-right">{nf2(q)}</td><td className="px-2 text-right">{nf2(before)}</td><td className="px-2 text-right font-semibold">{nf2(now)}</td><td className="px-2 text-right">{nf2(open)}</td><td className={`px-2 text-right font-medium ${st[1]}`}>{tx(st[0])}</td></tr>; })}
                    {extra.map((r) => <tr key={`x${r.k}`} className="border-t border-rose-100 bg-rose-50 text-rose-800"><td className="px-2 py-1">{r.it.name}</td><td className="px-2 text-right">–</td><td></td><td className="px-2 text-right font-semibold">{r.qty || ""}</td><td></td><td className="px-2 text-right font-medium">{tx("nicht bestellt")}</td></tr>)}</tbody>
                </table>
              </div>);
          })()}
          <div className="space-y-2" data-review-lines>
            {view.map((r) => (
              <div key={r.k} className={`rounded-xl border p-2.5 ${!r.sure || !r.it ? "border-amber-300 bg-amber-50" : "border-slate-200 bg-white"}`} data-review-line>
                <div className="flex items-start gap-2 text-xs text-slate-500"><span className="flex-1">{tx("Auf dem Lieferschein")}: {r.text || "–"}{r.art_no ? ` · ${tx("Art.-Nr.")} ${r.art_no}` : ""}</span>
                  <button type="button" className="text-slate-400 hover:text-rose-600" aria-label={tx("Entfernen")} onClick={() => setRows(rows.filter((x) => x.k !== r.k))}><X size={14} /></button></div>
                <div className="mt-1.5 grid gap-2 sm:grid-cols-[minmax(0,1fr)_7rem]">
                  <select className={inp} value={r.item_id} onChange={(e) => setRow(r.k, { item_id: e.target.value, pick: null, order: undefined, to: null, sure: true })} data-review-item>
                    <option value="">{tx("– Artikel wählen –")}</option>{d.items.filter((x) => x.active).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
                  {r.mode === "attach" ? <span className="self-center text-sm text-slate-600">{r.qty ? `${r.qty} ${r.it ? orderUnit(r.it) : ""}` : ""}</span>
                    : <label className="flex items-center gap-1.5"><input className={inp} inputMode="decimal" value={r.qty} onChange={(e) => setRow(r.k, { qty: e.target.value })} aria-label={tx("Menge")} data-review-qty /><span className="text-xs text-slate-500">{r.it ? orderUnit(r.it) : ""}</span></label>}
                </div>
                {r.it && (r.cand.length > 0 ? (
                  <div className="mt-2 text-sm">
                    <div className="text-xs font-medium text-emerald-800">✓ {tx("Schon gescannt – nur zuordnen (Bestand ändert sich nicht):")}</div>
                    {r.cand.slice(0, 6).map((m) => <label key={m.id} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={r.pick.includes(m.id)} onChange={(e) => setRow(r.k, { pick: e.target.checked ? [...r.pick, m.id] : r.pick.filter((x) => x !== m.id) })} data-review-pick />
                      {dmyIso(isoDay(m.at))} · {fmtQty(r.it, m.qty)}{m.order_id ? ` · ${tx("schon bei einer Bestellung")}` : ""}</label>)}
                    {!r.pick.length && <div className="text-xs text-amber-800">{tx("Keins angekreuzt – dann wird die Menge neu eingebucht.")}</div>}
                  </div>) : <div className="mt-1.5 text-xs text-amber-800">{tx("Noch nicht gescannt – wird jetzt eingebucht.")}</div>)}
                {r.it && r.mode === "book" && (
                  <div className="mt-2 grid gap-2 sm:grid-cols-3">
                    {r.it.track_lot && <input className={inp} placeholder="Lot *" value={r.lot} onChange={(e) => setRow(r.k, { lot: e.target.value })} />}
                    {r.it.track_expiry && <input type="date" className={inp} aria-label={tx("Verwendbar bis")} value={r.exp} onChange={(e) => setRow(r.k, { exp: e.target.value })} />}
                    <div className={r.it.track_lot && r.it.track_expiry ? "" : "sm:col-span-2"}><LocSelect tree={tree} value={r.to} onChange={(v) => setRow(r.k, { to: v })} /></div>
                  </div>)}
                {r.it && ordersFor(r.it.id).length > 0 && (
                  <label className="mt-2 block text-sm"><span className="text-xs text-slate-500">{tx("Bestellung")}</span>
                    <select className={inp} value={r.ord} onChange={(e) => setRow(r.k, { order: e.target.value })} data-review-order>
                      <option value="">{tx("– keine (z. B. Dauerauftrag) –")}</option>
                      {ordersFor(r.it.id).map((o) => <option key={o.id} value={o.id}>{o.order_no || "?"} · {tx("bestellt am {0}", dmyIso(o.ordered_on))}{o.qty != null ? ` · ${tx("offen {0}", String(r2(Number(o.qty) - Number(o.received_qty || 0))).replace(".", ","))}` : ""}</option>)}</select></label>)}
              </div>))}
            <button type="button" className={btnLight} onClick={() => setRows([...rows, { k: Date.now(), text: "", art_no: "", item_id: "", qty: "", lot: "", exp: "", sure: true, to: null, pick: null, order: undefined }])}><Plus size={14} />{tx("Position")}</button>
          </div>
          <Msg msg={msg} />
          <div className="flex flex-wrap justify-end gap-2">
            {doc.status === "draft" && <button type="button" className="mr-auto text-sm text-rose-700 underline" onClick={discard}>{tx("Entwurf löschen")}</button>}
            <button type="button" className={btnLight} onClick={onClose}>{tx("Später")}</button>
            <button type="button" className={btnPrimary} disabled={busy} onClick={confirm} data-review-go>{busy ? tx("Speichert …") : tx("Bestätigen")}</button>
          </div>
        </div>
      </div>
    </Modal>
  );
}

// Ordner: Lieferant › Jahr › Monat
export function DocsView({ ctx }) {
  const { org, sb } = ctx;
  const [kind, setKind] = useState(ctx.docsAi ? "ls" : "po"); // ls = Lieferscheine · po = Bestellungen
  const [poLinesAll, setPoLinesAll] = useState(null);
  const [poView, setPoView] = useState(null);
  const [poEdit, setPoEdit] = useState(null);
  const [docs, setDocs] = useState(null);
  const [miss, setMiss] = useState([]);
  const [q, setQ] = useState("");
  const [scan, setScan] = useState(false);
  const [review, setReview] = useState(null);
  const [open, setOpen] = useState({});
  const [msg, setMsg] = useState(null);
  const [rev, setRev] = useState(0);
  useEffect(() => { let alive = true; const since = new Date(Date.now() - 30 * 86400000).toISOString();
    Promise.all([
      sb.from("inv_delivery_docs").select("*").eq("org_id", org.orgId).order("created_at", { ascending: false }).limit(2000),
      sb.from("inv_moves").select("id, at, item_id, qty, supplier, supplier_id, order_id, doc_id, voided_at").eq("org_id", org.orgId).eq("kind", "in").is("voided_at", null).is("doc_id", null).gte("at", since).order("at", { ascending: false }).limit(200),
    ]).then(([a, b]) => { if (!alive) return; setDocs(a.error ? [] : a.data || []); setMiss(b.error ? [] : (b.data || []).filter((m) => m.order_id || m.supplier_id || m.supplier)); });
    return () => { alive = false; }; }, [sb, org.orgId, rev]);
  useEffect(() => { if (kind !== "po") return undefined; let alive = true;
    sb.from("inv_orders").select("id, po_id, qty, received_qty, closed_at, closed_reason, item_id").eq("org_id", org.orgId).limit(10000).then((r) => { if (alive) setPoLinesAll(r.error ? [] : r.data || []); });
    return () => { alive = false; }; }, [kind, sb, org.orgId, rev]);
  const ordNo = (id) => { const o = (ctx.d.orders || []).find((x) => x.id === id); return o ? o.order_no : ""; };
  const supOf = (x) => (x.supplier_id && ctx.supById(x.supplier_id) ? ctx.supById(x.supplier_id).name : x.supplier_name) || tx("Ohne Lieferant");
  const s = q.trim().toLowerCase();
  const list = (docs || []).filter((x) => !s || [supOf(x), x.ls_no, ordNo(x.order_id), (x.ai && (x.ai.lines || []).map((l) => l.text).join(" ")) || ""].join(" ").toLowerCase().includes(s));
  const drafts = list.filter((x) => x.status === "draft");
  const groups = new Map();
  for (const x of list.filter((y) => y.status === "confirmed")) { const day = x.ls_date || isoDay(x.created_at); const key = `${supOf(x)} › ${day.slice(0, 4)} › ${day.slice(5, 7)}`; if (!groups.has(key)) groups.set(key, []); groups.get(key).push(x); }
  const fileName = (x) => `${x.ls_date || isoDay(x.created_at)}_LS-${(x.ls_no || "ohne-Nr").replace(/[^\w.-]+/g, "-")}`;
  const done = (t) => { setScan(false); setReview(null); setMsg({ kind: "ok", text: t }); setRev((r) => r + 1); ctx.load(); };
  return (
    <div className="space-y-3" data-docs-view>
      <div className="inline-flex rounded-xl border border-slate-200 bg-white p-1" role="tablist" data-docs-kind>
        {[["ls", "Lieferscheine"], ["po", "Bestellungen"]].filter(([k]) => (k === "po" ? ctx.pur : ctx.docsAi)).map(([k, l]) => <button key={k} type="button" role="tab" aria-selected={kind === k} onClick={() => setKind(k)} className={`rounded-lg px-3 py-1.5 text-sm font-medium ${kind === k ? "bg-teal-700 text-white" : "text-slate-700"}`}>{tx(l)}</button>)}
      </div>
      {kind === "po" && (() => {
        const linesOf = (id) => (poLinesAll || []).filter((l) => l.po_id === id);
        const itemName = (id) => (ctx.d.items.find((x) => x.id === id) || {}).name || "";
        const pl = (ctx.d.pos || []).filter((p) => !s || [p.po_no, p.supplier_name, ...linesOf(p.id).map((l) => itemName(l.item_id))].join(" ").toLowerCase().includes(s));
        const g2 = new Map(); for (const p of pl) { const key = `${(ctx.supById(p.supplier_id) || {}).name || p.supplier_name || tx("Ohne Lieferant")} › ${String(p.ordered_on).slice(0, 4)} › ${String(p.ordered_on).slice(5, 7)}`; if (!g2.has(key)) g2.set(key, []); g2.get(key).push(p); }
        return (<>
          <input className={`${inpBase} w-64`} placeholder={tx("Suchen: Bestell-Nr., Lieferant, Artikel")} value={q} onChange={(e) => setQ(e.target.value)} />
          {poLinesAll === null ? <p className="text-sm text-slate-500">{tx("Lädt …")}</p> : !g2.size ? <p className="rounded-xl border border-slate-200 bg-white px-3 py-3 text-sm text-slate-500">{s ? tx("Nichts gefunden.") : tx("Noch keine Bestellungen.")}</p> : (
            <section className="rounded-xl border border-slate-200 bg-white" data-po-folders>
              {[...g2.entries()].map(([k, xs]) => (
                <div key={k} className="border-b border-slate-100 last:border-0">
                  <button type="button" className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm font-medium" aria-expanded={!!open[k] || !!s} onClick={() => setOpen({ ...open, [k]: !open[k] })}>
                    <span className={`text-slate-500 transition-transform ${open[k] || s ? "rotate-90" : ""}`}>›</span>📁 {k}<span className="ml-auto text-xs text-slate-500">{xs.length}</span></button>
                  {(open[k] || s) && <ul className="pb-1">{xs.map((p) => (
                    <li key={p.id} className="flex flex-wrap items-center gap-2 py-1.5 pl-9 pr-3 text-sm">
                      <button type="button" className="text-left underline decoration-slate-300 hover:decoration-slate-700" onClick={() => setPoView(p)} data-po-folder-open>📄 {p.po_no}.pdf</button>
                      <PoBadge state={poState(p, linesOf(p.id))} />
                      <span className="ml-auto text-xs text-slate-500">{dmyIso(p.ordered_on)}{p.sent_at ? ` · ✉ ${tx("gesendet")}` : ""}</span></li>))}</ul>}
                </div>))}
            </section>)}
          {poView && <PODetail ctx={ctx} po={(ctx.d.pos || []).find((x) => x.id === poView.id) || poView} onClose={() => setPoView(null)} onChanged={() => { ctx.load(); setRev((r) => r + 1); }} onEdit={(po) => { setPoView(null); setPoEdit(po); }} />}
          {poEdit && <PODialog ctx={ctx} po={poEdit} onClose={() => setPoEdit(null)} onSaved={(po) => { setPoEdit(null); ctx.load(); setRev((r) => r + 1); setPoView(po); }} />}
        </>);
      })()}
      {kind === "ls" && <>
      <div className="flex flex-wrap items-center gap-2">
        <input className={`${inpBase} w-64`} placeholder={tx("Suchen: Lieferant, LS-Nr., Bestellung, Artikel")} value={q} onChange={(e) => setQ(e.target.value)} />
        {ctx.canManage && ctx.docsAi && <button type="button" className={`${btnPrimary} ml-auto`} onClick={() => setScan(true)} data-docs-scan><Camera size={16} />{tx("Lieferschein scannen")}</button>}
      </div>
      <Msg msg={msg} />
      {miss.length > 0 && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-sm text-amber-900" data-docs-missing>
          <div className="font-medium">{tx("{0} Lieferungen ohne gescannten Lieferschein (letzte 30 Tage) – bitte scannen, damit alle Lieferscheine abgelegt sind.", miss.length)}</div>
          <ul className="mt-1 text-xs">{miss.slice(0, 8).map((m) => { const it = ctx.d.items.find((x) => x.id === m.item_id); return <li key={m.id}>{dmyIso(isoDay(m.at))} · {it ? `${it.name} · ${fmtQty(it, m.qty)}` : "?"}{supName(ctx, m.supplier_id, m.supplier) ? ` · ${supName(ctx, m.supplier_id, m.supplier)}` : ""}</li>; })}</ul>
        </div>)}
      {drafts.length > 0 && (
        <section className="rounded-xl border border-slate-200 bg-white" data-docs-drafts>
          <div className="border-b border-slate-100 px-3 py-2 text-sm font-semibold">{tx("Noch nicht bestätigt")}</div>
          <ul>{drafts.map((x) => <li key={x.id} className="flex items-center gap-2 border-b border-slate-100 px-3 py-2 text-sm last:border-0"><Dot c="#F59E0B" />
            <span className="flex-1">{dmyIso(isoDay(x.created_at))} · {supOf(x)}{x.ls_no ? ` · LS ${x.ls_no}` : ""} <span className="text-xs text-slate-500">· {x.by_name || ""}</span></span>
            {ctx.canManage && <button type="button" className="rounded-lg border border-teal-700 px-2.5 py-1 text-xs font-semibold text-teal-800" onClick={() => setReview({ doc: x, ai: x.ai })}>{tx("Prüfen")}</button>}</li>)}</ul>
        </section>)}
      {docs === null ? <p className="text-sm text-slate-500">{tx("Lädt …")}</p> : groups.size === 0 && !drafts.length ? <p className="rounded-xl border border-slate-200 bg-white px-3 py-3 text-sm text-slate-500">{s ? tx("Nichts gefunden.") : tx("Noch keine Lieferscheine abgelegt.")}</p> : (
        <section className="rounded-xl border border-slate-200 bg-white" data-docs-folders>
          {[...groups.entries()].map(([k, xs]) => (
            <div key={k} className="border-b border-slate-100 last:border-0">
              <button type="button" className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm font-medium" aria-expanded={!!open[k] || !!s} onClick={() => setOpen({ ...open, [k]: !open[k] })}>
                <span className={`text-slate-500 transition-transform ${open[k] || s ? "rotate-90" : ""}`}>›</span>📁 {k}<span className="ml-auto text-xs text-slate-500">{xs.length}</span></button>
              {(open[k] || s) && <ul className="pb-1">{xs.map((x) => (
                <li key={x.id} className="flex flex-wrap items-center gap-2 py-1.5 pl-9 pr-3 text-sm">
                  <button type="button" className="text-left underline decoration-slate-300 hover:decoration-slate-700" onClick={() => openDoc(sb, x.id)} data-docs-open>{(x.files || []).length ? "📄" : "✎"} {fileName(x)}{(x.files || []).length > 1 ? ` (${x.files.length} ${tx("Seiten")})` : ""}{!(x.files || []).length ? <span className="ml-1 text-xs text-amber-700">({tx("ohne Scan")})</span> : null}</button>
                  <span className="ml-auto text-xs text-slate-500">{(() => { const p = x.po_id && (ctx.d.pos || []).find((y) => y.id === x.po_id); const n = p ? p.po_no : x.order_id && ordNo(x.order_id); return n ? `→ ${n} · ` : ""; })()}{x.confirmed_by_name || ""}</span></li>))}</ul>}
            </div>))}
        </section>)}
      </>}
      {scan && <ScanDocDialog ctx={ctx} onClose={() => setScan(false)} onRead={(doc, ai) => { setScan(false); setRev((r) => r + 1); setReview({ doc, ai }); }} />}
      {review && <ReviewDocDialog ctx={ctx} doc={review.doc} ai={review.ai} onClose={() => { setReview(null); setRev((r) => r + 1); }} onDone={() => done(tx("Lieferschein abgelegt."))} />}
    </div>
  );
}

// ---------- Buchen ----------
function BookView({ ctx, preset }) {
  const { org, sb, d, tree, load, mainId } = ctx;
  const blank = () => ({ kind: "in", itemId: "", unit: "pack", qty: "", to: null, stockId: "", lot: "", expiry: "", supplier: "", delivery: "", note: "", count: "" });
  const [f, setF] = useState(blank);
  const [q, setQ] = useState("");
  const [unitF, setUnitF] = useState(""); // Untereinheit: nur deren Artikel in der Auswahl
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const it = d.items.find((x) => x.id === f.itemId) || null;
  useEffect(() => {
    if (!preset) return;
    const x = d.items.find((i) => i.id === preset.itemId);
    setF({ ...blank(), kind: preset.kind || "in", itemId: preset.itemId || "", stockId: preset.stockId || "", unit: x && x.unit_mode === "content" ? "content" : "pack", to: preset.kind === "in" && x ? mainId(x) : null });
    setMsg(null);
  }, [preset]); // eslint-disable-line react-hooks/exhaustive-deps
  const set = (k, v) => setF((p) => ({ ...p, [k]: v }));
  const pickItem = (id) => {
    const x = d.items.find((i) => i.id === id);
    const ps = x ? ctx.prefSup(x.id) : null; // Skript 87: bevorzugter Lieferant vorschlagen
    setF((p) => ({ ...p, itemId: id, stockId: "", unit: x && x.unit_mode === "content" ? "content" : "pack", to: p.kind === "in" ? (x ? mainId(x) : null) : p.to, lot: "", expiry: "", supplier: ps ? ps.name : p.supplier }));
    setMsg(null);
  };
  const setKind = (k) => setF((p) => ({ ...p, kind: k, stockId: "", to: k === "in" && it ? mainId(it) : k === "move" ? null : p.to }));
  // Bestandszeilen dieses Artikels – FEFO: früheres Verfallsdatum zuerst
  const rows = useMemo(() => (it ? d.stock.filter((s) => s.item_id === it.id).sort((a, b) => String(a.expiry || "9999").localeCompare(String(b.expiry || "9999")) || (tree.rank.get(a.location_id) - tree.rank.get(b.location_id))) : []), [it, d.stock, tree]);
  const row = rows.find((s) => s.id === f.stockId) || null;
  const factor = it && it.unit_mode === "both" && f.unit === "pack" ? Math.max(1, it.pack_size) : 1;
  const base = r2(num(f.qty) * factor);
  // Lot-Prüfung beim Eingang: neu / schon vorhanden / gemischt am Zielort
  const lotState = useMemo(() => {
    if (!it || f.kind !== "in" || !it.track_lot || !f.lot.trim()) return null;
    const L = f.lot.trim().toUpperCase();
    const same = d.stock.filter((s) => s.item_id === it.id && s.lot === L);
    const atTo = d.stock.filter((s) => s.item_id === it.id && s.location_id === f.to);
    const other = atTo.filter((s) => s.lot && s.lot !== L);
    if (other.length) return { kind: "mixed", text: tx("Gemischt: am Zielort liegt schon Lot {0}. Ältere Ware nach vorne stellen.", [...new Set(other.map((s) => s.lot))].join(", ")) };
    if (same.length) return { kind: "same", text: tx("Gleiches Lot wie im Bestand ({0}).", same.map((s) => tree.path(s.location_id)).join(", ")) };
    return { kind: "new", text: tx("Neues Lot – noch nicht im Bestand.") };
  }, [it, f.kind, f.lot, f.to, d.stock, tree]);
  const lotTone = { new: "border-emerald-300 bg-emerald-50 text-emerald-800", same: "border-sky-300 bg-sky-50 text-sky-800", mixed: "border-amber-300 bg-amber-50 text-amber-800" };
  const fefoFirst = it && it.fefo && rows.length > 1 ? rows.find((s) => s.expiry) : null;
  const coldWarn = it && it.cold && ((f.kind === "in" && f.to && !tree.cold(f.to)) || (f.kind === "move" && f.to && !tree.cold(f.to)));
  const list = d.items.filter((x) => x.active && (x.id === f.itemId || ctx.inUnit(x.id, unitF)) && (!q || `${x.name} ${x.code} ${d.codes.filter((c) => c.item_id === x.id).map((c) => c.code).join(" ")}`.toLowerCase().includes(q.toLowerCase())));

  async function save(e) {
    e.preventDefault(); setMsg(null);
    if (!it) return setMsg({ kind: "err", text: tx("Bitte einen Artikel wählen.") });
    let p = { p_org: org.orgId, p_kind: f.kind, p_item: it.id, p_qty: base, p_from: null, p_to: null, p_lot: "", p_expiry: null, p_supplier: null, p_delivery: null, p_note: f.note || null, p_delta: null };
    if (f.kind === "in") {
      if (!f.to) return setMsg({ kind: "err", text: tx("Bitte den Ort wählen.") });
      if (!(base > 0)) return setMsg({ kind: "err", text: tx("Bitte eine gültige Menge eintragen.") });
      p = { ...p, p_to: f.to, p_lot: f.lot, p_expiry: f.expiry || null, p_supplier: f.supplier || null, p_delivery: f.delivery || null };
    } else {
      if (!row) return setMsg({ kind: "err", text: tx("Bitte wählen, von wo (Ort / Lot).") });
      p = { ...p, p_from: row.location_id, p_lot: row.lot, p_expiry: row.expiry };
      if (f.kind === "move") { if (!f.to) return setMsg({ kind: "err", text: tx("Bitte den Ziel-Ort wählen.") }); p.p_to = f.to; }
      if (f.kind === "adjust") {
        const counted = r2(num(f.count) * factor);
        if (!(counted >= 0)) return setMsg({ kind: "err", text: tx("Bitte die gezählte Menge eintragen.") });
        const delta = r2(counted - Number(row.qty));
        if (!delta) return setMsg({ kind: "ok", text: tx("Stimmt schon – keine Korrektur nötig.") });
        p = { ...p, p_qty: Math.abs(delta), p_delta: delta };
      } else if (!(base > 0)) return setMsg({ kind: "err", text: tx("Bitte eine gültige Menge eintragen.") });
    }
    setBusy(true);
    const r = await sb.rpc("inv_book", p);
    setBusy(false);
    if (r.error) return setMsg({ kind: "err", text: errText(r.error) });
    await load();
    const where = tree.path(f.kind === "in" || f.kind === "move" ? p.p_to : p.p_from);
    setMsg({ kind: "ok", text: tx("Gebucht ✓ – jetzt {0} an {1}", fmtQty(it, r.data && r.data.qty), where) });
    setF((x) => ({ ...x, qty: "", count: "", note: "", stockId: f.kind === "in" ? "" : x.stockId, ...(f.kind === "in" ? { lot: "", expiry: "" } : {}) }));
  }

  const unitPick = it && it.unit_mode === "both" && (
    <select className={inpBase} value={f.unit} onChange={(e) => set("unit", e.target.value)} aria-label={tx("Einheit")}>
      <option value="pack">{tx(it.pack_name)} (= {it.pack_size} {tx(it.content_name)})</option>
      <option value="content">{tx(it.content_name)}</option>
    </select>
  );
  const unitName = it ? (it.unit_mode === "content" ? tx(it.content_name) : it.unit_mode === "package" ? tx(it.pack_name) : "") : "";
  return (
    <form onSubmit={save} className={`${card} max-w-3xl space-y-4`}>
      <div className="flex flex-wrap gap-1.5" role="group" aria-label={tx("Art der Buchung")}>
        {KINDS.map(([k, l]) => <button key={k} type="button" aria-pressed={f.kind === k} onClick={() => setKind(k)} className={`min-h-[40px] rounded-full border px-4 text-sm font-medium ${f.kind === k ? "border-teal-600 bg-teal-600 text-white" : "border-slate-300 bg-white text-slate-700"}`}>{tx(l)}</button>)}
      </div>
      <div>
        <div className="flex flex-wrap items-end justify-between gap-2"><span className={lbl}>{tx("Artikel")}</span><UnitFilter ctx={ctx} value={unitF} onChange={setUnitF} /></div>
        <div className="mt-1 grid gap-2 sm:grid-cols-2">
          <input className={inp} placeholder={tx("Suchen: Name, Code, Barcode")} value={q} onChange={(e) => { setQ(e.target.value); const v = e.target.value.trim().toUpperCase(); const hit = d.items.find((x) => x.code === v) || d.items.find((x) => d.codes.some((c) => c.item_id === x.id && c.code.toUpperCase() === v)); if (hit) pickItem(hit.id); }} aria-label={tx("Artikel suchen")} />
          <select className={inp} value={f.itemId} onChange={(e) => pickItem(e.target.value)} aria-label={tx("Artikel")}>
            <option value="">{tx("– bitte wählen –")}</option>
            {list.map((x) => <option key={x.id} value={x.id}>{x.name} · {x.code}</option>)}
          </select>
        </div>
        {it && <p className="mt-1 text-xs text-slate-500">{tx(UNIT_MODES.find((m) => m[0] === it.unit_mode)[1])}{it.unit_mode === "both" ? ` · 1 ${tx(it.pack_name)} = ${it.pack_size} ${tx(it.content_name)}` : ""}{it.track_lot ? ` · Lot` : ""}{it.track_expiry ? ` · ${tx("Verfall")}` : ""}{it.cold ? " · 2–8 °C" : ""}<UnitChips ctx={ctx} itemId={it.id} /></p>}
      </div>

      {it && f.kind !== "in" && (
        <div>
          <span className={lbl}>{tx("Von (Ort / Lot)")}</span>
          {!rows.length ? <p className="text-sm text-slate-500">{tx("Kein Bestand.")}</p> : (
            <div className="space-y-1">
              {rows.map((s) => (
                <label key={s.id} className={`flex cursor-pointer flex-wrap items-center gap-2 rounded-lg border px-3 py-2 text-sm ${f.stockId === s.id ? "border-teal-500 bg-teal-50" : "border-slate-200 bg-white"}`}>
                  <input type="radio" name="stock" checked={f.stockId === s.id} onChange={() => set("stockId", s.id)} />
                  <span className="min-w-0 flex-1">{tree.path(s.location_id)}</span>
                  {s.lot && <span className={`${chip} border-slate-300`}>Lot {s.lot}</span>}
                  {s.expiry && <span className={`${chip} ${daysTo(s.expiry) < 0 ? "border-rose-300 text-rose-700" : "border-slate-300"}`}>{dmyIso(s.expiry)}</span>}
                  {fefoFirst && fefoFirst.id === s.id && f.kind === "out" && <span className={`${chip} border-teal-500 bg-teal-600 text-white`}>{tx("zuerst nehmen (FEFO)")}</span>}
                  <b>{fmtQty(it, s.qty)}</b>
                </label>
              ))}
            </div>
          )}
        </div>
      )}

      {it && (f.kind === "in" || f.kind === "move") && (
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block"><span className={lbl}>{f.kind === "in" ? tx("Nach (Ort)") : tx("Nach (Ziel-Ort)")}</span>
            <LocSelect tree={tree} value={f.to} onChange={(v) => set("to", v)} filter={f.kind === "move" && row ? (l) => l.id !== row.location_id : null} /></label>
          {f.kind === "in" && ctx.mainPlaces(it).length > 0 && (
            <div className="flex flex-wrap items-center gap-1 self-end pb-2 text-xs text-slate-500">{tx("Hauptlagerplätze:")}
              {ctx.mainPlaces(it).map((m) => <button key={m.location_id} type="button" onClick={() => set("to", m.location_id)} className={`${chip} ${f.to === m.location_id ? "border-teal-600 bg-teal-50 text-teal-800" : "border-slate-300 text-slate-700"}`}>{tree.path(m.location_id)}</button>)}</div>
          )}
        </div>
      )}
      {coldWarn && <p className="rounded-lg bg-sky-50 px-3 py-2 text-sm text-sky-800">❄ {tx("Dieser Artikel braucht 2–8 °C – der gewählte Ort ist kein Kühlschrank.")}</p>}

      {it && f.kind === "in" && (it.track_lot || it.track_expiry) && (
        <div className="grid gap-3 sm:grid-cols-2">
          {it.track_lot && <label className="block"><span className={lbl}>{tx("Lot / Charge")} *</span><input className={inp} value={f.lot} onChange={(e) => set("lot", e.target.value)} maxLength={60} /></label>}
          {it.track_expiry && <label className="block"><span className={lbl}>{tx("Verwendbar bis")} *</span><input type="date" className={inp} value={f.expiry} onChange={(e) => set("expiry", e.target.value)} /></label>}
          {ctx.docsAi && (!f.lot || !f.expiry) && <div className="sm:col-span-2"><LabelRead ctx={ctx} onResult={(r) => setF((p) => ({ ...p, lot: p.lot || r.lot || "", expiry: p.expiry || r.expiry || "" }))} /></div>}
          {lotState && <p className={`rounded-lg border px-3 py-2 text-sm sm:col-span-2 ${lotTone[lotState.kind]}`}>{lotState.kind === "new" ? "🟢" : lotState.kind === "same" ? "🔵" : "🟠"} {lotState.text}</p>}
        </div>
      )}

      {it && f.kind !== "adjust" && (
        <div className="flex flex-wrap items-end gap-2">
          <label className="block"><span className={lbl}>{tx("Menge")}</span><input type="number" inputMode="decimal" min="0" step="any" className={`${inpBase} w-32`} value={f.qty} onChange={(e) => set("qty", e.target.value)} /></label>
          {unitPick || <span className="pb-2 text-sm text-slate-600">{unitName}</span>}
          {it.unit_mode === "both" && base > 0 && <span className="pb-2 text-xs text-slate-500">= {fmtQty(it, base)}</span>}
        </div>
      )}
      {it && f.kind === "adjust" && row && (
        <div className="flex flex-wrap items-end gap-2">
          <label className="block"><span className={lbl}>{tx("Gezählt (tatsächlich vorhanden)")}</span><input type="number" inputMode="decimal" min="0" step="any" className={`${inpBase} w-32`} value={f.count} onChange={(e) => set("count", e.target.value)} /></label>
          {unitPick || <span className="pb-2 text-sm text-slate-600">{unitName}</span>}
          <span className="pb-2 text-xs text-slate-500">{tx("Im System: {0}", fmtQty(it, row.qty))}</span>
        </div>
      )}

      {it && f.kind === "in" && (
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block"><span className={lbl}>{tx("Lieferant")}</span><input className={inp} value={f.supplier} onChange={(e) => set("supplier", e.target.value)} maxLength={120} list="inv-sup-list" data-book-sup />
            <datalist id="inv-sup-list">{ctx.activeSups().map((x) => <option key={x.id} value={x.name} />)}</datalist></label>
          <label className="block"><span className={lbl}>{tx("Lieferschein-Nr.")}</span><input className={inp} value={f.delivery} onChange={(e) => set("delivery", e.target.value)} maxLength={80} /></label>
        </div>
      )}
      {it && <label className="block"><span className={lbl}>{f.kind === "adjust" ? tx("Grund (z. B. Inventur, Bruch)") : tx("Notiz")}</span><input className={inp} value={f.note} onChange={(e) => set("note", e.target.value)} maxLength={500} /></label>}
      <Msg msg={msg} />
      <div className="flex justify-end"><button type="submit" className={btnPrimary} disabled={busy || !it}>{busy ? tx("Speichert …") : tx("Buchen")}</button></div>
    </form>
  );
}

// ---------- Artikel ----------
function ItemsView({ ctx, onBook }) {
  const { org, d, tree, canManage, mainId } = ctx;
  const [dlg, setDlg] = useState(null);
  const [q, setQ] = useState("");
  const [showOff, setShowOff] = useState(false);
  const [unitF, setUnitF] = useState("");
  const list = d.items.filter((it) => (showOff || it.active) && ctx.inUnit(it.id, unitF) && (!q || `${it.name} ${it.code}`.toLowerCase().includes(q.toLowerCase())));
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {canManage && <button type="button" className={btnPrimary} onClick={() => setDlg({})}><Plus size={16} />{tx("Artikel")}</button>}
        <input className={`${inpBase} w-60`} placeholder={tx("Suchen")} value={q} onChange={(e) => setQ(e.target.value)} aria-label={tx("Suchen")} />
        <UnitFilter ctx={ctx} value={unitF} onChange={setUnitF} />
        <label className="flex items-center gap-1.5 text-sm text-slate-600"><input type="checkbox" checked={showOff} onChange={(e) => setShowOff(e.target.checked)} />{tx("auch inaktive")}</label>
        {list.length > 0 && <button type="button" className={btnLight} onClick={() => printLabels(org, list.map((it) => ({ code: it.code, title: it.name, sub: mainId(it) ? tree.path(mainId(it)) : "" })))}><Printer size={15} />{tx("Etiketten drucken")}</button>}
      </div>
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        {list.map((it) => (
          <div key={it.id} className="flex flex-wrap items-center gap-2 border-b border-slate-100 px-4 py-2.5 text-sm last:border-0">
            <span className="min-w-0 flex-1">
              <button type="button" className="font-medium text-slate-800 hover:underline" onClick={() => setDlg({ item: it })}>{it.name}</button>
              {!it.active && <span className="ml-1 text-xs text-slate-400">({tx("inaktiv")})</span>}
              <span className="ml-2 font-mono text-xs text-slate-400">{it.code}</span><UnitChips ctx={ctx} itemId={it.id} />
              <span className="block text-xs text-slate-500">{tx(it.kind === "device" ? "Gerät" : "Verbrauch")} · {tx(UNIT_MODES.find((m) => m[0] === it.unit_mode)[1])}{it.track_lot ? " · Lot" : ""}{it.track_expiry ? ` · ${tx("Verfall")}` : ""}{it.cold ? " · 2–8 °C" : ""}{mainId(it) ? ` · ${tree.path(mainId(it))}` : ""}</span>
            </span>
            <button type="button" className={btnLight} onClick={() => onBook({ kind: "in", itemId: it.id })}><Plus size={14} />{tx("Eingang")}</button>
          </div>
        ))}
        {!list.length && <p className="px-4 py-3 text-sm text-slate-500">{tx("Noch keine Artikel.")}</p>}
      </div>
      {dlg && <ItemDialog key={dlg.item ? dlg.item.id : dlg.copyOf ? "copy" + dlg.copyOf.id : "new"} ctx={ctx} item={dlg.item} preset={dlg.copyOf ? { copyOf: dlg.copyOf } : null} onClose={() => setDlg(null)} onCopy={(it) => setDlg({ copyOf: it })} />}
    </div>
  );
}

export function ItemDialog({ ctx, item, onClose, preset, onSaved, onCopy }) {
  const copyOf = preset && preset.copyOf;
  const { org, sb, d, tree, load, canManage } = ctx;
  const ro = !canManage;
  const [f, setF] = useState(() => item ? { ...item, out_unit: item.out_unit || "content" } : copyOf ? { ...copyOf, id: undefined, name: `${copyOf.name} (${tx("Kopie")})`, code: "", active: true, out_unit: copyOf.out_unit || "content" } : { name: "", kind: "consumable", code: preset && preset.code && !/^\d{8,14}$/.test(preset.code) ? preset.code : "", unit_mode: "package", pack_name: tx("Karton"), content_name: tx("Stück"), pack_size: 10, track_lot: false, track_expiry: false, fefo: true, cold: false, main_location_id: null, multi_place: false, out_unit: "content", notes: "", active: true });
  const [codes, setCodes] = useState(() => item ? d.codes.filter((c) => c.item_id === item.id).map((c) => ({ code: c.code, unit: c.unit || null })) : (preset && preset.code && /^\d{8,14}$/.test(preset.code) ? [{ code: preset.code, unit: null }] : []));
  const [newCode, setNewCode] = useState("");
  const [uSel, setUSel] = useState(() => (item || copyOf) ? (d.itemUnits || []).filter((x) => x.item_id === (item || copyOf).id).map((x) => x.unit_id) : []);
  const [places, setPlaces] = useState(() => (item || copyOf) ? d.places.filter((p) => p.item_id === (item || copyOf).id).map((p) => ({ ...p, item_id: undefined })) : []);
  const [sups, setSups] = useState(() => (item || copyOf) ? (d.itemSups || []).filter((x) => x.item_id === (item || copyOf).id).map((x) => ({ supplier_id: x.supplier_id, order_no: x.order_no || "", price: x.price, preferred: !!x.preferred })) : []);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const [purge, setPurge] = useState(null);
  useEffect(() => { if (!item && !String(f.code || "").trim()) sb.rpc("inv_next_code", { p_org: org.orgId, p_prefix: "A" }).then((r) => { if (!r.error && r.data) setF((p) => ({ ...p, code: p.code || r.data })); }); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const set = (k, v) => setF((p) => ({ ...p, [k]: v }));
  // Mindest-/Zielmenge in der Einheit eingeben, in der gezählt wird (Packung bei „Packung“/„Beides“)
  const mul = f.unit_mode === "both" ? Math.max(1, num(f.pack_size) || 1) : 1;
  const unitTxt = f.unit_mode === "content" ? f.content_name : f.pack_name;
  const src = item || copyOf;
  const [minIn, setMinIn] = useState(() => (src ? r2(src.min_qty / (src.unit_mode === "both" ? src.pack_size : 1)) : 0));
  const [tgtIn, setTgtIn] = useState(() => (src ? r2(src.target_qty / (src.unit_mode === "both" ? src.pack_size : 1)) : 0));
  const uMain = ctx.unitMain ? ctx.unitMain(null, uSel) : null; // Hauptlager der gewählten Untereinheit
  const mainDefault = (uMain && uMain.id) || (d.settings && d.settings.main_location_id);
  const effMain = f.main_location_id || mainDefault;
  const coldWarn = f.cold && effMain && !tree.cold(effMain);

  async function save(e) {
    e.preventDefault(); setMsg(null);
    if (!f.name.trim()) return setMsg({ kind: "err", text: tx("Bitte einen Namen eintragen.") });
    if (!String(f.code || "").trim()) return setMsg({ kind: "err", text: tx("Bitte einen Code eintragen.") });
    const ps = Math.round(num(f.pack_size));
    if (f.unit_mode === "both" && !(ps >= 2)) return setMsg({ kind: "err", text: tx("Bitte angeben, wie viel in einer Packung ist (mindestens 2).") });
    const row = {
      org_id: org.orgId, name: f.name.trim(), kind: f.kind, code: String(f.code).trim().toUpperCase(), unit_mode: f.unit_mode,
      pack_name: (f.pack_name || "").trim() || tx("Packung"), content_name: (f.content_name || "").trim() || tx("Stück"), pack_size: f.unit_mode === "both" ? ps : 1,
      track_lot: !!f.track_lot, track_expiry: !!f.track_expiry, fefo: !!f.fefo, cold: !!f.cold, main_location_id: f.main_location_id || null, out_unit: f.unit_mode === "both" ? f.out_unit || "content" : "content",
      min_qty: Math.max(0, r2((num(minIn) || 0) * mul)), target_qty: Math.max(0, r2((num(tgtIn) || 0) * mul)), multi_place: !!f.multi_place, notes: (f.notes || "").trim() || null, active: !!f.active,
    };
    setBusy(true);
    const r = item ? await sb.from("inv_items").update(row).eq("id", item.id).select().single() : await sb.from("inv_items").insert(row).select().single();
    if (r.error) { setBusy(false); return setMsg({ kind: "err", text: errText(r.error) }); }
    const id = r.data.id;
    // Barcodes
    const oldRows = d.codes.filter((c) => c.item_id === id);
    const want = codes.map((c) => c.code);
    for (const c of oldRows.filter((o) => !want.includes(o.code))) { const x = await sb.from("inv_codes").delete().eq("org_id", org.orgId).eq("code", c.code); if (x.error) { setBusy(false); return setMsg({ kind: "err", text: errText(x.error) }); } }
    const add = codes.filter((c) => !oldRows.some((o) => o.code === c.code));
    if (add.length) { const x = await sb.from("inv_codes").insert(add.map((c) => ({ org_id: org.orgId, code: c.code, item_id: id, unit: f.unit_mode === "both" ? c.unit || null : null }))); if (x.error) { setBusy(false); await load(); return setMsg({ kind: "err", text: errText(x.error) }); } }
    for (const c of codes.filter((c) => oldRows.some((o) => o.code === c.code && (o.unit || null) !== (f.unit_mode === "both" ? c.unit || null : null)))) {
      const x = await sb.from("inv_codes").update({ unit: f.unit_mode === "both" ? c.unit || null : null }).eq("org_id", org.orgId).eq("code", c.code); if (x.error) { setBusy(false); return setMsg({ kind: "err", text: errText(x.error) }); }
    }
    // Untereinheiten (Skript 70)
    const oldU = (d.itemUnits || []).filter((x) => x.item_id === id).map((x) => x.unit_id);
    for (const u of oldU.filter((u) => !uSel.includes(u))) { const x = await sb.from("inv_item_units").delete().eq("item_id", id).eq("unit_id", u); if (x.error) { setBusy(false); return setMsg({ kind: "err", text: errText(x.error) }); } }
    const addU = uSel.filter((u) => !oldU.includes(u));
    if (addU.length) { const x = await sb.from("inv_item_units").insert(addU.map((u) => ({ item_id: id, unit_id: u, org_id: org.orgId }))); if (x.error) { setBusy(false); await load(); return setMsg({ kind: "err", text: errText(x.error) }); } }
    // weitere Plätze
    const keep = places.filter((p) => p.location_id && p.location_id !== row.main_location_id && (p.is_main || f.multi_place));
    const oldP = d.places.filter((p) => p.item_id === id);
    for (const p of oldP.filter((o) => !keep.some((k) => k.location_id === o.location_id))) await sb.from("inv_item_places").delete().eq("item_id", id).eq("location_id", p.location_id);
    if (keep.length) {
      const x = await sb.from("inv_item_places").upsert(keep.map((p) => ({ item_id: id, location_id: p.location_id, org_id: org.orgId, is_main: !!p.is_main, min_qty: Math.max(0, r2((num(p.minIn != null ? p.minIn : p.min_qty / mul) || 0) * mul)), target_qty: Math.max(0, r2((num(p.tgtIn != null ? p.tgtIn : p.target_qty / mul) || 0) * mul)) })), { onConflict: "item_id,location_id" });
      if (x.error) { setBusy(false); await load(); return setMsg({ kind: "err", text: errText(x.error) }); }
    }
    // Lieferanten (Skript 87): einfach neu schreiben
    if (ctx.canManage) {
      const want = sups.filter((x) => x.supplier_id).filter((x, i, a) => a.findIndex((y) => y.supplier_id === x.supplier_id) === i);
      if (want.length && !want.some((x) => x.preferred)) want[0] = { ...want[0], preferred: true };
      const had = (d.itemSups || []).filter((x) => x.item_id === id);
      const changed = JSON.stringify(had.map((x) => [x.supplier_id, x.order_no || "", x.price == null ? null : Number(x.price), !!x.preferred]).sort()) !== JSON.stringify(want.map((x) => [x.supplier_id, (x.order_no || "").trim(), x.price === "" || x.price == null ? null : num(x.price), !!x.preferred]).sort());
      if (changed) {
        const del = await sb.from("inv_item_suppliers").delete().eq("item_id", id);
        const ins = !del.error && want.length ? await sb.from("inv_item_suppliers").insert(want.map((x) => ({ item_id: id, supplier_id: x.supplier_id, org_id: org.orgId, order_no: (x.order_no || "").trim() || null, price: x.price === "" || x.price == null || !Number.isFinite(num(x.price)) ? null : num(x.price), preferred: !!x.preferred }))) : del;
        if (ins.error) { setBusy(false); await load(); return setMsg({ kind: "err", text: errText(ins.error) }); }
      }
    }
    setBusy(false);
    await load(); if (onSaved) onSaved(r.data); onClose();
  }
  async function removeItem() {
    if (ctx.isLead) {
      const m0 = await sb.from("inv_moves").select("id", { count: "exact", head: true }).eq("org_id", org.orgId).eq("item_id", item.id);
      if (d.stock.some((s) => s.item_id === item.id) || (m0.count || 0) > 0) return setPurge({ moves: m0.count || 0 });
    }
    if (d.stock.some((s) => s.item_id === item.id)) return setMsg({ kind: "err", text: tx("Geht nicht: Es gibt noch Bestand. Erst ausbuchen – oder den Artikel auf „inaktiv“ setzen.") });
    const m = await sb.from("inv_moves").select("id").eq("org_id", org.orgId).eq("item_id", item.id).limit(1);
    if (!m.error && m.data && m.data.length) return setMsg({ kind: "err", text: tx("Dieser Artikel hat schon Buchungen im Verlauf. Damit der Verlauf erhalten bleibt, bitte „inaktiv“ setzen statt löschen.") });
    if (!window.confirm(tx("Artikel „{0}“ löschen?", item.name))) return;
    setBusy(true);
    const r = await sb.from("inv_items").delete().eq("id", item.id).select();
    setBusy(false);
    if (r.error) return setMsg({ kind: "err", text: errText(r.error) });
    await load(); onClose();
  }
  // GS1 (DataMatrix / GS1-128): nur die GTIN speichern – Lot und Verfall ändern sich je Packung
  const addCodeValue = (raw) => { const p = parseScan(raw); const c = (p.gs1 && p.gtin ? p.gtin : p.code || "").trim(); if (c.length < 3) return; setCodes((prev) => (prev.some((x) => x.code === c) ? prev : [...prev, { code: c, unit: null }])); setNewCode(""); };
  const addCode = () => addCodeValue(newCode);
  const [cam, setCam] = useState(false);
  const toggle = (k, l, hint) => <label className="flex items-start gap-2 text-sm text-slate-700"><input type="checkbox" className="mt-0.5" checked={!!f[k]} disabled={ro} onChange={(e) => set(k, e.target.checked)} /><span>{tx(l)}{hint ? <span className="block text-xs text-slate-500">{tx(hint)}</span> : null}</span></label>;
  return (
    <Modal title={item ? tx("Artikel bearbeiten") : tx("Neuer Artikel")} onClose={onClose} wide>
      <form onSubmit={save} className="space-y-4">
        <fieldset disabled={ro} className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="block sm:col-span-2"><span className={lbl}>{tx("Name")} *</span><input className={inp} value={f.name} onChange={(e) => set("name", e.target.value)} maxLength={120} placeholder={tx("z. B. Handschuhe Nitril M")} /></label>
            <label className="block"><span className={lbl}>{tx("Art")}</span><select className={inp} value={f.kind} onChange={(e) => set("kind", e.target.value)}><option value="consumable">{tx("Verbrauch")}</option><option value="device">{tx("Gerät / Inventar")}</option></select></label>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="block"><span className={lbl}>{tx("Eigener Code (für QR-Etikett)")}</span><input className={`${inp} font-mono`} value={f.code} onChange={(e) => set("code", e.target.value)} maxLength={40} /></label>
            <div className="sm:col-span-2"><span className={lbl}>{tx("Barcodes (EAN / GTIN)")}</span>
              <div className="flex flex-wrap items-center gap-1.5">
                {codes.map((c) => (
                  <span key={c.code} className={`${chip} border-slate-300 font-mono`}>{c.code}
                    {f.unit_mode === "both" && <select className="rounded border-0 bg-transparent font-sans text-xs text-slate-600" value={c.unit || ""} disabled={ro} onChange={(e) => setCodes(codes.map((x) => (x.code === c.code ? { ...x, unit: e.target.value || null } : x)))} aria-label={tx("Barcode gilt für")}>
                      <option value="">{tx("Einheit: wie Artikel")}</option><option value="pack">= 1 {f.pack_name}</option><option value="content">= 1 {f.content_name}</option></select>}
                    {!ro && <button type="button" aria-label={tx("Entfernen")} onClick={() => setCodes(codes.filter((x) => x.code !== c.code))}><X size={12} /></button>}</span>
                ))}
                {!ro && <input className={`${inpBase} w-44 font-mono`} placeholder={tx("Barcode scannen oder tippen")} value={newCode} onChange={(e) => setNewCode(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addCode(); } }} />}
                {!ro && <button type="button" className={btnLight} onClick={addCode} aria-label={tx("Hinzufügen")}><Plus size={14} /></button>}
                {!ro && <button type="button" className={btnLight} onClick={() => setCam(true)} data-item-camera><Camera size={14} />{tx("Kamera")}</button>}
                {cam && <CameraScan onClose={() => setCam(false)} onCode={(c) => { setCam(false); addCodeValue(c); }} />}
              </div>
            </div>
          </div>

          {ctx.units.length > 0 && (
            <div data-item-units>
              <span className={lbl}>{tx("Untereinheiten (eine oder mehrere)")}</span>
              <div className="flex flex-wrap gap-1.5">
                {ctx.units.map((u) => { const on = uSel.includes(u.id); return (
                  <button key={u.id} type="button" aria-pressed={on} onClick={() => setUSel((p) => (on ? p.filter((x) => x !== u.id) : [...p, u.id]))}
                    className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-sm ${on ? `${UNIT_COLORS[u.color] || UNIT_COLORS.slate} font-semibold` : "border-slate-300 bg-white text-slate-500"}`}>
                    <span className={`h-2.5 w-2.5 rounded-full ${UNIT_DOT[u.color] || UNIT_DOT.slate}`} aria-hidden="true" />{on ? "✓ " : ""}{u.name}</button>
                ); })}
              </div>
            </div>
          )}

          <div className="rounded-xl border border-slate-200 p-3">
            <div className="mb-2 text-sm font-semibold text-slate-800">{tx("Wie wird gezählt?")}</div>
            <div className="grid gap-2 sm:grid-cols-3">
              {UNIT_MODES.map(([k, l, h]) => (
                <button key={k} type="button" aria-pressed={f.unit_mode === k} onClick={() => set("unit_mode", k)} className={`rounded-lg border p-2 text-left text-sm ${f.unit_mode === k ? "border-teal-600 bg-teal-50" : "border-slate-200 bg-white"}`}><b className="block text-slate-800">{tx(l)}</b><span className="text-xs text-slate-500">{tx(h)}</span></button>
              ))}
            </div>
            <div className="mt-3 grid gap-3 sm:grid-cols-3">
              {f.unit_mode !== "content" && <label className="block"><span className={lbl}>{tx("Name der Packung")}</span><input className={inp} value={f.pack_name} onChange={(e) => set("pack_name", e.target.value)} maxLength={30} placeholder={tx("Karton, Box …")} /></label>}
              {f.unit_mode !== "package" && <label className="block"><span className={lbl}>{tx("Name des Inhalts")}</span><input className={inp} value={f.content_name} onChange={(e) => set("content_name", e.target.value)} maxLength={30} placeholder={tx("Stück, Vial, Flasche …")} /></label>}
              {f.unit_mode === "both" && <label className="block"><span className={lbl}>{tx("1 {0} enthält", f.pack_name || tx("Packung"))}</span><input type="number" min="2" step="1" className={inp} value={f.pack_size} onChange={(e) => set("pack_size", e.target.value)} /></label>}
            </div>
            {f.unit_mode === "both" && <p className="mt-2 text-xs text-slate-500">{tx("Eingang und Ausgang wahlweise als {0} oder {1}. Bestand z. B. „3 {0} + 4 {1}“.", f.pack_name, f.content_name)}</p>}
            {f.unit_mode === "both" && (
              <label className="mt-2 flex flex-wrap items-center gap-2 text-sm text-slate-700">{tx("Ausgang standardmäßig als")}
                <select className={inpBase} value={f.out_unit || "content"} onChange={(e) => set("out_unit", e.target.value)}><option value="content">{f.content_name}</option><option value="pack">{f.pack_name}</option></select>
                <span className="text-xs text-slate-500">{tx("Beim Scannen gilt zuerst die Einheit des Barcodes.")}</span></label>
            )}
          </div>

          <div className="rounded-xl border border-slate-200 p-3">
            <div className="mb-2 text-sm font-semibold text-slate-800">{tx("Lagerplatz und Menge")}</div>
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="sm:col-span-3 text-xs text-slate-500">{tx("Wareneingang geht immer an die Hauptlagerplätze. Mindest- und Zielmenge gelten dort. Bei mehreren wird jeder bis zur Zielmenge aufgefüllt (in Laufweg-Reihenfolge), der Rest geht an den ersten.")}</div>
              <label className="block"><span className={lbl}>{tx("Hauptlagerplatz 1")}</span>
                <LocSelect tree={tree} value={f.main_location_id} onChange={(v) => set("main_location_id", v)} empty={uMain ? tx("Hauptlager von {0}: {1}", uMain.unit.name, tree.path(uMain.id)) : mainDefault ? tx("Hauptlager der Firma: {0}", tree.path(mainDefault)) : tx("– Hauptlager der Firma (in den Einstellungen festlegen) –")} /></label>
              <label className="block"><span className={lbl}>{tx("Mindestmenge ({0})", unitTxt)}</span><input type="number" min="0" step="any" className={inp} value={minIn} onChange={(e) => setMinIn(e.target.value)} /></label>
              <label className="block"><span className={lbl}>{tx("Zielmenge ({0})", unitTxt)}</span><input type="number" min="0" step="any" className={inp} value={tgtIn} onChange={(e) => setTgtIn(e.target.value)} /></label>
              {places.map((p, i) => p.is_main && (
                <React.Fragment key={"m" + i}>
                  <label className="block"><span className={lbl}>{tx("Hauptlagerplatz {0}", places.slice(0, i + 1).filter((x) => x.is_main).length + 1)}</span>
                    <div className="flex gap-1"><LocSelect tree={tree} value={p.location_id} onChange={(v) => setPlaces(places.map((x, j) => (j === i ? { ...x, location_id: v } : x)))} />
                      {!ro && <button type="button" className={btnLight} aria-label={tx("Entfernen")} onClick={() => setPlaces(places.filter((_, j) => j !== i))}><X size={14} /></button>}</div></label>
                  <label className="block"><span className={lbl}>{tx("Mindestmenge ({0})", unitTxt)}</span><input type="number" min="0" step="any" className={inp} value={p.minIn != null ? p.minIn : r2(p.min_qty / mul)} onChange={(e) => setPlaces(places.map((x, j) => (j === i ? { ...x, minIn: e.target.value } : x)))} /></label>
                  <label className="block"><span className={lbl}>{tx("Zielmenge ({0})", unitTxt)}</span><input type="number" min="0" step="any" className={inp} value={p.tgtIn != null ? p.tgtIn : r2(p.target_qty / mul)} onChange={(e) => setPlaces(places.map((x, j) => (j === i ? { ...x, tgtIn: e.target.value } : x)))} /></label>
                </React.Fragment>
              ))}
              {!ro && <div className="sm:col-span-3"><button type="button" className={btnLight} onClick={() => setPlaces([...places, { location_id: null, min_qty: 0, target_qty: 0, is_main: true }])}><Plus size={14} />{tx("weiterer Hauptlagerplatz")}</button></div>}
            </div>
            {coldWarn && <p className="mt-2 rounded-lg bg-sky-50 px-3 py-2 text-xs text-sky-800">❄ {tx("2–8 °C ist eingeschaltet, aber der Hauptlagerplatz ist kein Kühlschrank.")}</p>}
            <div className="mt-3">{toggle("multi_place", "Liegt auch an weiteren Orten (keine Hauptlagerplätze)", "z. B. Handschuhe zusätzlich in jedem Raum – mit eigener Mindestmenge, wird später aus dem Hauptlager nachgefüllt")}</div>
            {f.multi_place && (
              <div className="mt-2 space-y-2">
                {places.map((p, i) => !p.is_main && (
                  <div key={i} className="grid items-end gap-2 sm:grid-cols-[1fr_110px_110px_auto]">
                    <LocSelect tree={tree} value={p.location_id} onChange={(v) => setPlaces(places.map((x, j) => (j === i ? { ...x, location_id: v } : x)))} />
                    <input type="number" min="0" step="any" className={inp} aria-label={tx("Mindestmenge ({0})", unitTxt)} placeholder={tx("min.")} value={p.minIn != null ? p.minIn : r2(p.min_qty / mul)} onChange={(e) => setPlaces(places.map((x, j) => (j === i ? { ...x, minIn: e.target.value } : x)))} />
                    <input type="number" min="0" step="any" className={inp} aria-label={tx("Zielmenge ({0})", unitTxt)} placeholder={tx("Ziel")} value={p.tgtIn != null ? p.tgtIn : r2(p.target_qty / mul)} onChange={(e) => setPlaces(places.map((x, j) => (j === i ? { ...x, tgtIn: e.target.value } : x)))} />
                    <button type="button" className={btnLight} aria-label={tx("Entfernen")} onClick={() => setPlaces(places.filter((_, j) => j !== i))}><X size={14} /></button>
                  </div>
                ))}
                <button type="button" className={btnLight} onClick={() => setPlaces([...places, { location_id: null, min_qty: 0, target_qty: 0, is_main: false }])}><Plus size={14} />{tx("weiterer Ort")}</button>
              </div>
            )}
          </div>

          <div className="rounded-xl border border-slate-200 p-3">
            <div className="mb-2 text-sm font-semibold text-slate-800">{tx("Lot, Verfall und Lagerung")}</div>
            <div className="grid gap-2 sm:grid-cols-2">
              {toggle("track_lot", "Hat Lot- / Chargennummer")}
              {toggle("track_expiry", "Hat Verfallsdatum")}
              {f.track_expiry && toggle("fefo", "FEFO: zuerst die Ware vorschlagen, die zuerst abläuft")}
              {toggle("cold", "Kühl lagern (2–8 °C)")}
            </div>
          </div>
          {ctx.pur && (ctx.canManage || sups.length > 0) && <ItemSuppliersEdit ctx={ctx} rows={sups} setRows={setSups} ro={ro || !ctx.canManage} />}
          <label className="block"><span className={lbl}>{tx("Notiz")}</span><textarea rows={2} className={inp} value={f.notes || ""} onChange={(e) => set("notes", e.target.value)} maxLength={1000} /></label>
          {item && <label className="flex items-center gap-2 text-sm text-slate-700"><input type="checkbox" checked={!!f.active} onChange={(e) => set("active", e.target.checked)} />{tx("aktiv")}</label>}
        </fieldset>
        <Msg msg={msg} />
        <div className="flex flex-wrap justify-end gap-2">
          {item && !ro && <button type="button" className={`${btn} mr-auto text-rose-700 hover:bg-rose-50`} onClick={removeItem} disabled={busy}>{tx("Löschen")}</button>}
          {item && !ro && onCopy && <button type="button" className={btnLight} onClick={() => onCopy(item)}>{tx("Kopieren")}</button>}
          {item && <button type="button" className={btnLight} onClick={() => printLabels(org, [{ code: f.code, title: f.name, sub: effMain ? tree.path(effMain) : "" }])}><Printer size={15} />{tx("Etikett")}</button>}
          <button type="button" className={btnLight} onClick={onClose}>{tx(ro ? "Schließen" : "Abbrechen")}</button>
          {!ro && <button type="submit" className={btnPrimary} disabled={busy}>{busy ? tx("Speichert …") : tx("Speichern")}</button>}
        </div>
      </form>
      {purge && <ItemPurgeDialog ctx={ctx} item={item} moves={purge.moves} onClose={() => setPurge(null)} onDone={async () => { setPurge(null); await load(); onClose(); }} />}
    </Modal>
  );
}

// ---------- Orte ----------
function LocsView({ ctx }) {
  const { org, sb, d, tree, canManage, load } = ctx;
  const [dlg, setDlg] = useState(null);
  const [rep, setRep] = useState(null);
  const [del, setDel] = useState(null);
  const [busy, setBusy] = useState(false);
  // ▲▼: unter Geschwistern tauschen, Reihenfolge neu durchzählen (10, 20, 30 …)
  async function shift(l, dir) {
    const sib = tree.kids(l.parent_id || null); const i = sib.findIndex((x) => x.id === l.id); const j = i + dir;
    if (j < 0 || j >= sib.length) return;
    const arr = sib.slice(); [arr[i], arr[j]] = [arr[j], arr[i]];
    setBusy(true);
    for (let k = 0; k < arr.length; k++) if (arr[k].sort !== (k + 1) * 10) await sb.from("inv_locations").update({ sort: (k + 1) * 10 }).eq("id", arr[k].id);
    setBusy(false); await load();
  }
  const [sel, setSel] = useState([]);
  const stockAt = (id) => d.stock.filter((s) => s.location_id === id).length;
  const sub = (id) => { const out = [id]; for (const k of tree.kids(id)) out.push(...sub(k.id)); return out; };
  const toggleSel = (id) => setSel((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  // Filter Untereinheit: passende Orte + ihre Unter-Orte; die Orte darüber grau, damit man sieht, wo sie liegen
  const [unitF, setUnitF] = useState("");
  const locHit = (l) => tree.chain(l.id).some((x) => (unitF === "none" ? false : x.unit_id === unitF)) || (unitF === "none" && !tree.chain(l.id).some((x) => x.unit_id));
  const locShow = useMemo(() => { const out = new Set(); if (!unitF) return out; for (const l of tree.order) if (locHit(l)) for (const x of tree.chain(l.id)) out.add(x.id); return out; }, [unitF, tree]); // eslint-disable-line react-hooks/exhaustive-deps
  const labelsFor = (ids) => ids.map((id) => tree.by.get(id)).filter(Boolean).map((l) => ({ code: l.code, title: l.name, sub: tree.chain(l.id).slice(0, -1).map((x) => x.name).join(" › ") }));
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {canManage && <button type="button" className={btnPrimary} onClick={() => setDlg({ parent: null })}><Plus size={16} />{tx("Ort")}</button>}
        <button type="button" className={btnLight} disabled={!tree.order.length} onClick={() => printLabels(org, labelsFor(sel.length ? sel : tree.order.filter((l) => l.active && (!unitF || locHit(l))).map((l) => l.id)))}><Printer size={15} />{sel.length ? tx("Etiketten drucken ({0})", sel.length) : tx("Alle Etiketten drucken")}</button>
        {sel.length > 0 && <button type="button" className="text-xs text-slate-500 underline" onClick={() => setSel([])}>{tx("Auswahl aufheben")}</button>}
        <UnitFilter ctx={ctx} value={unitF} onChange={(v) => { setUnitF(v); setSel([]); }} />
      </div>
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        {tree.order.filter((l) => !unitF || locShow.has(l.id)).map((l) => (
          <div key={l.id} className={`flex flex-wrap items-center gap-2 border-b border-slate-100 py-2 pr-3 text-sm last:border-0 ${l.active ? "" : "opacity-50"} ${unitF && !locHit(l) ? "bg-slate-50 text-slate-400" : ""}`} style={{ paddingLeft: 12 + l.depth * 22 }}>
            <input type="checkbox" checked={sel.includes(l.id)} onChange={() => toggleSel(l.id)} aria-label={tx("Für Etiketten auswählen")} />
            {/* Handy: Name in eigener Zeile, Knöpfe darunter (29.11.2026 – ▲▼ lagen sonst über dem Text) */}
            <span className="min-w-[70%] flex-1 break-words sm:min-w-0">
              <button type="button" className="font-medium text-slate-800 hover:underline" onClick={() => canManage && setDlg({ loc: l })}>{l.name}</button>
              {COLD.includes(l.kind) && <Snowflake size={13} className="ml-1 inline-block align-[-2px] text-sky-600" aria-hidden="true" />}
              <span className="ml-2 text-xs text-slate-500">{tx((LOC_KINDS.find((k) => k[0] === l.kind) || ["", "Sonstiges"])[1])}</span>
              {l.unit_id && ctx.unitById(l.unit_id) && <span className="ml-1.5"><UnitChip u={ctx.unitById(l.unit_id)} /></span>}
              <span className="ml-2 font-mono text-xs text-slate-400">{l.code}</span>
              {d.settings && d.settings.main_location_id === l.id && <span className={`${chip} ml-2 border-teal-300 text-teal-800`}>{tx("Hauptlager")}</span>}
              {stockAt(l.id) > 0 && <span className="ml-2 text-xs text-slate-500">{tx("{0} Bestandszeilen", stockAt(l.id))}</span>}
            </span>
            <span className="ml-auto flex flex-wrap items-center justify-end gap-x-3 gap-y-1" data-loc-actions>
              {canManage && <span className="flex shrink-0 items-center gap-1"><button type="button" className="h-8 w-8 rounded border border-slate-200 text-slate-600 hover:bg-slate-100 disabled:opacity-30" disabled={busy} onClick={() => shift(l, -1)} aria-label={tx("nach oben")}>▲</button><button type="button" className="h-8 w-8 rounded border border-slate-200 text-slate-600 hover:bg-slate-100 disabled:opacity-30" disabled={busy} onClick={() => shift(l, 1)} aria-label={tx("nach unten")}>▼</button></span>}
              {canManage && <button type="button" className="shrink-0 text-xs text-teal-700 underline" onClick={() => setDlg({ parent: l.id })}>+ {tx("Unter-Ort")}</button>}
              <button type="button" className="shrink-0 text-xs text-teal-700 underline" onClick={() => setRep(l.id)}>{tx("Bestand")}</button>
              <button type="button" className="shrink-0 text-xs text-teal-700 underline" onClick={() => printLabels(org, labelsFor(sub(l.id)))}>{tx("Etiketten")}</button>
              {canManage && <button type="button" className="shrink-0 text-xs text-rose-700 underline" onClick={() => setDel(l)}>{tx("Löschen")}</button>}
            </span>
          </div>
        ))}
        {!tree.order.length && <p className="px-4 py-3 text-sm text-slate-500">{tx("Noch keine Orte. Beginnen Sie z. B. mit „Hauptlager“ oder einem Gebäude.")}</p>}
      </div>
      <p className="text-xs text-slate-500">{tx("Die Reihenfolge hier ist auch der Laufweg für Listen: erst alles in einem Raum, dann der nächste. Mit ▲▼ ändern Sie sie; ein Ort zieht mit „Liegt in“ an eine andere Stelle um.")}</p>
      {dlg && <LocDialog ctx={ctx} loc={dlg.loc} parent={dlg.parent} onClose={() => setDlg(null)} />}
      {rep && <StockReport ctx={ctx} locId={rep} onClose={() => setRep(null)} />}
      {del && <LocDeleteDialog ctx={ctx} loc={del} onClose={() => setDel(null)} />}
    </div>
  );
}

// Ort löschen: leer → sofort; sonst Bestand und Unter-Orte vorher an einen anderen Ort verschieben
function LocDeleteDialog({ ctx, loc, onClose }) {
  const { org, sb, d, tree, load } = ctx;
  const below = useMemo(() => { const out = new Set([loc.id]); const walk = (id) => { for (const k of tree.kids(id)) { out.add(k.id); walk(k.id); } }; walk(loc.id); return out; }, [loc, tree]);
  const kids = tree.kids(loc.id);
  const stock = d.stock.filter((s) => s.location_id === loc.id);
  const asMain = d.items.filter((i) => i.main_location_id === loc.id).length + d.places.filter((p) => p.location_id === loc.id).length;
  const isOrgMain = d.settings && d.settings.main_location_id === loc.id;
  const [target, setTarget] = useState(loc.parent_id || null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const needTarget = kids.length > 0 || stock.length > 0;
  async function go() {
    setMsg(null);
    if (needTarget && !target) return setMsg({ kind: "err", text: tx("Bitte wählen, wohin Bestand und Unter-Orte kommen.") });
    setBusy(true);
    for (const s of stock) {
      const r = await sb.rpc("inv_book", { p_org: org.orgId, p_kind: "move", p_item: s.item_id, p_qty: Number(s.qty), p_from: loc.id, p_to: target, p_lot: s.lot, p_expiry: s.expiry, p_supplier: null, p_delivery: null, p_note: tx("Ort gelöscht: {0}", loc.name), p_delta: null });
      if (r.error) { setBusy(false); return setMsg({ kind: "err", text: errText(r.error) }); }
    }
    for (const k of kids) { const r = await sb.from("inv_locations").update({ parent_id: target }).eq("id", k.id); if (r.error) { setBusy(false); await load(); return setMsg({ kind: "err", text: errText(r.error) }); } }
    const r = await sb.from("inv_locations").delete().eq("id", loc.id).select();
    setBusy(false);
    if (r.error) { await load(); return setMsg({ kind: "err", text: errText(r.error) }); }
    await load(); onClose();
  }
  return (
    <Modal title={tx("Ort „{0}“ löschen", loc.name)} onClose={onClose}>
      <div className="space-y-3 text-sm text-slate-700">
        <p className="text-slate-500">{tree.path(loc.id)} · <span className="font-mono">{loc.code}</span></p>
        <ul className="list-disc space-y-1 pl-5">
          <li>{kids.length ? tx("{0} Unter-Orte: {1}", kids.length, kids.map((k) => k.name).join(", ")) : tx("keine Unter-Orte")}</li>
          <li>{stock.length ? tx("{0} Bestandszeilen", stock.length) : tx("kein Bestand")}</li>
          {asMain > 0 && <li>{tx("Bei {0} Artikeln als Hauptlagerplatz eingetragen – dort gilt danach das Hauptlager der Firma.", asMain)}</li>}
          {isOrgMain && <li className="text-rose-700">{tx("Das ist das Hauptlager der Firma – bitte danach in den Einstellungen ein neues wählen.")}</li>}
        </ul>
        {needTarget && <label className="block"><span className={lbl}>{tx("Bestand und Unter-Orte verschieben nach")}</span><LocSelect tree={tree} value={target} onChange={setTarget} filter={(l) => !below.has(l.id)} /></label>}
        <p className="text-xs text-slate-500">{tx("Der Verlauf bleibt erhalten. Die QR-Etiketten dieses Ortes gelten danach nicht mehr.")}</p>
        <Msg msg={msg} />
        <div className="flex justify-end gap-2">
          <button type="button" className={btnLight} onClick={onClose}>{tx("Abbrechen")}</button>
          <button type="button" className={`${btn} bg-rose-600 text-white hover:bg-rose-700`} onClick={go} disabled={busy}>{busy ? tx("Moment …") : needTarget ? tx("Verschieben und löschen") : tx("Löschen")}</button>
        </div>
      </div>
    </Modal>
  );
}

function LocDialog({ ctx, loc, parent, onClose }) {
  const { org, sb, tree, load, d } = ctx;
  const [f, setF] = useState(() => loc ? { ...loc } : { name: "", kind: parent ? "room" : "building", code: "", sort: Math.max(0, ...tree.kids(parent || null).map((x) => x.sort || 0)) + 10, parent_id: parent || null, active: true });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  useEffect(() => { if (!loc) sb.rpc("inv_next_code", { p_org: org.orgId, p_prefix: "L" }).then((r) => { if (!r.error && r.data) setF((p) => ({ ...p, code: p.code || r.data })); }); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const set = (k, v) => setF((p) => ({ ...p, [k]: v }));
  const below = useMemo(() => { if (!loc) return new Set(); const out = new Set([loc.id]); const walk = (id) => { for (const k of tree.kids(id)) { out.add(k.id); walk(k.id); } }; walk(loc.id); return out; }, [loc, tree]);
  async function save(e) {
    e.preventDefault(); setMsg(null);
    if (!f.name.trim()) return setMsg({ kind: "err", text: tx("Bitte einen Namen eintragen.") });
    const row = { org_id: org.orgId, name: f.name.trim(), kind: f.kind, code: String(f.code || "").trim().toUpperCase(), sort: Math.round(num(f.sort)) || 0, parent_id: f.parent_id || null, active: !!f.active };
    if (ctx.units.length || f.unit_id) row.unit_id = f.unit_id || null; // Skript 70
    if (!row.code) return setMsg({ kind: "err", text: tx("Bitte einen Code eintragen.") });
    setBusy(true);
    const r = loc ? await sb.from("inv_locations").update(row).eq("id", loc.id) : await sb.from("inv_locations").insert(row);
    setBusy(false);
    if (r.error) return setMsg({ kind: "err", text: errText(r.error) });
    await load(); onClose();
  }
  async function del() {
    if (!window.confirm(tx("Ort „{0}“ löschen?", loc.name))) return;
    setBusy(true);
    const r = await sb.from("inv_locations").delete().eq("id", loc.id).select();
    setBusy(false);
    if (r.error) return setMsg({ kind: "err", text: errText(r.error) });
    if (!r.data || !r.data.length) return setMsg({ kind: "err", text: tx("Geht nicht: Hier liegt noch Bestand oder es gibt Unter-Orte.") });
    await load(); onClose();
  }
  const used = loc && (d.stock.some((s) => s.location_id === loc.id) || tree.kids(loc.id).length);
  return (
    <Modal title={loc ? tx("Ort bearbeiten") : tx("Neuer Ort")} onClose={onClose}>
      <form onSubmit={save} className="space-y-3">
        <label className="block"><span className={lbl}>{tx("Liegt in")}</span><LocSelect tree={tree} value={f.parent_id} onChange={(v) => set("parent_id", v)} empty={tx("– oberste Ebene –")} filter={(l) => !below.has(l.id)} /></label>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block"><span className={lbl}>{tx("Name")} *</span><input className={inp} value={f.name} onChange={(e) => set("name", e.target.value)} maxLength={80} placeholder={tx("z. B. Raum 2.14, Kühlschrank A")} /></label>
          <label className="block"><span className={lbl}>{tx("Art")}</span><select className={inp} value={f.kind} onChange={(e) => set("kind", e.target.value)}>{LOC_KINDS.map(([k, l]) => <option key={k} value={k}>{tx(l)}</option>)}</select></label>
          <label className="block"><span className={lbl}>{tx("Code (QR-Etikett)")}</span><input className={`${inp} font-mono`} value={f.code} onChange={(e) => set("code", e.target.value)} maxLength={40} /></label>
          <label className="block"><span className={lbl}>{tx("Reihenfolge (Laufweg)")}</span><input type="number" step="1" className={inp} value={f.sort} onChange={(e) => set("sort", e.target.value)} /></label>
          {ctx.units.length > 0 && <label className="block sm:col-span-2"><span className={lbl}>{tx("Untereinheit – optional")}</span><select className={inp} value={f.unit_id || ""} onChange={(e) => set("unit_id", e.target.value || null)} data-loc-unit><option value="">{tx("– keine –")}</option>{ctx.units.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select></label>}
        </div>
        {loc && <label className="flex items-center gap-2 text-sm text-slate-700"><input type="checkbox" checked={!!f.active} onChange={(e) => set("active", e.target.checked)} />{tx("aktiv")}</label>}
        <Msg msg={msg} />
        <div className="flex flex-wrap justify-end gap-2">
          {loc && !used && <button type="button" className={`${btn} text-rose-700 hover:bg-rose-50`} onClick={del} disabled={busy}>{tx("Löschen")}</button>}
          <button type="button" className={btnLight} onClick={onClose}>{tx("Abbrechen")}</button>
          <button type="submit" className={btnPrimary} disabled={busy}>{busy ? tx("Speichert …") : tx("Speichern")}</button>
        </div>
      </form>
    </Modal>
  );
}

// ---------- Artikel endgültig löschen (nur Inhaber:in / Leitung, Skript 84) ----------
function ItemPurgeDialog({ ctx, item, moves, onClose, onDone }) {
  const { sb, d, tree } = ctx;
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const stock = d.stock.filter((s) => s.item_id === item.id);
  const total = stock.reduce((a, s) => a + Number(s.qty), 0);
  const places = new Set(stock.map((s) => s.location_id)).size;
  const codes = d.codes.filter((c) => c.item_id === item.id).length;
  const order = ctx.orderOf(item.id);
  const ok = name.trim().toLowerCase() === item.name.trim().toLowerCase();
  async function go() {
    setBusy(true);
    const r = await sb.rpc("inv_item_purge", { p_item: item.id, p_confirm: name });
    setBusy(false);
    if (r.error) return setMsg({ kind: "err", text: errText(r.error) });
    onDone();
  }
  return (
    <Modal title={tx("„{0}“ endgültig löschen?", item.name)} onClose={onClose}>
      <div className="space-y-3 text-sm text-slate-700" data-item-purge>
        <p>{tx("Gelöscht werden:")}</p>
        <ul className="list-disc space-y-0.5 pl-5">
          <li>{total ? tx("Bestand {0} an {1} Ort(en)", fmtQty(item, total), places) : tx("kein Bestand")}{stock.length > 0 && <span className="block text-xs text-slate-500">{[...new Set(stock.map((s) => s.location_id))].map((id) => tree.path(id)).join(" · ")}</span>}</li>
          <li>{tx("{0} Buchungen im Verlauf", moves)}</li>
          {codes > 0 && <li>{tx("{0} weitere Barcodes", codes)}</li>}
          {order && <li>{tx("1 offene Bestellung")}</li>}
        </ul>
        <p className="rounded-lg bg-rose-50 px-3 py-2 text-rose-800">{tx("Das kann man nicht rückgängig machen. Ein kurzer Eintrag (wer, wann, welcher Artikel) bleibt im Protokoll.")}</p>
        <label className="block"><span className={lbl}>{tx("Zum Bestätigen den Namen des Artikels eintippen:")}</span>
          <input className={inp} value={name} onChange={(e) => setName(e.target.value)} placeholder={item.name} autoComplete="off" data-purge-name /></label>
        <Msg msg={msg} />
        <div className="flex justify-end gap-2">
          <button type="button" className={btnLight} onClick={onClose}>{tx("Abbrechen")}</button>
          <button type="button" className={`${btn} bg-rose-600 text-white hover:bg-rose-700`} disabled={!ok || busy} onClick={go} data-purge-go>{busy ? tx("Löscht …") : tx("Endgültig löschen")}</button>
        </div>
      </div>
    </Modal>
  );
}

// ---------- Buchung korrigieren / stornieren (nur Inhaber:in / Leitung, Skript 84) ----------
function MoveFixDialog({ ctx, m, onClose, onDone }) {
  const { sb, d, tree } = ctx;
  const it = d.items.find((x) => x.id === m.item_id);
  const unitName = it ? tx(it.unit_mode === "package" ? it.pack_name : it.content_name) : "";
  const KIND_T = { in: "Eingang", out: "Ausgang", move: "Umlagern", adjust: "Korrektur" };
  const [qty, setQty] = useState(String(m.kind === "adjust" ? m.delta : m.qty));
  const [lot, setLot] = useState(m.lot || "");
  const [exp, setExp] = useState(m.expiry || "");
  const [from, setFrom] = useState(m.from_location_id);
  const [to, setTo] = useState(m.to_location_id);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const q = num(qty);
  async function save(e) {
    e.preventDefault();
    if (!reason.trim()) return setMsg({ kind: "err", text: tx("Bitte einen Grund eintragen.") });
    if (!Number.isFinite(q) || q === 0 || (m.kind !== "adjust" && q < 0)) return setMsg({ kind: "err", text: tx("Bitte eine gültige Menge eintragen.") });
    setBusy(true);
    const r = await sb.rpc("inv_move_fix", { p_move: m.id, p_qty: q, p_lot: lot, p_expiry: exp || null, p_from: from || null, p_to: to || null, p_reason: reason });
    setBusy(false);
    if (r.error) return setMsg({ kind: "err", text: errText(r.error) });
    onDone();
  }
  return (
    <Modal title={tx("Buchung korrigieren")} onClose={onClose}>
      <form onSubmit={save} className="space-y-3" data-move-fix>
        <p className="text-sm text-slate-600"><b>{tx(KIND_T[m.kind])}</b> · {it ? it.name : "?"}</p>
        <div className="grid gap-2 sm:grid-cols-2">
          <label className="block"><span className={lbl}>{m.kind === "adjust" ? tx("Änderung (+/−) in {0}", unitName) : tx("Menge in {0}", unitName)}</span>
            <input className={inp} inputMode="decimal" value={qty} onChange={(e) => setQty(e.target.value)} data-fix-qty /></label>
          {it && it.unit_mode === "both" && Number.isFinite(q) && <p className="self-end pb-2 text-xs text-slate-500">= {fmtQty(it, Math.abs(q))}</p>}
        </div>
        <div className="grid gap-2 sm:grid-cols-2">
          <label className="block"><span className={lbl}>Lot</span><input className={inp} value={lot} onChange={(e) => setLot(e.target.value)} /></label>
          <label className="block"><span className={lbl}>{tx("Verwendbar bis")}</span><input type="date" className={inp} value={exp} onChange={(e) => setExp(e.target.value)} /></label>
        </div>
        {["out", "move", "adjust"].includes(m.kind) && <label className="block"><span className={lbl}>{m.kind === "move" ? tx("Von") : tx("Lagerort")}</span><LocSelect tree={tree} value={from} onChange={setFrom} /></label>}
        {["in", "move"].includes(m.kind) && <label className="block"><span className={lbl}>{m.kind === "move" ? tx("Nach") : tx("Lagerort")}</span><LocSelect tree={tree} value={to} onChange={setTo} /></label>}
        <label className="block"><span className={lbl}>{tx("Grund (Pflicht)")}</span><input className={inp} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} placeholder={tx("z. B. Lieferschein falsch abgetippt")} data-fix-reason /></label>
        <p className="text-xs text-slate-500">{tx("Der Bestand wird automatisch angepasst. Die alte Buchung bleibt im Protokoll.")}</p>
        <Msg msg={msg} />
        <div className="flex justify-end gap-2">
          <button type="button" className={btnLight} onClick={onClose}>{tx("Abbrechen")}</button>
          <button type="submit" className={btnPrimary} disabled={busy} data-fix-save>{busy ? tx("Speichert …") : tx("Korrektur speichern")}</button>
        </div>
      </form>
    </Modal>
  );
}

function MoveVoidDialog({ ctx, m, onClose, onDone }) {
  const { sb, d } = ctx;
  const it = d.items.find((x) => x.id === m.item_id);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  async function go() {
    if (!reason.trim()) return setMsg({ kind: "err", text: tx("Bitte einen Grund eintragen.") });
    setBusy(true);
    const r = await sb.rpc("inv_move_void", { p_move: m.id, p_reason: reason });
    setBusy(false);
    if (r.error) return setMsg({ kind: "err", text: errText(r.error) });
    onDone();
  }
  return (
    <Modal title={tx("Buchung stornieren?")} onClose={onClose}>
      <div className="space-y-3 text-sm text-slate-700" data-move-void>
        <p><b>{it ? it.name : "?"}</b> · {m.kind === "adjust" ? `${m.delta > 0 ? "+" : "−"}${fmtQty(it, Math.abs(m.delta))}` : fmtQty(it, m.qty)}{m.lot ? ` · Lot ${m.lot}` : ""}</p>
        <p>{tx("Die Buchung bleibt durchgestrichen im Verlauf. Der Bestand wird so zurückgerechnet, als hätte es sie nie gegeben.")}</p>
        <label className="block"><span className={lbl}>{tx("Grund (Pflicht)")}</span><input className={inp} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} placeholder={tx("z. B. falscher Artikel gebucht")} data-void-reason /></label>
        <Msg msg={msg} />
        <div className="flex justify-end gap-2">
          <button type="button" className={btnLight} onClick={onClose}>{tx("Nein, behalten")}</button>
          <button type="button" className={`${btn} bg-rose-600 text-white hover:bg-rose-700`} disabled={busy} onClick={go} data-void-go>{busy ? tx("Storniert …") : tx("Ja, stornieren")}</button>
        </div>
      </div>
    </Modal>
  );
}

// ---------- Verlauf ----------
function MovesView({ ctx }) {
  const { sb, org, d, tree } = ctx;
  const [rows, setRows] = useState(null);
  const [itemId, setItemId] = useState("");
  const [unitF, setUnitF] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [sum, setSum] = useState(false);
  const [err, setErr] = useState(null);
  const [fix, setFix] = useState(null);
  const [voidM, setVoidM] = useState(null);
  const [rekM, setRekM] = useState(null);
  const [rekMsg, setRekMsg] = useState(null);
  const [rev, setRev] = useState(0);
  const afterChange = async () => { setFix(null); setVoidM(null); await ctx.load(); setRev((x) => x + 1); };
  const unitItems = useMemo(() => (unitF ? d.items.filter((it) => ctx.inUnit(it.id, unitF)).map((it) => it.id) : null), [unitF, d]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    let alive = true;
    if (unitItems && !unitItems.length) { setRows([]); return undefined; }
    let qy = sb.from("inv_moves").select("*").eq("org_id", org.orgId).order("at", { ascending: false }).limit(from || to ? 3000 : 300);
    if (itemId) qy = qy.eq("item_id", itemId);
    else if (unitItems) qy = qy.in("item_id", unitItems);
    if (from) qy = qy.gte("at", new Date(from + "T00:00:00").toISOString());
    if (to) qy = qy.lt("at", new Date(new Date(to + "T00:00:00").getTime() + 86400000).toISOString());
    qy.then((r) => { if (!alive) return; if (r.error) setErr(errText(r.error)); else { setErr(null); setRows(r.data || []); } });
    return () => { alive = false; };
  }, [sb, org.orgId, itemId, unitItems, from, to, rev]);
  const itemOf = (id) => d.items.find((x) => x.id === id);
  const KIND = { in: ["Eingang", "text-emerald-700"], out: ["Ausgang", "text-rose-700"], move: ["Umlagern", "text-sky-700"], adjust: ["Korrektur", "text-amber-700"] };
  const fmtAt = (s) => { const t = new Date(s); return `${dmy(t)} ${String(t.getHours()).padStart(2, "0")}:${String(t.getMinutes()).padStart(2, "0")}`; };
  const monthStart = () => { const t = new Date(); return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, "0")}-01`; };
  const unitName = unitF === "none" ? tx("ohne Untereinheit") : unitF ? (ctx.unitById(unitF) || {}).name : "";
  // Verbrauch im Zeitraum: Summe der Ausgänge (und Eingänge) je Artikel
  const totals = useMemo(() => {
    const m = new Map();
    for (const r of rows || []) { if (r.voided_at) continue; const t = m.get(r.item_id) || { out: 0, in: 0 }; if (r.kind === "out") t.out += Number(r.qty); if (r.kind === "in") t.in += Number(r.qty); m.set(r.item_id, t); }
    return [...m.entries()].map(([id, t]) => ({ it: itemOf(id), ...t })).filter((x) => x.it).sort((a, b) => a.it.name.localeCompare(b.it.name));
  }, [rows]); // eslint-disable-line react-hooks/exhaustive-deps
  function csv() {
    const q = (v) => `"${String(v == null ? "" : v).replace(/"/g, '""')}"`;
    let head, lines;
    if (sum) {
      head = [tx("Untereinheit"), tx("Artikel"), tx("Artikel-Code"), tx("Eingang"), tx("Ausgang (Verbrauch)"), tx("Einheit")];
      lines = totals.map((x) => [unitName, x.it.name, x.it.code, String(r2(x.in)).replace(".", ","), String(r2(x.out)).replace(".", ","), tx(x.it.content_name)].map(q).join(";"));
    } else {
      head = [tx("Zeit"), tx("Art"), tx("Artikel"), tx("Artikel-Code"), tx("Untereinheit"), tx("Menge"), tx("Einheit"), "Lot", tx("Verwendbar bis"), tx("Von"), tx("Nach"), tx("Lieferant"), tx("Lieferschein"), tx("Notiz"), tx("Status")];
      lines = (rows || []).map((m) => { const it = itemOf(m.item_id) || {}; return [fmtAt(m.at), tx(KIND[m.kind][0]), it.name, it.code, ctx.unitsOf(m.item_id).map((u) => u.name).join(", "), String(r2(m.kind === "adjust" ? m.delta : m.qty)).replace(".", ","), tx(it.content_name), m.lot, m.expiry ? dmyIso(m.expiry) : "", m.from_location_id ? tree.path(m.from_location_id) : "", m.to_location_id ? tree.path(m.to_location_id) : "", m.supplier, m.delivery_note, m.note, m.voided_at ? `${tx("Storniert")}: ${m.void_reason || ""}` : m.edited_at ? `${tx("Korrigiert")}: ${m.edit_reason || ""}` : ""].map(q).join(";"); });
    }
    const blob = new Blob(["\ufeff" + [head.map(q).join(";"), ...lines].join("\r\n")], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = `${tx(sum ? "Verbrauch" : "Verlauf")}${unitName ? "-" + unitName.replace(/[^\w\-äöüÄÖÜß]+/g, "_") : ""}${from ? "-" + from : ""}.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }
  return (
    <div className="space-y-3">
      {fix && <MoveFixDialog ctx={ctx} m={fix} onClose={() => setFix(null)} onDone={afterChange} />}
      {voidM && <MoveVoidDialog ctx={ctx} m={voidM} onClose={() => setVoidM(null)} onDone={afterChange} />}
      {rekM && <ComplaintDialog ctx={ctx} init={{ supplier_id: rekM.supplier_id || ((ctx.activeSups().find((x) => rekM.supplier && x.name.toLowerCase() === rekM.supplier.toLowerCase())) || {}).id || (ctx.prefSup(rekM.item_id) || {}).id || "", item_id: rekM.item_id, move: rekM }} onClose={() => setRekM(null)} onSaved={(ref, sent) => { setRekM(null); setRekMsg({ kind: "ok", text: sent ? tx("{0} gespeichert und per E-Mail gesendet.", ref) : tx("{0} gespeichert.", ref) }); }} />}
      <Msg msg={rekMsg} />
      <div className="flex flex-wrap items-center gap-2">
        <select className={`${inpBase} w-64`} value={itemId} onChange={(e) => setItemId(e.target.value)} aria-label={tx("Artikel")}>
          <option value="">{tx("Alle Artikel")}</option>
          {d.items.filter((x) => ctx.inUnit(x.id, unitF)).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
        </select>
        <UnitFilter ctx={ctx} value={unitF} onChange={(v) => { setUnitF(v); setItemId(""); }} />
      </div>
      <div className="flex flex-wrap items-center gap-2 text-sm text-slate-700" data-moves-range>
        <label className="flex items-center gap-1">{tx("Von")} <input type="date" className={`${inpBase} py-1`} value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label className="flex items-center gap-1">{tx("bis")} <input type="date" className={`${inpBase} py-1`} value={to} onChange={(e) => setTo(e.target.value)} /></label>
        <button type="button" className="text-xs text-teal-700 underline" onClick={() => { setFrom(monthStart()); setTo(today()); }}>{tx("Dieser Monat")}</button>
        {(from || to) && <button type="button" className="text-xs text-slate-500 underline" onClick={() => { setFrom(""); setTo(""); }}>{tx("Zeitraum löschen")}</button>}
        <label className="ml-auto flex items-center gap-1.5"><input type="checkbox" checked={sum} onChange={(e) => setSum(e.target.checked)} data-moves-sum />{tx("Verbrauch je Artikel")}</label>
        <button type="button" className={btnLight} disabled={!rows || !rows.length} onClick={csv}>{tx("Excel (CSV)")}</button>
      </div>
      {!from && !to && rows && rows.length >= 300 && <p className="text-xs text-slate-500">{tx("Es werden die letzten 300 Buchungen gezeigt. Für ältere bitte einen Zeitraum wählen.")}</p>}
      {err && <p className="text-sm text-rose-700">{err}</p>}
      {!rows ? <p className="text-sm text-slate-500">{tx("Lädt …")}</p> : sum ? (
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white" data-moves-totals>
          <div className="grid grid-cols-[1fr_auto_auto] gap-x-4 border-b border-slate-100 bg-slate-50 px-4 py-2 text-xs text-slate-500"><span>{tx("Artikel")}</span><span className="w-32 text-right">{tx("Eingang")}</span><span className="w-32 text-right">{tx("Ausgang (Verbrauch)")}</span></div>
          {totals.map((x) => (
            <div key={x.it.id} className="grid grid-cols-[1fr_auto_auto] items-center gap-x-4 border-b border-slate-100 px-4 py-2 text-sm last:border-0">
              <span className="min-w-0"><b>{x.it.name}</b><UnitChips ctx={ctx} itemId={x.it.id} /></span>
              <span className="w-32 text-right text-emerald-700">{x.in ? fmtQty(x.it, x.in) : "–"}</span>
              <b className="w-32 text-right text-rose-700">{x.out ? fmtQty(x.it, x.out) : "–"}</b>
            </div>
          ))}
          {!totals.length && <p className="px-4 py-3 text-sm text-slate-500">{tx("Noch keine Buchungen.")}</p>}
        </div>
      ) : (
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
          {rows.length > 0 && (
            <div className="flex gap-x-3 border-b border-slate-100 bg-slate-50 px-4 py-2 text-xs font-medium text-slate-500" data-moves-head>
              <span className="w-32 shrink-0">{tx("Zeitpunkt")}</span><span className="w-32 shrink-0">{tx("Bestandsänderung")}</span><span className="flex-1">{tx("Artikel / Lot / Ort")}</span>
            </div>)}
          {rows.map((m) => { const it = itemOf(m.item_id); return (
            <div key={m.id} className={`flex flex-wrap items-center gap-x-3 gap-y-0.5 border-b border-slate-100 px-4 py-2 text-sm last:border-0 ${m.voided_at ? "bg-slate-50 text-slate-400" : ""}`} data-move-row>
              <span className="w-32 shrink-0 text-xs text-slate-500">{fmtAt(m.at)}</span>
              {/* 12.12.2026 (Wunsch): statt „Eingang/Ausgang“ die Menge mit + (grün) oder − (rot); Umlagern ohne Zeichen */}
              <b className={`w-32 shrink-0 ${m.voided_at ? "text-slate-400" : m.kind === "move" ? "text-sky-700" : (m.kind === "in" || (m.kind === "adjust" && m.delta > 0)) ? "text-emerald-700" : "text-rose-700"}`} data-move-qty>
                {m.kind === "move" ? fmtQty(it, m.qty) : `${m.kind === "in" || (m.kind === "adjust" && m.delta > 0) ? "+" : "−"} ${fmtQty(it, m.kind === "adjust" ? Math.abs(m.delta) : m.qty)}`}
                {m.kind === "adjust" && <span className="block text-[11px] font-normal text-amber-700">{tx("Korrektur")}</span>}</b>
              <span className={`min-w-0 flex-1 ${m.voided_at ? "line-through decoration-slate-400" : ""}`}><b>{it ? it.name : "?"}</b><UnitChips ctx={ctx} itemId={m.item_id} />
                {m.lot ? ` · Lot ${m.lot}` : ""}{m.expiry ? ` · ${dmyIso(m.expiry)}` : ""}
                <span className="block text-xs text-slate-500">{m.from_location_id ? tree.path(m.from_location_id) : ""}{m.from_location_id && m.to_location_id ? " → " : ""}{m.to_location_id ? tree.path(m.to_location_id) : ""}{m.supplier ? ` · ${m.supplier}` : ""}{m.delivery_note ? ` · ${tx("LS")} ${m.delivery_note}` : ""}{m.note ? ` · ${m.note}` : ""}</span></span>
              {m.voided_at && <span className="w-full text-xs text-rose-700" data-move-voided>{tx("Storniert {0}", fmtAt(m.voided_at))}{m.void_reason ? ` – „${m.void_reason}“` : ""}</span>}
              {!m.voided_at && m.edited_at && <span className="w-full text-xs text-amber-700" data-move-edited>{tx("Korrigiert {0}", fmtAt(m.edited_at))}{m.edit_reason ? ` – „${m.edit_reason}“` : ""}</span>}
              {ctx.canManage && ctx.pur && !m.voided_at && m.kind === "in" && (ctx.d.suppliers || []).length > 0 && (
                <button type="button" className="ml-auto shrink-0 text-xs text-slate-600 underline" onClick={() => setRekM(m)} data-move-rek>{tx("Reklamation")}</button>)}
              {ctx.isLead && !m.voided_at && (
                <span className="ml-auto flex shrink-0 gap-1">
                  <button type="button" className={`${btnLight} px-2`} onClick={() => setFix(m)} aria-label={tx("Korrigieren")} title={tx("Korrigieren")} data-move-fix-open><PencilLine size={14} /></button>
                  <button type="button" className={`${btnLight} px-2 text-rose-700`} onClick={() => setVoidM(m)} aria-label={tx("Buchung stornieren")} title={tx("Buchung stornieren")} data-move-void-open><Trash2 size={14} /></button>
                </span>)}
            </div>); })}
          {!rows.length && <p className="px-4 py-3 text-sm text-slate-500">{tx("Noch keine Buchungen.")}</p>}
        </div>
      )}
    </div>
  );
}

// ---------- Einstellungen ----------
function SettingsView({ ctx }) {
  const { org, sb, d, tree, load } = ctx;
  const [main, setMain] = useState((d.settings && d.settings.main_location_id) || null);
  const [days, setDays] = useState((d.settings && d.settings.expiry_warn_days) || 30);
  const [late, setLate] = useState((d.settings && d.settings.order_overdue_days) || 7);
  const [msg, setMsg] = useState(null);
  async function save() {
    setMsg(null);
    const n = Math.round(num(days));
    if (!(n >= 1 && n <= 365)) return setMsg({ kind: "err", text: tx("Bitte 1 bis 365 Tage eintragen.") });
    const lt = Math.round(num(late));
    if (!(lt >= 1 && lt <= 90)) return setMsg({ kind: "err", text: tx("Bitte 1 bis 90 Tage eintragen.") });
    const r = await sb.from("inv_settings").upsert({ org_id: org.orgId, main_location_id: main || null, expiry_warn_days: n, order_overdue_days: lt, updated_at: new Date().toISOString() }, { onConflict: "org_id" });
    if (r.error) return setMsg({ kind: "err", text: errText(r.error) });
    await load(); setMsg({ kind: "ok", text: tx("Gespeichert ✓") });
  }
  return (
    <div className="space-y-4">
    <section className={`${card} max-w-xl space-y-3`}>
      <label className="block"><span className={lbl}>{tx("Hauptlager der Firma")}</span><LocSelect tree={tree} value={main} onChange={setMain} empty={tx("– keins –")} />
        <span className="mt-1 block text-xs text-slate-500">{tx("Wareneingang geht hierhin, wenn beim Artikel kein eigener Hauptlagerplatz steht (z. B. Kontrollen immer in den Labor-Kühlschrank).")}</span></label>
      {/* 12.12.2026: Verfall-Stufen fest – rot abgelaufen, gelb ≤ 1 Woche, lila ≤ 3 Wochen (Menüpunkt „Verfall“) */}
      <label className="block"><span className={lbl}>{tx("Bestellung überfällig nach (Tagen)")}</span><input type="number" min="1" max="90" className={`${inpBase} w-28`} value={late} onChange={(e) => setLate(e.target.value)} />
        <span className="mt-1 block text-xs text-slate-500">{tx("Ist ein Artikel so lange „bestellt“ und noch nicht eingegangen, erscheint „⏰ bitte nachfragen“.")}</span></label>
      <Msg msg={msg} />
      <button type="button" className={btnPrimary} onClick={save}>{tx("Speichern")}</button>
    </section>
    <UnitsCard ctx={ctx} />
    <ScannerAppCard org={org} />
    </div>
  );
}

// ---------- Untereinheiten der Firma (Skript 70, 28.11.2026): z. B. Biochemie, Hämatologie – frei festlegen ----------
const UNIT_COLOR_KEYS = ["teal", "sky", "violet", "rose", "amber", "emerald", "orange", "slate"];
function UnitsCard({ ctx }) {
  const { org, sb, d, load } = ctx;
  const all = [...(d.units || [])].sort((a, b) => a.sort - b.sort);
  const [name, setName] = useState("");
  const [edit, setEdit] = useState(null); // { id, name }
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const run = async (fn) => { setMsg(null); setBusy(true); const r = await fn(); setBusy(false); if (r && r.error) { setMsg({ kind: "err", text: /inv_units_name|duplicate|unique/i.test(r.error.message || "") ? tx("Diesen Namen gibt es schon.") : errText(r.error) }); return false; } await load(); return true; };
  async function add(e) {
    e.preventDefault(); const n = name.trim(); if (!n) return;
    const color = UNIT_COLOR_KEYS[all.length % UNIT_COLOR_KEYS.length];
    if (await run(() => sb.from("inv_units").insert({ org_id: org.orgId, name: n, color, active: true, sort: Math.max(0, ...all.map((u) => u.sort || 0)) + 10 }))) setName("");
  }
  const upd = (u, row) => run(() => sb.from("inv_units").update(row).eq("id", u.id));
  async function swap(i, j) {
    const a = all[i], b = all[j]; if (!a || !b) return;
    await run(async () => { const x = await sb.from("inv_units").update({ sort: (j + 1) * 10 }).eq("id", a.id); if (x.error) return x; return sb.from("inv_units").update({ sort: (i + 1) * 10 }).eq("id", b.id); });
  }
  async function del(u) {
    const n = (d.itemUnits || []).filter((x) => x.unit_id === u.id).length;
    if (!window.confirm(n ? tx("„{0}“ löschen? {1} Artikel verlieren diese Zuordnung (die Artikel bleiben).", u.name, n) : tx("„{0}“ löschen?", u.name))) return;
    await run(() => sb.from("inv_units").delete().eq("id", u.id));
  }
  return (
    <section className={`${card} max-w-xl space-y-3`} data-units-card>
      <div>
        <h3 className="text-base font-semibold text-slate-900">{tx("Untereinheiten der Organisation")}</h3>
        <p className="mt-1 text-sm text-slate-600">{tx("Selbst festlegen, z. B. Biochemie, Hämatologie, Station 3. Artikel (und auf Wunsch Orte) werden zugeordnet – danach können Sie danach filtern, Listen drucken und je Untereinheit bestellen.")}</p>
        <p className="mt-1 text-xs text-slate-500">{tx("Wareneingang geht an: 1. Hauptlagerplatz des Artikels, sonst 2. Hauptlager seiner Untereinheit, sonst 3. Hauptlager der Firma.")}</p>
      </div>
      {all.length > 0 && (
        <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200">
          {all.map((u, i) => (
            <li key={u.id} className={`flex flex-wrap items-center gap-2 px-3 py-2 text-sm ${u.active ? "" : "opacity-50"}`}>
              <select aria-label={tx("Farbe")} className="rounded border border-slate-300 bg-white px-1 py-0.5 text-xs" value={u.color} onChange={(e) => upd(u, { color: e.target.value })} disabled={busy}>
                {UNIT_COLOR_KEYS.map((c) => <option key={c} value={c}>{tx({ teal: "Türkis", sky: "Blau", violet: "Lila", rose: "Rot", amber: "Gelb", emerald: "Grün", orange: "Orange", slate: "Grau" }[c])}</option>)}
              </select>
              {edit && edit.id === u.id ? (
                <form className="flex flex-1 items-center gap-2" onSubmit={async (e) => { e.preventDefault(); if (edit.name.trim() && (await upd(u, { name: edit.name.trim() }))) setEdit(null); }}>
                  <input className={`${inp} flex-1`} autoFocus maxLength={60} value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} />
                  <button type="submit" className={btnPrimary} disabled={busy}>{tx("Speichern")}</button>
                  <button type="button" className="text-xs underline" onClick={() => setEdit(null)}>{tx("Abbrechen")}</button>
                </form>
              ) : (
                <>
                  <span className="min-w-0 flex-1"><UnitChip u={u} /><span className="ml-2 text-xs text-slate-500">{tx("{0} Artikel", (d.itemUnits || []).filter((x) => x.unit_id === u.id).length)}</span></span>
                  <span className="basis-full sm:order-last" data-unit-main>
                    <label className="flex items-center gap-2 text-xs text-slate-600"><span className="shrink-0">{tx("Hauptlager")}:</span>
                      <select className={`${inpBase} min-w-0 flex-1 py-1 text-xs`} value={u.main_location_id || ""} disabled={busy} onChange={(e) => upd(u, { main_location_id: e.target.value || null })}>
                        <option value="">{tx("– wie Firma: {0} –", d.settings && d.settings.main_location_id ? ctx.tree.path(d.settings.main_location_id) : tx("keins"))}</option>
                        {ctx.tree.order.filter((l) => l.active || l.id === u.main_location_id).map((l) => <option key={l.id} value={l.id}>{"  ".repeat(l.depth)}{l.name}{COLD.includes(l.kind) ? " ❄" : ""}</option>)}
                      </select></label>
                  </span>
                  <button type="button" className="px-1 text-slate-500 disabled:opacity-30" aria-label={tx("nach oben")} disabled={busy || i === 0} onClick={() => swap(i, i - 1)}>▲</button>
                  <button type="button" className="px-1 text-slate-500 disabled:opacity-30" aria-label={tx("nach unten")} disabled={busy || i === all.length - 1} onClick={() => swap(i, i + 1)}>▼</button>
                  <button type="button" className="text-xs text-teal-700 underline" onClick={() => setEdit({ id: u.id, name: u.name })}>{tx("Umbenennen")}</button>
                  <button type="button" className="text-xs text-slate-600 underline" onClick={() => upd(u, { active: !u.active })}>{u.active ? tx("Ausblenden") : tx("Einblenden")}</button>
                  <button type="button" className="text-xs text-rose-700 underline" onClick={() => del(u)}>{tx("Löschen")}</button>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      <form className="flex gap-2" onSubmit={add}>
        <input className={`${inp} flex-1`} maxLength={60} value={name} onChange={(e) => setName(e.target.value)} placeholder={tx("z. B. Biochemie")} data-unit-new />
        <button type="submit" className={btnPrimary} disabled={busy || !name.trim()}><Plus size={16} />{tx("Hinzufügen")}</button>
      </form>
      <Msg msg={msg} />
    </section>
  );
}

// ---------- Scanner-App (28.11.2026): eigene Handy-App für alle Mitarbeitenden, neben der Mitarbeiter-App ----------
const SCAN_STEPS = [
  "QR-Code mit der Handy-Kamera scannen (oder die Adresse im Browser öffnen).",
  "iPhone: „Teilen“ → „Zum Home-Bildschirm“. Android: Menü ⋮ → „App installieren“.",
  "Mit demselben Konto anmelden wie in der Mitarbeiter-App (E-Mail oder Handynummer).",
];
function ScannerAppCard({ org }) {
  const url = typeof window !== "undefined" ? `${window.location.origin}/lager/scan` : "/lager/scan";
  const [copied, setCopied] = useState(false);
  async function copy() { try { await navigator.clipboard.writeText(url); setCopied(true); setTimeout(() => setCopied(false), 1800); } catch (e) { window.prompt(tx("Adresse"), url); } }
  async function print() {
    const w = window.open("", "_blank");
    if (!w) { window.alert(tx("Das Druckfenster wurde blockiert. Bitte Pop-ups für diese Seite erlauben.")); return; }
    const lh = await loadLetterhead(org.supabase, org.orgId);
    const esc = (v) => String(v == null ? "" : v).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
    w.document.open();
    w.document.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(tx("Scanner-App"))}</title><style>
      @page{size:A4;margin:16mm}body{margin:0;font:12pt Arial,sans-serif;color:#0f172a;text-align:center}
      .logo{max-height:22mm;max-width:70mm;margin-bottom:6mm}.fm{color:#475569;font-size:11pt;margin-bottom:10mm}
      h1{font-size:28pt;margin:0 0 3mm}.sub{font-size:14pt;color:#334155;margin-bottom:10mm}
      .qr svg{width:95mm;height:95mm}.url{font:700 13pt monospace;margin:4mm 0 12mm;word-break:break-all}
      ol{text-align:left;max-width:150mm;margin:0 auto;font-size:13pt;line-height:1.5}li{margin-bottom:3mm}
      </style></head><body>${lh && lh.logo ? `<img class="logo" src="${lh.logo}" alt="">` : ""}${lh && lh.name ? `<div class="fm">${esc(lh.name)}</div>` : ""}
      <h1>${esc(tx("Scanner-App"))}</h1><div class="sub">${esc(tx("Entnahme und Wareneingang mit dem Handy scannen"))}</div>
      <div class="qr">${qrSvg(url, 360)}</div><div class="url">${esc(url)}</div>
      <ol>${SCAN_STEPS.map((t) => `<li>${esc(tx(t))}</li>`).join("")}</ol>
      <script>window.onload=function(){setTimeout(function(){window.print()},200)}</script></body></html>`);
    w.document.close(); addPrintBar(w);
  }
  return (
    <section className={`${card} max-w-xl`} data-scanner-app>
      <div className="flex flex-col gap-4 sm:flex-row">
        <div className="shrink-0 self-center rounded-xl border border-slate-200 bg-white p-2" aria-label={tx("QR-Code der Scanner-App")} dangerouslySetInnerHTML={{ __html: qrSvg(url, 132) }} />
        <div className="min-w-0 flex-1">
          <h3 className="flex items-center gap-2 text-base font-semibold text-slate-900"><img src="/icons/scan-192.png" alt="" width="24" height="24" className="rounded-md" />{tx("Scanner-App für Mitarbeitende")}</h3>
          <p className="mt-1 text-sm text-slate-600">{tx("Eigene App mit eigenem Symbol – jede Person der Firma kann sie neben der Mitarbeiter-App auf dem Handy haben. Ohne Lager-Zugang gibt es keine Scanner-App.")}</p>
          <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm text-slate-700">{SCAN_STEPS.map((t) => <li key={t}>{tx(t)}</li>)}</ol>
          <div className="mt-2 break-all font-mono text-xs text-slate-500">{url}</div>
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" className={btnPrimary} onClick={print}><Printer size={15} />{tx("Aushang drucken")}</button>
            <button type="button" className={btnLight} onClick={copy}>{copied ? tx("Kopiert ✓") : tx("Adresse kopieren")}</button>
          </div>
        </div>
      </div>
    </section>
  );
}

// ───────── Statistik (01.12.2026): drei Ebenen – ganzes Labor, Untereinheiten, einzelner Artikel ─────────
// Grundlage: Buchungen (inv_moves) im Zeitraum. Mengen verschiedener Artikel lassen sich nicht addieren (Packung, Stück, ml …),
// darum zählen Labor und Untereinheiten „Entnahmen“ (Anzahl Ausgangs-Buchungen); beim Artikel stehen echte Mengen.
// Artikel in mehreren Untereinheiten zählen in jeder davon mit.
const STAT_PERIODS = [["30", "30 Tage", 30], ["90", "3 Monate", 91], ["365", "12 Monate", 365]];
function statBuckets(days) {
  const now = new Date(); const out = [];
  if (days <= 31) { // Wochen
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 27); start.setDate(start.getDate() - ((start.getDay() + 6) % 7));
    for (let t = new Date(start); t <= now; t.setDate(t.getDate() + 7)) out.push({ from: new Date(t), to: new Date(t.getFullYear(), t.getMonth(), t.getDate() + 7), label: dmy(t).slice(0, 6).replace(/[./-]$/, "") });
  } else {
    const n = days > 100 ? 12 : 3;
    for (let i = n - 1; i >= 0; i--) { const f = new Date(now.getFullYear(), now.getMonth() - i, 1); out.push({ from: f, to: new Date(f.getFullYear(), f.getMonth() + 1, 1), label: f.toLocaleDateString(undefined, { month: "short" }) }); }
  }
  return out;
}
function StatBars({ buckets, values, fmt }) {
  // 01.12.2026: Säulen höchstens 56 px breit (bei 3 Monaten waren sie riesig), mittig
  const max = Math.max(1, ...values);
  return (
    <div data-stat-bars className="flex justify-center gap-2 border-b border-slate-300">
      {values.map((v, i) => <div key={i} className="flex h-32 min-w-0 max-w-[56px] flex-1 flex-col items-center justify-end" title={`${buckets[i].label}: ${fmt ? fmt(v) : v}`}>
        {v > 0 && <span className="mb-0.5 text-[10px] text-slate-600">{fmt ? fmt(v) : v}</span>}
        <div className="w-full rounded-t bg-[#2F5FA8]" style={{ height: `${Math.round((v / max) * 88)}px` }} />
        <span className="mt-1 w-full truncate text-center text-[10px] leading-4 text-slate-500">{buckets[i].label}</span></div>)}
    </div>
  );
}
const StatCard = ({ label, value, tone }) => (
  <div className={`rounded-lg px-3 py-2.5 ${tone === "red" ? "bg-rose-50 text-rose-800" : tone === "amber" ? "bg-amber-50 text-amber-900" : "bg-slate-100 text-slate-800"}`}>
    <div className="text-xs opacity-80">{label}</div><div className="text-xl font-semibold">{value}</div>
  </div>
);
function StatsView({ ctx, alerts }) {
  const { sb, org, d, tree } = ctx;
  const [level, setLevel] = useState("all");
  const [per, setPer] = useState("90");
  const [unitF, setUnitF] = useState("");
  const [itemId, setItemId] = useState("");
  const [rows, setRows] = useState(null);
  const [err, setErr] = useState(null);
  const days = STAT_PERIODS.find((p) => p[0] === per)[2];
  const buckets = useMemo(() => statBuckets(days), [days]);
  const since = buckets[0].from;
  useEffect(() => {
    let alive = true; setRows(null);
    (async () => {
      const all = [];
      for (let page = 0; page < 30; page++) { // je 1000 Zeilen, höchstens 30 000
        const r = await sb.from("inv_moves").select("item_id,kind,qty,delta,lot,expiry,note,at").eq("org_id", org.orgId).is("voided_at", null).gte("at", since.toISOString()).in("kind", ["in", "out", "adjust"]).order("at", { ascending: true }).range(page * 1000, page * 1000 + 999);
        if (!alive) return;
        if (r.error) { setErr(errText(r.error)); return; }
        all.push(...(r.data || [])); if (!r.data || r.data.length < 1000) break;
      }
      setErr(null); setRows(all);
    })();
    return () => { alive = false; };
  }, [sb, org.orgId, since]); // eslint-disable-line react-hooks/exhaustive-deps
  const itemOf = (id) => d.items.find((x) => x.id === id);
  const stockOf = (id) => d.stock.filter((s) => s.item_id === id).reduce((a, s) => a + Number(s.qty || 0), 0);
  const today = new Date().toISOString().slice(0, 10);
  const bIdx = (at) => { const t = new Date(at); return buckets.findIndex((b) => t >= b.from && t < b.to); };
  // Kennzahlen für eine Menge von Artikeln (ids = null → alle)
  const sumUp = (ids) => {
    const set = ids ? new Set(ids) : null; const inSet = (id) => !set || set.has(id);
    const pm = new Map(); const outB = buckets.map(() => 0); let outN = 0, inN = 0; const minus = [];
    for (const m of rows || []) {
      if (!inSet(m.item_id)) continue;
      const t = pm.get(m.item_id) || { out: 0, outN: 0, in: 0, minus: 0, outB: buckets.map(() => 0) };
      if (m.kind === "out") { t.out += Number(m.qty); t.outN++; outN++; const i = bIdx(m.at); if (i >= 0) { outB[i]++; t.outB[i] += Number(m.qty); } }
      else if (m.kind === "in") { t.in += Number(m.qty); inN++; }
      else if (m.kind === "adjust" && Number(m.delta) < 0) { t.minus += -Number(m.delta); minus.push(m); }
      pm.set(m.item_id, t);
    }
    const low = new Set(alerts.filter((a) => a.kind === "low" && inSet(a.item.id)).map((a) => a.item.id)).size;
    const expired = d.stock.filter((s) => inSet(s.item_id) && s.expiry && s.expiry < today && Number(s.qty) > 0);
    const top = [...pm.entries()].map(([id, t]) => ({ it: itemOf(id), ...t })).filter((x) => x.it && x.outN > 0).sort((a, b) => b.outN - a.outN);
    return { per: pm, outB, outN, inN, minus: minus.reverse(), low, expired, top };
  };
  const lasts = (it, used) => { if (!used) return null; const s = stockOf(it.id); return Math.floor(s / (used / days)); };
  const lastsTxt = (n) => (n == null ? "–" : n > 365 ? tx("> 1 Jahr") : tx("{0} Tage", n));
  const unitIds = (uid) => d.items.filter((it) => ctx.inUnit(it.id, uid)).map((it) => it.id);
  const scope = level === "all" && unitF ? unitIds(unitF) : null;
  const S = rows && level === "all" ? sumUp(scope) : null;
  const unitRows = rows && level === "units" ? [...ctx.units.map((u) => ({ id: u.id, name: u.name })), ...(d.items.some((it) => ctx.inUnit(it.id, "none")) ? [{ id: "none", name: tx("ohne Untereinheit") }] : [])].map((u) => ({ ...u, ids: unitIds(u.id) })).map((u) => ({ ...u, s: sumUp(u.ids) })) : null;
  const it = itemId ? itemOf(itemId) : null;
  const I = rows && level === "item" && it ? sumUp([it.id]) : null;
  const IT = I ? I.per.get(it.id) || { out: 0, outN: 0, in: 0, minus: 0, outB: buckets.map(() => 0) } : null;
  const unitName = unitF === "none" ? tx("ohne Untereinheit") : unitF ? (ctx.unitById(unitF) || {}).name : "";
  const perLabel = tx(STAT_PERIODS.find((p) => p[0] === per)[1]);

  function csv() {
    const q = (v) => `"${String(v == null ? "" : v).replace(/"/g, '""')}"`; const n = (v) => String(r2(v)).replace(".", ",");
    let head, lines;
    if (level === "units") { head = [tx("Untereinheit"), tx("Artikel"), tx("Entnahmen"), tx("Eingänge"), tx("Minus-Korrekturen"), tx("Unter Mindestmenge"), tx("Abgelaufen im Lager")]; lines = unitRows.map((u) => [u.name, u.ids.length, u.s.outN, u.s.inN, u.s.minus.length, u.s.low, u.s.expired.length]); }
    else if (level === "item" && it) { head = [tx("Zeitraum"), tx("Verbraucht"), tx("Einheit")]; lines = buckets.map((b, i) => [b.label, n(IT.outB[i]), tx(it.content_name)]); }
    else if (S) { head = [tx("Artikel"), tx("Artikel-Code"), tx("Entnahmen"), tx("Verbraucht"), tx("Eingang"), tx("Einheit"), tx("Reicht noch (Tage)")]; lines = S.top.map((x) => [x.it.name, x.it.code, x.outN, n(x.out), n(x.in), tx(x.it.content_name), lasts(x.it, x.out) ?? ""]); }
    else return;
    const blob = new Blob(["﻿" + [head.map(q).join(";"), ...lines.map((l) => l.map(q).join(";"))].join("\r\n")], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = `${tx("Statistik")}-${level === "item" && it ? it.name.replace(/[^\w\-äöüÄÖÜß]+/g, "_").slice(0, 30) : unitName ? unitName.replace(/[^\w\-äöüÄÖÜß]+/g, "_") : level}-${per}.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  // Druck mit Briefkopf (Logo, Firmenname, Fußzeile) – wie Bestandsliste
  async function printStats() {
    if (!rows) return;
    const w = window.open("", "_blank"); if (!w) return;
    const lh = await loadLetterhead(org.supabase, org.orgId);
    const esc = (v) => String(v == null ? "" : v).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
    const t = new Date(); const stamp = `${dmy(t)} ${String(t.getHours()).padStart(2, "0")}:${String(t.getMinutes()).padStart(2, "0")}`;
    const bars = (vals, fmt) => { const max = Math.max(1, ...vals); return `<div class="bars">${vals.map((v, i) => `<div class="bc"><span>${v > 0 ? esc(fmt ? fmt(v) : v) : ""}</span><div class="b" style="height:${Math.round((v / max) * 34)}mm"></div><em>${esc(buckets[i].label)}</em></div>`).join("")}</div>`; };
    const cards = (list) => `<div class="cards">${list.map(([l, v, cls]) => `<div class="cd ${cls || ""}"><small>${esc(l)}</small><b>${esc(v)}</b></div>`).join("")}</div>`;
    const per2 = days <= 31 ? tx("Woche") : tx("Monat");
    let title, sub, body = "";
    if (level === "units") {
      title = tx("Statistik") + " – " + tx("Untereinheiten"); sub = perLabel;
      body = `<table><tr class="h"><td>${esc(tx("Untereinheit"))}</td><td>${esc(tx("Artikel"))}</td><td class="r">${esc(tx("Entnahmen"))}</td><td class="r">${esc(tx("Eingänge"))}</td><td class="r">${esc(tx("Unter Mindestmenge"))}</td><td class="r">${esc(tx("Abgelaufen"))}</td></tr>${unitRows.map((u) => `<tr><td><b>${esc(u.name)}</b></td><td>${u.ids.length}</td><td class="r">${u.s.outN}</td><td class="r">${u.s.inN}</td><td class="r">${u.s.low}</td><td class="r">${u.s.expired.length}</td></tr>`).join("")}</table><p class="nt">${esc(tx("Artikel in mehreren Untereinheiten zählen in jeder mit."))}</p>`;
    } else if (level === "item" && it) {
      const l = lasts(it, IT.out);
      title = tx("Statistik") + " – " + it.name; sub = `${perLabel}${it.code ? " · " + it.code : ""}`;
      body = cards([[tx("Verbrauch ({0})", perLabel), fmtQty(it, IT.out)], [tx("Im Schnitt pro Woche"), fmtQty(it, Math.round((IT.out / days) * 70) / 10)], [tx("Bestand jetzt"), fmtQty(it, stockOf(it.id))], [tx("Reicht noch"), lastsTxt(l), l != null && l < 7 ? "red" : ""]])
        + `<h2>${esc(tx("Verbrauch je {0}", per2))} (${esc(tx(it.content_name))})</h2>${bars(IT.outB.map(r2))}`
        + `<p>${esc(tx("Eingang"))}: <b>${esc(fmtQty(it, IT.in))}</b> · ${esc(tx("Entnahmen"))}: <b>${IT.outN}</b>${IT.minus ? ` · ${esc(tx("Minus-Korrekturen"))}: <b>${esc(fmtQty(it, IT.minus))}</b>` : ""}</p>`;
      const lots = d.stock.filter((x) => x.item_id === it.id && Number(x.qty) > 0);
      if (lots.length) body += `<h2>${esc(tx("Lots im Lager"))}</h2><table>${lots.map((x) => `<tr><td>Lot ${esc(x.lot || "–")}</td><td>${esc(x.expiry ? dmyIso(x.expiry) : "")}</td><td>${esc(tree.path(x.location_id))}</td><td class="r">${esc(fmtQty(it, x.qty))}</td></tr>`).join("")}</table>`;
    } else if (S) {
      title = tx("Statistik") + " – " + (unitName || tx("Gesamtes Labor")); sub = perLabel;
      body = cards([[tx("Entnahmen"), S.outN], [tx("Eingänge"), S.inN], [tx("Abgelaufen im Lager"), S.expired.length, S.expired.length ? "red" : ""], [tx("Unter Mindestmenge"), tx("{0} Artikel", S.low), S.low ? "amb" : ""]])
        + `<h2>${esc(tx("Entnahmen je {0}", per2))}</h2>${bars(S.outB)}`
        + `<h2>${esc(tx("Am meisten verbraucht"))}</h2>${S.top.length ? `<table><tr class="h"><td>${esc(tx("Artikel"))}</td><td class="r">${esc(tx("Entnahmen"))}</td><td class="r">${esc(tx("Verbraucht"))}</td><td class="r">${esc(tx("Reicht noch"))}</td></tr>${S.top.slice(0, 25).map((x) => `<tr><td>${esc(x.it.name)}</td><td class="r">${x.outN}</td><td class="r">${esc(fmtQty(x.it, x.out))}</td><td class="r">${esc(lastsTxt(lasts(x.it, x.out)))}</td></tr>`).join("")}</table>` : `<p>${esc(tx("Keine Entnahmen in diesem Zeitraum."))}</p>`}`;
      if (S.expired.length || S.minus.length) body += `<h2>${esc(tx("Verlust"))}</h2><table>${S.expired.map((x) => { const y = itemOf(x.item_id); return y ? `<tr><td>${esc(y.name)}</td><td>Lot ${esc(x.lot || "–")}</td><td>${esc(tx("abgelaufen {0}", dmyIso(x.expiry)))}</td><td class="r">${esc(fmtQty(y, x.qty))}</td></tr>` : ""; }).join("")}${S.minus.slice(0, 40).map((m) => { const y = itemOf(m.item_id); return y ? `<tr><td>${esc(y.name)}</td><td>${esc(dmy(new Date(m.at)))}</td><td>${esc(m.note || "")}</td><td class="r">−${esc(fmtQty(y, -Number(m.delta)))}</td></tr>` : ""; }).join("")}</table>`;
    } else { w.close(); return; }
    const foot = footerParts(lh, org.orgName).map(esc).join(" · ");
    w.document.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>
      @page{size:A4;margin:14mm 14mm 12mm}body{font:10pt Arial,sans-serif;color:#0f172a;margin:0}
      .hd{display:flex;justify-content:space-between;align-items:center;gap:12px;border-bottom:2px solid #243B6B;padding-bottom:6px;margin-bottom:10px}.hd img{max-height:16mm;max-width:50mm}
      h1{font-size:15pt;margin:0;color:#243B6B}.sub{color:#475569;margin-top:2px}.fm{font-weight:700;font-size:11pt}
      h2{font-size:11pt;margin:14px 0 6px;color:#243B6B}
      .cards{display:flex;gap:6px;margin:6px 0}.cd{flex:1;background:#f1f5f9;border-radius:6px;padding:6px 8px}.cd small{display:block;color:#475569;font-size:8pt}.cd b{font-size:12pt}.cd.red{background:#fff1f2;color:#9f1239}.cd.amb{background:#fffbeb;color:#92400e}
      .bars{display:flex;justify-content:center;align-items:flex-end;gap:3mm;height:36mm;border-bottom:1px solid #94a3b8}.bc{flex:1;max-width:14mm;display:flex;flex-direction:column;align-items:center;justify-content:flex-end;height:100%;position:relative}.bc span{font-size:7.5pt;color:#475569}.bc .b{width:100%;background:#2F5FA8;border-radius:2px 2px 0 0;-webkit-print-color-adjust:exact;print-color-adjust:exact}.bc em{position:absolute;bottom:-12px;font-style:normal;font-size:7.5pt;color:#64748b}
      .bars{margin-bottom:18px}table{width:100%;border-collapse:collapse}td{padding:4px 6px;border-bottom:1px solid #e2e8f0}tr.h td{background:#f1f5f9;font-weight:700;border-bottom:1.5px solid #94a3b8}.r{text-align:right;white-space:nowrap}.nt{color:#64748b;font-size:8.5pt}
      .ft{margin-top:10mm;text-align:center;font-size:8pt;color:#64748b;border-top:1px solid #cbd5e1;padding-top:3px}
      *{-webkit-print-color-adjust:exact;print-color-adjust:exact}
    </style></head><body><div class="hd"><div><h1>${esc(title)}</h1><div class="sub">${esc(sub)} · ${esc(tx("Stand"))}: ${esc(stamp)}</div></div>${lh && lh.logo ? `<img src="${lh.logo}" alt="">` : `<div class="fm">${esc((lh && lh.name) || org.orgName)}</div>`}</div>${body}<div class="ft">${foot}</div><script>window.onload=function(){setTimeout(function(){window.print()},250)}</script></body></html>`);
    w.document.close(); addPrintBar(w);
  }

  const seg = (k, l) => <button key={k} type="button" aria-pressed={level === k} onClick={() => setLevel(k)} className={`rounded-full border px-4 py-1.5 text-sm font-semibold ${level === k ? "border-[#243B6B] bg-[#243B6B] text-white" : "border-slate-300 bg-white text-slate-700"}`}>{tx(l)}</button>;
  return (
    <div className="space-y-4" data-stats>
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label={tx("Ebene")}>{seg("all", "Gesamtes Labor")}{seg("units", "Untereinheiten")}{seg("item", "Artikel")}</div>
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-1.5 text-sm text-slate-700"><span>{tx("Zeitraum")}:</span>
          <select className={`${inpBase} py-1`} value={per} onChange={(e) => setPer(e.target.value)} data-stat-period>{STAT_PERIODS.map(([k, l]) => <option key={k} value={k}>{tx(l)}</option>)}</select></label>
        {level === "all" && <UnitFilter ctx={ctx} value={unitF} onChange={setUnitF} />}
        {level === "item" && <select className={`${inpBase} min-w-[220px] py-1`} value={itemId} onChange={(e) => setItemId(e.target.value)} aria-label={tx("Artikel")} data-stat-item>
          <option value="">{tx("– Artikel wählen –")}</option>{d.items.filter((x) => x.active).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>}
        <span className="ml-auto flex gap-2" data-stat-tools>
        <button type="button" className={btnLight} onClick={csv} disabled={!rows || (level === "item" && !it)}>{tx("Excel (CSV)")}</button>
        <button type="button" className={btnLight} onClick={printStats} disabled={!rows || (level === "item" && !it)} data-stat-print><Printer size={15} />{tx("Drucken / PDF")}</button></span>
      </div>
      {err && <div role="alert" className="rounded-xl bg-rose-50 px-4 py-3 text-sm text-rose-800">{err}</div>}
      {!rows && !err && <p className="text-sm text-slate-500">{tx("Lädt …")}</p>}

      {S && (
        <>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <StatCard label={tx("Entnahmen")} value={S.outN} />
            <StatCard label={tx("Eingänge")} value={S.inN} />
            <StatCard label={tx("Abgelaufen im Lager")} value={S.expired.length} tone={S.expired.length ? "red" : ""} />
            <StatCard label={tx("Unter Mindestmenge")} value={tx("{0} Artikel", S.low)} tone={S.low ? "amber" : ""} />
          </div>
          <div className={card}><div className="mb-2 text-sm font-semibold text-slate-800">{tx("Entnahmen je {0}", days <= 31 ? tx("Woche") : tx("Monat"))}{unitName ? ` · ${unitName}` : ""}</div><StatBars buckets={buckets} values={S.outB} /></div>
          <div className={card}>
            <div className="mb-2 text-sm font-semibold text-slate-800">{tx("Am meisten verbraucht")} <span className="font-normal text-slate-500">· {perLabel}</span></div>
            {!S.top.length ? <p className="text-sm text-slate-500">{tx("Keine Entnahmen in diesem Zeitraum.")}</p> : (
              <table className="w-full text-sm"><thead><tr className="text-left text-xs text-slate-500"><th className="py-1 font-medium">{tx("Artikel")}</th><th className="py-1 text-right font-medium">{tx("Verbraucht")}</th><th className="py-1 text-right font-medium">{tx("Reicht noch")}</th></tr></thead>
                <tbody>{S.top.slice(0, 15).map((x) => { const l = lasts(x.it, x.out); return (
                  <tr key={x.it.id} className="border-t border-slate-100"><td className="py-1.5"><button type="button" className="text-left hover:underline" onClick={() => { setItemId(x.it.id); setLevel("item"); }}>{x.it.name}</button></td>
                    <td className="py-1.5 text-right">{fmtQty(x.it, x.out)}</td><td className={`py-1.5 text-right ${l != null && l < 7 ? "font-semibold text-rose-700" : l != null && l < 21 ? "text-amber-800" : ""}`}>{lastsTxt(l)}</td></tr>); })}</tbody></table>)}
          </div>
          {(S.minus.length > 0 || S.expired.length > 0) && <div className={card}>
            <div className="mb-2 text-sm font-semibold text-slate-800">{tx("Verlust")}</div>
            {S.expired.map((s) => { const x = itemOf(s.item_id); return x && <div key={s.id} className="border-t border-slate-100 py-1.5 text-sm text-rose-800">{x.name} · {fmtQty(x, s.qty)} · Lot {s.lot || "–"} · {tx("abgelaufen {0}", dmyIso(s.expiry))} · {tree.path(s.location_id)}</div>; })}
            {S.minus.slice(0, 30).map((m, i) => { const x = itemOf(m.item_id); return x && <div key={i} className="border-t border-slate-100 py-1.5 text-sm text-slate-700">{dmy(new Date(m.at))} · {x.name} · −{fmtQty(x, -Number(m.delta))}{m.note ? ` · ${m.note}` : ""}</div>; })}
          </div>}
        </>
      )}

      {unitRows && (
        !ctx.units.length ? <p className="text-sm text-slate-500">{tx("Es gibt noch keine Untereinheiten (Einstellungen).")}</p> : (
        <div className={card}>
          <div className="overflow-x-auto"><table className="w-full text-sm" data-stat-units>
            <thead><tr className="text-left text-xs text-slate-500"><th className="py-1 font-medium">{tx("Untereinheit")}</th><th className="py-1 font-medium">{tx("Entnahmen")}</th><th className="py-1 text-right font-medium">{tx("Eingänge")}</th><th className="py-1 text-right font-medium">{tx("Unter Mindestmenge")}</th><th className="py-1 text-right font-medium">{tx("Abgelaufen")}</th></tr></thead>
            <tbody>{(() => { const max = Math.max(1, ...unitRows.map((u) => u.s.outN)); return unitRows.map((u) => (
              <tr key={u.id} className="border-t border-slate-100">
                <td className="py-2 pr-3"><button type="button" className="text-left font-medium text-slate-800 hover:underline" onClick={() => { setUnitF(u.id); setLevel("all"); }}>{u.name}</button><div className="text-xs text-slate-500">{tx("{0} Artikel", u.ids.length)}</div></td>
                <td className="min-w-[140px] py-2 pr-3"><div className="flex items-center gap-2"><div className="h-3 rounded bg-[#2F5FA8]" style={{ width: `${Math.max(2, Math.round((u.s.outN / max) * 100))}px` }} /><span>{u.s.outN}</span></div></td>
                <td className="py-2 text-right">{u.s.inN}</td>
                <td className={`py-2 text-right ${u.s.low ? "font-semibold text-amber-800" : ""}`}>{u.s.low}</td>
                <td className={`py-2 text-right ${u.s.expired.length ? "font-semibold text-rose-700" : ""}`}>{u.s.expired.length}</td>
              </tr>)); })()}</tbody></table></div>
          <p className="mt-2 text-xs text-slate-500">{tx("Artikel in mehreren Untereinheiten zählen in jeder mit. Auf den Namen tippen = Details der Untereinheit.")}</p>
        </div>)
      )}

      {rows && level === "item" && !it && <p className="text-sm text-slate-500">{tx("Bitte einen Artikel wählen.")}</p>}
      {I && (
        <>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <StatCard label={tx("Verbrauch ({0})", perLabel)} value={fmtQty(it, IT.out)} />
            <StatCard label={tx("Im Schnitt pro Woche")} value={fmtQty(it, Math.round((IT.out / days) * 70) / 10)} />
            <StatCard label={tx("Bestand jetzt")} value={fmtQty(it, stockOf(it.id))} />
            {(() => { const l = lasts(it, IT.out); return <StatCard label={tx("Reicht noch")} value={lastsTxt(l)} tone={l != null && l < 7 ? "red" : l != null && l < 21 ? "amber" : ""} />; })()}
          </div>
          <div className={card}><div className="mb-2 text-sm font-semibold text-slate-800">{tx("Verbrauch je {0}", days <= 31 ? tx("Woche") : tx("Monat"))} ({tx(it.content_name)})</div><StatBars buckets={buckets} values={IT.outB.map(r2)} /></div>
          <div className={card}>
            <div className="mb-1 text-sm text-slate-700">{tx("Eingang")}: <b>{fmtQty(it, IT.in)}</b> · {tx("Entnahmen")}: <b>{IT.outN}</b>{IT.minus ? <> · {tx("Minus-Korrekturen")}: <b className="text-rose-700">{fmtQty(it, IT.minus)}</b></> : null}</div>
            {(() => { const lots = d.stock.filter((s) => s.item_id === it.id && Number(s.qty) > 0).sort((a, b) => String(a.expiry || "9").localeCompare(String(b.expiry || "9"))); return lots.length > 0 && (
              <div className="mt-2"><div className="mb-1 text-xs font-medium text-slate-500">{tx("Lots im Lager")}</div>
                {lots.map((s) => <div key={s.id} className={`border-t border-slate-100 py-1 text-sm ${s.expiry && s.expiry < today ? "text-rose-700" : "text-slate-700"}`}>Lot {s.lot || "–"}{s.expiry ? ` · ${dmyIso(s.expiry)}` : ""} · {fmtQty(it, s.qty)} · {tree.path(s.location_id)}</div>)}</div>); })()}
          </div>
        </>
      )}
    </div>
  );
}
