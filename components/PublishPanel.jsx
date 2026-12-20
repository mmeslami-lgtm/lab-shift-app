"use client";

import React, { useContext, useEffect, useRef, useState } from "react";
import { OrgContext } from "../lib/orgContext";
import { tx, loc, monthName, wdLong, wdShort, dm, dmy, isoDmy, dec } from "../lib/i18n";

const MONTHS = ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const pad = (n) => String(n).padStart(2, "0");

function parseTimes(t) {
  const m = String(t || "").match(/^(\d{1,2})(?::(\d{2}))?\s*-\s*(\d{1,2})(?::(\d{2}))?$/);
  if (!m) return null;
  const sh = +m[1], sm = +(m[2] || 0), eh = +m[3], em = +(m[4] || 0);
  return { sh, sm, eh, em, start: `${pad(sh)}:${pad(sm)}:00`, end: `${pad(eh)}:${pad(em)}:00` };
}
function friendly(e) {
  const msg = e && e.message ? e.message : String(e);
  if (/Could not find the function|schema cache|does not exist/i.test(msg)) {
    return tx("Die Datenbank ist noch nicht vollständig umgestellt. Bitte die SQL-Dateien (approval-archive, edit-month, changes, corrections, normal-changes) der Reihe nach im SQL Editor ausführen.");
  }
  return msg;
}

// Small modal window (opens only when a question has to be answered, so the page stays calm)
function Dialog({ title, children, actions, onClose }) {
  const ref = useRef(null);
  useEffect(() => { if (ref.current) ref.current.focus(); }, []);
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} ref={ref}
        onKeyDown={(e) => { if (e.key === "Escape") onClose(); }} onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-2xl bg-white p-5 text-sm text-slate-800 shadow-xl outline-none">
        <div className="text-base font-semibold">{title}</div>
        <div className="mt-2 text-slate-600">{children}</div>
        <div className="mt-4 flex flex-col gap-2">{actions}</div>
      </div>
    </div>
  );
}
const primary = "rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50";
const secondary = "rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-800 hover:bg-slate-50";
const ghost = "rounded-xl px-4 py-2 text-sm text-slate-500 hover:bg-slate-50";

// Saves the generated month and moves it through the approval steps:
//   Zwischenspeichern  ->  (Schichtplaner) zur Freigabe einreichen  ->  (Leitung) Freigeben / Zurückweisen  ->  veröffentlicht
// The Leitung and the Inhaber publish directly. A Schichtplaner only publishes directly if the company does not require approval.
// A question is only asked when it matters: when a month that employees already see is changed.
// unsaved: the plan on screen differs from what is stored (only a draft in this browser)
// onSaved(days): called with the saved plan after „Zwischenspeichern“, „Einreichen“ or „Veröffentlichen“
// multi (Dienstplaner allgemein, „Mehrere Standorte“): the shifts belong to places (shiftList[].locationId). Their
// definitions are kept by the place cards, so they are not rewritten here; each saved shift carries its location_id.
export default function PublishPanel({ conflicts = 0, arbzg = 0, schedule, staffList, year, monthIdx, shiftList, holidays, changeCount, editMode, unsaved, onSaved, multi }) {
  const org = useContext(OrgContext);
  const [phase, setPhase] = useState("idle"); // idle | working | done | error
  const [info, setInfo] = useState("");
  const [row, setRow] = useState(null);
  const [tick, setTick] = useState(0);
  const [dialog, setDialog] = useState(null); // { step: "confirm" | "choose" | "reason", action: "publish" | "submit" }
  const [reason, setReason] = useState("");

  const month = monthIdx + 1;
  useEffect(() => {
    if (!org) return;
    let alive = true;
    (async () => {
      const r = await org.supabase.from("schedule_months").select("status, has_newer_draft, review_note, published_at").eq("org_id", org.orgId).eq("year", year).eq("month", month);
      if (alive) setRow(!r.error && r.data && r.data[0] ? r.data[0] : null);
    })();
    return () => { alive = false; };
  }, [org, year, month, tick]);
  useEffect(() => { // e.g. „Änderungen verwerfen“ deleted the stored draft
    const h = () => setTick((t) => t + 1);
    window.addEventListener("schedule-status-changed", h);
    return () => window.removeEventListener("schedule-status-changed", h);
  }, []);

  if (!org || !schedule) return null;

  const notFromDb = staffList.filter((s) => !UUID.test(String(s.id)));
  const direct = org.role !== "planner" || org.requireApproval === false;
  const mainAction = direct ? "publish" : "submit";
  const mainLabel = direct ? tx("Veröffentlichen") : tx("Zur Freigabe einreichen");
  const hasPublished = !!(row && row.published_at); // employees already see a version of this month
  const days = org.shortNoticeDays ?? 7;

  // 1) shift kinds + 2) the whole draft month in one database call
  async function persistDraft() {
    if (notFromDb.length) throw new Error(tx("Einige Personen stammen nicht aus der Datenbank. Bitte oben „Personen in Datenbank speichern“ benutzen und den Plan neu erstellen."));
    const times = {};
    for (const s of shiftList) {
      const t = parseTimes(s.time);
      if (!t) throw new Error(tx("Die Zeit der Schicht „{0}“ ist nicht lesbar ({1}).", s.label, s.time));
      times[s.key] = t;
    }
    const sb = org.supabase;
    let r;
    if (!multi) {
      // only the shifts of the planner itself; shifts of places (Mehrere Standorte) stay as they are
      r = await sb.from("shift_definitions").update({ active: false }).eq("org_id", org.orgId).is("location_id", null);
      if (r.error && /location_id/.test(r.error.message || "")) r = await sb.from("shift_definitions").update({ active: false }).eq("org_id", org.orgId); // script 32 not run
      if (r.error) throw r.error;
      const defRows = shiftList.map((s, i) => ({
        org_id: org.orgId, key: s.key, label: s.label, start_time: times[s.key].start, end_time: times[s.key].end,
        frequency: s.frequency === "quota" ? "quota" : "daily", quota_per_month: s.frequency === "quota" ? (s.quotaCount || null) : null,
        prefer_team_lead: !!s.preferLead, requires_rest_after: !!s.requiresRestAfter, runs_on_weekends: !!s.runsOnWeekends, sort_order: i, active: true,
        ...(s.onFriday !== undefined ? { on_friday: s.onFriday !== false, on_saturday: !!s.onSaturday, on_sunday: !!s.onSunday } : {}),
        ...(s.countWeekday !== undefined ? { count_weekday: s.countWeekday, count_weekend: s.countWeekend } : {}), // Dienstplan Allgemein: people Mo–Fr / Sa, So, Feiertag
      }));
      r = await sb.from("shift_definitions").upsert(defRows, { onConflict: "org_id,key" });
      if (r.error) throw r.error;
    }

    const rows = [];
    for (const day of schedule.days) {
      for (const s of shiftList) {
        const t = times[s.key];
        for (const id of [...new Set(day.shifts[s.key] || [])].filter(Boolean)) { // empty slots ("— leer —") are not people
          const start = new Date(year, monthIdx, day.day, t.sh, t.sm);
          const end = new Date(year, monthIdx, day.day, t.eh, t.em);
          if (end <= start) end.setDate(end.getDate() + 1);
          rows.push({ staff_id: id, date: `${year}-${pad(month)}-${pad(day.day)}`, key: s.key, label: s.label, start: start.toISOString(), end: end.toISOString(), ...(s.locationId ? { location_id: s.locationId } : {}) });
        }
      }
    }
    if (!rows.length) throw new Error(tx("Der Plan enthält keine Schichten."));
    r = await sb.rpc("save_draft", { p_org: org.orgId, p_year: year, p_month: month, p_shifts: rows, p_holidays: holidays || [] });
    if (r.error) throw r.error;
    return rows.length;
  }

  // kind: "draft" | "submit" | "publish";  opts: { normal, reason }
  async function run(kind, opts = {}) {
    setDialog(null); setPhase("working"); setInfo("");
    const savedDays = schedule.days; // exactly what is written below
    try {
      setInfo(tx("Speichern …"));
      const n = await persistDraft();
      let done = tx("Zwischengespeichert ({0} Schichten für {1} {2}). Mitarbeitende sehen noch nichts davon.", n, monthName(monthIdx), year);
      const note = (opts.reason || "").trim() || null;
      if (kind === "submit") {
        setInfo(tx("Einreichen …"));
        const r = await org.supabase.rpc("submit_month", { p_org: org.orgId, p_year: year, p_month: month, p_note: note, p_normal: !!opts.normal });
        if (r.error) throw r.error;
        done = tx("Zur Freigabe eingereicht ({0} Schichten). Die Leitung kann den Plan unter „Freigaben & Archiv“ prüfen.", n);
      } else if (kind === "publish") {
        setInfo(tx("Veröffentlichen …"));
        const r = await org.supabase.rpc("publish_month", { p_org: org.orgId, p_year: year, p_month: month, p_note: note, p_normal: !!opts.normal });
        if (r.error) throw r.error;
        done = tx("{0} Schichten für {1} {2} veröffentlicht.", n, monthName(monthIdx), year);
      }
      setPhase("done"); setInfo(done); setReason(""); setTick((t) => t + 1); if (onSaved) onSaved(savedDays); window.dispatchEvent(new Event("schedule-status-changed"));
    } catch (e) {
      setPhase("error"); setInfo(friendly(e));
    }
  }

  // the main button: ask only what is needed
  // The question "Einspringen or normal?" belongs to EDITING a saved month ("Plan bearbeiten"). A newly created plan
  // only gets a short confirmation; if it replaces a published month it is recorded as a normal plan change.
  const replacing = hasPublished && !editMode;
  function startMain() {
    // conflicts in the plan (red box): planned despite Urlaub / krank / Wunsch „Frei“ / befreit / doppelt – ask once before showing it to everyone
    if (conflicts > 0 && !window.confirm(tx("{0} {1} im Plan (rot markiert): eingeteilt trotz Urlaub, Krankheit, Wunsch oder Befreiung.\n\nOK = trotzdem fortfahren\nAbbrechen = zurück und zuerst ändern", conflicts, conflicts === 1 ? tx("Konflikt") : tx("Konflikte")))) return;
    // Arbeitszeitgesetz (20 Dec 2026): 11 h rest / 10 h a day not kept – ask once before everyone sees the plan
    if (arbzg > 0 && !window.confirm(tx("{0} Hinweis(e) zum Arbeitszeitgesetz im Plan (z. B. weniger als 11 Std. Ruhezeit oder mehr als 10 Std. am Tag). Nach unserer Auslegung des ArbZG kann ein Verstoß für den Arbeitgeber ein Bußgeld zur Folge haben.\n\nOK = trotzdem veröffentlichen\nAbbrechen = zurück und zuerst ändern", arbzg))) return;
    setReason(""); setDialog({ step: hasPublished ? "choose" : "confirm", action: mainAction }); } // 05.12.2026 (Nutzer): auch ohne „Plan bearbeiten“ fragen – sonst zählt ein Tausch nie als Einspringen
  const status = row ? row.status : null;
  const chip = !status ? { t: tx("Noch nicht gespeichert"), c: "bg-slate-100 text-slate-600" }
    : status === "pending" ? { t: tx("Wartet auf Freigabe durch die Leitung"), c: "bg-amber-100 text-amber-800" }
    : status === "published" ? { t: row.has_newer_draft ? tx("Veröffentlicht · neuerer Entwurf noch nicht veröffentlicht") : tx("Veröffentlicht"), c: "bg-emerald-100 text-emerald-800" }
    : { t: tx("Entwurf"), c: "bg-slate-100 text-slate-700" };
  const busy = phase === "working";
  const confirmWord = dialog && dialog.action === "submit" ? tx("Einreichen") : tx("Veröffentlichen");

  return (
    <div className="mx-4 mt-3 rounded-xl border border-indigo-200 bg-indigo-50 p-3 text-xs text-indigo-900">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${chip.c}`}>{monthName(monthIdx)} {year}: {chip.t}</span>
          <a href="/freigaben" className="text-indigo-700 underline">{tx("Freigaben & Archiv")}</a>
        </div>
        <div className="flex flex-wrap gap-2">
          <button onClick={() => run("draft")} disabled={busy} title={tx("Sichert den Plan nur für dich. Mitarbeitende sehen ihn erst nach „Veröffentlichen“.")} className="rounded-lg border border-indigo-300 bg-white px-3 py-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-100 disabled:opacity-60">{tx("Zwischenspeichern")}</button>
          <button onClick={startMain} disabled={busy} className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-60">{mainLabel}</button>
        </div>
      </div>
      {unsaved ? (
        <div role="status" className="mt-2 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-[12px] font-semibold text-amber-900">{tx("● Nicht gespeicherte Änderungen (nur Entwurf in diesem Browser). Mitarbeitende sehen weiterhin ")}{hasPublished ? tx("die veröffentlichte Fassung") : tx("nichts von diesem Plan")}.
          <span className="font-normal">{tx(" „Zwischenspeichern“ sichert den Entwurf, „")}{mainLabel}{tx("“ macht ihn sichtbar, „Alle Änderungen verwerfen“ stellt alles wieder her wie vorher. Wer die Seite schließt, verliert die Änderungen.")}</span>
        </div>
      ) : row && hasPublished && (row.has_newer_draft || status === "pending") ? (
        <div className="mt-2 rounded-lg border border-indigo-200 bg-white px-2.5 py-1.5 text-[12px] text-indigo-800">{tx("✓ Entwurf gespeichert")}{status === "pending" ? tx(" und eingereicht") : ""}{tx(". Mitarbeitende sehen noch die veröffentlichte Fassung.")}</div>
      ) : null}
      <div className="mt-1.5 text-[11px] text-indigo-600">{tx("Zwischenspeichern sichert den Plan nur für dich. Mitarbeitende sehen ihn erst nach „")}{mainLabel}“{direct ? "" : tx(" und der Freigabe")}.</div>
      {changeCount !== null && changeCount !== undefined && (
        <div className={`mt-1.5 text-[11px] ${changeCount > 0 ? "font-semibold text-amber-800" : "text-indigo-600"}`}>
          {changeCount === 0 ? tx("Keine Änderung gegenüber der veröffentlichten Fassung.") : tx("Gegenüber der veröffentlichten Fassung: {0} {1} (im Plan gelb markiert).", changeCount, changeCount === 1 ? tx("Änderung") : tx("Änderungen"))}
          {changeCount > 15 && <span className="font-normal">{tx(" Das sind viele. Wurde der Plan neu erstellt? Für einzelne Korrekturen (z. B. Krankheit) besser „Plan bearbeiten“ und „Plan laden“ benutzen, dann bleibt der Rest unverändert.")}</span>}
        </div>
      )}
      {notFromDb.length > 0 && phase === "idle" && (
        <div className="mt-2 text-amber-800">{tx("Hinweis: ")}{notFromDb.length}{tx(" Person(en) sind noch nicht in der Datenbank. Zuerst „Personen in Datenbank speichern“.")}</div>
      )}
      {info && <div className={`mt-2 ${phase === "error" ? "font-medium text-rose-700" : phase === "done" ? "font-medium text-emerald-700" : "text-indigo-700"}`}>{tx(info)}</div>}

      {dialog && dialog.step === "confirm" && (
        <Dialog title={replacing ? tx("Veröffentlichte Fassung ersetzen?") : dialog.action === "submit" ? tx("Plan zur Freigabe einreichen?") : tx("Plan veröffentlichen?")} onClose={() => setDialog(null)}
          actions={<>
            <button className={primary} onClick={() => run(dialog.action, { normal: replacing })}>{confirmWord}</button>
            <button className={ghost} onClick={() => setDialog(null)}>{tx("Abbrechen")}</button>
          </>}>
          {replacing
            ? tx("Für {0} {1} gibt es schon eine veröffentlichte Fassung. Der neue Plan ersetzt sie{2}, die Mitarbeitenden sehen danach die neue Version. Das zählt als normale Planänderung, nicht als Einspringen. Für einzelne Korrekturen (z. B. Krankheit) besser „Plan bearbeiten“ benutzen.{3}", monthName(monthIdx), year, changeCount ? tx(" ({0} Änderungen)", changeCount) : "", dialog.action === "submit" ? tx(" Sie sehen sie erst nach der Freigabe.") : "")
            : dialog.action === "submit"
              ? tx("Die Leitung prüft den Plan für {0} {1}. Mitarbeitende sehen ihn erst nach der Freigabe.", monthName(monthIdx), year)
              : tx("Mitarbeitende von „{0}“ sehen den Plan für {1} {2} danach in ihrer App.", org.orgName, monthName(monthIdx), year)}
        </Dialog>
      )}
      {dialog && dialog.step === "choose" && (
        <Dialog title={tx("Was für eine Änderung ist das?")} onClose={() => setDialog(null)}
          actions={<>
            <button className={primary} onClick={() => setDialog({ ...dialog, step: "reason" })}>{tx("Einspringen / kurzfristig (z. B. Krankheit)")}</button>
            <button className={secondary} onClick={() => run(dialog.action, { normal: true })}>{tx("Normale Planänderung (kein Einspringen)")}</button>
            <button className={ghost} onClick={() => setDialog(null)}>{tx("Abbrechen")}</button>
          </>}>{replacing && <div className="mb-2 rounded-md bg-amber-50 px-2 py-1 text-[12px] text-amber-900" data-choose-replacing>{tx("Der Plan auf dem Bildschirm ersetzt die veröffentlichte Fassung von {0} {1}{2}.", monthName(monthIdx), year, changeCount ? tx(" ({0} Änderungen)", changeCount) : "")}</div>}{tx("Die Mitarbeitenden sehen diesen Monat schon. Wer eine Schicht kurzfristig übernimmt, wird der Leitung als „Einspringen“ angezeigt. Änderungen, die mehr als ")}{days}{tx(" Tage vor der Schicht liegen, zählen automatisch als normale Planänderung.")}</Dialog>
      )}
      {dialog && dialog.step === "reason" && (
        <Dialog title={tx("Grund für das Einspringen")} onClose={() => setDialog(null)}
          actions={<>
            <button className={primary} disabled={!reason.trim()} onClick={() => run(dialog.action, { reason })}>{confirmWord}</button>
            <button className={ghost} onClick={() => setDialog({ ...dialog, step: "choose" })}>{tx("Zurück")}</button>
          </>}>
          <input autoFocus value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} placeholder={tx("z. B. Krankheit Anna 12.–15.")}
            onKeyDown={(e) => { if (e.key === "Enter" && reason.trim()) run(dialog.action, { reason }); }}
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-800" />
          <div className="mt-1 text-[11px] text-slate-500">{tx("Der Grund ist nur für Leitung und Inhaber sichtbar, nicht für Mitarbeitende.")}</div>
        </Dialog>
      )}
    </div>
  );
}
