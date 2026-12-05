"use client";
// Wochenansicht des Dienstplans (29.11.2026, Wunsch: „wie Planerio – Namen auf einen Blick, nicht jedes Feld aufklappen“).
// Zeilen = Schichten (Farbe + Uhrzeit), Spalten = Tage der Woche, in jeder Zelle Karten mit vollem Namen.
// Leere Plätze: orange „Unbesetzt“. Antippen einer Karte öffnet die normale Auswahl (unsichtbares <select> über der Karte),
// darum funktioniert Ändern genauso wie in „Nach Tag“ – auch auf dem Handy (native Auswahl).
// Gemeinsam für Dienstplan Allgemein (GenericShiftScheduler) und Labor (LabShiftScheduler).
import React, { useEffect, useMemo, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { tx, wdLong } from "../lib/i18n";

const pad = (n) => String(n).padStart(2, "0");
// ISO-Kalenderwoche
function isoWeek(y, m, d) {
  const t = new Date(Date.UTC(y, m, d));
  const day = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - day);
  const y0 = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
  return Math.ceil(((t - y0) / 86400000 + 1) / 7);
}

// rows: [{ key, label, time, solid (hex ohne #), slots: [slotIndex, …] }]
// cell(dayIndex, key, slotIndex) → { skip, val, options, onChange, ring, notes: [node], empty }
// nameOf(id) → Name; absent(dayNum) → [Text]; flags(d) → [kurzer Hinweis]; mark(d) → true = hervorheben (z. B. Krankmeldung)
export default function WeekBoard({ days, year, monthIdx, rows, cell, nameOf, absent, available, flags, mark }) {
  // Wochen (Mo–So) innerhalb des Monats
  const weeks = useMemo(() => {
    const out = [];
    let cur = null;
    days.forEach((d, di) => {
      if (!cur || d.weekday === 1) { cur = { kw: isoWeek(year, monthIdx, d.day), list: [] }; out.push(cur); }
      cur.list.push({ d, di });
    });
    return out;
  }, [days, year, monthIdx]);
  const now = new Date();
  const todayNum = now.getFullYear() === year && now.getMonth() === monthIdx ? now.getDate() : null;
  const startWeek = () => { const i = todayNum ? weeks.findIndex((w) => w.list.some((x) => x.d.day === todayNum)) : 0; return i < 0 ? 0 : i; };
  const [wi, setWi] = useState(startWeek);
  const [openDay, setOpenDay] = useState(null); // 05.12.2026 (Wunsch): „Verfügbar“ pro Tag zugeklappt – nur der gewählte Tag geht auf
  useEffect(() => { setWi(startWeek()); }, [year, monthIdx]); // eslint-disable-line react-hooks/exhaustive-deps
  const w = weeks[Math.min(wi, weeks.length - 1)];
  if (!w) return null;
  const first = w.list[0].d, last = w.list[w.list.length - 1].d;
  const m = pad(monthIdx + 1);

  return (
    <div className="px-2 pb-3 pt-2 sm:px-4" data-weekboard>
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => setWi(Math.max(0, wi - 1))} disabled={wi === 0} aria-label={tx("Vorige Woche")} className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-600 hover:bg-slate-50 disabled:opacity-30"><ChevronLeft size={16} /></button>
        <span className="min-w-[11rem] text-center text-sm font-semibold text-slate-700">{tx("KW {0}", w.kw)} · {pad(first.day)}.{m}.–{pad(last.day)}.{m}.{year}</span>
        <button type="button" onClick={() => setWi(Math.min(weeks.length - 1, wi + 1))} disabled={wi >= weeks.length - 1} aria-label={tx("Nächste Woche")} className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-600 hover:bg-slate-50 disabled:opacity-30"><ChevronRight size={16} /></button>
        <div className="ml-1 flex flex-wrap gap-1">
          {weeks.map((x, i) => (
            <button key={i} type="button" onClick={() => setWi(i)} aria-pressed={i === wi} className={`rounded-md px-2 py-0.5 text-[11px] font-medium ${i === wi ? "bg-slate-800 text-white" : "bg-slate-100 text-slate-600 hover:bg-slate-200"}`}>{tx("KW {0}", x.kw)}</button>
          ))}
        </div>
      </div>

      <div className="overflow-x-auto rounded-xl border border-slate-200 plan-scroll">
        <table className="w-full table-fixed border-collapse text-xs" style={{ minWidth: 100 + w.list.length * 108 }}>
          <colgroup><col className="w-[100px] sm:w-[124px]" />{w.list.map(({ d }) => <col key={d.day} />)}</colgroup>
          <thead>
            <tr>
              <th className="sticky left-0 z-20 border-b border-r border-slate-200 bg-slate-50 px-2 py-2 text-left font-medium text-slate-500">{tx("Schicht")}</th>
              {w.list.map(({ d }) => {
                const isToday = d.day === todayNum;
                const fl = flags ? flags(d) : [];
                return (
                  <th key={d.day} className={`border-b border-r border-slate-200 px-2 py-1.5 text-left align-top font-medium last:border-r-0 ${mark && mark(d) ? "bg-rose-100" : d.isHoliday ? "bg-rose-50" : d.isWeekend ? "bg-slate-100" : "bg-slate-50"}`}>
                    <div className="flex items-baseline justify-between gap-1">
                      <span className={isToday ? "font-bold text-sky-700" : "text-slate-700"}>{wdLong(d.weekday)}</span>
                      <span className={`tabular-nums ${isToday ? "rounded bg-sky-600 px-1 text-white" : "text-slate-500"}`}>{pad(d.day)}.{m}.</span>
                    </div>
                    {d.isHoliday && <div className="text-[10px] font-semibold text-rose-600">{tx("Feiertag")}</div>}
                    {fl.map((t, i) => <div key={i} className="text-[10px] font-medium text-slate-500">{t}</div>)}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {absent && (
              <tr>
                <th className="sticky left-0 z-10 border-b border-r border-slate-200 bg-white px-2 py-1.5 text-left text-[11px] font-semibold text-slate-600">{tx("Abwesend")}</th>
                {w.list.map(({ d }) => {
                  const a = absent(d.day) || [];
                  return (
                    <td key={d.day} className={`border-b border-r border-slate-200 px-1.5 py-1 align-top last:border-r-0 ${d.isWeekend || d.isHoliday ? "bg-slate-50" : ""}`}>
                      <div className="flex flex-wrap gap-1">
                        {a.map((t, i) => <span key={i} className="rounded-full border border-slate-300 bg-white px-1.5 py-px text-[10px] text-slate-600" title={t}>{t}</span>)}
                      </div>
                    </td>
                  );
                })}
              </tr>
            )}
            {rows.map((r) => (
              <tr key={r.key}>
                <th className="sticky left-0 z-10 border-b border-r border-slate-200 bg-white px-2 py-2 text-left align-top" style={{ boxShadow: `inset 4px 0 0 #${r.solid || "94A3B8"}` }}>
                  <div className="pl-1.5 text-[12px] font-semibold leading-tight text-slate-800" dir="auto">{r.label}</div>
                  {r.time && <div className="pl-1.5 text-[10px] font-normal text-slate-500" dir="ltr">{r.time}</div>}
                </th>
                {w.list.map(({ d, di }) => {
                  const cs = r.slots.map((si) => ({ si, c: cell(di, r.key, si) })).filter((x) => x.c && !x.c.skip);
                  return (
                    <td key={d.day} className={`border-b border-r border-slate-200 px-1.5 py-1.5 align-top last:border-r-0 ${mark && mark(d) ? "bg-rose-50" : d.isHoliday ? "bg-rose-50/50" : d.isWeekend ? "bg-slate-50" : ""}`}>
                      {!cs.length ? <span className="text-slate-300">—</span> : (
                        <div className="space-y-1">
                          {cs.map(({ si, c }) => (
                            <div key={si} data-week-card={c.val ? "1" : "0"} className={`relative rounded-md border py-1 pl-2.5 pr-1.5 ${c.val ? "border-slate-200 bg-white" : "border-orange-200 bg-orange-50"} ${c.ring || ""}`} style={{ boxShadow: `inset 4px 0 0 ${c.val ? `#${r.solid || "94A3B8"}` : "#F97316"}, 0 1px 2px rgba(15,23,42,.06)` }}>
                              <div className={`truncate text-[12px] font-semibold leading-tight ${c.val ? "text-slate-800" : "text-orange-600"}`} title={c.val ? nameOf(c.val) : ""}>{c.val ? nameOf(c.val) : (c.empty || tx("Unbesetzt"))}</div>
                              {r.time && <div className={`text-[10px] ${c.val ? "text-slate-500" : "text-orange-500"}`} dir="ltr">{r.time}</div>}
                              {(c.notes || []).filter(Boolean).map((n, i) => <div key={i} className="text-[10px] font-semibold">{n}</div>)}
                              {c.options && (
                                <select aria-label={`${r.label} ${pad(d.day)}.${m}.`} value={c.val || ""} onChange={(e) => c.onChange(e.target.value)} className="absolute inset-0 h-full w-full cursor-pointer opacity-0">
                                  {c.options}
                                </select>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
            {available && (
              <tr data-week-free>
                <th className="sticky left-0 z-10 border-r border-t-2 border-slate-200 border-t-emerald-300 bg-emerald-50 px-2 py-1.5 text-left align-top">
                  <div className="pl-1.5 text-[12px] font-semibold text-emerald-800">{tx("Verfügbar")}</div>
                  <div className="pl-1.5 text-[10px] font-normal text-emerald-700">{tx("nach den Regeln: frei, kein Urlaub/Krank, keine Ruhetage, nicht zu viele Tage in Folge")}</div>
                </th>
                {w.list.map(({ d, di }) => {
                  const a = available(di) || [];
                  return (
                    <td key={d.day} className="border-r border-t-2 border-slate-200 border-t-emerald-300 bg-emerald-50/40 px-1.5 py-1.5 align-top last:border-r-0">
                      {!a.length ? <span className="text-[10px] text-slate-400">{tx("niemand")}</span> : (<>
                        <button type="button" data-week-free-toggle aria-expanded={openDay === d.day} onClick={() => setOpenDay(openDay === d.day ? null : d.day)}
                          className={`flex w-full items-center justify-between gap-1 rounded-md border px-1.5 py-0.5 text-[11px] font-semibold ${openDay === d.day ? "border-emerald-500 bg-emerald-600 text-white" : "border-emerald-300 bg-white text-emerald-800 hover:bg-emerald-50"}`}>
                          <span>✓ {a.length}</span><span aria-hidden="true">{openDay === d.day ? "▴" : "▾"}</span>
                        </button>
                        {openDay === d.day && <div className="mt-1 space-y-1">
                          {a.map((p) => <span key={p.id} className="block w-full rounded-md border border-emerald-300 bg-white px-1.5 py-0.5 text-[11px] font-semibold leading-tight text-emerald-800" title={p.note ? tx("Stunden diesen Monat: {0}", p.note) : ""}><span className="block truncate">{p.name}</span>{p.note && <span className="block text-[9.5px] font-normal text-emerald-600">{p.note}</span>}</span>)}
                        </div>}
                      </>)}
                    </td>
                  );
                })}
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-[11px] text-slate-500">{tx("Tipp: Karte antippen, um jemand anderen einzutragen oder den Platz zu leeren. Oben in der Liste stehen die Verfügbaren.")}</p>
    </div>
  );
}
