"use client";

// 09.12.2026 (Wunsch): Datum und Monat in der Buchhaltung – eintippen, mit ‹ › blättern oder mit dem Mausrad drehen.
// Firefox kennt <input type="month"> nicht (dort nur ein Textfeld) – darum ein eigenes Feld für Monate.
import React, { useEffect, useRef } from "react";
import { monthName, tx } from "../lib/i18n";

const pad = (n) => String(n).padStart(2, "0");
const addMonths = (ym, d) => { const [y, m] = ym.split("-").map(Number); const t = new Date(Date.UTC(y, m - 1 + d, 1)); return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}`; };
const addDaysIso = (iso, d) => { const t = new Date(`${iso}T12:00:00Z`); t.setUTCDate(t.getUTCDate() + d); return t.toISOString().slice(0, 10); };
const thisMonth = () => { const n = new Date(); return `${n.getFullYear()}-${pad(n.getMonth() + 1)}`; };
const today = () => { const n = new Date(); return `${n.getFullYear()}-${pad(n.getMonth() + 1)}-${pad(n.getDate())}`; };

// Mausrad über dem Feld: hoch = später, runter = früher (die Seite scrollt dabei nicht)
function useWheel(ref, step) {
  const cb = useRef(step); cb.current = step;
  useEffect(() => {
    const el = ref.current; if (!el) return undefined;
    const h = (e) => { if (!e.deltaY) return; e.preventDefault(); cb.current(e.deltaY < 0 ? 1 : -1); };
    el.addEventListener("wheel", h, { passive: false });
    return () => el.removeEventListener("wheel", h);
  }, [ref]);
}

const arrow = "flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-40";

export function MonthField({ value, onChange, className = "", label, ...rest }) {
  const box = useRef(null);
  const v = /^\d{4}-\d{2}$/.test(value || "") ? value : "";
  const step = (d) => onChange(addMonths(v || thisMonth(), d));
  useWheel(box, step);
  const [y, m] = (v || thisMonth()).split("-").map(Number);
  return (
    <div ref={box} className={`inline-flex items-center gap-1 ${className}`} data-month-field title={tx("Mit ‹ › oder dem Mausrad blättern")} {...rest}>
      <button type="button" className={arrow} onClick={() => step(-1)} aria-label={tx("Vorheriger Monat")}>‹</button>
      <select aria-label={label || tx("Monat")} className="rounded-lg border border-slate-400 bg-white px-2 py-1.5 text-sm" value={v ? m : ""} onChange={(e) => onChange(e.target.value ? `${y}-${pad(e.target.value)}` : "")}>
        {!v && <option value="">{tx("– Monat –")}</option>}
        {Array.from({ length: 12 }, (_, i) => <option key={i} value={i + 1}>{monthName(i)}</option>)}
      </select>
      <input type="number" inputMode="numeric" min="2000" max="2100" aria-label={tx("Jahr")} className="w-[4.6rem] rounded-lg border border-slate-400 bg-white px-2 py-1.5 text-sm" value={y}
        onChange={(e) => { const n = Number(e.target.value); if (n >= 2000 && n <= 2100) onChange(`${n}-${pad(m)}`); }} />
      <button type="button" className={arrow} onClick={() => step(1)} aria-label={tx("Nächster Monat")}>›</button>
    </div>
  );
}

export function DateField({ value, onChange, className = "", inputClass = "", ...rest }) {
  const box = useRef(null);
  const step = (d) => onChange(addDaysIso(value || today(), d));
  useWheel(box, step);
  return (
    <div ref={box} className={`flex items-center gap-1 ${className}`} data-date-field title={tx("Eintippen, mit ‹ › oder dem Mausrad ändern")}>
      <button type="button" className={arrow} onClick={() => step(-1)} aria-label={tx("Einen Tag früher")}>‹</button>
      <input type="date" className={`min-w-0 flex-1 rounded-lg border border-slate-400 bg-white px-2.5 py-1.5 text-sm ${inputClass}`} value={value || ""} onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => { if (e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) { e.preventDefault(); step(e.key === "ArrowUp" ? 1 : -1); } }} {...rest} />
      <button type="button" className={arrow} onClick={() => step(1)} aria-label={tx("Einen Tag später")}>›</button>
    </div>
  );
}
