"use client";
// Arbeitstage einer Person (20.12.2026, SQL 97): bestimmt das Soll im Modus „Vertrag“
// (Wochenstunden ÷ Zahl der Arbeitstage an genau diesen Tagen). Leer/Mo–Fr = Standard (wird als null gespeichert).
import { tx } from "../lib/i18n";
import { workDaysOf } from "../lib/timesheet";

const ORDER = [1, 2, 3, 4, 5, 6, 0];
const SHORT = { 1: "Mo", 2: "Di", 3: "Mi", 4: "Do", 5: "Fr", 6: "Sa", 0: "So" };

export default function WorkDaysPicker({ value, weeklyHours, onChange, name }) {
  const days = workDaysOf(value);
  const toggle = (d) => {
    const next = days.includes(d) ? days.filter((x) => x !== d) : [...days, d];
    if (!next.length) return; // mindestens ein Tag
    const sorted = workDaysOf(next);
    onChange(sorted.join(",") === "1,2,3,4,5" ? null : sorted);
  };
  const perDay = (Number(weeklyHours) || 0) / days.length;
  const hh = Math.floor(perDay + 1e-9), mm = Math.round((perDay - hh) * 60);
  return (
    <div className="flex flex-wrap items-center gap-1" data-workdays={name}>
      <span className="text-slate-500" title={tx("Für das Soll im Modus „Vertrag“: Wochenstunden ÷ Arbeitstage. Ein Feiertag an einem freien Tag zählt nicht.")}>{tx("Arbeitstage:")}</span>
      {ORDER.map((d) => {
        const on = days.includes(d);
        return (
          <button key={d} type="button" aria-pressed={on} onClick={() => toggle(d)}
            className={`min-w-[26px] rounded border px-1 py-0.5 text-[10px] ${on ? "border-slate-600 bg-slate-700 text-white" : "border-slate-200 text-slate-400 hover:bg-slate-100"}`}>
            {tx(SHORT[d])}
          </button>
        );
      })}
      {perDay > 0 && <span className="font-mono text-slate-500" title={tx("Soll pro Arbeitstag")}>{`${hh}:${String(mm === 60 ? 0 : mm).padStart(2, "0")}`}</span>}
    </div>
  );
}
