"use client";
// Arbeitszeitgesetz (20 Dec 2026): warning bubble before a manual entry that breaks the ArbZG, and the list of
// such entries in the plan. Used by GenericShiftScheduler and LabShiftScheduler. Rules: lib/arbzg.js.
import React, { useEffect, useRef } from "react";
import { AlertTriangle, Scale } from "lucide-react";
import { tx, dec } from "../lib/i18n";
import { bubbleText, shortText, netHours, MAX_DAY_H } from "../lib/arbzg";

// ask = { r (problem from makeArbzg().at) | text (ready text, Touren), who (name), go () => void } | null
export default function ArbzgDialog({ ask, onClose, labelOf, dayTxt }) {
  const cancelRef = useRef(null);
  useEffect(() => {
    if (!ask) return undefined;
    if (cancelRef.current) cancelRef.current.focus(); // Enter by mistake = Abbrechen
    const onKey = (e) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [ask, onClose]);
  if (!ask) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4" onClick={onClose} data-arbzg-dialog>
      <div role="alertdialog" aria-modal="true" aria-labelledby="arbzg-title" className="w-full max-w-md rounded-2xl bg-white p-5 shadow-xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start gap-3">
          <div className="mt-0.5 flex h-9 w-9 flex-none items-center justify-center rounded-full bg-amber-100 text-amber-700"><AlertTriangle size={18} /></div>
          <div className="min-w-0">
            <h3 id="arbzg-title" className="text-base font-semibold text-slate-900">{tx("Hinweis zum Arbeitszeitgesetz")}</h3>
            {ask.who && <p className="mt-0.5 text-sm font-medium text-slate-700">{ask.who}</p>}
            <p className="mt-2 text-sm leading-relaxed text-slate-600">{ask.text || bubbleText(ask.r, labelOf, dayTxt)}</p>
          </div>
        </div>
        <div className="mt-5 flex justify-end gap-2">
          <button ref={cancelRef} onClick={onClose} className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50" data-arbzg-cancel>{tx("Abbrechen")}</button>
          <button onClick={() => { const go = ask.go; onClose(); go(); }} className="rounded-xl bg-amber-600 px-4 py-2 text-sm font-semibold text-white hover:bg-amber-700" data-arbzg-ok>{tx("Trotzdem eintragen")}</button>
        </div>
      </div>
    </div>
  );
}

// box in the plan: "Hinweise zum Arbeitszeitgesetz" – one line per problem
export function ArbzgList({ list, nameOf, labelOf, dayTxt }) {
  if (!list || !list.length) return null;
  return (
    <div className="rounded-2xl border-2 border-amber-300 bg-amber-50 p-4" data-arbzg-list>
      <div className="flex items-center gap-2 text-sm font-semibold text-amber-900"><Scale size={16} /> {tx("Hinweise zum Arbeitszeitgesetz ({0})", list.length)}</div>
      <ul className="mt-2 max-h-40 space-y-1 overflow-y-auto text-xs text-amber-900">
        {list.map((c, i) => (
          <li key={i}>• {dayTxt(c.day)} · <b>{nameOf(c.staffId)}</b> · {labelOf(c.st)} – {shortText(c)}{c.kind === "rest" ? tx(" statt mindestens 11") : tx(" statt höchstens 10")}</li>
        ))}
      </ul>
      <div className="mt-2 text-xs text-amber-800">{tx("Im Plan rot markiert. Die Prüfung ist eine Hilfe nach unserer Auslegung des ArbZG und ersetzt keine Rechtsberatung.")}</div>
    </div>
  );
}

// settings „Schichtzeiten“: shifts longer than 10 h working time (net, legal break deducted) + the note on the check
export function ArbzgShiftHint({ items }) {
  const long = (items || []).filter((x) => netHours(x.time) > MAX_DAY_H + 1e-9);
  return (
    <div className="mt-2 space-y-1 text-[11px]" data-arbzg-shift-hint>
      {long.map((x, i) => (
        <div key={i} className="flex items-start gap-1 text-amber-800"><AlertTriangle size={12} className="mt-0.5 flex-none" />
          {tx("„{0}“: {1} Std. Arbeitszeit – nach unserer Auslegung des ArbZG (§ 3) sind höchstens 10 Std. am Tag zulässig.", x.label, dec(Math.round(netHours(x.time) * 4) / 4))}</div>
      ))}
      <div className="text-slate-500">{tx("Automatische Planung und Vertretungsvorschläge halten mindestens 11 Std. Ruhezeit und höchstens 10 Std. am Tag ein. Die Prüfung ist eine Hilfe nach unserer Auslegung des ArbZG und ersetzt keine Rechtsberatung; abweichende Regeln, z. B. aus einem Tarifvertrag, sind nicht berücksichtigt.")}</div>
    </div>
  );
}
