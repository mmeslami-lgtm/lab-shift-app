"use client";

import React, { useState, useMemo, useRef, useEffect } from "react";
import { OrgContext } from "../lib/orgContext";
import { tx, loc, monthName, wdShort, wdLong, dm, dmy, isoDmy, dec, getLang } from "../lib/i18n";
import { holidaysOf, workDaysOf } from "../lib/timesheet";
import WorkDaysPicker from "./WorkDaysPicker";
import { overtimeMode, payoutMinutesByMonth, planCarryHours } from "../lib/overtime";
import OrgBar from "./OrgBar";
import PublishPanel from "./PublishPanel";
import WeekBoard from "./WeekBoard";
import SickCoverDialog from "./SickCoverDialog";
import { absentConflicts, conflictKey, offKindMap, loadCovers, coverIndex, draftPairs, shortNote } from "../lib/absentConflicts";
import StandorteSettings from "./StandorteSettings";
import PlannerShell from "./PlannerShell";
import Fold from "./Fold";
import { periodStartOf, teamRangeStart, placeLabel } from "../lib/locations";
import { fetchAll } from "../lib/fetchAll";
import { computeChanges } from "../lib/planDiff";
import { planSig, cloneDays, useUnsavedWarning, LEAVE_MSG, markMailto } from "../lib/draftGuard";
import { tailFor, tailKey, tailRun, loadMonthTail } from "../lib/monthTail";
import { makeAvailability } from "../lib/availability";
import { makeArbzg, longShifts, shortText as arbzgShort } from "../lib/arbzg";
import ArbzgDialog, { ArbzgList, ArbzgShiftHint } from "./ArbzgDialog";
import { openPrintView } from "../lib/printPlan";
import { scorePlan, VARIANTS } from "../lib/planScore";
import { Calendar, Users, AlertTriangle, RefreshCw, Plus, Trash2, Copy, Check, ClipboardList, Info, Printer } from "lucide-react";
import { genericStorage as storage } from "../lib/storage";

// Catches any crash anywhere in the render tree (not just inside click handlers) and shows the
// actual error instead of silently going blank — this is what a plain try/catch inside an event
// handler can't do, since React errors during rendering happen outside that handler's scope.
class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }
  static getDerivedStateFromError(error) {
    return { error };
  }
  render() {
    if (this.state.error) {
      return (
        <div dir="ltr" style={{ fontFamily: "system-ui, -apple-system, Segoe UI, sans-serif" }} className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
          <div className="max-w-lg w-full bg-white border border-rose-200 rounded-2xl p-5">
            <h2 className="text-rose-800 font-semibold text-sm mb-2">{tx("Es ist ein Fehler aufgetreten")}</h2>
            <p className="text-xs text-slate-600 mb-3">{tx("Bitte diese Meldung weitergeben, damit sie behoben werden kann.")}</p>
            <pre className="text-[11px] font-mono whitespace-pre-wrap bg-rose-50 border border-rose-100 rounded-lg p-3 text-rose-800 max-h-64 overflow-auto">
              {this.state.error.message}
              {"\n\n"}
              {this.state.error.stack}
            </pre>
            <button
              onClick={() => this.setState({ error: null })}
              className="mt-3 text-xs bg-teal-600 hover:bg-teal-700 text-white rounded-lg px-3 py-1.5"
            >{tx("Erneut versuchen")}</button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}



const MONTHLY_HOUR_CAP = 160; // hard ceiling on paid hours per person per month (part-time / Minijob)

// "Soll = Vertrag" (feature soll_vertrag): the monthly goal is weekly hours ÷ 5 for every
// Monday–Friday that is not a public holiday and not a leave day – so it changes with the month
// (March 2026: 22 × 7:42 = 169:24, April 2026: 20 × 7:42 = 154:00) instead of a fixed 160.
// Set by the planner component on every render (company feature + month on screen).
const sollCtx = { contract: false, year: 0, monthIdx: 0 };
function contractMonthTarget(s, total, leaveMap) {
  const credit = leaveMap && leaveMap.__credit && leaveMap.__credit[s.id];
  const hol = holidaysOf(sollCtx.year);
  const days = workDaysOf(s.workDays); // 20.12.2026: Arbeitstage der Person (Standard Mo–Fr)
  let n = 0;
  for (let d = 1; d <= total; d++) {
    const dt = new Date(sollCtx.year, sollCtx.monthIdx, d, 12), wd = dt.getDay();
    const iso = `${sollCtx.year}-${String(sollCtx.monthIdx + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    const leave = leaveMap && leaveMap[s.id] && leaveMap[s.id].has(d) && !(credit && credit.has(d)); // Fortbildung counts as work
    if (days.includes(wd) && !hol[iso] && !leave) n++;
  }
  return ((s.weeklyHours || 38.5) / days.length) * n;
}
// „Mehrere Standorte“ (Skript 32): set by the planner component on every render. When on, the checks of
// computeStatsAndWarnings also look at: two shifts of one person on one day (never allowed), less than 11 hours
// rest between the shifts of two days (replaces „kein Frühdienst nach Spätdienst“, which needs the fixed keys F/S),
// and a shift at a place the person is not in the team of. times: key -> { s, e } minutes; inTeam(key, id, day).
const multiCtx = { on: false, times: {}, inTeam: null };
// Dienstplan Allgemein, Bereitschaft (29 Nov 2026): keys of „Rufbereitschaft (zu Hause)“ – may come on top of a normal
// shift of that day, do not count as a working day (6-in-a-row rule) and not for the 2-Samstage/Sonntage rule
const oncallCtx = { home: new Set() };
const MIN_REST_MIN = 11 * 60;
const FULLTIME_MONTHLY_CEILING = 190; // full-time: never planned above this
// Cycled through for any shift column (built-in or custom) so everything gets a distinct,
// readable color without needing per-key hardcoding.
const SHIFT_COLOR_PALETTE = [
  { bg: "bg-sky-50", text: "text-sky-800", chip: "bg-sky-100 text-sky-800 border-sky-200", hex: { soft: "E0F2FE", solid: "0EA5E9", ink: "075985" } },
  { bg: "bg-emerald-50", text: "text-emerald-800", chip: "bg-emerald-100 text-emerald-800 border-emerald-200", hex: { soft: "D1FAE5", solid: "10B981", ink: "065F46" } },
  { bg: "bg-fuchsia-50", text: "text-fuchsia-800", chip: "bg-fuchsia-100 text-fuchsia-800 border-fuchsia-200", hex: { soft: "FAE8FF", solid: "D946EF", ink: "86198F" } },
  { bg: "bg-amber-50", text: "text-amber-800", chip: "bg-amber-100 text-amber-800 border-amber-200", hex: { soft: "FEF3C7", solid: "F59E0B", ink: "92400E" } },
  { bg: "bg-indigo-50", text: "text-indigo-800", chip: "bg-indigo-100 text-indigo-800 border-indigo-200", hex: { soft: "E0E7FF", solid: "6366F1", ink: "3730A3" } },
  { bg: "bg-rose-50", text: "text-rose-800", chip: "bg-rose-100 text-rose-800 border-rose-200", hex: { soft: "FFE4E6", solid: "F43F5E", ink: "9F1239" } },
  { bg: "bg-lime-50", text: "text-lime-800", chip: "bg-lime-100 text-lime-800 border-lime-200", hex: { soft: "ECFCCB", solid: "84CC16", ink: "3F6212" } },
];
const WEEKDAY_DE = ["Sonntag", "Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag"];
const MONTH_DE = ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"];

// The "middle" shifts (was just Mitteldienst + Büro) are now a dynamic list the caller defines:
// each is either "daily" (needed every non-holiday day, like Mitteldienst was) or "quota"
// (needed only N times a month, spread across weekdays, preferring designated staff — like
// Büro was). F, S and N keep their special rules (adjacency, night rotation) internally.
function daysInMonth(year, monthIdx) {
  return new Date(year, monthIdx + 1, 0).getDate();
}

// shiftDefs entries: { key, label, time, frequency: 'daily'|'quota', quotaCount?, preferLead?,
// requiresRestAfter? }. "requiresRestAfter" is what used to be hardcoded to a single "N" key —
// now ANY shift (named whatever the supervisor wants) can be flagged this way, there can be
// zero, one, or several such shifts, and the 2-4 day block + mandatory 2-day rest + cooldown +
// Sat/Sun continuity logic runs independently for each one that's flagged.
function generateSchedule(staffList, year, monthIdx, holidaySet, shiftHours, shiftLabels, dayShiftDefs, perShiftCount, leaveMap, carryOver, wishes, closedSet, openCount, lateOn, half, opts) {
  // opts (29 Nov 2026, settings „Besetzung & Regeln“): weekend = { key: people on Sa/So/holiday } (0 = not on those days),
  // rotation "weekly" = Früh → Spät → Nacht week by week, oncall = { key: { kind: "home" | "site" } }
  opts = opts || {};
  // half days: half.days = { 17: "am" } (open only in the morning) / "pm"; half.parts = { F: "am", M: "pm" }
  const halfDays = (half && half.days) || {};
  const halfParts = (half && half.parts) || {};
  const blockedOn = (dayNum, key) => !!halfDays[dayNum] && !!halfParts[key] && halfParts[key] !== halfDays[dayNum];
  const lateKeys = lateOn === false ? [] : ["S"]; // Spätdienst is optional in this planner (many practices have none)
  carryOver = carryOver || {};
  closedSet = closedSet || new Set(); // days the company is closed (closed weekday, closed holiday, Betriebsschließung)
  openCount = openCount || 7;         // open weekdays per week (for the monthly hour target)
  wishes = wishes || [];
  dayShiftDefs = dayShiftDefs || [];
  const total = daysInMonth(year, monthIdx);

  const oncallOf = opts.oncall || {};
  const homeKeys = dayShiftDefs.filter((d) => oncallOf[d.key] && oncallOf[d.key].kind === "home" && d.frequency !== "quota").map((d) => d.key);
  const siteKeys = new Set(dayShiftDefs.filter((d) => oncallOf[d.key] && oncallOf[d.key].kind === "site" && d.frequency !== "quota").map((d) => d.key));
  const restDefs = dayShiftDefs.filter((d) => d.requiresRestAfter && d.frequency !== "quota" && !oncallOf[d.key]);
  const restKeys = new Set(restDefs.map((d) => d.key));
  const dailyKeys = dayShiftDefs.filter((d) => d.frequency !== "quota" && !restKeys.has(d.key) && !homeKeys.includes(d.key)).map((d) => d.key);
  const quotaDefs = dayShiftDefs.filter((d) => d.frequency === "quota");
  const allKeys = ["F", ...dayShiftDefs.map((d) => d.key), "S"];
  const workKeys = allKeys.filter((k) => !homeKeys.includes(k)); // „zu Hause“ is not a working day
  // people per shift on Sa/So/holiday: setting, else as before (Früh/Spät/night-style 1, other daily shifts 0, Bereitschaft 1)
  const wkOpt = opts.weekend || {};
  const wkCount = (k) => (wkOpt[k] !== undefined && wkOpt[k] !== null && wkOpt[k] !== "" ? Math.max(0, Number(wkOpt[k]) || 0)
    : (k === "F" || k === "S" || restKeys.has(k) || homeKeys.includes(k) || siteKeys.has(k)) ? 1 : 0);
  const isOncallKey = (k) => homeKeys.includes(k) || siteKeys.has(k);
  const wantFor = (day, k) => ((day.isWeekend || day.isHoliday) ? wkCount(k)
    : isOncallKey(k) ? Math.max(0, perShiftCount[k] ?? 1) : Math.max(1, perShiftCount[k] || 1)); // Bereitschaft Mo–Fr may be 0
  // weekly rotation: every person has a place in the cycle Früh → Spät → Nacht, one step per calendar week (Monday)
  const nightKey = restDefs.length ? restDefs[0].key : null;
  const rotOn = opts.rotation === "weekly";
  const cycleOf = (s) => ["F", ...(lateOn === false ? [] : ["S"]), ...(nightKey && !s.nightExempt ? [nightKey] : [])];
  const weekNo = (dayNum) => Math.floor((Date.UTC(year, monthIdx, dayNum) / 86400000 + 3) / 7); // weeks since 1970 (Monday start)
  const rotIdx = {}; staffList.forEach((s, i) => { rotIdx[s.id] = i; });
  const rotPref = (id, dayNum) => {
    if (!rotOn) return null;
    const s = staffList.find((x) => x.id === id); if (!s) return null;
    const c = cycleOf(s); if (c.length < 2) return null;
    return c[(rotIdx[id] + weekNo(dayNum)) % c.length];
  };
  const rotScore = (id, dayNum, key) => { const p = rotPref(id, dayNum); if (!p) return 0; return p === key ? -1 : 1; };

  const days = [];
  for (let d = 1; d <= total; d++) {
    const weekday = new Date(year, monthIdx, d).getDay();
    const shifts = {};
    allKeys.forEach((k) => { shifts[k] = []; });
    days.push({ day: d, weekday, isWeekend: weekday === 0 || weekday === 6, isHoliday: holidaySet.has(d), isClosed: closedSet.has(d), half: halfDays[d] || null, shifts });
  }

  const ids = staffList.map((s) => s.id);
  const hours = {}, satCount = {}, sunCount = {}, forcedRest = {}, consecutiveWorkDays = {}, restCooldown = {}, shiftCount = {}, restShiftCountSoFar = {};
  const targetOf = {};
  const MAX_CONSECUTIVE_WORKDAYS = 6;
  const REST_COOLDOWN_EXTRA_DAYS = 2;
  ids.forEach((id) => { hours[id] = 0; satCount[id] = 0; sunCount[id] = 0; forcedRest[id] = new Set(); consecutiveWorkDays[id] = 0; restCooldown[id] = new Set(); shiftCount[id] = 0; restShiftCountSoFar[id] = 0; });
  staffList.forEach((s) => { targetOf[s.id] = adjustedTarget(s, monthTarget(s, total, leaveMap, closedSet, openCount, halfDays), carryOver[s.id]); });
  const warnings = [];
  const notes = [];
  const isOnLeave = (id, dayNum) => leaveMap[id] && leaveMap[id].has(dayNum);
  const nameOf = (id) => staffList.find((s) => s.id === id)?.name || id;
  const labelOf = (key) => shiftLabels[key] || key;

  if (ids.length === 0) return { days, hours, satCount, sunCount, targetOf, warnings: [tx("Keine Mitarbeiter eingetragen.")], notes };

  const fullTimeSet = new Set(staffList.filter((s) => (s.weeklyHours || 38.5) >= 35).map((s) => s.id));
  const FULLTIME_OVERTIME_CEILING = 190;
  function hardCapFor(id) {
    return fullTimeSet.has(id) ? Math.max(MONTHLY_HOUR_CAP, FULLTIME_OVERTIME_CEILING) : targetOf[id];
  }

  // ---- Wishes ----
  const validWishes = [];
  let droppedWishCount = 0;
  wishes.forEach((w) => {
    if (!ids.includes(w.staffId) || shiftHours[w.shiftType] === undefined || w.day < 1 || w.day > total) return;
    if (isOnLeave(w.staffId, w.day)) { droppedWishCount++; return; }
    if (closedSet.has(w.day)) { droppedWishCount++; return; } // company closed that day
    if (blockedOn(w.day, w.shiftType)) { droppedWishCount++; return; } // half day: this shift does not take place
    const wDay = days[w.day - 1];
    if (wDay && (wDay.isHoliday || wDay.isWeekend) && !quotaDefs.some((q) => q.key === w.shiftType) && wkCount(w.shiftType) === 0) { droppedWishCount++; return; }
    validWishes.push(w);
  });
  if (droppedWishCount > 0) notes.push(tx("{0} Schichtwunsch/-wünsche wurden wegen Urlaub/Krankheit oder Feiertagsregel ignoriert", droppedWishCount));

  const nonRestWishes = validWishes.filter((w) => !restKeys.has(w.shiftType));
  nonRestWishes.forEach((w) => {
    const day = days[w.day - 1];
    const desired = Math.max(1, wantFor(day, w.shiftType));
    if (day.shifts[w.shiftType].includes(w.staffId)) return;
    if (day.shifts[w.shiftType].length >= desired) {
      notes.push(tx("Tag {0}: Wunsch von {1} für {2} konnte nicht berücksichtigt werden (Schicht bereits voll)", w.day, nameOf(w.staffId), labelOf(w.shiftType)));
      return;
    }
    day.shifts[w.shiftType].push(w.staffId);
    hours[w.staffId] += shiftHours[w.shiftType];
    if (day.weekday === 6) satCount[w.staffId]++;
    if (day.weekday === 0) sunCount[w.staffId]++;
  });

  // ---- Monatswechsel: the new month starts where the previous month ended (lib/monthTail) ----
  const tail = tailFor(year, monthIdx);
  const tailStreak = {};
  if (tail.length) ids.forEach((id) => {
    const st = tailRun(tail, id, (k) => !!k);
    tailStreak[id] = st;
    if (st >= MAX_CONSECUTIVE_WORKDAYS) {
      forcedRest[id].add(0); if (total > 1) forcedRest[id].add(1);
      notes.push(tx("Monatswechsel: {0} hatte am Monatsende {1} Arbeitstage in Folge → Tag 1 und 2 frei", nameOf(id), st));
    } else consecutiveWorkDays[id] = st;
  });

  // ---- Rest-requiring shift(s): block rotation, run independently per flagged shift key ----
  restDefs.forEach((rDef) => {
    const RKEY = rDef.key;
    const RHOURS = shiftHours[RKEY];
    const restWishesByStaff = {};
    validWishes.filter((w) => w.shiftType === RKEY).forEach((w) => {
      if (!restWishesByStaff[w.staffId]) restWishesByStaff[w.staffId] = [];
      if (!restWishesByStaff[w.staffId].includes(w.day)) restWishesByStaff[w.staffId].push(w.day);
    });

    const needed = Math.max(1, perShiftCount[RKEY] || 1, wkCount(RKEY));
    const of_ = Array.from({ length: total }, () => []);
    const usedToday = Array.from({ length: total }, () => new Set());
    let pool = staffList.filter((s) => !s.nightExempt).map((s) => s.id);
    if (pool.length === 0) { pool = [...ids]; if (ids.length > 0) warnings.push(tx("Alle Mitarbeiter waren von „{0}“ befreit; diese Einschränkung wurde ignoriert, um die Schicht zu besetzen", labelOf(RKEY))); }

    function capForDay(dIdx) {
      const day = days[dIdx];
      if (day.isClosed) return 0; // company closed: nobody
      if (blockedOn(day.day, RKEY)) return 0; // half day: this shift does not take place
      return (day.isWeekend || day.isHoliday) ? wkCount(RKEY) : Math.max(1, perShiftCount[RKEY] || 1);
    }

    // Monatswechsel: a block of this shift running at the end of last month continues (at most 4 in a row in total),
    // otherwise the 2 free days after it are the first days of this month
    if (tail.length) ids.forEach((id) => {
      const k = tailRun(tail, id, (x) => x === RKEY);
      if (k > 0) {
        const person = staffList.find((x) => x.id === id) || {};
        const want = person.nightExempt ? 0 : Math.max(0, Math.min(4 - k, MAX_CONSECUTIVE_WORKDAYS - (tailStreak[id] || 0)));
        const free = (d) => d < total && !isOnLeave(id, d + 1) && !usedToday[d].has(id) && !allKeys.some((kk) => (days[d].shifts[kk] || []).includes(id)) && of_[d].length < capForDay(d);
        let cont = 0;
        while (cont < want && free(cont)) cont++;
        if (cont > 0 && days[cont - 1].weekday === 6 && cont < total) cont--; // Saturday + Sunday stay together
        for (let d = 0; d < cont; d++) {
          of_[d].push(id); usedToday[d].add(id); hours[id] += RHOURS; shiftCount[id]++; restShiftCountSoFar[id]++;
          if (days[d].weekday === 6) satCount[id]++;
          if (days[d].weekday === 0) sunCount[id]++;
        }
        for (let d = cont; d <= cont + 1 && d < total; d++) forcedRest[id].add(d);
        for (let d = cont; d <= cont + 1 + REST_COOLDOWN_EXTRA_DAYS && d < total; d++) restCooldown[id].add(d);
        notes.push(cont > 0
          ? tx("Monatswechsel: {0} setzt „{1}“ aus dem Vormonat fort ({2} + {3} = {4}, bis Tag {5}), danach 2 Tage frei", nameOf(id), labelOf(RKEY), k, cont, k + cont, cont)
          : tx("Monatswechsel: {0} hatte bis Monatsende „{1}“ ({2}) → Tag 1 und 2 frei", nameOf(id), labelOf(RKEY), k));
      } else if (tailKey(tail, id, 2) === RKEY && !restKeys.has(tailKey(tail, id, 1))) {
        forcedRest[id].add(0);
        for (let d = 0; d <= REST_COOLDOWN_EXTRA_DAYS && d < total; d++) restCooldown[id].add(d);
        notes.push(tx("Monatswechsel: {0} – Tag 1 ist der 2. freie Tag nach „{1}“", nameOf(id), labelOf(RKEY)));
      }
    });

    Object.entries(restWishesByStaff).forEach(([staffId, dayList]) => {
      const sorted = [...dayList].sort((a, b) => a - b);
      let i = 0;
      while (i < sorted.length) {
        let j = i;
        while (j + 1 < sorted.length && sorted[j + 1] === sorted[j] + 1) j++;
        for (let k = i; k <= j; k++) {
          const dIdx = sorted[k] - 1;
          if (of_[dIdx].includes(staffId)) continue;
          of_[dIdx].push(staffId);
          usedToday[dIdx].add(staffId);
          hours[staffId] += RHOURS;
          restShiftCountSoFar[staffId]++;
          const wd = days[dIdx].weekday;
          if (wd === 6) satCount[staffId]++;
          if (wd === 0) sunCount[staffId]++;
        }
        const runLen = j - i + 1;
        if (runLen < 2 || runLen > 4) notes.push(tx("{0}: Wunsch für „{1}“ über {2} Tag(e) (Tag {3} bis {4}) weicht von der üblichen 2-4-Tage-Blocklänge ab", nameOf(staffId), labelOf(RKEY), runLen, sorted[i], sorted[j]));
        const lastDay = sorted[j];
        for (let d = lastDay; d <= lastDay + 1 && d < total; d++) forcedRest[staffId].add(d);
        for (let d = lastDay; d <= lastDay + 1 + REST_COOLDOWN_EXTRA_DAYS && d < total; d++) restCooldown[staffId].add(d);
        i = j + 1;
      }
    });

    // ---- fair share of this shift (same idea as the night rule in the lab planner) ----
    const countOf = (c) => { let n = 0; for (let d = 0; d < total; d++) if (of_[d].includes(c)) n++; return n; };
    let places = 0;
    for (let d = 0; d < total; d++) places += capForDay(d);
    const avail = {};
    pool.forEach((c) => { let n = 0; for (let d = 1; d <= total; d++) if (!isOnLeave(c, d) && !closedSet.has(d)) n++; avail[c] = n; });
    const availSum = pool.reduce((sum, c) => sum + avail[c], 0) || 1;
    const shareOf = {};
    pool.forEach((c) => { shareOf[c] = places * avail[c] / availSum; });
    const maxOf = (c) => Math.round(shareOf[c] || 0) + 1;

    for (let track = 0; track < needed; track++) {
      let dayIdx = 0;
      while (dayIdx < total) {
        if (of_[dayIdx].length >= capForDay(dayIdx)) { dayIdx += 1; continue; }

        if (days[dayIdx].weekday === 0 && dayIdx > 0 && days[dayIdx - 1].weekday === 6) {
          for (const satPerson of [...of_[dayIdx - 1]]) {
            if (of_[dayIdx].length >= capForDay(dayIdx)) break;
            if (of_[dayIdx].includes(satPerson) || usedToday[dayIdx].has(satPerson)) continue;
            if (isOnLeave(satPerson, dayIdx + 1)) continue;
            if (hours[satPerson] + RHOURS > hardCapFor(satPerson)) continue;
            let priorLen = 0, dd = dayIdx - 1;
            while (dd >= 0 && of_[dd].includes(satPerson)) { priorLen++; dd--; }
            if (priorLen >= 4) continue;
            const oldRestDays = [...forcedRest[satPerson]].filter((d) => d >= dayIdx);
            oldRestDays.forEach((d) => forcedRest[satPerson].delete(d));
            oldRestDays.forEach((d) => { if (d + 1 < total) forcedRest[satPerson].add(d + 1); });
            const oldCooldownDays = [...restCooldown[satPerson]].filter((d) => d >= dayIdx);
            oldCooldownDays.forEach((d) => restCooldown[satPerson].delete(d));
            oldCooldownDays.forEach((d) => { if (d + 1 < total) restCooldown[satPerson].add(d + 1); });
            of_[dayIdx].push(satPerson);
            usedToday[dayIdx].add(satPerson);
            hours[satPerson] += RHOURS;
            shiftCount[satPerson]++;
            restShiftCountSoFar[satPerson]++;
            sunCount[satPerson]++;
          }
          if (of_[dayIdx].length >= capForDay(dayIdx)) { dayIdx += 1; continue; }
        }

        function searchCandidate(hourCapFor, restrictToFullTime, keepMax) {
          let best = null, bestFeasibleLen = 0, bestScore = Infinity;
          let fallback = null, fallbackFeasibleLen = 0, fallbackScore = Infinity;
          for (const c of pool) {
            if (restrictToFullTime && !fullTimeSet.has(c)) continue;
            if (forcedRest[c].has(dayIdx) || usedToday[dayIdx].has(c) || isOnLeave(c, dayIdx + 1) || restCooldown[c].has(dayIdx) || hours[c] + RHOURS > hourCapFor(c)) continue;
            const cnt = countOf(c);
            let len = 0;
            for (let d = dayIdx; d < Math.min(dayIdx + 4, total); d++) {
              if (forcedRest[c].has(d) || usedToday[d].has(c) || isOnLeave(c, d + 1) || of_[d].length >= capForDay(d) || hours[c] + RHOURS * (len + 1) > hourCapFor(c)) break;
              if (keepMax && cnt + len + 1 > maxOf(c)) break;
              if (keepMax && days[d].weekday === 6 && d + 1 < total && cnt + len + 2 > maxOf(c)) break; // Saturday needs room for Sunday too
              len++;
            }
            if (len === 0) continue;
            const t = targetOf[c] > 0 ? targetOf[c] : 1;
            const expectedByNow = t * ((dayIdx + 1) / total);
            const pace = (cnt - (shareOf[c] || 0) * ((dayIdx + 1) / total)) / Math.max(1, shareOf[c] || 0); // behind on this shift = negative
            const score = pace * 2 + (hours[c] - expectedByNow) / t + rotScore(c, dayIdx + 1, RKEY) * 1.5 + Math.random() * 0.01;
            if (len >= 2 && score < bestScore) { best = c; bestFeasibleLen = len; bestScore = score; }
            if (score < fallbackScore) { fallback = c; fallbackFeasibleLen = len; fallbackScore = score; }
          }
          return { best, bestFeasibleLen, fallback, fallbackFeasibleLen };
        }
        let { best, bestFeasibleLen, fallback, fallbackFeasibleLen } = searchCandidate((c) => targetOf[c], false, true);
        if (best === null && fallback === null) {
          ({ best, bestFeasibleLen, fallback, fallbackFeasibleLen } = searchCandidate((c) => targetOf[c], false, false));
          if (best !== null || fallback !== null) notes.push(tx("Tag {0}: „{1}“ – mehr als der faire Anteil, weil sonst niemand verfügbar war", dayIdx + 1, labelOf(RKEY)));
        }
        if (best === null && fallback === null) {
          let r = searchCandidate((c) => hardCapFor(c), true, false);
          if (r.best === null && r.fallback === null) r = searchCandidate((c) => hardCapFor(c), false, false);
          ({ best, bestFeasibleLen, fallback, fallbackFeasibleLen } = r);
          if (best !== null || fallback !== null) warnings.push(tx("Tag {0}: persönliches Stundenziel für „{1}“ überschritten, da niemand anders verfügbar war", dayIdx + 1, labelOf(RKEY)));
        }
        const candidate = best !== null ? best : fallback;
        const feasibleLen = best !== null ? bestFeasibleLen : fallbackFeasibleLen;
        if (candidate === null || feasibleLen === 0) {
          warnings.push(tx("Tag {0}: Keine verfügbare Person für „{1}“ gefunden", dayIdx + 1, labelOf(RKEY)));
          dayIdx += 1;
          continue;
        }
        const candidateRatio = hours[candidate] / (targetOf[candidate] > 0 ? targetOf[candidate] : 1);
        let desiredLen;
        const r2 = Math.random();
        if (candidateRatio < 0.9) desiredLen = r2 < 0.45 ? 4 : r2 < 0.8 ? 3 : 2;
        else if (candidateRatio > 1.05) desiredLen = r2 < 0.6 ? 2 : r2 < 0.9 ? 3 : 4;
        else desiredLen = r2 < 0.33 ? 2 : r2 < 0.66 ? 3 : 4;
        let blockLen = Math.max(1, Math.min(desiredLen, feasibleLen, total - dayIdx));
        if (blockLen === 4 && days[dayIdx + 3] && days[dayIdx + 3].weekday === 6) blockLen = 3; // Saturday + Sunday stay together
        if (blockLen < 2) notes.push(tx("Tag {0}: Block für „{1}“ wurde auf 1 Tag begrenzt (wegen Urlaub/anstehender Einschränkung)", dayIdx + 1, labelOf(RKEY)));
        for (let d = dayIdx; d < dayIdx + blockLen; d++) {
          of_[d].push(candidate);
          usedToday[d].add(candidate);
          hours[candidate] += RHOURS;
          shiftCount[candidate]++;
          restShiftCountSoFar[candidate]++;
          const wd = days[d].weekday;
          if (wd === 6) satCount[candidate]++;
          if (wd === 0) sunCount[candidate]++;
        }
        const restStart = dayIdx + blockLen;
        const restEnd = Math.min(restStart + 1, total - 1);
        for (let d = restStart; d <= restEnd; d++) forcedRest[candidate].add(d);
        const cooldownEnd = Math.min(restStart + REST_COOLDOWN_EXTRA_DAYS + 1, total - 1);
        for (let d = restStart; d <= cooldownEnd; d++) restCooldown[candidate].add(d);
        dayIdx += blockLen;
      }
    }
    for (let d = 0; d < total; d++) days[d].shifts[RKEY] = of_[d];
  });

  // Safety net for the rare case of TWO OR MORE independently-flagged rest-requiring shifts:
  // each one's rotation above only knows about rest/cooldown windows that existed at the time
  // IT ran, not ones a later-processed shift will still create. If that leaves a genuine gap —
  // someone's rest-requiring block immediately followed by another rest-requiring assignment —
  // remove the later one rather than ever violate the rest rule, even in this edge case.
  if (restDefs.length > 1) {
    restDefs.forEach((rDef) => {
      const RKEY = rDef.key;
      staffList.forEach((s) => {
        let i = 0;
        while (i < total) {
          if ((days[i].shifts[RKEY] || []).includes(s.id)) {
            let j = i;
            while (j < total && (days[j].shifts[RKEY] || []).includes(s.id)) j++;
            for (let k = j; k < Math.min(j + 2, total); k++) {
              restDefs.forEach((otherDef) => {
                const OKEY = otherDef.key;
                const arr = days[k].shifts[OKEY];
                const idx = arr.indexOf(s.id);
                if (idx !== -1) {
                  arr.splice(idx, 1);
                  hours[s.id] -= shiftHours[OKEY];
                  warnings.push(tx("Tag {0}: {1} wurde aus „{2}“ entfernt, da die Ruhezeit nach „{3}“ sonst verletzt worden wäre", k + 1, nameOf(s.id), labelOf(OKEY), labelOf(RKEY)));
                }
              });
            }
            i = j;
          } else i++;
        }
      });
    });
  }

  const weekendExemptSet = new Set(staffList.filter((s) => s.weekendExempt).map((s) => s.id));
  const teamLeadSet = new Set(staffList.filter((s) => s.isTeamLead).map((s) => s.id));

  function pickBest(pool, day, shiftType) {
    if (pool.length === 0) return null;
    const scored = pool.map((id) => {
      const t = targetOf[id] > 0 ? targetOf[id] : 1;
      const carry = carryOver[id] || {};
      const expectedByNow = t * (day.day / total);
      const actualSoFar = hours[id]; // the saldo from earlier months is already in targetOf (adjustedTarget)
      let score = (actualSoFar - expectedByNow) / t;
      score += (consecutiveWorkDays[id] || 0) * 0.05;
      if (fullTimeSet.has(id)) score += (shiftCount[id] || 0) * 0.01;
      score += Math.random() * 0.01;
      if (shiftType) score += rotScore(id, day.day, shiftType) * 0.6; // weekly rotation: this week's shift of the person first
      if (!weekendExemptSet.has(id)) {
        const satNeed = 2 + (carry.satDeficit || 0);
        const sunNeed = 2 + (carry.sunDeficit || 0);
        if (day.weekday === 6 && satCount[id] < satNeed) score -= 1000;
        if (day.weekday === 0 && sunCount[id] < sunNeed) score -= 1000;
      }
      return { id, score };
    });
    scored.sort((a, b) => a.score - b.score);
    return scored[0].id;
  }

  const quotaTargetDaysByKey = {};
  quotaDefs.forEach((qd) => {
    const candidateDays = [];
    for (let d = 1; d <= total; d++) {
      const wd = new Date(year, monthIdx, d).getDay();
      if (wd !== 0 && wd !== 6 && !holidaySet.has(d) && !closedSet.has(d) && !blockedOn(d, qd.key)) candidateDays.push(d);
    }
    const targetDays = new Set();
    const qCount = Math.max(1, qd.quotaCount || 9);
    const step = candidateDays.length / qCount;
    for (let i = 0; i < qCount && i < candidateDays.length; i++) {
      targetDays.add(candidateDays[Math.min(candidateDays.length - 1, Math.round(i * step))]);
    }
    quotaTargetDaysByKey[qd.key] = targetDays;
  });
  function pickQuotaPerson(qd, day, todayAssigned) {
    const eligible = ids.filter((id) => !todayAssigned.has(id) && !forcedRest[id].has(day.day - 1) && !isOnLeave(id, day.day) && !restBad(id, day.day - 1, qd.key) && hours[id] + shiftHours[qd.key] <= hardCapFor(id));
    if (eligible.length === 0) return null;
    const preferred = qd.preferLead ? eligible.filter((id) => teamLeadSet.has(id)) : [];
    const pool = preferred.length > 0 ? preferred : eligible;
    pool.sort((a, b) => (shiftCount[a] - shiftCount[b]) || Math.random() - 0.5);
    return pool[0];
  }

  let weekendPairPick = {};
  // Monatswechsel: last month ended on a Saturday and this month starts on Sunday -> Sunday like that Saturday
  if (tail.length && days[0].weekday === 0 && tail[tail.length - 1].weekday === 6) {
    Object.entries(tail[tail.length - 1].shifts).forEach(([k, list]) => { if (!restKeys.has(k)) { const id = (list || []).find((x) => ids.includes(x)); if (id) weekendPairPick[k] = id; } });
  }
  let overtimeSlots = 0; // places filled above someone's monthly goal (Überstunden, remembered via the saldo)
  const miniSet = new Set(staffList.filter((s) => s.employmentType === "mini" || (s.weeklyHours || 0) < 12).map((s) => s.id));
  // Pacing: someone whose monthly target is smaller than "every open day" (part-time, or a month with
  // many workdays) must have their free days SPREAD over the month, not all at the end. So nobody gets
  // more than their share up to that day (+ one shift of slack). availUpTo[id][d] = open days the
  // person is available on, from day 1 up to and including day d+1.
  const maxShiftH = Math.max(...Object.values(shiftHours).map(Number).filter((x) => x > 0), 8);
  const availUpTo = {}, availTotal = {};
  ids.forEach((id) => {
    let n = 0; availUpTo[id] = [];
    for (let i = 0; i < total; i++) { if (!closedSet.has(i + 1) && !isOnLeave(id, i + 1)) n += halfDays[i + 1] ? 0.5 : 1; availUpTo[id].push(n); }
    availTotal[id] = n || 1;
  });
  const paceOk = (id, d, h) => hours[id] + h <= targetOf[id] * (availUpTo[id][d] / availTotal[id]) + maxShiftH;
  // ArbZG (20 Dec 2026): the automatic plan never breaks 11 h rest / 10 h a day (by the shift times, lib/arbzg.js)
  const arb = opts.times ? makeArbzg({ days, tail, times: opts.times, skipKeys: opts.skipKeys }) : null;
  const restBad = (id, d, st) => !!(arb && arb.at(id, d, st));
  if (opts.times) longShifts(opts.times, opts.skipKeys).forEach((k) => warnings.push(tx("„{0}“ ist länger als 10 Std. Arbeitszeit – nach unserer Auslegung des ArbZG (§ 3) sind höchstens 10 Std. am Tag zulässig (siehe Schichtzeiten)", labelOf(k))));

  for (let d = 0; d < total; d++) {
    const day = days[d];
    const todayAssigned = new Set(workKeys.flatMap((k) => day.shifts[k]));
    const prevDay = d > 0 ? days[d - 1] : null;
    const prevSrc = prevDay ? prevDay.shifts : ((tail.length && tail[tail.length - 1].shifts) || {});
    const prevDayS = new Set([...(prevSrc.S || []), ...[...siteKeys].flatMap((k) => prevSrc[k] || [])]); // day 1: last month; Bereitschaft vor Ort = like Spätdienst (no Frühdienst next morning)
    const neededShifts = (day.isClosed ? [] : ["F", ...dailyKeys, ...lateKeys]).filter((k) => !blockedOn(day.day, k) && wantFor(day, k) > 0);
    if (day.weekday === 6) weekendPairPick = {};

    quotaDefs.forEach((qd) => {
      if (quotaTargetDaysByKey[qd.key].has(day.day) && day.shifts[qd.key].length === 0) {
        const person = pickQuotaPerson(qd, day, todayAssigned);
        if (person) {
          day.shifts[qd.key].push(person);
          todayAssigned.add(person);
          hours[person] += shiftHours[qd.key];
          shiftCount[person]++;
          if (day.weekday === 6) satCount[person]++;
          if (day.weekday === 0) sunCount[person]++;
        } else {
          notes.push(tx("Tag {0}: {1} konnte an diesem geplanten Tag nicht besetzt werden", d + 1, labelOf(qd.key)));
        }
      } else if (day.shifts[qd.key].length > 0) {
        day.shifts[qd.key].forEach((id) => shiftCount[id]++);
      }
    });

    for (const shiftType of neededShifts) {
      const desired = wantFor(day, shiftType);
      const minRequired = 1;
      let filled = day.shifts[shiftType].length;

      if (day.weekday === 0 && filled < desired && weekendPairPick[shiftType]) {
        const carryId = weekendPairPick[shiftType];
        const carryOk = !todayAssigned.has(carryId) && !forcedRest[carryId].has(d) && !isOnLeave(carryId, day.day) &&
          !(shiftType === "F" && prevDayS.has(carryId)) && !restBad(carryId, d, shiftType) && hours[carryId] + shiftHours[shiftType] <= hardCapFor(carryId);
        if (carryOk) {
          day.shifts[shiftType].push(carryId);
          todayAssigned.add(carryId);
          hours[carryId] += shiftHours[shiftType];
          shiftCount[carryId]++;
          filled++;
          sunCount[carryId]++;
        }
      }

      for (let k = filled; k < desired; k++) {
        let pool = ids.filter((id) => {
          if (todayAssigned.has(id)) return false;
          if (forcedRest[id].has(d)) return false;
          if (isOnLeave(id, day.day)) return false;
          if (shiftType === "F" && prevDayS.has(id)) return false;
          if (restBad(id, d, shiftType)) return false;
          if (hours[id] + shiftHours[shiftType] > targetOf[id]) return false;
          if (!paceOk(id, d, shiftHours[shiftType])) return false; // keep free days spread over the month
          return true;
        });
        let relaxedNote = null;
        if (pool.length === 0 && k < minRequired) {
          pool = ids.filter((id) => !todayAssigned.has(id) && !forcedRest[id].has(d) && !isOnLeave(id, day.day) && !restBad(id, d, shiftType) && hours[id] + shiftHours[shiftType] <= targetOf[id]);
          if (pool.length > 0) relaxedNote = tx("Die Regel „nach Spätdienst kein Frühdienst am nächsten Tag“ wurde ignoriert");
        }
        if (pool.length === 0 && k < minRequired) {
          const overTargetPool = ids.filter((id) => !todayAssigned.has(id) && !forcedRest[id].has(d) && !isOnLeave(id, day.day) && !restBad(id, d, shiftType) && hours[id] + shiftHours[shiftType] <= hardCapFor(id));
          const fullTimeFirst = overTargetPool.filter((id) => fullTimeSet.has(id));
          pool = fullTimeFirst.length > 0 ? fullTimeFirst : overTargetPool;
          if (pool.length > 0) relaxedNote = tx("Das persönliche Stundenziel wurde überschritten (nur bei Vollzeit-Personal), da niemand anders verfügbar war");
        }
        // Still short of the wanted number of people: full-time staff may go above their target, up to
        // the full-time ceiling (190 h) — otherwise the LAST days of the month stay short-staffed when the
        // contract hours are a little below the need. Part-time/Minijob never. Counted in the notes.
        if (pool.length === 0 && k >= minRequired) {
          pool = ids.filter((id) => fullTimeSet.has(id) && !todayAssigned.has(id) && !forcedRest[id].has(d) && !isOnLeave(id, day.day) &&
            !(shiftType === "F" && prevDayS.has(id)) && !restBad(id, d, shiftType) && hours[id] + shiftHours[shiftType] <= hardCapFor(id));
          if (pool.length === 0) { // then part-time staff (never Minijob), at most 25 % above their goal
            pool = ids.filter((id) => !fullTimeSet.has(id) && !miniSet.has(id) && !todayAssigned.has(id) && !forcedRest[id].has(d) && !isOnLeave(id, day.day) &&
              !(shiftType === "F" && prevDayS.has(id)) && !restBad(id, d, shiftType) && hours[id] + shiftHours[shiftType] <= targetOf[id] * 1.25);
          }
          if (pool.length > 0) overtimeSlots++;
        }
        if (pool.length === 0) break;
        // Saturday: prefer people who can also do the SAME shift on Sunday (weekend pairs stay together)
        if (day.weekday === 6 && d + 1 < total && days[d + 1].weekday === 0 && !days[d + 1].isClosed && !blockedOn(days[d + 1].day, shiftType)) {
          const sun = days[d + 1];
          const sunOk = pool.filter((id) => !isOnLeave(id, sun.day) && !forcedRest[id].has(d + 1) && (consecutiveWorkDays[id] || 0) + 1 < MAX_CONSECUTIVE_WORKDAYS && !allKeys.some((k) => (sun.shifts[k] || []).includes(id)) && hours[id] + 2 * shiftHours[shiftType] <= hardCapFor(id));
          if (sunOk.length > 0) pool = sunOk;
        }
        const chosen = pickBest(pool, day, shiftType);
        if (relaxedNote) warnings.push(tx("Tag {0} ({1}): {2}", d + 1, labelOf(shiftType), relaxedNote));
        day.shifts[shiftType].push(chosen);
        todayAssigned.add(chosen);
        hours[chosen] += shiftHours[shiftType];
        shiftCount[chosen]++;
        if (day.weekday === 6) satCount[chosen]++;
        if (day.weekday === 0) sunCount[chosen]++;
        filled++;
      }
      if (filled < minRequired) {
        warnings.push(tx("Tag {0}: Schicht {1} war unbesetzt (starker Personalmangel)", d + 1, labelOf(shiftType)));
      } else if (filled < desired) {
        notes.push(tx("Tag {0}: {1} wurde mit {2} statt {3} Personen besetzt (Personalmangel/Urlaub)", d + 1, labelOf(shiftType), filled, desired));
      }
      if (day.weekday === 6 && day.shifts[shiftType].length > 0) {
        weekendPairPick[shiftType] = day.shifts[shiftType][0];
      }
    }

    // ---- Rufbereitschaft (zu Hause): on top of the shifts of the day, fair by number of Bereitschaften ----
    homeKeys.forEach((hk) => {
      if (day.isClosed || blockedOn(day.day, hk)) return;
      const want = wantFor(day, hk);
      const nightToday = new Set([...restKeys].flatMap((k) => day.shifts[k] || []));
      const nightPrev = new Set(prevDay ? [...restKeys].flatMap((k) => prevDay.shifts[k] || []) : []);
      while (day.shifts[hk].length < want) {
        let pool = ids.filter((id) => !day.shifts[hk].includes(id) && !isOnLeave(id, day.day) && !forcedRest[id].has(d) && !nightToday.has(id) && !nightPrev.has(id)
          && !(day.isWeekend && weekendExemptSet.has(id)) && !miniSet.has(id));
        if (!pool.length) pool = ids.filter((id) => !day.shifts[hk].includes(id) && !isOnLeave(id, day.day) && !forcedRest[id].has(d) && !nightToday.has(id) && !nightPrev.has(id));
        if (!pool.length) { notes.push(tx("Tag {0}: {1} konnte nicht besetzt werden", d + 1, labelOf(hk))); break; }
        const cnt = (id) => days.slice(0, d).filter((x) => (x.shifts[hk] || []).includes(id)).length;
        const satPick = day.weekday === 0 && d > 0 && days[d - 1].weekday === 6 ? (days[d - 1].shifts[hk] || []).find((id) => pool.includes(id)) : null; // weekend stays together
        pool.sort((a, b) => (cnt(a) - cnt(b)) || ((hours[a] / (targetOf[a] || 1)) - (hours[b] / (targetOf[b] || 1))) || (Math.random() - 0.5));
        const chosen = satPick || pool[0];
        day.shifts[hk].push(chosen);
        hours[chosen] += shiftHours[hk] || 0;
      }
    });

    for (const id of ids) {
      const workedToday = workKeys.some((k) => day.shifts[k].includes(id));
      if (workedToday) {
        consecutiveWorkDays[id] = (consecutiveWorkDays[id] || 0) + 1;
        if (consecutiveWorkDays[id] >= MAX_CONSECUTIVE_WORKDAYS) {
          forcedRest[id].add(d + 1);
          forcedRest[id].add(d + 2);
          consecutiveWorkDays[id] = 0;
        }
      } else {
        consecutiveWorkDays[id] = 0;
      }
    }
  }

  if (overtimeSlots > 0) notes.push(tx("{0} Schicht(en) wurden mit Überstunden besetzt, weil die Vertragsstunden für die gewünschte Besetzung nicht ganz reichen. Sie stehen in der Zusammenfassung unter „Differenz“ und werden nach „Monat abschließen“ im nächsten Monat ausgeglichen.", overtimeSlots));
  return { days, hours, satCount, sunCount, targetOf, warnings, notes };
}

// Monthly hour target: weekly hours spread over the OPEN weekdays, counted only for open days the
// person is not on leave. With all 7 days open this is exactly the old formula.
function monthTarget(s, total, leaveMap, closedSet, openCount, halfDays) {
  if (sollCtx.contract) return contractMonthTarget(s, total, leaveMap);
  let n = 0;
  for (let d = 1; d <= total; d++) if (!closedSet.has(d) && !(leaveMap[s.id] && leaveMap[s.id].has(d))) n += halfDays && halfDays[d] ? 0.5 : 1; // half day = half
  // Full-time staff: the real monthly hours (a month with 22 workdays has ~169 h at 38.5 h/week) may
  // exceed MONTHLY_HOUR_CAP; capping them there left the LAST days of the month short-staffed.
  // Full-time is therefore only capped at the overtime ceiling; part-time/Minijob keep the hard cap.
  const fullTime = (s.weeklyHours || 38.5) >= 35;
  return Math.min((s.weeklyHours || 38.5) * (n / (openCount || 7)), fullTime ? FULLTIME_MONTHLY_CEILING : MONTHLY_HOUR_CAP);
}

// Goal of this month = contract hours of this month + saldo from earlier months
// (carry.hours > 0: worked less before, catch up; < 0: Überstunden before, given back now).
function adjustedTarget(s, contract, carry) {
  const owed = carry && Number(carry.hours) ? Number(carry.hours) : 0;
  const fullTime = (s.weeklyHours || 38.5) >= 35;
  return Math.max(0, Math.min(contract + owed, fullTime ? FULLTIME_MONTHLY_CEILING : Math.max(contract, MONTHLY_HOUR_CAP)));
}

// tail = last days of the previous month (lib/monthTail), so the rules are also checked across the month boundary
function computeStatsAndWarnings(days, staffList, leaveMap, shiftHours, allKeys, restKeysList, shiftLabels, closedSet, openCount, carryOver, halfDays, tail) {
  tail = tail || [];
  leaveMap = leaveMap || {};
  carryOver = carryOver || {};
  closedSet = closedSet || new Set();
  openCount = openCount || 7;
  shiftLabels = shiftLabels || {};
  const labelOf = (key) => shiftLabels[key] || key;
  restKeysList = restKeysList || [];
  const ids = staffList.map((s) => s.id);
  const hours = {}, satCount = {}, sunCount = {};
  ids.forEach((id) => { hours[id] = 0; satCount[id] = 0; sunCount[id] = 0; });
  days.forEach((day) => {
    allKeys.forEach((st) => {
      (day.shifts[st] || []).forEach((id) => {
        if (!(id in hours)) return;
        hours[id] += shiftHours[st] || 0;
        if (oncallCtx.home.has(st)) return; // Rufbereitschaft zu Hause: not a worked Saturday/Sunday
        if (day.weekday === 6) satCount[id]++;
        if (day.weekday === 0) sunCount[id]++;
      });
    });
  });
  const total = days.length;
  const targetOf = {};
  staffList.forEach((s) => { targetOf[s.id] = adjustedTarget(s, monthTarget(s, total, leaveMap, closedSet, openCount, halfDays), carryOver[s.id]); });
  const warnings = [];
  const openSat = days.filter((d) => d.weekday === 6 && !closedSet.has(d.day)).length;
  const openSun = days.filter((d) => d.weekday === 0 && !closedSet.has(d.day)).length;
  staffList.forEach((s) => {
    if (s.weekendExempt || openSat < 2 || openSun < 2) return; // weekend rule only when the company is open on weekends
    if (satCount[s.id] < 2) warnings.push(tx("{0}: weniger als 2 Samstage gearbeitet ({1})", s.name, satCount[s.id]));
    if (sunCount[s.id] < 2) warnings.push(tx("{0}: weniger als 2 Sonntage gearbeitet ({1})", s.name, sunCount[s.id]));
  });
  staffList.forEach((s) => {
    const t = targetOf[s.id];
    const dev = t > 0 ? Math.abs(hours[s.id] - t) / t : 0;
    if (dev > 0.15) warnings.push(tx("{0}: große Abweichung vom Stundenziel ({1} von {2} Std.)", s.name, hours[s.id].toFixed(1), t.toFixed(1)));
  });
  for (let d = 0; d < days.length; d++) {
    const prevS = new Set(d > 0 ? days[d - 1].shifts.S || [] : (tail.length && tail[tail.length - 1].shifts.S) || []);
    (days[d].shifts.F || []).forEach((id) => {
      if (prevS.has(id)) {
        const name = staffList.find((s) => s.id === id)?.name || id;
        warnings.push(tx("Tag {0}: {1} hat nach dem Spätdienst am Vortag einen Frühdienst", days[d].day, name));
      }
    });
  }
  restKeysList.forEach((RKEY) => {
    staffList.forEach((s) => {
      if (tail.length && !(days[0] && (days[0].shifts[RKEY] || []).includes(s.id))) {
        const endBack = tailKey(tail, s.id, 1) === RKEY ? 1 : tailKey(tail, s.id, 2) === RKEY ? 2 : 0; // block ended 1 or 2 days before day 1
        if (endBack) {
          const bad = [0, 1].slice(0, 3 - endBack).filter((k) => k < days.length && allKeys.some((st) => (days[k].shifts[st] || []).includes(s.id)));
          if (bad.length) warnings.push(tx("{0}: nach „{1}“ am Ende des Vormonats wurden nicht 2 Ruhetage eingehalten (Tag {2})", s.name, labelOf(RKEY), bad.map((k) => k + 1).join(", ")));
        }
      }
      let i = 0;
      while (i < days.length) {
        if ((days[i].shifts[RKEY] || []).includes(s.id)) {
          let j = i;
          while (j < days.length && (days[j].shifts[RKEY] || []).includes(s.id)) j++;
          const before = i === 0 ? tailRun(tail, s.id, (x) => x === RKEY) : 0; // same block, last month
          const len = j - i + before;
          if (len < 2 || len > 4) warnings.push(tx("{0}: Block für „{1}“ über {2} Tage ({3}Tag {4} bis {5}) — sollte 2 bis 4 Tage sein", s.name, labelOf(RKEY), len, before ? tx("{0} im Vormonat + ", before) : "", days[i].day, days[j - 1].day));
          let restOk = true;
          for (let k = j; k < Math.min(j + 2, days.length); k++) {
            if (allKeys.some((st) => (days[k].shifts[st] || []).includes(s.id))) restOk = false;
          }
          if (!restOk) warnings.push(tx("{0}: nach „{1}“ bis Tag {2} wurden nicht mindestens 2 Ruhetage eingehalten", s.name, labelOf(RKEY), days[j - 1].day));
          i = j;
        } else i++;
      }
    });
    staffList.forEach((s) => {
      if (s.nightExempt) {
        const works = days.some((d) => (d.shifts[RKEY] || []).includes(s.id));
        if (works) warnings.push(tx("{0}: ist befreit von „{1}“, hat aber eine Schicht davon im Plan", s.name, labelOf(RKEY)));
      }
    });
  });
  if (multiCtx.on) {
    const keysOf = (shifts, id) => allKeys.filter((st) => ((shifts || {})[st] || []).includes(id));
    const fmtH = (m) => `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}`;
    staffList.forEach((s) => {
      for (let d = 0; d < days.length; d++) {
        const ks = keysOf(days[d].shifts, s.id);
        if (ks.length > 1) warnings.push(tx("Tag {0}: {1} hat {2} Schichten ({3}) – nur eine Schicht pro Tag möglich", days[d].day, s.name, ks.length, ks.map(labelOf).join(", ")));
        const prev = d > 0 ? keysOf(days[d - 1].shifts, s.id) : (tail.length ? keysOf(tail[tail.length - 1].shifts, s.id) : []);
        ks.forEach((k) => prev.forEach((pk) => {
          const a = multiCtx.times[pk], b = multiCtx.times[k];
          if (!a || !b) return;
          const end = a.e <= a.s ? a.e + 1440 : a.e; // ends after midnight
          const rest = 1440 + b.s - end;
          if (rest < MIN_REST_MIN) warnings.push(tx("Tag {0}: {1} – nur {2} Std. Ruhe zwischen „{3}“ {4} und „{5}“ (mindestens 11 Std.)", days[d].day, s.name, fmtH(Math.max(0, rest)), labelOf(pk), d > 0 ? tx("am Vortag") : tx("am Ende des Vormonats"), labelOf(k)));
        }));
        if (multiCtx.inTeam) ks.forEach((k) => { if (!multiCtx.inTeam(k, s.id, days[d].day)) warnings.push(tx("Tag {0}: {1} ist nicht im Team für „{2}“", days[d].day, s.name, labelOf(k))); });
      }
    });
  }
  staffList.forEach((s) => {
    let i = 0;
    while (i < days.length) {
      const worksDay = (idx) => allKeys.some((st) => !oncallCtx.home.has(st) && (days[idx].shifts[st] || []).includes(s.id));
      if (worksDay(i)) {
        let j = i;
        while (j < days.length && worksDay(j)) j++;
        const len = j - i;
        if (len > 6) warnings.push(tx("{0}: {1} Tage am Stück gearbeitet (Tag {2} bis {3}) — sollte alle 5–7 Arbeitstage mindestens 2 freie Tage haben", s.name, len, days[i].day, days[j - 1].day));
        i = j;
      } else i++;
    }
  });
  return { hours, satCount, sunCount, targetOf, warnings };
}

function todayMonthValue() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

// Storage keys can't contain whitespace, slashes, or quotes — but staff names almost always
// have spaces, so the name itself is never used directly as (part of) a key. The real name is
// kept inside the stored value instead, and read back from there (see loadBalances above).
function sanitizeKey(name) {
  return String(name || "").replace(/[\s\/\\'"]+/g, "_").slice(0, 150);
}

// [3,24,25,26] -> "3, 24-26"
function formatDayList(list) {
  const d = [...new Set((list || []).map(Number))].sort((a, b) => a - b);
  const parts = [];
  for (let i = 0; i < d.length; i++) {
    let j = i;
    while (j + 1 < d.length && d[j + 1] === d[j] + 1) j++;
    parts.push(j > i ? `${d[i]}-${d[j]}` : `${d[i]}`);
    i = j;
  }
  return parts.join(", ");
}

function parseDayList(str, maxDay) {
  const out = new Set();
  String(str || "")
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean)
    .forEach((token) => {
      const rangeMatch = token.match(/^(\d+)\s*-\s*(\d+)$/);
      if (rangeMatch) {
        let a = parseInt(rangeMatch[1], 10), b = parseInt(rangeMatch[2], 10);
        if (a > b) [a, b] = [b, a];
        for (let n = a; n <= b; n++) if (n >= 1 && n <= maxDay) out.add(n);
      } else {
        const n = parseInt(token, 10);
        if (!isNaN(n) && n >= 1 && n <= maxDay) out.add(n);
      }
    });
  return out;
}

// Turns an editable "HH:MM-HH:MM" time range into paid hours (span minus 30 min unpaid break),
// handling shifts that cross midnight (like Nachtdienst). Falls back to a safe default on bad input.
function parseTimeRange(timeRange) {
  // Accepts "22:00-06:30" as well as shorthand like "22-06:30" or "8-16" (minutes optional).
  const m = String(timeRange || "").match(/^(\d{1,2})(?::(\d{2}))?\s*-\s*(\d{1,2})(?::(\d{2}))?$/);
  if (!m) return null;
  const startMin = parseInt(m[1], 10) * 60 + parseInt(m[2] || "0", 10);
  const endMin = parseInt(m[3], 10) * 60 + parseInt(m[4] || "0", 10);
  return { startMin, endMin };
}
// Bereitschaft: the whole time span, no 30-minute break deducted
function oncallSpanHours(timeRange) {
  return parseTimeRange(timeRange) ? computeShiftHours(timeRange) + 0.5 : computeShiftHours(timeRange);
}
function computeShiftHours(timeRange) {
  const t = parseTimeRange(timeRange);
  if (!t) return 8;
  let endMin = t.endMin;
  if (endMin <= t.startMin) endMin += 24 * 60; // crosses midnight
  const hours = (endMin - t.startMin - 30) / 60;
  return Math.max(0.5, Math.round(hours * 100) / 100);
}


// ===================== Excel export =====================
// ============================================================================================
// Excel export (.xlsx) without any library: a tiny ZIP writer + SpreadsheetML generator.
// Produces a real, styled workbook (colours, borders, frozen headers, print setup, live
// formulas) from the generated Dienstplan.
// ============================================================================================
const XLSX_ENC = new TextEncoder();
const XLSX_CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function xlsxCrc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = XLSX_CRC[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function xlsxZip(files) {
  const parts = [];
  const central = [];
  let offset = 0;
  let cdSize = 0;
  files.forEach((f) => {
    const name = XLSX_ENC.encode(f.name);
    const data = f.data;
    const crc = xlsxCrc32(data);
    const lh = new DataView(new ArrayBuffer(30));
    lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true);
    lh.setUint16(8, 0, true); lh.setUint16(10, 0, true); lh.setUint16(12, 0x21, true);
    lh.setUint32(14, crc, true); lh.setUint32(18, data.length, true); lh.setUint32(22, data.length, true);
    lh.setUint16(26, name.length, true); lh.setUint16(28, 0, true);
    parts.push(new Uint8Array(lh.buffer), name, data);
    const ch = new DataView(new ArrayBuffer(46));
    ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, 0x0800, true);
    ch.setUint16(10, 0, true); ch.setUint16(12, 0, true); ch.setUint16(14, 0x21, true);
    ch.setUint32(16, crc, true); ch.setUint32(20, data.length, true); ch.setUint32(24, data.length, true);
    ch.setUint16(28, name.length, true); ch.setUint16(30, 0, true); ch.setUint16(32, 0, true);
    ch.setUint16(34, 0, true); ch.setUint16(36, 0, true); ch.setUint32(38, 0, true); ch.setUint32(42, offset, true);
    central.push(new Uint8Array(ch.buffer), name);
    cdSize += 46 + name.length;
    offset += 30 + name.length + data.length;
  });
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(4, 0, true); end.setUint16(6, 0, true);
  end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
  end.setUint32(12, cdSize, true); end.setUint32(16, offset, true); end.setUint16(20, 0, true);
  const all = [...parts, ...central, new Uint8Array(end.buffer)];
  const total = all.reduce((s, a) => s + a.length, 0);
  const out = new Uint8Array(total);
  let p = 0;
  all.forEach((a) => { out.set(a, p); p += a.length; });
  return out;
}
const xmlEsc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
function xlsxCol(n) { // 1 -> A
  let s = "";
  while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); }
  return s;
}

// ---- style registry: describe a look once, get back an index ----
function xlsxStyleBook() {
  const fonts = [], fills = ['<fill><patternFill patternType="none"/></fill>', '<fill><patternFill patternType="gray125"/></fill>'];
  const borders = [], xfs = [], numFmts = [], dxfs = [];
  const maps = { font: {}, fill: {}, border: {}, xf: {}, num: {} };
  const rgb = (c) => "FF" + String(c).replace("#", "").toUpperCase();
  function fontId(f) {
    const x = f || {};
    const xml = `<font>${x.b ? "<b/>" : ""}${x.i ? "<i/>" : ""}<sz val="${x.sz || 10}"/><color rgb="${rgb(x.color || "1F2937")}"/><name val="Arial"/></font>`;
    if (maps.font[xml] === undefined) { maps.font[xml] = fonts.length; fonts.push(xml); }
    return maps.font[xml];
  }
  function fillId(c) {
    if (!c) return 0;
    const xml = `<fill><patternFill patternType="solid"><fgColor rgb="${rgb(c)}"/><bgColor indexed="64"/></patternFill></fill>`;
    if (maps.fill[xml] === undefined) { maps.fill[xml] = fills.length; fills.push(xml); }
    return maps.fill[xml];
  }
  function borderId(b) {
    const side = (n, v) => (v ? `<${n} style="${v[0]}"><color rgb="${rgb(v[1])}"/></${n}>` : `<${n}/>`);
    const x = b || {};
    const xml = `<border>${side("left", x.l)}${side("right", x.r)}${side("top", x.t)}${side("bottom", x.b)}<diagonal/></border>`;
    if (maps.border[xml] === undefined) { maps.border[xml] = borders.length; borders.push(xml); }
    return maps.border[xml];
  }
  function numId(fmt) {
    if (!fmt) return 0;
    if (maps.num[fmt] === undefined) { maps.num[fmt] = 164 + numFmts.length; numFmts.push(`<numFmt numFmtId="${maps.num[fmt]}" formatCode="${xmlEsc(fmt)}"/>`); }
    return maps.num[fmt];
  }
  borderId(null); // index 0 = no border
  fontId(null);   // index 0 = default font
  return {
    xf(spec) {
      const key = JSON.stringify(spec || {});
      if (maps.xf[key] !== undefined) return maps.xf[key];
      const s = spec || {};
      const al = s.al || {};
      const xml = `<xf numFmtId="${numId(s.num)}" fontId="${fontId(s.font)}" fillId="${fillId(s.fill)}" borderId="${borderId(s.border)}" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="${al.h || "general"}" vertical="${al.v || "center"}"${al.wrap ? ' wrapText="1"' : ""}/></xf>`;
      maps.xf[key] = xfs.length; xfs.push(xml);
      return maps.xf[key];
    },
    dxf(font) { dxfs.push(`<dxf><font><b/><color rgb="${rgb(font)}"/></font></dxf>`); return dxfs.length - 1; },
    xml() {
      return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
        (numFmts.length ? `<numFmts count="${numFmts.length}">${numFmts.join("")}</numFmts>` : "") +
        `<fonts count="${fonts.length}">${fonts.join("")}</fonts><fills count="${fills.length}">${fills.join("")}</fills><borders count="${borders.length}">${borders.join("")}</borders>` +
        `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="${xfs.length}">${xfs.join("")}</cellXfs>` +
        `<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles><dxfs count="${dxfs.length}">${dxfs.join("")}</dxfs></styleSheet>`;
    },
  };
}

function xlsxSheet(name, tab) {
  return { name, tab, cells: new Map(), merges: [], cols: [], rowH: new Map(), freeze: null, cf: [], titleRows: null, landscape: true };
}
function xlsxSet(ws, r, c, value, style) { ws.cells.set(r * 1000 + c, { r, c, v: value, s: style }); }
function xlsxMerge(ws, r1, c1, r2, c2, style) {
  ws.merges.push(`${xlsxCol(c1)}${r1}:${xlsxCol(c2)}${r2}`);
  for (let r = r1; r <= r2; r++) for (let c = c1; c <= c2; c++) if (!ws.cells.has(r * 1000 + c)) xlsxSet(ws, r, c, null, style);
}
function xlsxSheetXml(ws) {
  const rows = new Map();
  ws.cells.forEach((cell) => { if (!rows.has(cell.r)) rows.set(cell.r, []); rows.get(cell.r).push(cell); });
  const rowNums = [...new Set([...rows.keys(), ...ws.rowH.keys()])].sort((a, b) => a - b);
  let maxR = 1, maxC = 1;
  ws.cells.forEach((c) => { if (c.r > maxR) maxR = c.r; if (c.c > maxC) maxC = c.c; });
  let sd = "";
  rowNums.forEach((r) => {
    const ht = ws.rowH.get(r);
    const cells = (rows.get(r) || []).sort((a, b) => a.c - b.c);
    sd += `<row r="${r}"${ht ? ` ht="${ht}" customHeight="1"` : ""}>`;
    cells.forEach((cell) => {
      const ref = `${xlsxCol(cell.c)}${r}`;
      const s = cell.s ? ` s="${cell.s}"` : "";
      const v = cell.v;
      if (v === null || v === undefined || v === "") sd += `<c r="${ref}"${s}/>`;
      else if (typeof v === "number") sd += `<c r="${ref}"${s}><v>${v}</v></c>`;
      else if (typeof v === "object" && v.f) sd += `<c r="${ref}"${s}><f>${xmlEsc(v.f)}</f><v>${v.v}</v></c>`;
      else sd += `<c r="${ref}"${s} t="inlineStr"><is><t xml:space="preserve">${xmlEsc(v)}</t></is></c>`;
    });
    sd += `</row>`;
  });
  const cols = ws.cols.length ? `<cols>${ws.cols.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join("")}</cols>` : "";
  let pane = "";
  if (ws.freeze) {
    const [fr, fc] = ws.freeze; // rows above / columns left of the split
    pane = `<pane${fc ? ` xSplit="${fc}"` : ""}${fr ? ` ySplit="${fr}"` : ""} topLeftCell="${xlsxCol(fc + 1)}${fr + 1}" activePane="${fr && fc ? "bottomRight" : fr ? "bottomLeft" : "topRight"}" state="frozen"/>`;
  }
  const merges = ws.merges.length ? `<mergeCells count="${ws.merges.length}">${ws.merges.map((m) => `<mergeCell ref="${m}"/>`).join("")}</mergeCells>` : "";
  let prio = 1;
  const cf = ws.cf.map((x) => `<conditionalFormatting sqref="${x.sqref}">${x.rules.map((r) => `<cfRule type="cellIs" dxfId="${r.dxf}" priority="${prio++}" operator="${r.op}"><formula>${r.val}</formula></cfRule>`).join("")}</conditionalFormatting>`).join("");
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
    `<sheetPr>${ws.tab ? `<tabColor rgb="FF${ws.tab}"/>` : ""}<pageSetUpPr fitToPage="1"/></sheetPr><dimension ref="A1:${xlsxCol(maxC)}${maxR}"/>` +
    `<sheetViews><sheetView showGridLines="0" workbookViewId="0">${pane}</sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/>` +
    `${cols}<sheetData>${sd}</sheetData>${merges}${cf}` +
    `<pageMargins left="0.4" right="0.4" top="0.5" bottom="0.5" header="0.3" footer="0.3"/>` +
    `<pageSetup paperSize="9" orientation="${ws.landscape ? "landscape" : "portrait"}" fitToWidth="1" fitToHeight="0"/></worksheet>`;
}
function xlsxWorkbook(sheets, styles) {
  const q = (n) => (/[^A-Za-z0-9_]/.test(n) ? `'${n}'` : n);
  const defined = sheets.map((ws, i) => (ws.titleRows ? `<definedName name="_xlnm.Print_Titles" localSheetId="${i}">${q(ws.name)}!$${ws.titleRows[0]}:$${ws.titleRows[1]}</definedName>` : "")).join("");
  const files = [
    { name: "[Content_Types].xml", xml: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")}</Types>` },
    { name: "_rels/.rels", xml: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>` },
    { name: "xl/workbook.xml", xml: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><bookViews><workbookView activeTab="0"/></bookViews><sheets>${sheets.map((ws, i) => `<sheet name="${xmlEsc(ws.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets>${defined ? `<definedNames>${defined}</definedNames>` : ""}</workbook>` },
    { name: "xl/_rels/workbook.xml.rels", xml: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>` },
    { name: "xl/styles.xml", xml: styles.xml() },
    ...sheets.map((ws, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, xml: xlsxSheetXml(ws) })),
  ];
  return xlsxZip(files.map((f) => ({ name: f.name, data: XLSX_ENC.encode(f.xml) })));
}

// ---- the actual Dienstplan workbook -------------------------------------------------------
// input: { title, subtitle, weekdayNames, weekdayShort, staff:[{id,name}], days, columns:[{key,label,time,slotIndex}],
//   shifts:[{key,code,label,time,hours,hex:{soft,solid,ink}}], skipKeys:Set, matrix, hours, targets, satCount, sunCount,
//   absentByDay, warnings, notes }
function buildScheduleXlsx(input) {
  const st = xlsxStyleBook();
  const TEAL = "134E4A", INK = "1F2937", MUTED = "6B7280", GRID = "D1D5DB", WEEKEND = "F1F5F9", HOLIDAY = "FEF3C7", WHITE = "FFFFFF";
  const line = ["thin", GRID];
  const box = { l: line, r: line, t: line, b: line };
  const shiftByKey = {};
  input.shifts.forEach((s) => { shiftByKey[s.key] = s; });
  const shiftByCode = {};
  input.shifts.forEach((s) => { shiftByCode[s.code] = s; });
  const center = { h: "center", v: "center", wrap: true };
  const sTitle = st.xf({ font: { b: true, sz: 16, color: TEAL }, al: { h: "left", v: "center" } });
  const sSub = st.xf({ font: { i: true, sz: 9, color: MUTED }, al: { h: "left", v: "center" } });
  const sHead = st.xf({ font: { b: true, color: WHITE }, fill: TEAL, border: box, al: center });
  const sHeadLeft = st.xf({ font: { b: true, color: WHITE }, fill: TEAL, border: box, al: { h: "left", v: "center", wrap: true } });
  const sDayNum = st.xf({ font: { b: true }, border: box, al: center });
  const sDayNumWk = st.xf({ font: { b: true }, fill: WEEKEND, border: box, al: center });
  const sDayNumHol = st.xf({ font: { b: true }, fill: HOLIDAY, border: box, al: center });
  const sWd = st.xf({ border: box, al: { h: "left", v: "center" } });
  const sWdWk = st.xf({ fill: WEEKEND, border: box, al: { h: "left", v: "center" } });
  const sWdHol = st.xf({ fill: HOLIDAY, border: box, al: { h: "left", v: "center" } });
  const sSkip = st.xf({ font: { color: "9CA3AF" }, fill: WEEKEND, border: box, al: center });
  const sOpen = st.xf({ font: { b: true, color: "B91C1C" }, fill: "FEE2E2", border: box, al: center });
  const sAbsent = st.xf({ font: { sz: 9, color: "065F46" }, border: box, al: { h: "left", v: "center", wrap: true } });
  const shiftCell = (s) => st.xf({ font: { b: true, color: s.hex.ink }, fill: s.hex.soft, border: box, al: center });
  const shiftHead = (s) => st.xf({ font: { b: true, color: s.hex.ink }, fill: s.hex.soft, border: { l: line, r: line, t: line, b: ["medium", s.hex.solid] }, al: center });
  const num1 = "0.0";

  // ===== Sheet 1: nach Tag =====
  const ws1 = xlsxSheet(tx("Dienstplan"), "134E4A");
  const nCols = 2 + input.columns.length + 1;
  ws1.cols = [6, 16, ...input.columns.map(() => 22), 30];
  xlsxSet(ws1, 1, 1, input.title, sTitle); xlsxMerge(ws1, 1, 1, 1, nCols, sTitle); ws1.rowH.set(1, 28);
  xlsxSet(ws1, 2, 1, input.subtitle, sSub); xlsxMerge(ws1, 2, 1, 2, nCols, sSub);
  ws1.rowH.set(3, 6);
  xlsxSet(ws1, 4, 1, tx("Tag"), sHead); xlsxSet(ws1, 4, 2, tx("Wochentag"), sHeadLeft);
  input.columns.forEach((col, i) => xlsxSet(ws1, 4, 3 + i, `${col.label}\n${col.time}`, shiftHead(shiftByKey[col.key])));
  xlsxSet(ws1, 4, nCols, tx("Urlaub / Überstundenfrei"), sHead);
  ws1.rowH.set(4, 36);
  input.days.forEach((d, di) => {
    const r = 5 + di;
    const reduced = d.isWeekend || d.isHoliday;
    xlsxSet(ws1, r, 1, d.day, d.isHoliday ? sDayNumHol : d.isWeekend ? sDayNumWk : sDayNum);
    xlsxSet(ws1, r, 2, input.weekdayNames[d.weekday] + (d.isHoliday ? tx(" (Feiertag)") : "") + (d.isClosed ? tx(" (geschlossen)") : d.half === "am" ? tx(" (nur vormittags)") : d.half === "pm" ? tx(" (nur nachmittags)") : ""), d.isHoliday ? sWdHol : d.isWeekend || d.isClosed ? sWdWk : sWd);
    input.columns.forEach((col, i) => {
      const s = shiftByKey[col.key];
      const id = (d.shifts[col.key] || [])[col.slotIndex];
      const wMax = input.weekendMax ? (input.weekendMax[col.key] || 0) : 1;
      if (!id && ((d.skipKeys && d.skipKeys.includes(col.key)) || (reduced && (input.skipKeys.has(col.key) || col.slotIndex >= wMax)))) xlsxSet(ws1, r, 3 + i, "–", sSkip); // weekends/holidays: weekend number of people
      else if (id) xlsxSet(ws1, r, 3 + i, input.nameOf[id] || "", shiftCell(s));
      else if (input.quotaKeys && input.quotaKeys.has(col.key)) xlsxSet(ws1, r, 3 + i, "–", sSkip); // monthly-quota shift: most days are simply not needed
      else if (input.wanted && !reduced && col.slotIndex >= (input.wanted[col.key] || 1)) xlsxSet(ws1, r, 3 + i, "–", sSkip); // extra place beyond the wanted number
      else xlsxSet(ws1, r, 3 + i, "unbesetzt", sOpen);
    });
    xlsxSet(ws1, r, nCols, (input.absentByDay[d.day] || []).join(", "), sAbsent);
    ws1.rowH.set(r, 20);
  });
  ws1.freeze = [4, 2];
  ws1.titleRows = [4, 4];

  // ===== Sheet 3 first (legend cells are referenced by sheet 2's formulas) =====
  const nS = input.shifts.length;
  const legendFirst = 5, legendLast = 4 + nS;
  const nDays = input.days.length;
  const lastDayCol = xlsxCol(1 + nDays);
  const sheet2Name = tx("Nach Mitarbeiter");
  const sumName = tx("Zusammenfassung");
  const staffRow0 = 6;

  // cached values for formulas
  const codeHours = {};
  input.shifts.forEach((s) => { codeHours[s.code] = s.hours; });
  const countsOf = {};
  input.staff.forEach((p) => {
    const c = {};
    input.days.forEach((d) => { const code = input.matrix[p.id] && input.matrix[p.id][d.day]; if (code) c[code] = (c[code] || 0) + 1; });
    countsOf[p.id] = c;
  });
  const stdOf = {};
  input.staff.forEach((p) => { stdOf[p.id] = Object.keys(countsOf[p.id]).reduce((sum, code) => sum + (codeHours[code] ? countsOf[p.id][code] * codeHours[code] : 0), 0); });

  // ===== Sheet 2: nach Mitarbeiter =====
  const ws2 = xlsxSheet(sheet2Name, "0F766E");
  ws2.cols = [24, ...input.days.map(() => 4.3), 9, 9, 9];
  const stdC = 2 + nDays, sollC = stdC + 1, diffC = stdC + 2;
  xlsxSet(ws2, 1, 1, input.title + tx(" — nach Mitarbeiter"), sTitle); xlsxMerge(ws2, 1, 1, 1, diffC, sTitle); ws2.rowH.set(1, 28);
  xlsxSet(ws2, 2, 1, input.subtitle, sSub); xlsxMerge(ws2, 2, 1, 2, diffC, sSub);
  ws2.rowH.set(3, 6);
  xlsxSet(ws2, 4, 1, tx("Mitarbeiter"), sHeadLeft); xlsxMerge(ws2, 4, 1, 5, 1, sHeadLeft);
  const sDayHead = st.xf({ font: { b: true, color: WHITE }, fill: TEAL, border: box, al: center });
  const sDayHeadWk = st.xf({ font: { b: true, color: WHITE }, fill: "0F766E", border: box, al: center });
  input.days.forEach((d, i) => {
    const wk = d.isWeekend || d.isHoliday;
    xlsxSet(ws2, 4, 2 + i, d.day, wk ? sDayHeadWk : sDayHead);
    xlsxSet(ws2, 5, 2 + i, input.weekdayShort[d.weekday], wk ? sDayHeadWk : sDayHead);
  });
  [["Std.", stdC], [tx("Soll"), sollC], ["Diff.", diffC]].forEach(([t, c]) => { xlsxSet(ws2, 4, c, t, sHead); xlsxMerge(ws2, 4, c, 5, c, sHead); });
  ws2.rowH.set(4, 20); ws2.rowH.set(5, 16);
  const sName = st.xf({ font: { b: true }, border: box, al: { h: "left", v: "center" } });
  const sEmpty = st.xf({ border: box, al: center });
  const sEmptyWk = st.xf({ fill: WEEKEND, border: box, al: center });
  const sLeave = st.xf({ font: { b: true, color: "065F46" }, fill: "D1FAE5", border: box, al: center });
  const sSick = st.xf({ font: { b: true, color: "9A3412" }, fill: "FFEDD5", border: box, al: center });
  const sNum = st.xf({ border: box, num: num1, al: { h: "center", v: "center" } });
  const sNumB = st.xf({ font: { b: true }, border: box, num: num1, al: { h: "center", v: "center" } });
  const sInput = st.xf({ font: { color: "1D4ED8" }, border: box, num: num1, al: { h: "center", v: "center" } });
  const sInputHours = st.xf({ font: { color: "1D4ED8" }, border: box, num: "0.0#", al: { h: "center", v: "center" } });
  const sDiff = st.xf({ font: { b: true }, border: box, num: "+0.0;-0.0;0.0", al: { h: "center", v: "center" } });
  const dxfRed = st.dxf("B91C1C"), dxfGreen = st.dxf("047857");
  input.staff.forEach((p, pi) => {
    const r = staffRow0 + pi;
    xlsxSet(ws2, r, 1, p.name, sName);
    input.days.forEach((d, i) => {
      const code = input.matrix[p.id] && input.matrix[p.id][d.day];
      const wk = d.isWeekend || d.isHoliday;
      if (!code) xlsxSet(ws2, r, 2 + i, "", wk ? sEmptyWk : sEmpty);
      else if (code === "U") xlsxSet(ws2, r, 2 + i, "U", sLeave);
      else if (code === "K") xlsxSet(ws2, r, 2 + i, "K", sSick);
      else xlsxSet(ws2, r, 2 + i, code, shiftCell(shiftByCode[code] || input.shifts[0]));
    });
    const first = `$B${r}`, last = `$${lastDayCol}${r}`;
    const stdF = nS > 0 ? `SUMPRODUCT(COUNTIF(${first}:${last},${sumName}!$A$${legendFirst}:$A$${legendLast}),${sumName}!$D$${legendFirst}:$D$${legendLast})` : "0";
    xlsxSet(ws2, r, stdC, { f: stdF, v: round2(stdOf[p.id]) }, sNumB);
    xlsxSet(ws2, r, sollC, round2(input.targets[p.id] || 0), sInput);
    xlsxSet(ws2, r, diffC, { f: `${xlsxCol(stdC)}${r}-${xlsxCol(sollC)}${r}`, v: round2(round2(stdOf[p.id]) - round2(input.targets[p.id] || 0)) }, sDiff);
    ws2.rowH.set(r, 20);
  });
  const lastStaffRow = staffRow0 + input.staff.length - 1;
  ws2.cf.push({ sqref: `${xlsxCol(diffC)}${staffRow0}:${xlsxCol(diffC)}${lastStaffRow}`, rules: [{ op: "lessThan", val: "-5", dxf: dxfRed }, { op: "greaterThan", val: "5", dxf: dxfGreen }] });
  const noteRow = lastStaffRow + 2;
  xlsxSet(ws2, noteRow, 1, tx("Tipp: Ändere ein Kürzel im Plan (z. B. M → A), die Stunden rechnen sich neu. „Soll“ (blau) kommt aus der App und berücksichtigt Urlaub/Krankheit."), sSub);
  xlsxMerge(ws2, noteRow, 1, noteRow, diffC, sSub);
  ws2.freeze = [5, 1];
  ws2.titleRows = [4, 5];

  // ===== Sheet 3: Zusammenfassung =====
  const ws3 = xlsxSheet(sumName, "6366F1");
  const countCols = input.shifts.length + 2; // shifts + U + K
  ws3.cols = [26, 14, 14, 14, 11, 11, ...Array(countCols).fill(10)];
  const totalCols = 6 + countCols;
  xlsxSet(ws3, 1, 1, input.title + tx(" — Zusammenfassung"), sTitle); xlsxMerge(ws3, 1, 1, 1, totalCols, sTitle); ws3.rowH.set(1, 28);
  xlsxSet(ws3, 2, 1, tx("Die Stunden pro Schicht (blau) kannst du ändern, alle Summen im Blatt „Nach Mitarbeiter“ rechnen neu."), sSub); xlsxMerge(ws3, 2, 1, 2, totalCols, sSub);
  [tx("Kürzel"), tx("Schicht"), tx("Zeit"), tx("Std. pro Schicht")].forEach((t, i) => xlsxSet(ws3, 4, 1 + i, t, sHead));
  ws3.rowH.set(4, 22);
  input.shifts.forEach((s, i) => {
    const r = legendFirst + i;
    xlsxSet(ws3, r, 1, s.code, shiftCell(s));
    xlsxSet(ws3, r, 2, s.label, st.xf({ border: box, al: { h: "left", v: "center" } }));
    xlsxSet(ws3, r, 3, s.time, st.xf({ border: box, al: center }));
    xlsxSet(ws3, r, 4, round2(s.hours), sInputHours);
  });
  xlsxSet(ws3, legendLast + 1, 1, "U", sLeave); xlsxSet(ws3, legendLast + 1, 2, tx("Urlaub"), st.xf({ border: box, al: { h: "left", v: "center" } }));
  xlsxSet(ws3, legendLast + 2, 1, "K", sSick); xlsxSet(ws3, legendLast + 2, 2, tx("Krank"), st.xf({ border: box, al: { h: "left", v: "center" } }));
  const tHead = legendLast + 4;
  const heads = [tx("Mitarbeiter"), tx("Std. Ist"), tx("Soll"), tx("Differenz"), tx("Samstage"), tx("Sonntage"), ...input.shifts.map((s) => s.code), "U", "K"];
  heads.forEach((t, i) => xlsxSet(ws3, tHead, 1 + i, t, i === 0 ? sHeadLeft : sHead));
  ws3.rowH.set(tHead, 22);
  const sNameS = st.xf({ font: { b: true }, border: box, al: { h: "left", v: "center" } });
  const sInt = st.xf({ border: box, num: "0", al: { h: "center", v: "center" } });
  const sIntB = st.xf({ font: { b: true }, fill: WEEKEND, border: box, num: "0", al: { h: "center", v: "center" } });
  const sNumTot = st.xf({ font: { b: true }, fill: WEEKEND, border: box, num: num1, al: { h: "center", v: "center" } });
  const sDiffTot = st.xf({ font: { b: true }, fill: WEEKEND, border: box, num: "+0.0;-0.0;0.0", al: { h: "center", v: "center" } });
  const sTotLabel = st.xf({ font: { b: true }, fill: WEEKEND, border: box, al: { h: "left", v: "center" } });
  const q2 = `'${sheet2Name}'`;
  input.staff.forEach((p, pi) => {
    const r = tHead + 1 + pi;
    const r2 = staffRow0 + pi;
    xlsxSet(ws3, r, 1, p.name, sNameS);
    xlsxSet(ws3, r, 2, { f: `${q2}!${xlsxCol(stdC)}${r2}`, v: round2(stdOf[p.id]) }, sNum);
    xlsxSet(ws3, r, 3, { f: `${q2}!${xlsxCol(sollC)}${r2}`, v: round2(input.targets[p.id] || 0) }, sNum);
    xlsxSet(ws3, r, 4, { f: `B${r}-C${r}`, v: round2(round2(stdOf[p.id]) - round2(input.targets[p.id] || 0)) }, sDiff);
    xlsxSet(ws3, r, 5, input.satCount[p.id] || 0, sInt);
    xlsxSet(ws3, r, 6, input.sunCount[p.id] || 0, sInt);
    const rng = `${q2}!$B${r2}:$${lastDayCol}${r2}`;
    input.shifts.forEach((s, i) => xlsxSet(ws3, r, 7 + i, { f: `COUNTIF(${rng},$A$${legendFirst + i})`, v: countsOf[p.id][s.code] || 0 }, sInt));
    xlsxSet(ws3, r, 7 + nS, { f: `COUNTIF(${rng},"U")`, v: countsOf[p.id].U || 0 }, sInt);
    xlsxSet(ws3, r, 8 + nS, { f: `COUNTIF(${rng},"K")`, v: countsOf[p.id].K || 0 }, sInt);
    ws3.rowH.set(r, 20);
  });
  const firstP = tHead + 1, lastP = tHead + input.staff.length, totR = lastP + 1;
  xlsxSet(ws3, totR, 1, tx("Gesamt"), sTotLabel);
  const sumOf = (fn) => input.staff.reduce((a, p) => a + fn(p), 0);
  xlsxSet(ws3, totR, 2, { f: `SUM(B${firstP}:B${lastP})`, v: round2(sumOf((p) => round2(stdOf[p.id]))) }, sNumTot);
  const sollTotal = round2(sumOf((p) => round2(input.targets[p.id] || 0)));
  const stdTotal = round2(sumOf((p) => round2(stdOf[p.id])));
  xlsxSet(ws3, totR, 3, { f: `SUM(C${firstP}:C${lastP})`, v: sollTotal }, sNumTot);
  xlsxSet(ws3, totR, 4, { f: `B${totR}-C${totR}`, v: round2(stdTotal - sollTotal) }, sDiffTot);
  xlsxSet(ws3, totR, 5, { f: `SUM(E${firstP}:E${lastP})`, v: sumOf((p) => input.satCount[p.id] || 0) }, sIntB);
  xlsxSet(ws3, totR, 6, { f: `SUM(F${firstP}:F${lastP})`, v: sumOf((p) => input.sunCount[p.id] || 0) }, sIntB);
  input.shifts.forEach((s, i) => { const L = xlsxCol(7 + i); xlsxSet(ws3, totR, 7 + i, { f: `SUM(${L}${firstP}:${L}${lastP})`, v: sumOf((p) => countsOf[p.id][s.code] || 0) }, sIntB); });
  [["U", 7 + nS], ["K", 8 + nS]].forEach(([code, c]) => { const L = xlsxCol(c); xlsxSet(ws3, totR, c, { f: `SUM(${L}${firstP}:${L}${lastP})`, v: sumOf((p) => countsOf[p.id][code] || 0) }, sIntB); });
  ws3.cf.push({ sqref: `D${firstP}:D${totR}`, rules: [{ op: "lessThan", val: "-5", dxf: dxfRed }, { op: "greaterThan", val: "5", dxf: dxfGreen }] });
  ws3.landscape = true;

  // ===== Sheet 4: Hinweise (only if there is something to say) =====
  const sheets = [ws1, ws2, ws3];
  const messages = [...(input.warnings || []).map((t) => ["Hinweis", t]), ...(input.notes || []).map((t) => ["Info", t])];
  if (messages.length) {
    const ws4 = xlsxSheet(tx("Hinweise"), "F59E0B");
    ws4.cols = [12, 110];
    xlsxSet(ws4, 1, 1, tx("Hinweise zum erstellten Plan"), sTitle); xlsxMerge(ws4, 1, 1, 1, 2, sTitle); ws4.rowH.set(1, 28);
    xlsxSet(ws4, 3, 1, tx("Art"), sHeadLeft); xlsxSet(ws4, 3, 2, tx("Text"), sHeadLeft);
    const sWarn = st.xf({ font: { b: true, color: "B45309" }, fill: "FEF3C7", border: box, al: { h: "left", v: "center" } });
    const sInfo = st.xf({ font: { color: "475569" }, fill: "F1F5F9", border: box, al: { h: "left", v: "center" } });
    const sMsg = st.xf({ border: box, al: { h: "left", v: "center", wrap: true } });
    messages.forEach(([kind, text], i) => { xlsxSet(ws4, 4 + i, 1, tx(kind), kind === "Hinweis" ? sWarn : sInfo); xlsxSet(ws4, 4 + i, 2, text, sMsg); });
    ws4.landscape = false;
    sheets.push(ws4);
  }
  return xlsxWorkbook(sheets, st);
}
function round2(n) { return Math.round(n * 100) / 100; } // keep exact (2 decimals) so cached values match Excel's own recalculation


// Delivers the generated workbook as a real .xlsx file. On phones/tablets it first tries the
// system share sheet (Save to Files, Numbers, Mail, ...), because embedded viewers often block
// plain downloads; everywhere else (and as a fallback) it is a normal browser download.
async function downloadXlsx(bytes, filename) {
  const mime = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
  const ua = navigator.userAgent || "";
  const isTouchDevice = /iPhone|iPad|iPod|Android/i.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  if (isTouchDevice && typeof File !== "undefined" && navigator.canShare && navigator.share) {
    try {
      const file = new File([bytes], filename, { type: mime });
      if (navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title: filename });
        return;
      }
    } catch (err) {
      if (err && err.name === "AbortError") return; // the user closed the share sheet
    }
  }
  const blob = new Blob([bytes], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

function LabShiftSchedulerInner() {
  const [monthValue, setMonthValue] = useState(todayMonthValue());
  const [staffList, setStaffList] = useState(() =>
    Array.from({ length: 9 }, (_, i) => ({ id: `s${i + 1}`, name: tx("Mitarbeiter {0}", i + 1), weeklyHours: 38.5, employmentType: "full", nightExempt: false, weekendExempt: false, isTeamLead: false, email: "" }))
  );
  const nextIdRef = useRef(10);
  const nextEntryIdRef = useRef(1);
  const [sickCoverOpen, setSickCoverOpen] = useState(false); // popup "Krankmeldung / Ausfall" (like Labor, 7 Nov 2026)
  const [sickCoverMsg, setSickCoverMsg] = useState("");
  const [sickInit, setSickInit] = useState(null); // { staffId, from, to } – pre-filled from the red box, rows highlighted
  const [perShiftCount, setPerShiftCount] = useState({ F: 2, S: 1 });
  // Einstellungen „Besetzung & Regeln“ (29 Nov 2026, saved per company in planner_settings, script 72)
  const [weekendCount, setWeekendCount] = useState({}); // key -> people on Sa/So/holiday (not set = as before)
  const [rotation, setRotation] = useState("mixed"); // "mixed" = täglich gemischt, "weekly" = Früh → Spät → Nacht je Woche
  const [oncallCfg, setOncallCfg] = useState({}); // key -> { kind: "home" | "site", workPct, payMode: "pct" | "flat", payValue }
  const [settingsState, setSettingsState] = useState({ s: "idle", msg: "" }); // idle | saving | saved | error
  // F/S keep one special built-in rule between them (no Frühdienst the morning right after a
  // Spätdienst) — label/time fully editable, but the key/role stays fixed so that rule keeps
  // working. Night rotation is NOT tied to a fixed key anymore — see dayShiftDefs below.
  // Spätdienst is NOT preset in the general planner (many practices only have one shift);
  // "+ Spätdienst" switches it on, a saved plan that has one switches it on by itself.
  const [useLate, setUseLate] = useState(false);
  const [specialShifts, setSpecialShifts] = useState(() => ({
    // default names only for a brand-new planner; afterwards the company's own names are used
    F: { label: getLang() === "en" ? "Early shift" : "Frühdienst", time: "06:00-14:00" },
    S: { label: getLang() === "en" ? "Late shift" : "Spätdienst", time: "13:30-22:00" },
  }));
  // Every other shift is fully user-defined: add/remove/rename/retime freely, each either
  // "daily" or a monthly "quota", and each optionally flagged requiresRestAfter — that flag is
  // what used to be hardcoded to a single "Nachtdienst" slot. Now ANY shift (named whatever the
  // supervisor wants, and there can be none, one, or several) can carry it: once checked, the
  // full night-style treatment applies — 2-4 day blocks, mandatory 2-day rest after, a cooldown
  // before the same person cycles back onto it, and weekend Sat/Sun continuity.
  const [dayShiftDefs, setDayShiftDefs] = useState([]);
  const [holidays, setHolidays] = useState([]); // array of day numbers
  const [editMode, setEditMode] = useState(false); // true only after a saved month was opened with "Plan bearbeiten"
  const [baseline, setBaseline] = useState(null); // published version of the opened month: "day|shiftKey" -> [staffIds]
  const [leaveEntries, setLeaveEntries] = useState([]); // {id, staffId, days}
  const [sickEntries, setSickEntries] = useState([]); // {id, staffId, days}
  const [leaveDraft, setLeaveDraft] = useState({ staffId: "", days: "" });
  const [sickDraft, setSickDraft] = useState({ staffId: "", days: "" });
  const [wishEntries, setWishEntries] = useState([]); // {id, staffId, days, shiftType}
  const [wishDraft, setWishDraft] = useState({ staffId: "", days: "", shiftType: "F" });
  const [schedule, setSchedule] = useState(null); // {days, hours, satCount, sunCount, target, warnings}
  // Entwurf: the plan on screen is only a draft. savedDays = how the plan is stored in the database right now
  // (opened with „Plan laden“, „Zwischenspeichern“ or „Veröffentlichen“). Anything else is an unsaved change.
  const [savedDays, setSavedDays] = useState(null);
  // Mehrere Standorte (only this planner, Skript 32): company mode „Mehrere Einsatzorte“, the places, their shifts
  // (shift_definitions with location_id) and the teams (location_team) of the months around the one on screen.
  const [locMulti, setLocMulti] = useState(false);
  const [locations, setLocations] = useState([]);
  const [locShifts, setLocShifts] = useState([]);
  const [teams, setTeams] = useState([]);
  const [locBump, setLocBump] = useState(0);
  const [placeTab, setPlaceTab] = useState("all"); // plan table: "all" or a location id
  const [generateError, setGenerateError] = useState(null);
  const [freiWishByStaff, setFreiWishByStaff] = useState({}); // staffId -> Set(day) for "Frei" wishes
  const [copyState, setCopyState] = useState("idle");
  const [excelState, setExcelState] = useState("idle");
  const [genBusy, setGenBusy] = useState(false);
  const [genInfo, setGenInfo] = useState(null);
  // "↶ Rückgängig": earlier states of the plan on the screen (only this browser tab, before publishing)
  const undoRef = useRef([]);
  const [undoCount, setUndoCount] = useState(0);
  const [undoMsg, setUndoMsg] = useState(""); // { at, changed, first } shown under the generate button
  const [printState, setPrintState] = useState("idle"); // Drucken / PDF button
  const [emailTableState, setEmailTableState] = useState("idle"); // idle | copied
  const [balances, setBalances] = useState({}); // name(trimmed) -> { hours, satDeficit, sunDeficit, nightDeficit }
  const [balancesLoaded, setBalancesLoaded] = useState(false);
  const dbBalanceRef = useRef(false); // true when the saldo comes from the database (company login)
  const [balanceBump, setBalanceBump] = useState(0);
  const [saveState, setSaveState] = useState("idle"); // idle | saving | saved | error
  const [saveErrorMsg, setSaveErrorMsg] = useState("");
  const [archiveList, setArchiveList] = useState([]); // [{monthValue, staffCount, savedAt}]
  const [archiveState, setArchiveState] = useState("idle"); // idle | saving | saved | error
  const [archiveErrorMsg, setArchiveErrorMsg] = useState("");
  const [viewingArchive, setViewingArchive] = useState(null); // loaded archived month data, or null

  async function refreshArchiveList() {
    try {
      const listRes = await storage.list("schedule-archive:");
      const keys = listRes?.keys || [];
      const entries = [];
      for (const key of keys) {
        try {
          const res = await storage.get(key);
          if (res && res.value) {
            const parsed = JSON.parse(res.value);
            entries.push({ monthValue: parsed.monthValue, staffCount: (parsed.staff || []).length, savedAt: parsed.savedAt });
          }
        } catch (_) { /* skip unreadable key */ }
      }
      entries.sort((a, b) => (a.monthValue < b.monthValue ? 1 : -1)); // newest first
      setArchiveList(entries);
    } catch (_) { /* ignore */ }
  }

  useEffect(() => {
    let cancelled = false;
    async function loadBalances() {
      try {
        const listRes = await storage.list("staff-balance:");
        const keys = listRes?.keys || [];
        const map = {};
        for (const key of keys) {
          try {
            const res = await storage.get(key);
            if (res && res.value) {
              const parsed = JSON.parse(res.value);
              const name = parsed.name || key.slice("staff-balance:".length);
              map[name] = {
                hours: parsed.balance || 0,
                satDeficit: parsed.satDeficit || 0,
                sunDeficit: parsed.sunDeficit || 0,
                nightDeficit: parsed.nightDeficit || 0,
              };
            }
          } catch (_) { /* skip unreadable key */ }
        }
        if (!cancelled && !dbBalanceRef.current) { setBalances(map); setBalancesLoaded(true); }
      } catch (_) {
        if (!cancelled) setBalancesLoaded(true);
      }
    }
    loadBalances();
    refreshArchiveList();
    return () => { cancelled = true; };
  }, []);

  // One combined action: archive the month AND carry forward everyone's shortfall (hours,
  // weekend days, night shifts) automatically — so next month's generation picks it up on its
  // own, without a separate step that's easy to forget.
  // a month can only be closed when it is over (from the 1st of the next month; also enforced in the database, script 38)
  function isMonthOver() { return new Date() >= new Date(year, monthIdx + 1, 1); } // a function: year/monthIdx are declared further down
  async function finalizeMonth() {
    if (!schedule) return;
    if (!isMonthOver()) return;
    setArchiveState("saving");
    setArchiveErrorMsg("");
    setSaveErrorMsg("");
    try {
      const payload = {
        monthValue,
        savedAt: new Date().toISOString(),
        staff: staffList.map((s) => ({ id: s.id, name: s.name })),
        days: schedule.days,
        hours: schedule.hours,
        satCount: schedule.satCount,
        sunCount: schedule.sunCount,
        targetOf: schedule.targetOf,
      };
      await storage.set(`schedule-archive:${monthValue}`, JSON.stringify(payload));
      await refreshArchiveList();

      // Fair-share night count this month, among staff actually eligible for nights, used as the
      // benchmark for next month's night-count catch-up.
      const nightEligible = staffList.filter((s) => !s.nightExempt);
      const nightCountOf = {};
      // "Night" here means any shift flagged requiresRestAfter (there may be none, one, or several).
      staffList.forEach((s) => {
        nightCountOf[s.id] = schedule.days.filter((d) => restRequiringKeys.some((k) => (d.shifts[k] || []).includes(s.id))).length;
      });
      const avgNightCount = nightEligible.length > 0 ? nightEligible.reduce((sum, s) => sum + nightCountOf[s.id], 0) / nightEligible.length : 0;

      // contract hours of THIS month (without the saldo, which is already part of targetOf)
      const lm = buildLeaveMap();
      const contractOf = (x) => monthTarget(x, totalDays, lm, closedSet, openCount, halfMap);
      const openSat = schedule.days.filter((d) => d.weekday === 6 && !closedSet.has(d.day)).length;
      const openSun = schedule.days.filter((d) => d.weekday === 0 && !closedSet.has(d.day)).length;

      if (orgCtx) {
        // company login: one row per person and month in the database (pressing again overwrites the month)
        const rows = staffList.filter((x) => /^[0-9a-f-]{36}$/i.test(String(x.id))).map((x) => ({ // only people saved in the database
          staff_id: x.id,
          contract_hours: Math.round(contractOf(x) * 100) / 100,
          planned_hours: Math.round((schedule.hours[x.id] || 0) * 100) / 100,
          sat_short: x.weekendExempt || openSat < 2 ? 0 : Math.max(0, 2 - (schedule.satCount[x.id] || 0)),
          sun_short: x.weekendExempt || openSun < 2 ? 0 : Math.max(0, 2 - (schedule.sunCount[x.id] || 0)),
          night_short: x.nightExempt ? 0 : Math.round(Math.max(0, avgNightCount - nightCountOf[x.id]) * 100) / 100,
        }));
        const { error: balErr } = await orgCtx.supabase.rpc("save_month_balances", { p_org: orgCtx.orgId, p_year: year, p_month: monthIdx + 1, p_rows: rows });
        if (balErr) throw new Error(tx("Saldo nicht gespeichert: ") + balErr.message);
        setBalanceBump((b) => b + 1);
        setArchiveState("saved");
        setSaveState("saved");
        setTimeout(() => { setArchiveState("idle"); setSaveState("idle"); }, 2500);
        return;
      }

      const updated = { ...balances };
      for (const s of staffList) {
        const name = s.name.trim();
        if (!name) continue;
        const actual = schedule.hours[s.id] || 0;
        const target = contractOf(s);
        const prev = balances[name] || { hours: 0, satDeficit: 0, sunDeficit: 0, nightDeficit: 0 };
        const newHours = prev.hours + (target - actual); // positive = worked less than the contract, owed hours
        const newSatDeficit = s.weekendExempt ? 0 : prev.satDeficit + Math.max(0, 2 - (schedule.satCount[s.id] || 0));
        const newSunDeficit = s.weekendExempt ? 0 : prev.sunDeficit + Math.max(0, 2 - (schedule.sunCount[s.id] || 0));
        const newNightDeficit = s.nightExempt ? 0 : prev.nightDeficit + Math.max(0, avgNightCount - nightCountOf[s.id]);
        const entry = { hours: newHours, satDeficit: newSatDeficit, sunDeficit: newSunDeficit, nightDeficit: newNightDeficit };
        updated[name] = entry;
        await storage.set(`staff-balance:${sanitizeKey(name)}`, JSON.stringify({ name, balance: entry.hours, satDeficit: entry.satDeficit, sunDeficit: entry.sunDeficit, nightDeficit: entry.nightDeficit, month: monthValue }));
      }
      setBalances(updated);
      setArchiveState("saved");
      setSaveState("saved");
      setTimeout(() => { setArchiveState("idle"); setSaveState("idle"); }, 2500);
    } catch (err) {
      setArchiveState("error");
      setSaveState("error");
      const msg = (err && err.message) || String(err);
      setArchiveErrorMsg(msg);
      setSaveErrorMsg(msg);
    }
  }

  async function loadArchivedMonth(mv) {
    try {
      const res = await storage.get(`schedule-archive:${mv}`);
      if (res && res.value) setViewingArchive(JSON.parse(res.value));
    } catch (_) { /* ignore */ }
  }

  async function deleteArchivedMonth(mv) {
    try {
      await storage.delete(`schedule-archive:${mv}`);
      if (viewingArchive?.monthValue === mv) setViewingArchive(null);
      await refreshArchiveList();
    } catch (_) { /* ignore */ }
  }

  // (Balance-saving is now part of finalizeMonth(), which also archives the month in one action.)
  async function resetBalances() {
    try {
      const listRes = await storage.list("staff-balance:");
      const keys = listRes?.keys || [];
      for (const key of keys) {
        try { await storage.delete(key); } catch (_) {}
      }
      setBalances({});
    } catch (_) { /* ignore */ }
  }

  const [year, month0] = monthValue.split("-").map((n) => parseInt(n, 10));
  const monthIdx = month0 - 1;
  const totalDays = daysInMonth(year, monthIdx);
  const holidaySet = useMemo(() => new Set(holidays.filter((h) => h <= totalDays)), [holidays, totalDays]);

  const orgCtx = React.useContext(OrgContext);
  dbBalanceRef.current = !!orgCtx;
  sollCtx.contract = !!(orgCtx && (orgCtx.features || []).includes("soll_vertrag")); sollCtx.year = year; sollCtx.monthIdx = monthIdx;
  // saldo of each person (by id) for the generator and the summary
  function carryMap() {
    const m = {};
    staffList.forEach((s) => { m[s.id] = balances[s.name.trim()] || { hours: 0, satDeficit: 0, sunDeficit: 0, nightDeficit: 0 }; });
    return m;
  }
  // With a company login the saldo comes from the database (staff_month_balance, script 12):
  // sum of all months BEFORE the month on screen. Without the script it falls back to "no saldo".
  // ---- Vorläufiger Übertrag (8 Nov 2026) ----
  // The next month is usually planned in the middle of the current one, but a month can only be closed when it is over
  // (script 38). So, if the month before the one on screen is not closed yet, its carry is estimated from its PUBLISHED
  // plan (planned hours vs. contract, Sa/So/Nacht) – same formulas as "Monat abschließen". When that month is closed
  // later, the real values replace this automatically.
  const [provisionalPrev, setProvisionalPrev] = useState(null); // month key (year*12+month) or null
  async function provisionalPrevRows(prevKey) {
    const py = Math.floor(prevKey / 12), pm = prevKey % 12;
    const pad = (n) => String(n).padStart(2, "0");
    const total = new Date(py, pm + 1, 0).getDate();
    const first = `${py}-${pad(pm + 1)}-01`, last = `${py}-${pad(pm + 1)}-${pad(total)}`;
    const sb = orgCtx.supabase, org = orgCtx.orgId;
    const [sh, rq, ab] = await Promise.all([
      fetchAll(() => sb.from("scheduled_shifts").select("staff_id, shift_date, shift_key").eq("org_id", org).eq("status", "published").gte("shift_date", first).lte("shift_date", last)),
      sb.from("requests").select("staff_id, date_from, date_to").eq("org_id", org).eq("status", "approved").lte("date_from", last).gte("date_to", first),
      sb.from("attendance_absences").select("staff_id, work_date, kind, voided_at").eq("org_id", org).gte("work_date", first).lte("work_date", last),
    ]);
    if (!sh || !sh.length) return [];
    const people = staffList.filter((x) => /^[0-9a-f-]{36}$/i.test(String(x.id)));
    const leaveMap = {};
    people.forEach((x) => { leaveMap[x.id] = new Set(); });
    ((rq && rq.data) || []).forEach((r) => {
      if (!leaveMap[r.staff_id]) return;
      const a = r.date_from < first ? 1 : Number(r.date_from.slice(8, 10)), b = r.date_to > last ? total : Number(r.date_to.slice(8, 10));
      for (let d = a; d <= b; d++) leaveMap[r.staff_id].add(d);
    });
    ((ab && ab.data) || []).forEach((x) => { if (!x.voided_at && x.kind !== "unentschuldigt" && leaveMap[x.staff_id]) leaveMap[x.staff_id].add(Number(String(x.work_date).slice(8, 10))); });
    const days = [];
    for (let d = 1; d <= total; d++) days.push({ day: d, weekday: new Date(py, pm, d).getDay(), shifts: {} });
    sh.forEach((x) => { const d = days[Number(String(x.shift_date).slice(8, 10)) - 1]; if (d) (d.shifts[x.shift_key] || (d.shifts[x.shift_key] = [])).push(x.staff_id); });
    const hol = holidaysOf(py);
    const closedPrev = new Set(), halfPrev = {};
    days.forEach((d) => {
      const iso = `${py}-${pad(pm + 1)}-${pad(d.day)}`;
      if (!openWeekdays.includes(d.weekday) || (closedOnHolidays && hol[iso])) closedPrev.add(d.day);
      else if (halfWeekdays[d.weekday]) halfPrev[d.day] = halfWeekdays[d.weekday];
    });
    const hours = {}, sat = {}, sun = {}, nightOf = {};
    people.forEach((x) => { hours[x.id] = 0; sat[x.id] = 0; sun[x.id] = 0; nightOf[x.id] = 0; });
    days.forEach((d) => Object.keys(d.shifts).forEach((k) => d.shifts[k].forEach((id) => {
      if (!(id in hours)) return;
      hours[id] += shiftHours[k] || 0;
      if (d.weekday === 6) sat[id]++;
      if (d.weekday === 0) sun[id]++;
      if (restRequiringKeys.includes(k)) nightOf[id]++;
    })));
    const elig = people.filter((x) => !x.nightExempt);
    const avgN = elig.length ? elig.reduce((t, x) => t + nightOf[x.id], 0) / elig.length : 0;
    const openSat = days.filter((d) => d.weekday === 6 && !closedPrev.has(d.day)).length, openSun = days.filter((d) => d.weekday === 0 && !closedPrev.has(d.day)).length;
    const saved = { ...sollCtx }; sollCtx.year = py; sollCtx.monthIdx = pm;
    try {
      return people.map((x) => ({
        staff_id: x.id, year: py, month: pm + 1,
        contract_hours: Math.round(monthTarget(x, total, leaveMap, closedPrev, openCount, halfPrev) * 100) / 100,
        planned_hours: Math.round(hours[x.id] * 100) / 100,
        sat_short: x.weekendExempt || openSat < 2 ? 0 : Math.max(0, 2 - sat[x.id]),
        sun_short: x.weekendExempt || openSun < 2 ? 0 : Math.max(0, 2 - sun[x.id]),
        night_short: x.nightExempt ? 0 : Math.round(Math.max(0, avgN - nightOf[x.id]) * 100) / 100,
      }));
    } finally { Object.assign(sollCtx, saved); }
  }
  const staffIdKey = staffList.map((s) => s.id + ":" + s.name).join("|");
  useEffect(() => {
    if (!orgCtx) return undefined;
    let cancelled = false;
    (async () => {
      let rows = [];
      try { rows = await fetchAll(() => orgCtx.supabase.from("staff_month_balance").select("staff_id, year, month, contract_hours, planned_hours, sat_short, sun_short, night_short").eq("org_id", orgCtx.orgId)); }
      catch (_) { rows = []; } // script 12 not run yet: no saldo
      if (cancelled) return;
      // Überstunden-Auszahlung (lib/overtime.js): paid hours are taken off the saldo, as in the Stundenzettel
      let mode = "konto", payouts = [];
      try {
        const og = await orgCtx.supabase.from("organizations").select("overtime_settings").eq("id", orgCtx.orgId);
        mode = overtimeMode(og.data && og.data[0] ? og.data[0].overtime_settings : null);
        if (mode === "gemischt") payouts = await fetchAll(() => orgCtx.supabase.from("overtime_payouts").select("staff_id, year, month, hours, voided_at").eq("org_id", orgCtx.orgId));
      } catch (_) { mode = "konto"; payouts = []; }
      if (cancelled) return;
      // previous month not closed yet -> provisional carry from its published plan (see provisionalPrevRows)
      const prevKey = year * 12 + monthIdx - 1;
      let prov = [];
      if (!rows.some((x) => x.year * 12 + (x.month - 1) === prevKey)) {
        try { prov = await provisionalPrevRows(prevKey); } catch (_) { prov = []; }
        if (cancelled) return;
      }
      setProvisionalPrev(prov.length ? prevKey : null);
      rows = rows.concat(prov);
      const nowKey = year * 12 + monthIdx;
      const byId = {};
      const rowsOf = {};
      rows.forEach((x) => {
        if (x.year * 12 + (x.month - 1) >= nowKey) return; // only earlier months
        (rowsOf[x.staff_id] || (rowsOf[x.staff_id] = [])).push(x);
        const b = byId[x.staff_id] || (byId[x.staff_id] = { hours: 0, satDeficit: 0, sunDeficit: 0, nightDeficit: 0 });
        b.satDeficit += Number(x.sat_short) || 0; b.sunDeficit += Number(x.sun_short) || 0; b.nightDeficit += Number(x.night_short) || 0;
      });
      // Zeitkonto zum Start (staff_start_balance, script 42) counts before the first month – also for people without closed months
      let startOf = {};
      try {
        const stb = await orgCtx.supabase.from("staff_start_balance").select("staff_id, minutes").eq("org_id", orgCtx.orgId);
        if (!stb.error) (stb.data || []).forEach((x) => { startOf[x.staff_id] = Number(x.minutes) || 0; });
      } catch (_) { startOf = {}; }
      if (cancelled) return;
      Object.keys(startOf).forEach((id) => { if (!byId[id] && startOf[id]) byId[id] = { hours: 0, satDeficit: 0, sunDeficit: 0, nightDeficit: 0 }; });
      Object.keys(byId).forEach((id) => { byId[id].hours = planCarryHours(rowsOf[id], nowKey, mode, payoutMinutesByMonth(payouts, id), startOf[id] || 0); });
      const byName = {};
      staffList.forEach((s) => { if (byId[s.id]) byName[s.name.trim()] = byId[s.id]; });
      setBalances(byName); setBalancesLoaded(true);
    })();
    return () => { cancelled = true; };
  }, [orgCtx, year, monthIdx, staffIdKey, balanceBump]); // eslint-disable-line react-hooks/exhaustive-deps
  // ---- Öffnungstage & Betriebsschließung ----
  // open weekdays + "closed on holidays" belong to the company (database: organizations), the closed
  // days of one month (e.g. Betriebsurlaub 24-31) to that month (database: month_closures).
  // On closed days the generator plans nobody. Changing them never changes a plan by itself.
  const [openWeekdays, setOpenWeekdays] = useState([0, 1, 2, 3, 4, 5, 6]);
  const [closedOnHolidays, setClosedOnHolidays] = useState(false);
  const [monthClosed, setMonthClosed] = useState([]);
  const [monthClosedText, setMonthClosedText] = useState("");
  const [openingMsg, setOpeningMsg] = useState("");
  const [closedMsg, setClosedMsg] = useState("");
  // half days: weekday -> "am" (nur vormittags) / "pm" (nur nachmittags); shift -> part of the day (manual choice)
  const [halfWeekdays, setHalfWeekdays] = useState({});
  const [shiftPartChoice, setShiftPartChoice] = useState({});
  const [monthAm, setMonthAm] = useState([]);
  const [monthPm, setMonthPm] = useState([]);
  const [monthAmText, setMonthAmText] = useState("");
  const [monthPmText, setMonthPmText] = useState("");
  const openCount = openWeekdays.reduce((n, wd) => n + (halfWeekdays[wd] ? 0.5 : 1), 0) || 7; // half day = half
  const closedSet = useMemo(() => {
    const set = new Set();
    for (let d = 1; d <= totalDays; d++) {
      const wd = new Date(year, monthIdx, d).getDay();
      if (!openWeekdays.includes(wd) || (closedOnHolidays && holidaySet.has(d)) || monthClosed.includes(d)) set.add(d);
    }
    return set;
  }, [openWeekdays, closedOnHolidays, monthClosed, holidaySet, totalDays, year, monthIdx]);
  const canEditOpening = !orgCtx || orgCtx.role === "owner" || orgCtx.role === "supervisor";

  useEffect(() => {
    if (!orgCtx) return undefined;
    let cancelled = false;
    (async () => {
      let r = await orgCtx.supabase.from("organizations").select("open_weekdays, closed_on_holidays, half_day_config").eq("id", orgCtx.orgId);
      if (r.error) r = await orgCtx.supabase.from("organizations").select("open_weekdays, closed_on_holidays").eq("id", orgCtx.orgId); // script 13 not run yet
      if (cancelled || r.error || !r.data || !r.data[0]) return; // script 10 not run yet: all days open, as before
      const ow = r.data[0].open_weekdays;
      if (Array.isArray(ow) && ow.length > 0) setOpenWeekdays(ow.map(Number));
      setClosedOnHolidays(!!r.data[0].closed_on_holidays);
      const cfg = r.data[0].half_day_config || {};
      setHalfWeekdays(cfg.weekdays || {});
      setShiftPartChoice(cfg.shifts || {});
    })();
    return () => { cancelled = true; };
  }, [orgCtx]);

  useEffect(() => {
    setMonthClosed([]); setMonthClosedText(""); setClosedMsg("");
    setMonthAm([]); setMonthPm([]); setMonthAmText(""); setMonthPmText("");
    if (!orgCtx) return undefined;
    let cancelled = false;
    (async () => {
      let r = await orgCtx.supabase.from("month_closures").select("days, am_days, pm_days").eq("org_id", orgCtx.orgId).eq("year", year).eq("month", monthIdx + 1);
      if (r.error) r = await orgCtx.supabase.from("month_closures").select("days").eq("org_id", orgCtx.orgId).eq("year", year).eq("month", monthIdx + 1);
      if (cancelled || r.error) return;
      const row = (r.data && r.data[0]) || {};
      const list = row.days || [];
      setMonthClosed(list.map(Number));
      setMonthClosedText(formatDayList(list));
      setMonthAm((row.am_days || []).map(Number)); setMonthAmText(formatDayList(row.am_days || []));
      setMonthPm((row.pm_days || []).map(Number)); setMonthPmText(formatDayList(row.pm_days || []));
    })();
    return () => { cancelled = true; };
  }, [orgCtx, year, monthIdx]);

  async function saveOpening(nextOpen, nextHol, nextHalf = halfWeekdays, nextParts = shiftPartChoice) {
    const sorted = [...new Set(nextOpen)].sort((a, b) => a - b);
    if (sorted.length === 0) { setOpeningMsg("Mindestens ein Tag muss geöffnet sein."); return; }
    const half = {}; Object.keys(nextHalf).forEach((wd) => { if (sorted.includes(Number(wd))) half[wd] = nextHalf[wd]; }); // closed days have no half
    setOpenWeekdays(sorted); setClosedOnHolidays(nextHol); setHalfWeekdays(half); setShiftPartChoice(nextParts);
    if (!orgCtx) return;
    setOpeningMsg("Moment …");
    const { error } = await orgCtx.supabase.rpc("set_opening_days", { p_org: orgCtx.orgId, p_open_weekdays: sorted, p_closed_on_holidays: nextHol, p_half_day_config: { weekdays: half, shifts: nextParts } });
    if (error) { setOpeningMsg("Nicht gespeichert: " + error.message); return; }
    setOpeningMsg("Gespeichert ✓");
    setTimeout(() => setOpeningMsg((m) => (m === "Gespeichert ✓" ? "" : m)), 2500);
  }

  // one click = next state: ganztags -> nur vormittags -> nur nachmittags -> geschlossen -> ganztags
  function cycleWeekday(wd) {
    const open = openWeekdays.includes(wd), mode = halfWeekdays[wd];
    const half = { ...halfWeekdays };
    if (open && !mode) { half[wd] = "am"; return saveOpening(openWeekdays, closedOnHolidays, half); }
    if (open && mode === "am") { half[wd] = "pm"; return saveOpening(openWeekdays, closedOnHolidays, half); }
    if (open && mode === "pm") {
      delete half[wd];
      if (openWeekdays.length === 1) { setOpeningMsg("Mindestens ein Tag muss geöffnet sein."); return saveOpening(openWeekdays, closedOnHolidays, half); }
      return saveOpening(openWeekdays.filter((x) => x !== wd), closedOnHolidays, half);
    }
    delete half[wd];
    return saveOpening([...openWeekdays, wd], closedOnHolidays, half);
  }

  async function saveMonthClosed() {
    const list = [...parseDayList(monthClosedText, totalDays)].sort((a, b) => a - b);
    const am = [...parseDayList(monthAmText, totalDays)].filter((d) => !list.includes(d)).sort((a, b) => a - b);
    const pm = [...parseDayList(monthPmText, totalDays)].filter((d) => !list.includes(d) && !am.includes(d)).sort((a, b) => a - b);
    const bad = (txt, l) => txt.trim() && l.length === 0;
    if (bad(monthClosedText, list) || bad(monthAmText, am) || bad(monthPmText, pm)) { setClosedMsg("Bitte Tage wie 24-31 oder 3,4,5 eingeben."); return; }
    setMonthClosed(list); setMonthClosedText(formatDayList(list));
    setMonthAm(am); setMonthAmText(formatDayList(am)); setMonthPm(pm); setMonthPmText(formatDayList(pm));
    if (!orgCtx) { setClosedMsg(list.length || am.length || pm.length ? "Übernommen ✓" : ""); return; }
    setClosedMsg("Moment …");
    const { error } = await orgCtx.supabase.rpc("set_month_closed_days", { p_org: orgCtx.orgId, p_year: year, p_month: monthIdx + 1, p_days: list, p_am_days: am, p_pm_days: pm });
    if (error) { setClosedMsg("Nicht gespeichert: " + error.message); return; }
    setClosedMsg("Gespeichert ✓");
    setTimeout(() => setClosedMsg((m) => (m === "Gespeichert ✓" ? "" : m)), 2500);
  }

  // ---- Mehrere Standorte: released by /admin (feature einsatzorte_standorte) AND switched on by the company ----
  const locAllowed = !!(orgCtx && (orgCtx.features || []).includes("einsatzorte_standorte"));
  const multiOn = !!(locAllowed && locMulti);
  const canManagePlaces = !!(orgCtx && ["owner", "supervisor"].includes(orgCtx.role));
  const locById = useMemo(() => Object.fromEntries(locations.map((l) => [l.id, l])), [locations]);
  // the shifts on the plan: active shifts of active places, place by place
  const placeShifts = useMemo(() => {
    if (!multiOn) return [];
    const order = Object.fromEntries(locations.map((l, i) => [l.id, i]));
    return locShifts.filter((x) => x.active && locById[x.location_id] && locById[x.location_id].active)
      .sort((a, b) => (order[a.location_id] - order[b.location_id]) || (a.sort_order - b.sort_order));
  }, [multiOn, locShifts, locations, locById]);
  const placeShiftByKey = useMemo(() => Object.fromEntries(placeShifts.map((x) => [x.key, x])), [placeShifts]);
  // wanted people for a shift of a place on a day (weekday / weekend+holiday count; closed day = 0)
  const wantOn = (d, key) => {
    const x = placeShiftByKey[key];
    if (!x || closedSet.has(d.day)) return 0;
    return (d.isWeekend || d.isHoliday) ? (x.count_weekend || 0) : (x.count_weekday || 0);
  };
  // team: is this person in the team of the place of this shift on that day?
  const teamSet = useMemo(() => new Set(teams.map((t) => `${t.location_id}|${t.staff_id}|${t.period_start}`)), [teams]);
  const inTeam = (key, staffId, dayNum) => {
    const x = placeShiftByKey[key]; const loc = x && locById[x.location_id];
    return !!loc && teamSet.has(`${loc.id}|${staffId}|${periodStartOf(loc, year, monthIdx, dayNum)}`);
  };
  multiCtx.on = multiOn; multiCtx.inTeam = multiOn ? inTeam : null;
  multiCtx.times = {};
  placeShifts.forEach((x) => { const t = (v) => { const [a, b] = String(v).split(":"); return (+a || 0) * 60 + (+b || 0); }; multiCtx.times[x.key] = { s: t(x.start_time), e: t(x.end_time) }; });

  // Derived from specialShifts + dayShiftDefs: everything the algorithm and UI need in one place.
  // F/S keep the SAME internal keys (so their adjacency rule keeps working) but fully editable
  // label/time; every other shift — including anything flagged requiresRestAfter — is a freely
  // add/remove/editable entry in dayShiftDefs.
  const shiftMeta = useMemo(() => {
    const meta = {};
    if (multiOn) { // Mehrere Standorte: only the shifts of the places, „N1 · Früh“, one colour per place
      const locIdx = Object.fromEntries(locations.map((l, i) => [l.id, i]));
      placeShifts.forEach((x) => {
        const time = `${String(x.start_time).slice(0, 5)}-${String(x.end_time).slice(0, 5)}`;
        meta[x.key] = {
          label: placeLabel(locById[x.location_id], x.label), time, hours: computeShiftHours(time), frequency: "daily", requiresRestAfter: !!x.requires_rest_after,
          locationId: x.location_id, ...SHIFT_COLOR_PALETTE[(locIdx[x.location_id] || 0) % SHIFT_COLOR_PALETTE.length],
        };
      });
      return meta;
    }
    ["F", "S"].forEach((key, i) => {
      const def = specialShifts[key];
      meta[key] = { label: def.label, time: def.time, hours: computeShiftHours(def.time), ...SHIFT_COLOR_PALETTE[i % SHIFT_COLOR_PALETTE.length] };
    });
    dayShiftDefs.forEach((def, i) => {
      meta[def.key] = {
        label: def.label, time: def.time, hours: oncallCfg[def.key] && def.frequency !== "quota" ? oncallSpanHours(def.time) : computeShiftHours(def.time),
        frequency: def.frequency, quotaCount: def.quotaCount, preferLead: def.preferLead, requiresRestAfter: def.requiresRestAfter,
        ...SHIFT_COLOR_PALETTE[(i + 2) % SHIFT_COLOR_PALETTE.length],
      };
    });
    return meta;
  }, [specialShifts, dayShiftDefs, multiOn, placeShifts, locations, locById, oncallCfg]);
  // which part of a half day each shift belongs to: manual choice, else start before 12:00 = morning
  const shiftParts = useMemo(() => {
    const parts = {};
    Object.keys(shiftMeta).forEach((k) => {
      const m = String(shiftMeta[k].time || "").match(/^(\d{1,2})/);
      parts[k] = shiftPartChoice[k] || (m && Number(m[1]) < 12 ? "am" : "pm");
    });
    return parts;
  }, [shiftMeta, shiftPartChoice]);
  // day of this month -> "am" / "pm" (a single-day setting of the month wins over the weekday)
  const halfMap = useMemo(() => {
    const map = {};
    for (let d = 1; d <= totalDays; d++) {
      if (closedSet.has(d)) continue;
      if (monthAm.includes(d)) map[d] = "am";
      else if (monthPm.includes(d)) map[d] = "pm";
      else { const wd = new Date(year, monthIdx, d).getDay(); if (halfWeekdays[wd]) map[d] = halfWeekdays[wd]; }
    }
    return map;
  }, [closedSet, monthAm, monthPm, halfWeekdays, totalDays, year, monthIdx]);
  const blockedHalf = (dayNum, key) => !!halfMap[dayNum] && !!shiftParts[key] && shiftParts[key] !== halfMap[dayNum];
  // hours that count for the hour goal: Bereitschaft only with its „zählt als Arbeitszeit“ share
  const shiftHours = useMemo(() => {
    const h = {};
    Object.keys(shiftMeta).forEach((k) => { const oc = !multiOn && oncallCfg[k]; h[k] = oc ? shiftMeta[k].hours * Math.max(0, Math.min(100, Number(oc.workPct) || 0)) / 100 : shiftMeta[k].hours; });
    return h;
  }, [shiftMeta, oncallCfg, multiOn]);
  const shiftLabels = useMemo(() => {
    const l = {};
    Object.keys(shiftMeta).forEach((k) => { l[k] = shiftMeta[k].label; });
    return l;
  }, [shiftMeta]);
  // Display/column order: Frühdienst, then every user-defined shift (including rest-requiring
  // ones) in their own order, then Spätdienst.
  // Shifts flagged requiresRestAfter (night-style) go AFTER Spätdienst, like a night shift would
  // on a printed roster; every other custom shift sits between Früh and Spät.
  const restRequiringKeys = useMemo(() => (multiOn ? placeShifts.filter((x) => x.requires_rest_after).map((x) => x.key) : dayShiftDefs.filter((d) => d.requiresRestAfter && d.frequency !== "quota" && !oncallCfg[d.key]).map((d) => d.key)), [dayShiftDefs, multiOn, placeShifts, oncallCfg]);
  const dayOrderedKeys = useMemo(
    () => {
      if (multiOn) return placeShifts.map((x) => x.key);
      const oc = dayShiftDefs.filter((d) => d.frequency !== "quota" && oncallCfg[d.key]).map((d) => d.key); // Bereitschaft at the end
      return ["F", ...dayShiftDefs.filter((d) => !restRequiringKeys.includes(d.key) && !oc.includes(d.key)).map((d) => d.key), ...(useLate ? ["S"] : []), ...restRequiringKeys, ...oc];
    },
    [dayShiftDefs, restRequiringKeys, useLate, multiOn, placeShifts, oncallCfg]
  );
  // Short, unique display code per shift for the compact "nach Mitarbeiter" grid (F and S keep
  // their letters; custom shifts get a code derived from their name instead of their internal key).
  const shiftCodes = useMemo(() => {
    if (multiOn) { // „N1F“: code of the place + first letter(s) of the shift, unique
      const codes = {}; const used = new Set(["U", "K"]);
      placeShifts.forEach((x) => {
        const pc = (locById[x.location_id] && locById[x.location_id].code) || "?";
        const letters = String(x.label || "").replace(/[^A-Za-zÄÖÜäöüß]/g, "").toUpperCase() || "X";
        let len = 1; let code = pc + letters.slice(0, 1);
        while (used.has(code) && len < letters.length) { len++; code = pc + letters.slice(0, len); }
        let n = 2; const base = code; while (used.has(code)) { code = base + n; n++; }
        used.add(code); codes[x.key] = code;
      });
      return codes;
    }
    const codes = { F: "F", S: "S" };
    const used = new Set(["F", "S", "U", "K"]);
    dayShiftDefs.forEach((d) => {
      const letters = String(d.label || "").replace(/[^A-Za-zÄÖÜäöüß]/g, "").toUpperCase();
      let code = letters.slice(0, 1) || "X";
      let len = 1;
      while (used.has(code) && len < letters.length) { len++; code = letters.slice(0, len); }
      let n = 2;
      const base = code;
      while (used.has(code)) { code = base + n; n++; }
      used.add(code);
      codes[d.key] = code;
    });
    return codes;
  }, [dayShiftDefs, multiOn, placeShifts, locById]);
  // Which day-shift-def keys run every regular workday (not a monthly quota, not a rest-requiring
  // shift — those get their own column logic) — used to know which columns go blank on holidays.
  const dailyDayShiftKeys = useMemo(() => (multiOn ? new Set() : new Set(dayShiftDefs.filter((d) => d.frequency !== "quota" && !restRequiringKeys.includes(d.key)).map((d) => d.key))), [dayShiftDefs, multiOn, restRequiringKeys]); // places: wantOn() decides
  // Bereitschaft (only this planner, without places)
  const oncallKind = (k) => (!multiOn && oncallCfg[k] && dayShiftDefs.some((d) => d.key === k && d.frequency !== "quota") ? oncallCfg[k].kind : null);
  const homeKeySet = useMemo(() => new Set(multiOn ? [] : dayShiftDefs.filter((d) => d.frequency !== "quota" && oncallCfg[d.key] && oncallCfg[d.key].kind === "home").map((d) => d.key)), [dayShiftDefs, oncallCfg, multiOn]);
  // ArbZG check: the time of every shift; Rufbereitschaft / Bereitschaftsdienst are left out (own rules)
  // only for companies in Germany (UAE: other law, not checked)
  const arbzgOn = !orgCtx || orgCtx.country !== "AE";
  const shiftTimes = useMemo(() => (arbzgOn ? Object.fromEntries(Object.keys(shiftMeta).map((k) => [k, shiftMeta[k].time])) : null), [shiftMeta, arbzgOn]);
  const arbzgSkip = useMemo(() => new Set(multiOn ? [] : dayShiftDefs.filter((d) => d.frequency !== "quota" && oncallCfg[d.key]).map((d) => d.key)), [dayShiftDefs, oncallCfg, multiOn]);
  oncallCtx.home = homeKeySet;
  // people per shift on Sa/So/holiday: setting, else as before (Früh/Spät/night-style 1, other daily shifts 0, Bereitschaft 1)
  const wkCount = (k) => {
    const v = weekendCount[k];
    if (v !== undefined && v !== null && v !== "") return Math.max(0, Number(v) || 0);
    if (dayShiftDefs.some((d) => d.key === k && d.frequency === "quota")) return 0;
    return (k === "F" || k === "S" || restRequiringKeys.includes(k) || oncallKind(k)) ? 1 : 0;
  };
  // people Mo–Fr: at least 1, Bereitschaft also 0 (no Bereitschaft on weekdays)
  const wdCount = (k) => (oncallKind(k) ? Math.max(0, perShiftCount[k] ?? 1) : Math.max(1, perShiftCount[k] || 1));
  // cell of this planner not needed: weekend/holiday beyond the weekend number, closed day, other half of the day (an entry stays editable)
  const skipGen = (d, st, slotIndex, val) => {
    if (val) return false;
    if ((d.isWeekend || d.isHoliday) && slotIndex >= wkCount(st)) return true;
    if (!(d.isWeekend || d.isHoliday) && oncallKind(st) && slotIndex >= wdCount(st)) return true;
    return closedSet.has(d.day) || blockedHalf(d.day, st);
  };
  const planOpts = () => (multiOn ? { times: shiftTimes, skipKeys: arbzgSkip } : { times: shiftTimes, skipKeys: arbzgSkip, weekend: Object.fromEntries(dayOrderedKeys.map((k) => [k, wkCount(k)])), rotation, oncall: Object.fromEntries(dayOrderedKeys.filter((k) => oncallKind(k)).map((k) => [k, { kind: oncallKind(k) }])) });
  // ---- load / save the settings of the company (planner_settings) ----
  const settingsLoaded = useRef(false);
  useEffect(() => {
    if (!orgCtx || settingsLoaded.current) return undefined;
    let alive = true;
    (async () => {
      const r = await orgCtx.supabase.from("planner_settings").select("data").eq("org_id", orgCtx.orgId).maybeSingle();
      if (!alive || r.error || !r.data || !r.data.data) return; // table missing (script 72 not run) or nothing saved yet
      settingsLoaded.current = true;
      syncSettingsSig.current = true;
      const x = r.data.data;
      if (x.perShift && typeof x.perShift === "object") setPerShiftCount((p) => ({ ...p, ...x.perShift }));
      if (x.weekend && typeof x.weekend === "object") setWeekendCount(x.weekend);
      if (x.rotation === "weekly" || x.rotation === "mixed") setRotation(x.rotation);
      if (x.oncall && typeof x.oncall === "object") setOncallCfg(x.oncall);
      if (!schedule) { // the shifts themselves, unless a plan is already open
        if (x.special && x.special.F) setSpecialShifts((p) => ({ ...p, ...x.special }));
        if (Array.isArray(x.defs)) setDayShiftDefs(x.defs.filter((d) => d && d.key && d.label));
        if (typeof x.useLate === "boolean") setUseLate(x.useLate);
      }
    })();
    return () => { alive = false; };
  }, [orgCtx]); // eslint-disable-line react-hooks/exhaustive-deps
  const settingsData = { v: 1, perShift: perShiftCount, weekend: weekendCount, rotation, oncall: oncallCfg, special: specialShifts, defs: dayShiftDefs, useLate };
  const settingsSig = JSON.stringify(settingsData);
  const [savedSettingsSig, setSavedSettingsSig] = useState(null);
  const syncSettingsSig = useRef(true); // next change of the settings = the stored state (first render, after loading)
  useEffect(() => { if (syncSettingsSig.current) { syncSettingsSig.current = false; setSavedSettingsSig(settingsSig); } }, [settingsSig]);
  const settingsDirty = savedSettingsSig !== null && settingsSig !== savedSettingsSig;
  async function saveSettings() {
    if (!orgCtx) { setSavedSettingsSig(settingsSig); setSettingsState({ s: "saved", msg: "" }); return; }
    setSettingsState({ s: "saving", msg: "" });
    const r = await orgCtx.supabase.from("planner_settings").upsert({ org_id: orgCtx.orgId, data: settingsData }, { onConflict: "org_id" });
    if (r.error) { setSettingsState({ s: "error", msg: /planner_settings/.test(r.error.message || "") ? tx("Bitte zuerst Skript 72 in Supabase ausführen.") : (r.error.message || String(r.error)) }); return; }
    settingsLoaded.current = true;
    setSavedSettingsSig(settingsSig); setSettingsState({ s: "saved", msg: "" });
  }
  const oncallKeys = dayOrderedKeys.filter((k) => oncallKind(k));
  // Einsatz (29.11.2026): hours someone was called in to work during a Rufbereitschaft zu Hause, per month, person and
  // Bereitschaft (planner_oncall_hours, script 73) – entered by the planner in „Zusammenfassung pro Mitarbeiter“
  const [einsatz, setEinsatz] = useState({}); // "staffId|key" -> hours (this month)
  const [einsatzMsg, setEinsatzMsg] = useState("");
  useEffect(() => {
    setEinsatz({});
    if (!orgCtx) return undefined;
    let alive = true;
    (async () => {
      const r = await orgCtx.supabase.from("planner_oncall_hours").select("staff_id, shift_key, hours").eq("org_id", orgCtx.orgId).eq("year", year).eq("month", monthIdx + 1);
      if (!alive || r.error || !r.data) return; // table missing (script 73 not run): stays empty
      setEinsatz(Object.fromEntries(r.data.map((x) => [`${x.staff_id}|${x.shift_key}`, Number(x.hours) || 0])));
    })();
    return () => { alive = false; };
  }, [orgCtx, year, monthIdx]);
  async function saveEinsatz(staffId, key, raw) {
    const h = Math.max(0, Math.min(400, Math.round((Number(String(raw).replace(",", ".")) || 0) * 100) / 100));
    setEinsatz((p) => ({ ...p, [`${staffId}|${key}`]: h }));
    if (!orgCtx) return;
    if (!/^[0-9a-f-]{36}$/i.test(String(staffId))) { setEinsatzMsg(tx("Einsatz-Stunden werden gespeichert, sobald die Person in der Datenbank ist („Personen in Datenbank speichern“).")); return; }
    const sb = orgCtx.supabase;
    const r = h > 0
      ? await sb.from("planner_oncall_hours").upsert({ org_id: orgCtx.orgId, staff_id: staffId, year, month: monthIdx + 1, shift_key: key, hours: h }, { onConflict: "org_id,staff_id,year,month,shift_key" })
      : await sb.from("planner_oncall_hours").delete().eq("org_id", orgCtx.orgId).eq("staff_id", staffId).eq("year", year).eq("month", monthIdx + 1).eq("shift_key", key);
    setEinsatzMsg(r.error ? (/planner_oncall_hours/.test(r.error.message || "") ? tx("Bitte zuerst Skript 73 in Supabase ausführen.") : r.error.message || String(r.error)) : "");
  }
  // shifts of the weekly rotation: Früh, Spät (if used), the first night-style shift (only if one is defined)
  const rotCycle = ["F", ...(useLate ? ["S"] : []), ...(restRequiringKeys.length ? [restRequiringKeys[0]] : [])];
  // per person: number of Bereitschaften (🏠 3 · 🛏 1) and the pay: paid hours (% mode) and € (flat mode)
  const oncallSumOf = (id) => {
    const out = { parts: [], h: 0, eur: 0, home: [], work: 0 };
    if (!schedule) return out;
    oncallKeys.forEach((k) => {
      const n = schedule.days.filter((d) => (d.shifts[k] || []).includes(id)).length;
      const c = oncallCfg[k] || {};
      const eh = c.kind === "home" ? (einsatz[`${id}|${k}`] || 0) : 0;
      if (!n && !eh) return;
      out.parts.push(`${ocIcon(k).trim()} ${n}`);
      if (c.payMode === "flat") out.eur += n * (Number(c.payValue) || 0);
      else out.h += n * (shiftMeta[k] ? shiftMeta[k].hours : 0) * (Number(c.payValue) || 0) / 100;
      if (c.kind === "home") {
        out.home.push({ key: k, hours: eh });
        const wp = c.calloutWorkPct ?? 100, pm = c.calloutPayMode || "pct", pv = c.calloutPayValue ?? 100;
        out.work += eh * wp / 100; // Einsatz counts as working time
        if (pm === "flat") out.eur += eh * (Number(pv) || 0); else out.h += eh * (Number(pv) || 0) / 100;
      }
    });
    return out;
  };
  const ocIcon = (k) => (oncallKind(k) === "home" ? "🏠 " : oncallKind(k) === "site" ? "🛏 " : "");
  const OC_DEFAULT = { home: { kind: "home", workPct: 0, payMode: "pct", payValue: 12.5, calloutWorkPct: 100, calloutPayMode: "pct", calloutPayValue: 100 }, site: { kind: "site", workPct: 100, payMode: "pct", payValue: 100 } };
  const addOncallShift = (kind) => {
    const key = `oc${kind}${Date.now()}`;
    setDayShiftDefs((prev) => [...prev, { key, label: kind === "home" ? tx("Rufbereitschaft") : tx("Bereitschaftsdienst"), time: "16:00-08:00", frequency: "daily", requiresRestAfter: false }]);
    setOncallCfg((p) => ({ ...p, [key]: { ...OC_DEFAULT[kind] } }));
  };

  // ---- connection to the shared database (only active when the page runs behind the login gate) ----
  // What the employees currently see for the shown month. Every difference of the plan on screen to this
  // published version is marked yellow — no matter whether the plan was generated or opened with "Plan bearbeiten".
  const [publishedTick, setPublishedTick] = useState(0);
  // Monatswechsel: end of the previous month (published, else saved draft) for the generator and the warnings
  const [tailInfo, setTailInfo] = useState(null); // { label, people } for the hint under the month field
  useEffect(() => {
    if (!orgCtx) { setTailInfo(null); return undefined; }
    let alive = true;
    (async () => {
      try {
        const t = await loadMonthTail(orgCtx.supabase, orgCtx.orgId, year, monthIdx);
        if (alive) setTailInfo(t.days.length ? { label: t.label } : null);
      } catch (e) { if (alive) setTailInfo(null); }
    })();
    return () => { alive = false; };
  }, [orgCtx, year, monthIdx, publishedTick]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const h = () => setPublishedTick((n) => n + 1);
    window.addEventListener("schedule-status-changed", h);
    return () => window.removeEventListener("schedule-status-changed", h);
  }, []);
  useEffect(() => {
    if (!orgCtx) { setBaseline(null); return; }
    let alive = true;
    (async () => {
      try {
        const m = monthIdx + 1; const from = `${year}-${String(m).padStart(2, "0")}-01`;
        const nx = new Date(year, m, 1); const to = `${nx.getFullYear()}-${String(nx.getMonth() + 1).padStart(2, "0")}-01`;
        const rows = await fetchAll(() => orgCtx.supabase.from("scheduled_shifts").select("staff_id, shift_date, shift_key").eq("org_id", orgCtx.orgId).eq("status", "published").gte("shift_date", from).lt("shift_date", to));
        if (!alive) return;
        if (!rows.length) { setBaseline(null); return; }
        const base = {};
        rows.forEach((r) => { const k = `${Number(String(r.shift_date).slice(8, 10))}|${r.shift_key}`; (base[k] = base[k] || []).push(r.staff_id); });
        setBaseline(base);
      } catch (e) { if (alive) setBaseline(null); }
    })();
    return () => { alive = false; };
  }, [orgCtx, year, monthIdx, publishedTick]); // eslint-disable-line react-hooks/exhaustive-deps
  const changeCount = useMemo(() => {
    if (!baseline || !schedule) return null;
    const oldRows = []; Object.entries(baseline).forEach(([k, ids]) => { const [day, key] = k.split("|"); ids.forEach((id) => oldRows.push({ staff_id: id, shift_date: `D${day}`, shift_key: key })); });
    const newRows = []; schedule.days.forEach((d) => Object.entries(d.shifts).forEach(([key, ids]) => (ids || []).filter(Boolean).forEach((id) => newRows.push({ staff_id: id, shift_date: `D${d.day}`, shift_key: key }))));
    return computeChanges(oldRows, newRows).length;
  }, [baseline, schedule]);
  // Mehrere Standorte: places, their shifts and the teams around this month (only when /admin released it)
  useEffect(() => {
    if (!orgCtx || !locAllowed) { setLocMulti(false); setLocations([]); setLocShifts([]); setTeams([]); return undefined; }
    let alive = true;
    (async () => {
      const sb = orgCtx.supabase;
      const f = await sb.from("org_features").select("enabled").eq("org_id", orgCtx.orgId).eq("feature", "einsatzorte");
      const l = await sb.from("work_locations").select("id, name, code, address, team_period, active, sort_order").eq("org_id", orgCtx.orgId).order("sort_order");
      const d = await sb.from("shift_definitions").select("key, label, start_time, end_time, requires_rest_after, count_weekday, count_weekend, location_id, active, sort_order").eq("org_id", orgCtx.orgId).not("location_id", "is", null).order("sort_order");
      const nx = new Date(year, monthIdx + 1, 1);
      const t = await sb.from("location_team").select("location_id, staff_id, period_start").eq("org_id", orgCtx.orgId).gte("period_start", teamRangeStart(year, monthIdx)).lt("period_start", `${nx.getFullYear()}-${String(nx.getMonth() + 1).padStart(2, "0")}-01`);
      if (!alive) return;
      setLocMulti(!f.error && !!(f.data && f.data[0] && f.data[0].enabled));
      setLocations(!l.error && l.data ? l.data : []); // tables missing (script 32 not run) = no places
      setLocShifts(!d.error && d.data ? d.data : []);
      setTeams(!t.error && t.data ? t.data.map((x) => ({ ...x, period_start: String(x.period_start).slice(0, 10) })) : []);
    })();
    return () => { alive = false; };
  }, [orgCtx, locAllowed, locBump, year, monthIdx]);
  const savedSig = useMemo(() => planSig(savedDays), [savedDays]);
  const curSig = useMemo(() => (schedule ? planSig(schedule.days) : null), [schedule]);
  const unsaved = !!(orgCtx && schedule && curSig !== savedSig);
  useUnsavedWarning(unsaved); // „Seite verlassen?“ while the draft is not saved
  const shiftListForDb = dayOrderedKeys.map((k) => {
    const def = dayShiftDefs.find((d) => d.key === k);
    return {
      key: k, label: shiftMeta[k].label, time: shiftMeta[k].time, locationId: shiftMeta[k].locationId || null,
      frequency: def ? def.frequency : "daily", quotaCount: def ? def.quotaCount : null, preferLead: def ? !!def.preferLead : false,
      requiresRestAfter: restRequiringKeys.includes(k), runsOnWeekends: wkCount(k) > 0,
      ...(multiOn ? {} : { countWeekday: Math.min(20, wdCount(k)), countWeekend: Math.min(20, wkCount(k)) }),
    };
  });
  const loadStaffFromDb = (rows) => {
    if (unsaved && !window.confirm(tx(LEAVE_MSG))) return false;
    setStaffList(rows.map((r) => ({
      id: r.id, name: r.name, weeklyHours: Number(r.weekly_hours) || 38.5, employmentType: r.employment_type || "full",
      nightExempt: !!r.night_exempt, weekendExempt: !!r.weekend_exempt, isTeamLead: !!r.is_team_lead, email: r.email || "", personnelNo: r.personnel_no || "", workDays: Array.isArray(r.work_days) && r.work_days.length ? r.work_days : null,
    })));
    setLeaveEntries([]); setSickEntries([]); setWishEntries([]); setSchedule(null); setEditMode(false);
  };
  const staffToDb = (s) => ({
    email: s.email ? String(s.email).trim() : null, personnel_no: s.personnelNo && String(s.personnelNo).trim() ? String(s.personnelNo).trim() : null, weekly_hours: Number(s.weeklyHours) || 0, employment_type: s.employmentType || "full",
    night_exempt: !!s.nightExempt, weekend_exempt: !!s.weekendExempt, is_team_lead: !!s.isTeamLead,
    work_days: s.workDays && s.workDays.length ? workDaysOf(s.workDays) : null,
  });
  // after saving, local ids ("s3") are replaced by the database ids everywhere they are used
  const applyStaffIds = (idMap) => {
    setStaffList((prev) => prev.map((s) => (idMap[s.id] ? { ...s, id: idMap[s.id] } : s)));
    const remap = (prev) => prev.map((e) => (idMap[e.staffId] ? { ...e, staffId: idMap[e.staffId] } : e));
    setLeaveEntries(remap); setSickEntries(remap); setWishEntries(remap); setSchedule(null); setEditMode(false);
  };
  // Reopen a saved month (draft or published) exactly as stored, so it can be edited (e.g. sick leave)
  const applyLoadedPlan = ({ year: y, month: m, rows, holidays: hol, defs: allDefs, staffRows, baselineRows, fromArchive }) => {
    clearUndo();
    const hh = (t) => String(t).slice(0, 5);
    // Mehrere Standorte: the shifts come from the place cards (not restored from the saved definitions);
    // otherwise only the planner's own shifts are restored, never those of places
    const defs = multiOn ? [] : (allDefs || []).filter((d) => !d.location_id);
    const hasKeys = (...ks) => ks.every((k) => defs.some((d) => d.key === k));
    const restore = defs.length > 0 && hasKeys("F");
    const hasLate = !multiOn && (rows.some((r) => r.shift_key === "S") || (restore && hasKeys("S")));
    const fallbackKeys = hasLate && !dayOrderedKeys.includes("S") ? [...dayOrderedKeys, "S"] : dayOrderedKeys;
    const keysOrdered = restore ? defs.map((d) => d.key) : fallbackKeys;
    const unknown = rows.filter((r) => !keysOrdered.includes(r.shift_key));
    if (unknown.length) {
      const offKeys = [...new Set(unknown.map((r) => r.shift_key))];
      const placeOff = offKeys.map((k) => locShifts.find((x) => x.key === k)).filter(Boolean);
      if (multiOn && placeOff.length) return { ok: false, message: tx("Der gespeicherte Plan enthält Schichten, die bei den Orten gerade entfernt oder inaktiv sind: {0}. Bitte oben unter „Arbeitsorte“ wieder aktivieren und dann den Plan laden.", placeOff.map((x) => placeLabel(locById[x.location_id], x.label)).join(", ")) };
      if (!multiOn && locShifts.some((x) => offKeys.includes(x.key))) return { ok: false, message: tx("Dieser Plan wurde mit „Mehrere Einsatzorte“ erstellt. Bitte oben unter „Arbeitsorte“ wieder „Mehrere Einsatzorte“ wählen.") };
      return { ok: false, message: tx("Der gespeicherte Plan enthält Schichtarten ({0}), die zu den aktuellen Einstellungen dieses Dienstplaners nicht passen. Bitte im passenden Dienstplaner öffnen.", offKeys.join(", ")) };
    }
    if (!multiOn) setUseLate(hasLate); // a saved plan with Spätdienst brings it back, one without keeps it off
    // paid hours per shift kind: time span minus the 30 minute break (same rule as the planner)
    const toMin = (t) => { const [a, b] = String(t).split(":"); return (+a || 0) * 60 + (+b || 0); };
    const hoursByKey = {};
    if (restore) defs.forEach((d) => { const s = toMin(d.start_time); let e = toMin(d.end_time); if (e <= s) e += 1440; const oc = oncallCfg[d.key]; hoursByKey[d.key] = Math.max(0, (e - s - (oc ? 0 : 30)) / 60) * (oc ? Math.max(0, Math.min(100, Number(oc.workPct) || 0)) / 100 : 1); });
    const useHours = restore ? hoursByKey : shiftHours;
    if (restore) {
      const specialOf = (k, prev) => { const d = defs.find((x) => x.key === k); return d ? { ...prev, label: d.label, time: `${hh(d.start_time)}-${hh(d.end_time)}` } : prev; };
      setSpecialShifts((prev) => ({ ...prev, F: specialOf("F", prev.F), S: specialOf("S", prev.S) }));
      setDayShiftDefs(defs.filter((d) => !["F", "S"].includes(d.key)).map((d) => ({
        key: d.key, label: d.label, time: `${hh(d.start_time)}-${hh(d.end_time)}`, frequency: d.frequency === "quota" ? "quota" : "daily",
        ...(d.frequency === "quota" ? { quotaCount: d.quota_per_month || 9 } : {}), preferLead: !!d.prefer_team_lead, requiresRestAfter: !!d.requires_rest_after,
      })));
    }
    const people = staffRows.map((r) => ({
      id: r.id, name: r.name, weeklyHours: Number(r.weekly_hours) || 38.5, employmentType: r.employment_type || "full",
      nightExempt: !!r.night_exempt, weekendExempt: !!r.weekend_exempt, isTeamLead: !!r.is_team_lead, email: r.email || "", personnelNo: r.personnel_no || "", workDays: Array.isArray(r.work_days) && r.work_days.length ? r.work_days : null,
    }));
    setStaffList(people);
    setLeaveEntries([]); setSickEntries([]); setWishEntries([]); setFreiWishByStaff({});
    setMonthValue(`${y}-${String(m).padStart(2, "0")}`);
    setHolidays(hol || []);
    const total = new Date(y, m, 0).getDate(); const holSet = new Set(hol || []);
    const days = Array.from({ length: total }, (_, i) => {
      const d = i + 1; const weekday = new Date(y, m - 1, d).getDay(); const shifts = {};
      keysOrdered.forEach((k) => { shifts[k] = []; });
      return { day: d, weekday, isWeekend: weekday === 0 || weekday === 6, isHoliday: holSet.has(d), shifts };
    });
    rows.forEach((r) => { const day = days[Number(String(r.shift_date).slice(8, 10)) - 1]; if (day && day.shifts[r.shift_key]) day.shifts[r.shift_key].push(r.staff_id); });
    if (!multiOn) { // places keep their own numbers of people (place cards)
      const counts = {};
      keysOrdered.filter((k) => !oncallCfg[k]).forEach((k) => { counts[k] = 1; days.forEach((dd) => { if (!dd.isWeekend && !dd.isHoliday) counts[k] = Math.max(counts[k], dd.shifts[k].length); }); });
      setPerShiftCount((prev) => ({ ...prev, ...counts }));
    }
    const leaveMap = {}; people.forEach((p) => { leaveMap[p.id] = new Set(); });
    const restKeys = restore ? defs.filter((d) => d.requires_rest_after && d.frequency !== "quota").map((d) => d.key) : restRequiringKeys;
    const labelsByKey = restore ? Object.fromEntries(defs.map((d) => [d.key, d.label])) : shiftLabels;
    const stats = computeStatsAndWarnings(days, people, leaveMap, useHours, keysOrdered, restKeys, labelsByKey, closedSet, openCount, carryMap(), halfMap, tailFor(y, m - 1));
    setSchedule({ days, hours: stats.hours, satCount: stats.satCount, sunCount: stats.sunCount, targetOf: stats.targetOf, warnings: stats.warnings, notes: [] });
    setSavedDays(fromArchive ? null : cloneDays(days)); // what is stored now (an older archived version is not: it counts as a change)
    // what the employees currently see (published version) — used to mark every manual change
    if (baselineRows && baselineRows.length) {
      const base = {};
      baselineRows.forEach((r) => { const key = `${Number(String(r.shift_date).slice(8, 10))}|${r.shift_key}`; (base[key] = base[key] || []).push(r.staff_id); });
      setBaseline(base);
    } else setBaseline(null);
    setEditMode(true);
    return { ok: true };
  };


  const staffMap = useMemo(() => {
    const m = {};
    staffList.forEach((s) => (m[s.id] = s.name));
    return m;
  }, [staffList]);

  // Fixed table columns per shift type — one column per slot, matching a printed roster layout.
  // Uses the larger of the configured headcount or whatever actually ended up in the data (e.g. from wishes).
  const columnPlan = useMemo(() => {
    if (!schedule) return [];
    const plan = [];
    dayOrderedKeys.forEach((st) => {
      const px = placeShiftByKey[st]; // Mehrere Standorte: as many columns as the larger number of people (weekday / weekend)
      const want = px ? Math.max(1, px.count_weekday || 0, px.count_weekend || 0) : Math.max(1, wdCount(st), wkCount(st));
      const maxSlots = Math.max(want, ...schedule.days.map((d) => (d.shifts[st] || []).length));
      for (let i = 0; i < maxSlots; i++) plan.push({ shiftType: st, slotIndex: i });
    });
    return plan;
  }, [schedule, perShiftCount, dayOrderedKeys, placeShiftByKey, weekendCount, oncallCfg]); // eslint-disable-line react-hooks/exhaustive-deps
  // Mehrere Standorte: reiter „Alle“ or one place
  const visibleCols = useMemo(() => (multiOn && placeTab !== "all" ? columnPlan.filter((c) => shiftMeta[c.shiftType] && shiftMeta[c.shiftType].locationId === placeTab) : columnPlan), [multiOn, placeTab, columnPlan, shiftMeta]);
  // choices in a cell of a place: team of this place first, then the others; people who already have a shift that day cannot be chosen
  function placeOptions(d, st, val) {
    const busyKey = {}; dayOrderedKeys.forEach((k) => (d.shifts[k] || []).forEach((id) => { if (id && !busyKey[id]) busyKey[id] = k; }));
    const team = [], others = [];
    staffList.forEach((p) => (inTeam(st, p.id, d.day) ? team : others).push(p));
    const opt = (p) => {
      const b = busyKey[p.id] && p.id !== val ? busyKey[p.id] : null;
      return <option key={p.id} value={p.id} disabled={!!b}>{p.name}{b ? tx(" (schon {0})", shiftCodes[b] || b) : ""}</option>;
    };
    const code = (locById[(placeShiftByKey[st] || {}).location_id] || {}).code || "";
    return [
      <optgroup key="t" label={team.length ? tx("Team {0}", code) : tx("Team {0}: noch niemand", code)}>{team.map(opt)}</optgroup>,
      others.length ? <optgroup key="o" label={tx("Nicht im Team")}>{others.map(opt)}</optgroup> : null,
    ];
  }
  useEffect(() => { if (placeTab !== "all" && !locations.some((l) => l.id === placeTab && l.active)) setPlaceTab("all"); }, [locations, placeTab]);

  const absentByDay = useMemo(() => {
    const map = {};
    const addEntries = (entries) => {
      entries.forEach((e) => {
        parseDayList(e.days, totalDays).forEach((d) => {
          const name = staffMap[e.staffId];
          if (!name) return;
          if (!map[d]) map[d] = [];
          if (!map[d].includes(name)) map[d].push(name);
        });
      });
    };
    addEntries(leaveEntries);
    addEntries(sickEntries);
    return map;
  }, [leaveEntries, sickEntries, totalDays, staffMap]);
  // planned although Urlaub / krank that day (also when entered after the plan was made) – red box + red cells
  const conflicts = useMemo(() => absentConflicts(schedule, leaveEntries, sickEntries, totalDays, parseDayList, { wishEntries, staffList, parallelKeys: homeKeySet }), [schedule, leaveEntries, sickEntries, wishEntries, staffList, totalDays, homeKeySet]);
  // why someone is "entfällt" / whom a person replaced (Krankmeldung / Ausfall) – shown in the plan and the print
  const offKind = useMemo(() => offKindMap(leaveEntries, sickEntries, totalDays, parseDayList, wishEntries), [leaveEntries, sickEntries, wishEntries, totalDays]);
  const [coverRows, setCoverRows] = useState([]);
  useEffect(() => {
    let off = false;
    if (!orgCtx || !orgCtx.supabase || !orgCtx.orgId) { setCoverRows([]); return undefined; }
    loadCovers(orgCtx.supabase, orgCtx.orgId, year, monthIdx).then((rows) => { if (!off) setCoverRows(rows); }).catch(() => { if (!off) setCoverRows([]); });
    return () => { off = true; };
  }, [orgCtx, year, monthIdx, savedDays]);
  const cover = useMemo(() => coverIndex([...coverRows, ...draftPairs(schedule, baseline)], schedule), [coverRows, schedule, baseline]);
  const reasonOff = (id, day) => (offKind[id] && offKind[id][day])
    || (cover.swapGone[`${id}|${day}`] ? tx("Tausch mit {0}", staffMap[cover.swapGone[`${id}|${day}`]] || "?") : "")
    || shortNote((cover.byReplaced[`${id}|${day}`] || {}).note);
  // Verfügbar (29.11.2026, nach den Regeln des Plans – lib/availability.js): Urlaub/Krank/Wunsch-frei, Ruhetage nach
  // Nachtdienst, höchstens 6 Tage in Folge, Wochenende befreit; je Karte zusätzlich: kein Frühdienst nach Spätdienst /
  // Bereitschaft vor Ort, Nachtblock höchstens 4 + 2 Ruhetage, vom Nachtdienst befreit, schon eine andere Schicht.
  const avail = useMemo(() => makeAvailability({
    days: schedule ? schedule.days : [], tail: tailFor(year, monthIdx), staffList, offKind,
    restKeys: restRequiringKeys, homeKeys: homeKeySet, lateKeys: ["S", ...dayOrderedKeys.filter((k) => oncallKind(k) === "site")], earlyKey: "F",
    labelOf: (k) => shiftLabels[k] || k, times: shiftTimes, skipKeys: arbzgSkip,
  }), [schedule, staffList, offKind, restRequiringKeys, homeKeySet, dayOrderedKeys, shiftLabels, year, monthIdx, tailInfo, shiftTimes, arbzgSkip]); // eslint-disable-line react-hooks/exhaustive-deps
  // Arbeitszeitgesetz (20 Dec 2026, lib/arbzg.js): 11 h rest, at most 10 h a day – by the shift times
  const arbzg = useMemo(() => makeArbzg({ days: schedule ? schedule.days : [], tail: tailFor(year, monthIdx), times: shiftTimes || {}, skipKeys: arbzgSkip }),
    [schedule, shiftTimes, arbzgSkip, year, monthIdx, tailInfo]); // eslint-disable-line react-hooks/exhaustive-deps
  const arbzgList = arbzg.list;
  const [arbzgAsk, setArbzgAsk] = useState(null); // { r, go } – warning bubble before a manual entry
  const byNeed = (a, b) => (((schedule && schedule.hours[a.id]) || 0) - ((schedule && schedule.targetOf[a.id]) || 0)) - (((schedule && schedule.hours[b.id]) || 0) - ((schedule && schedule.targetOf[b.id]) || 0)); // most hours missing first
  const weekFree = (di) => staffList.filter((s) => !avail.dayWhy(s.id, di)).sort(byNeed);
  const freeFor = (di, st) => staffList.filter((s) => !avail.cellWhy(s.id, di, st)).sort(byNeed);
  // list of a cell: „✓ Verfügbar“ (fits this cell, most missing hours first), then everybody else with the reason
  const cellOptions = (di, st, val) => {
    const free = freeFor(di, st); const ids = new Set(free.map((s) => s.id));
    const note = (s) => (schedule ? ` · ${Math.round(schedule.hours[s.id] || 0)}/${Math.round(schedule.targetOf[s.id] || 0)} h` : "");
    return <>
      <option value="">{tx("— leer —")}</option>
      {free.length > 0 && <optgroup label={tx("✓ Verfügbar")}>{free.map((s) => <option key={s.id} value={s.id}>{s.name}{note(s)}</option>)}</optgroup>}
      <optgroup label={tx("Alle anderen")}>{staffList.filter((s) => !ids.has(s.id)).map((s) => { const why = s.id === val ? null : avail.cellWhy(s.id, di, st); return <option key={s.id} value={s.id}>{s.name}{why ? ` (${tx(why)})` : ""}</option>; })}</optgroup>
    </>;
  };
  // "Nach Mitarbeiter" + print: violet ⇄ = getauscht, red ↺ = eingesprungen (or a new draft change). { kind, text } | null
  const coverInfo = (id, day, code) => {
    if (!code || code === "U" || code === "K") return null;
    const k = `${id}|${day}`;
    const sw = cover.swapBy[k];
    if (sw) return { kind: "swap", text: tx("Getauscht mit {0}{1}", staffMap[sw.with] || "?", sw.draft ? tx(" – noch nicht veröffentlicht") : "") };
    const c = cover.byStaff[k];
    if (!c) return null;
    if (c.draft) return { kind: "draft", text: tx("Neu eingeteilt{0} – noch nicht veröffentlicht", c.replacedId ? tx(" für {0}", staffMap[c.replacedId] || "?") : "") };
    const why = c.replacedId ? reasonOff(c.replacedId, day) : shortNote(c.note);
    return { kind: "rep", text: tx("Eingesprungen") + (c.replacedId ? tx(" für {0}", staffMap[c.replacedId] || "?") : "") + (why ? ` (${tx(why)})` : "") };
  };
  // absences in the plan, grouped per person and following days -> "Krankmeldung / Ausfall" pre-filled
  const absentGroups = useMemo(() => {
    const per = {};
    conflicts.filter((c) => ["Krank", "Urlaub", "Fortbildung", "Wunsch „Frei“"].includes(c.kind)).forEach((c) => {
      per[c.staffId] = per[c.staffId] || {}; per[c.staffId][c.day] = c.kind;
    });
    const out = [];
    Object.keys(per).forEach((id) => {
      const days = Object.keys(per[id]).map(Number).sort((a, b) => a - b);
      let g = null;
      // one button per absence: days in between where the person has NO shift do not split it (8 Nov 2026);
      // a day in between where the person really works does (else "Krankmeldung" would replace that shift too)
      const works = (day) => { const dd = schedule && schedule.days[day - 1]; return !!dd && Object.values(dd.shifts || {}).some((ids) => (ids || []).includes(id)); };
      days.forEach((d) => {
        if (g && per[id][d] === g.kind) {
          let free = true;
          for (let x = g.to + 1; x < d; x++) if (works(x)) { free = false; break; }
          if (free) { g.to = d; return; }
        }
        g = { staffId: id, from: d, to: d, kind: per[id][d] }; out.push(g);
      });
    });
    return out.sort((a, b) => a.from - b.from);
  }, [conflicts, schedule]);
  function openSick(g) { setSickInit(g || absentGroups[0] || null); setSickCoverOpen(true); }
  function closeSick() { setSickCoverOpen(false); setSickInit(null); }
  const conflictMap = useMemo(() => {
    const m = {};
    arbzgList.forEach((c) => { m[conflictKey(c.day, c.st, c.staffId)] = `${arbzgShort(c)} (ArbZG)`; });
    conflicts.forEach((c) => { m[conflictKey(c.day, c.st, c.staffId)] = c.kind; });
    return m;
  }, [conflicts, arbzgList]);

  // Staff × day matrix (one row per person, one column per day) — an alternate view of the same schedule.
  const [viewMode, setViewMode] = useState("byWeek"); // "byWeek" (29.11.2026, Standard) | "byDay" | "byStaff"
  const staffDayMatrix = useMemo(() => {
    if (!schedule) return {};
    const matrix = {};
    staffList.forEach((s) => { matrix[s.id] = {}; });
    schedule.days.forEach((d) => {
      dayOrderedKeys.forEach((st) => {
        (d.shifts[st] || []).forEach((id) => { if (matrix[id] && !(homeKeySet.has(st) && matrix[id][d.day])) matrix[id][d.day] = shiftCodes[st] || st; }); // a shift wins over Rufbereitschaft zu Hause
      });
    });
    leaveEntries.forEach((e) => {
      parseDayList(e.days, totalDays).forEach((day) => {
        if (matrix[e.staffId] && !matrix[e.staffId][day]) matrix[e.staffId][day] = "U";
      });
    });
    sickEntries.forEach((e) => {
      parseDayList(e.days, totalDays).forEach((day) => {
        if (matrix[e.staffId] && !matrix[e.staffId][day]) matrix[e.staffId][day] = "K";
      });
    });
    wishEntries.filter((e) => e.shiftType === "Fortbildung").forEach((e) => { // shown in the plan and the print as "FB"
      parseDayList(e.days, totalDays).forEach((day) => { if (matrix[e.staffId] && !matrix[e.staffId][day]) matrix[e.staffId][day] = "FB"; });
    });
    return matrix;
  }, [schedule, staffList, leaveEntries, sickEntries, wishEntries, totalDays, dayOrderedKeys, shiftCodes, homeKeySet]);

  function addStaff() {
    const id = `s${nextIdRef.current++}`;
    setStaffList((prev) => [...prev, { id, name: tx("Mitarbeiter {0}", prev.length + 1), weeklyHours: 38.5, employmentType: "full", nightExempt: false, weekendExempt: false, isTeamLead: false, email: "" }]);
  }
  async function removeStaff(id) {
    if (orgCtx && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(id))) {
      if (!window.confirm(tx("Diese Person ist in der Datenbank gespeichert. Wirklich entfernen? Sie wird deaktiviert und erscheint nicht mehr in der Liste. Bisherige Schichten bleiben erhalten."))) return;
      const res = await orgCtx.supabase.from("staff").update({ active: false }).eq("id", id);
      if (res.error) { window.alert(tx("Fehler: ") + tx(res.error.message)); return; }
    }
    setStaffList((prev) => prev.filter((s) => s.id !== id));
    setLeaveEntries((prev) => prev.filter((e) => e.staffId !== id));
    setSickEntries((prev) => prev.filter((e) => e.staffId !== id));
    setWishEntries((prev) => prev.filter((e) => e.staffId !== id));
  }
  function renameStaff(id, name) {
    setStaffList((prev) => prev.map((s) => (s.id === id ? { ...s, name } : s)));
  }
  function updateStaffField(id, field, value) {
    setStaffList((prev) => prev.map((s) => (s.id === id ? { ...s, [field]: value } : s)));
  }
  function toggleHoliday(day) {
    setHolidays((prev) => (prev.includes(day) ? prev.filter((d) => d !== day) : [...prev, day]));
  }

  // ---- Abwesenheiten aus dem Dienstplan in der Datenbank (8 Nov 2026) ----
  // Urlaub / Krank / Fortbildung entered here are stored per day in attendance_absences (set_absence, the same as in
  // "Anwesenheit"). So they come back when the month is opened again (OrgBar takes them over), the employee sees them
  // and the Zeitkonto counts them. Removing an entry here cancels them there (void_absence, kept as history).
  const ymNow = `${year}-${String(monthIdx + 1).padStart(2, "0")}`;
  const absIdsOf = (e) => (e.absIds && e.absIds.length ? e.absIds : e.dbId && /^abs(\d+)@/.test(e.dbId) ? [Number(/^abs(\d+)@/.exec(e.dbId)[1])] : []);
  async function persistAbsence(entry, kind, setList) {
    if (!orgCtx || !/^[0-9a-f-]{36}$/i.test(String(entry.staffId))) return;
    const pad = (n) => String(n).padStart(2, "0");
    try {
      const ids = [];
      for (const d of parseDayList(entry.days, totalDays)) {
        const { data, error } = await orgCtx.supabase.rpc("set_absence", { p_org: orgCtx.orgId, p_staff: entry.staffId, p_date: `${year}-${pad(monthIdx + 1)}-${pad(d)}`, p_kind: kind, p_note: "Dienstplan" });
        if (error) throw error;
        ids.push(data);
      }
      setList((prev) => prev.map((e) => (e.id === entry.id ? { ...e, absIds: ids, ym: ymNow } : e)));
    } catch (err) {
      window.alert(tx("Nicht in der Datenbank gespeichert ({0}). Der Eintrag gilt nur in diesem Browser.", tx((err && err.message) || String(err))));
    }
  }
  async function cancelAbsence(entry) {
    if (!orgCtx) return;
    for (const id of absIdsOf(entry)) await orgCtx.supabase.rpc("void_absence", { p_id: id, p_reason: "im Dienstplan entfernt" });
  }
  function addLeaveEntry() {
    if (!leaveDraft.staffId || !leaveDraft.days.trim()) return;
    const entry = { id: `le${nextEntryIdRef.current++}`, staffId: leaveDraft.staffId, days: leaveDraft.days.trim() };
    setLeaveEntries((prev) => [...prev, entry]);
    persistAbsence(entry, "urlaub", setLeaveEntries);
    setLeaveDraft({ staffId: "", days: "" });
  }
  function removeLeaveEntry(id) {
    const e = leaveEntries.find((x) => x.id === id); if (e) cancelAbsence(e);
    setLeaveEntries((prev) => prev.filter((e) => e.id !== id));
  }
  function addSickEntry() {
    if (!sickDraft.staffId || !sickDraft.days.trim()) return;
    const entry = { id: `se${nextEntryIdRef.current++}`, staffId: sickDraft.staffId, days: sickDraft.days.trim() };
    setSickEntries((prev) => [...prev, entry]);
    persistAbsence(entry, "krank", setSickEntries);
    setSickDraft({ staffId: "", days: "" });
  }
  function removeSickEntry(id) {
    const e = sickEntries.find((x) => x.id === id); if (e) cancelAbsence(e);
    setSickEntries((prev) => prev.filter((e) => e.id !== id));
  }
  // the wish shift shown in the list (a shift that is not on the plan any more, e.g. after switching to places, falls back to the first)
  const wishShift = wishDraft.shiftType === "Frei" || shiftMeta[wishDraft.shiftType] ? wishDraft.shiftType : (dayOrderedKeys[0] || "Frei");
  function addWishEntry() {
    if (!wishDraft.staffId || !wishDraft.days.trim()) return;
    const entry = { id: `we${nextEntryIdRef.current++}`, staffId: wishDraft.staffId, days: wishDraft.days.trim(), shiftType: wishShift };
    setWishEntries((prev) => [...prev, entry]);
    if (entry.shiftType === "Fortbildung") persistAbsence(entry, "fortbildung", setWishEntries);
    setWishDraft({ staffId: "", days: "", shiftType: "F" });
  }
  function removeWishEntry(id) {
    const e = wishEntries.find((x) => x.id === id); if (e && e.shiftType === "Fortbildung") cancelAbsence(e);
    setWishEntries((prev) => prev.filter((e) => e.id !== id));
  }
  // Approved wishes from the employee app ("Wünsche" in the bar above) -> wish list of this plan.
  // Only when the Leitung presses the button there; wishes already taken over are not added twice.
  // approved Anträge -> Urlaub (U) / Krank (A) of this month; nothing twice (dbId)
  // Leave / sick days taken over from the database belong to ONE month (ym); switching the month drops them,
  // OrgBar then takes over the approved ones of the new month automatically.
  useEffect(() => {
    const ym = `${year}-${String(monthIdx + 1).padStart(2, "0")}`;
    setLeaveEntries((prev) => (prev.some((e) => e.ym && e.ym !== ym) ? prev.filter((e) => !e.ym || e.ym === ym) : prev));
    setSickEntries((prev) => (prev.some((e) => e.ym && e.ym !== ym) ? prev.filter((e) => !e.ym || e.ym === ym) : prev));
  }, [year, monthIdx]);

  function importRequests(list, opts) {
    // opts.sync (automatic takeover): entries of this month whose request is no longer approved
    // (storniert / abgelehnt / wieder geöffnet) or whose absence was cancelled are removed again
    let removed = 0;
    if (opts && opts.sync && opts.ym) {
      const keep = new Set(list.map((r) => r.dbId));
      const drop = (e) => e.ym === opts.ym && e.dbId && !keep.has(e.dbId);
      removed = [...leaveEntries, ...sickEntries, ...wishEntries].filter(drop).length;
      if (removed) { setLeaveEntries((prev) => prev.filter((e) => !drop(e))); setSickEntries((prev) => prev.filter((e) => !drop(e))); setWishEntries((prev) => prev.filter((e) => !drop(e))); }
    }
    const have = new Set([...leaveEntries, ...sickEntries, ...wishEntries].map((e) => e.dbId).filter(Boolean));
    [...leaveEntries, ...sickEntries, ...wishEntries].forEach((e) => (e.absIds || []).forEach((id) => have.add(`abs${id}@${e.ym || ymNow}`))); // entered here and saved
    const staffIds = new Set(staffList.map((x) => x.id));
    const leave = [], sick = [], training = []; let already = 0, noPerson = 0;
    list.forEach((r) => {
      if (have.has(r.dbId)) { already++; return; }
      if (!staffIds.has(r.staffId)) { noPerson++; return; }
      const e = { id: `ra${nextEntryIdRef.current++}`, staffId: r.staffId, days: r.days, dbId: r.dbId, ym: r.ym };
      if (r.kind === "training") training.push({ ...e, shiftType: "Fortbildung" }); // Fortbildung counts as work, like the wish
      else (r.kind === "sick" ? sick : leave).push(e);
    });
    if (leave.length) setLeaveEntries((prev) => [...prev, ...leave]);
    if (sick.length) setSickEntries((prev) => [...prev, ...sick]);
    if (training.length) setWishEntries((prev) => [...prev, ...training]);
    return { added: leave.length + sick.length + training.length, already, noPerson, removed };
  }

  function importWishes(list) {
    const valid = new Set([...Object.keys(shiftMeta), "Frei"]);
    const have = new Set(wishEntries.map((e) => e.dbId).filter(Boolean));
    const staffIds = new Set(staffList.map((x) => x.id));
    const add = []; let already = 0, noPerson = 0, noShift = 0;
    list.forEach((w) => {
      if (have.has(w.dbId)) { already++; return; }
      if (!staffIds.has(w.staffId)) { noPerson++; return; }
      if (!valid.has(w.shiftType)) { noShift++; return; }
      add.push({ id: `we${nextEntryIdRef.current++}`, staffId: w.staffId, days: w.days, shiftType: w.shiftType, dbId: w.dbId });
    });
    if (add.length) setWishEntries((prev) => [...prev, ...add]);
    return { added: add.length, already, noPerson, noShift };
  }

  // Shared by runGenerate and updateSlot so target-hours calculations stay consistent
  // everywhere (leave/sick/Frei days always reduce the target the same way).
  function buildLeaveMap() {
    const leaveMap = {};
    staffList.forEach((s) => { leaveMap[s.id] = new Set(); });
    leaveEntries.forEach((e) => {
      if (!leaveMap[e.staffId]) return;
      parseDayList(e.days, totalDays).forEach((d) => leaveMap[e.staffId].add(d));
    });
    sickEntries.forEach((e) => {
      if (!leaveMap[e.staffId]) return;
      parseDayList(e.days, totalDays).forEach((d) => leaveMap[e.staffId].add(d));
    });
    wishEntries.forEach((e) => {
      if (e.shiftType !== "Frei" || !leaveMap[e.staffId]) return;
      parseDayList(e.days, totalDays).forEach((d) => leaveMap[e.staffId].add(d));
    });
    return leaveMap;
  }

  // Mehrere Standorte (Paket A): no automatic plan yet – an empty month to fill in by hand, place by place
  function createEmptyPlan() {
    if (schedule && !window.confirm(tx("Der Plan auf dem Bildschirm wird durch einen leeren Plan ersetzt. Fortfahren?"))) return;
    if (schedule) pushUndo(tx("Leeren Plan anlegen"));
    const days = [];
    for (let d = 1; d <= totalDays; d++) {
      const weekday = new Date(year, monthIdx, d).getDay(); const shifts = {};
      dayOrderedKeys.forEach((k) => { shifts[k] = []; });
      days.push({ day: d, weekday, isWeekend: weekday === 0 || weekday === 6, isHoliday: holidaySet.has(d), isClosed: closedSet.has(d), half: halfMap[d] || null, shifts });
    }
    setEditMode(false); setGenInfo(null);
    setSchedule({ days, ...computeStatsAndWarnings(days, staffList, buildLeaveMap(), shiftHours, dayOrderedKeys, restRequiringKeys, shiftLabels, closedSet, openCount, carryMap(), halfMap, tailFor(year, monthIdx)), notes: [] });
  }

  function runGenerate() {
    if (multiOn) return; // Mehrere Standorte: automatic plan comes with package B
    if (schedule) pushUndo(tx("Neu generieren"));
    if (staffList.length === 0) return;
    setGenerateError(null);
    try {
      const leaveMap = buildLeaveMap();
      // "Frei" wishes mean "don't schedule me at all that day" — already merged into
      // leaveMap above; track them separately too so they aren't shown as formal Urlaub/Krank.
      const freiWishDays = {}; // staffId -> Set(day)
      wishEntries.forEach((e) => {
        if (e.shiftType !== "Frei") return;
        if (!freiWishDays[e.staffId]) freiWishDays[e.staffId] = new Set();
        parseDayList(e.days, totalDays).forEach((d) => freiWishDays[e.staffId].add(d));
      });
      const carryOver = carryMap();
      const wishes = [];
      wishEntries.forEach((e) => {
        if (e.shiftType === "Frei") return; // handled above via leaveMap, not a real shift wish
        parseDayList(e.days, totalDays).forEach((d) => wishes.push({ staffId: e.staffId, day: d, shiftType: e.shiftType }));
      });
      // "Beste von N Varianten" (lib/planScore.js): same rules for every variant, the best one is shown
      let result = null, stats = null, bestScore = Infinity;
      for (let v = 0; v < VARIANTS; v++) {
        const r = generateSchedule(staffList, year, monthIdx, holidaySet, shiftHours, shiftLabels, dayShiftDefs, perShiftCount, leaveMap, carryOver, wishes, closedSet, openCount, useLate, { days: halfMap, parts: shiftParts }, planOpts());
        const st = computeStatsAndWarnings(r.days, staffList, leaveMap, shiftHours, dayOrderedKeys, restRequiringKeys, shiftLabels, closedSet, openCount, carryMap(), halfMap, tailFor(year, monthIdx));
        const sc = scorePlan({ days: r.days, hours: st.hours, targetOf: st.targetOf, warnings: [...r.warnings, ...st.warnings], notes: r.notes }, staffList, restRequiringKeys, dayShiftDefs.filter((d) => d.frequency !== "quota" && !restRequiringKeys.includes(d.key)).map((d) => d.key));
        if (sc < bestScore) { bestScore = sc; result = r; stats = st; }
      }

      // Recompute + validate from the final `days` (same pass used after manual edits) so any
      // rule the generator couldn't fully guarantee up front (e.g. a rare consecutive-workday
      // overrun caused by an already-fixed night block) still surfaces as a warning immediately.
            // how much differs from the plan that was on the screen before (so the button visibly does something)
      let changed = 0;
      if (schedule && schedule.days) {
        result.days.forEach((nd, i) => {
          const od = schedule.days[i] || { shifts: {} };
          Object.keys(nd.shifts).forEach((k) => { (nd.shifts[k] || []).forEach((id) => { if (!(od.shifts[k] || []).includes(id)) changed++; }); });
        });
      }
      setGenInfo({ at: new Date(), changed, first: !schedule, variants: VARIANTS });
      setEditMode(false);
      setSchedule({
        days: result.days,
        hours: stats.hours,
        satCount: stats.satCount,
        sunCount: stats.sunCount,
        targetOf: stats.targetOf,
        warnings: [...result.warnings, ...stats.warnings],
        notes: result.notes,
      });
      setFreiWishByStaff(freiWishDays);
    } catch (err) {
      setGenerateError((err && err.message) || String(err));
    }
  }

  function applySickCover(option, sickId, from, to, kind) {
    pushUndo(tx("Krankmeldung: {0}", option.title));
    setSchedule((prev) => {
      if (!prev) return prev;
      const days = prev.days.map((d) => {
        const mine = option.changes.filter((c) => c.day === d.day);
        if (!mine.length) return d;
        const shifts = { ...d.shifts };
        mine.forEach((c) => { const arr = [...(shifts[c.key] || [])]; arr[c.slot] = c.to || ""; shifts[c.key] = arr; });
        return { ...d, shifts };
      });
      return { ...prev, days, ...computeStatsAndWarnings(days, staffList, buildLeaveMap(), shiftHours, dayOrderedKeys, restRequiringKeys, shiftLabels, closedSet, openCount, carryMap(), halfMap, tailFor(year, monthIdx)) };
    });
    const range = from === to ? String(from) : `${from}-${to}`;
    // only a NEW Krankmeldung adds "Krank"; an absence from the red box (Urlaub, Krank, …) is already entered
    if (!kind && !sickEntries.some((e) => e.staffId === sickId && e.days === range)) {
      const entry = { id: `ke${nextEntryIdRef.current++}`, staffId: sickId, days: range };
      setSickEntries((prev) => [...prev, entry]);
      persistAbsence(entry, "krank", setSickEntries);
    }
    setSickCoverOpen(false); setSickInit(null);
    setSickCoverMsg(tx("„{0}“ übernommen – die Änderungen sind gelb markiert. Erst „Veröffentlichen“ zeigt sie den Mitarbeitenden.", option.title));
    setTimeout(() => setSickCoverMsg(""), 12000);
  }

  function pushUndo(label) {
    if (!schedule) return;
    undoRef.current.push({ schedule, label });
    if (undoRef.current.length > 40) undoRef.current.shift();
    setUndoCount(undoRef.current.length);
  }
  function clearUndo() { undoRef.current = []; setUndoCount(0); }
  function undoLast() {
    const snap = undoRef.current.pop();
    setUndoCount(undoRef.current.length);
    if (!snap) return;
    setSchedule(snap.schedule);
    setUndoMsg(tx("Rückgängig: {0}", snap.label));
    setTimeout(() => setUndoMsg(""), 4000);
  }
  // „Änderungen verwerfen“: everything as before the editing started. With a published version: back to it, and a
  // zwischengespeicherter / eingereichter Entwurf in the database is deleted too (discard_draft). Without one: back to
  // the last saved draft. Only local changes can be brought back with „Rückgängig“.
  async function discardChanges() {
    if (!schedule || (!baseline && !savedDays)) return;
    let st = null;
    if (orgCtx && baseline) {
      const r = await orgCtx.supabase.from("schedule_months").select("status, has_newer_draft").eq("org_id", orgCtx.orgId).eq("year", year).eq("month", monthIdx + 1);
      st = !r.error && r.data && r.data[0] ? r.data[0] : null;
    }
    const storedDraft = !!(baseline && st && (st.has_newer_draft || st.status === "pending"));
    const question = baseline
      ? tx("Alle Änderungen verwerfen?\n\nDer Plan wird wieder so angezeigt, wie die Mitarbeitenden ihn sehen (veröffentlichte Fassung).")
        + (storedDraft ? tx("\n\nAuch der gespeicherte Entwurf{0} wird gelöscht. Das lässt sich nicht rückgängig machen.", st.status === "pending" ? tx(", der auf Freigabe wartet,") : "") : tx("\n\nDas kann mit „Rückgängig“ wieder aufgehoben werden."))
      : tx("Alle nicht gespeicherten Änderungen verwerfen?\n\nDer Plan wird wieder so angezeigt, wie er zuletzt gespeichert wurde.");
    if (!window.confirm(question)) return;
    if (storedDraft) {
      const r = await orgCtx.supabase.rpc("discard_draft", { p_org: orgCtx.orgId, p_year: year, p_month: monthIdx + 1 });
      if (r.error) { window.alert(tx("Der Entwurf konnte nicht verworfen werden: ") + tx(r.error.message)); return; }
      window.dispatchEvent(new Event("schedule-status-changed"));
    }
    pushUndo(tx("Alle Änderungen verwerfen"));
    let days;
    if (baseline) {
      days = schedule.days.map((d) => {
        const shifts = {};
        Object.keys(d.shifts).forEach((k) => { shifts[k] = [...(baseline[`${d.day}|${k}`] || [])]; });
        Object.keys(baseline).forEach((bk) => { const [day, k] = bk.split("|"); if (Number(day) === d.day && !shifts[k]) shifts[k] = [...baseline[bk]]; });
        return { ...d, shifts };
      });
    } else days = cloneDays(savedDays);
    setSchedule({ days, ...computeStatsAndWarnings(days, staffList, buildLeaveMap(), shiftHours, dayOrderedKeys, restRequiringKeys, shiftLabels, closedSet, openCount, carryMap(), halfMap, tailFor(year, monthIdx)) });
    if (baseline) setSavedDays(cloneDays(days)); // the database holds exactly the published version now
    setUndoMsg(baseline ? tx("Zurück zur veröffentlichten Fassung") : tx("Zurück zum gespeicherten Stand"));
    setTimeout(() => setUndoMsg(""), 4000);
  }
  useEffect(() => {
    const onKey = (e) => {
      if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== "z" || e.shiftKey) return;
      const t = e.target && e.target.tagName;
      if (t === "INPUT" || t === "TEXTAREA" || t === "SELECT") return; // normal typing undo stays
      if (undoRef.current.length) { e.preventDefault(); undoLast(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  // manual entry: a warning bubble first when it breaks the ArbZG (11 h rest / 10 h a day) – "Trotzdem eintragen" stays possible
  function updateSlot(dayIndex, shiftType, slotIndex, newId) {
    const r = newId && schedule && !(schedule.days[dayIndex].shifts[shiftType] || []).includes(newId) ? arbzg.at(newId, dayIndex, shiftType) : null;
    if (r) { setArbzgAsk({ r, who: staffMap[newId] || "", go: () => applySlot(dayIndex, shiftType, slotIndex, newId) }); return; }
    applySlot(dayIndex, shiftType, slotIndex, newId);
  }
  function applySlot(dayIndex, shiftType, slotIndex, newId) {
    if (multiOn && newId && schedule) { // never two shifts on one day (at any place)
      const d = schedule.days[dayIndex];
      const other = dayOrderedKeys.find((k) => (d.shifts[k] || []).some((id, i) => id === newId && !(k === shiftType && i === slotIndex)));
      if (other) { window.alert(tx("{0} hat am {1}. schon „{2}“. Eine Person kann an einem Tag nur eine Schicht haben.", staffMap[newId] || tx("Diese Person"), d.day, shiftLabels[other] || other)); return; }
    }
    pushUndo(tx("Tag {0}, {1}", dayIndex + 1, shiftLabels[shiftType] || shiftType));
    setSchedule((prev) => {
      if (!prev) return prev;
      const days = prev.days.map((d, i) => {
        if (i !== dayIndex) return d;
        const arr = [...(d.shifts[shiftType] || [])];
        arr[slotIndex] = newId; // keep position stable — columns are now fixed, so never splice/shift
        return { ...d, shifts: { ...d.shifts, [shiftType]: arr } };
      });
      const stats = computeStatsAndWarnings(days, staffList, buildLeaveMap(), shiftHours, dayOrderedKeys, restRequiringKeys, shiftLabels, closedSet, openCount, carryMap(), halfMap, tailFor(year, monthIdx));
      return { days, ...stats };
    });
  }

  // place cards, team list: hours already planned this month at ALL places + monthly goal (Ziel), per person
  function placeHoursOf(id) {
    if (schedule && schedule.hours && schedule.targetOf && id in schedule.targetOf) return { h: schedule.hours[id] || 0, t: schedule.targetOf[id] || 0 };
    const p = staffList.find((x) => x.id === id);
    if (!p) return { h: 0, t: 0 };
    return { h: 0, t: adjustedTarget(p, monthTarget(p, totalDays, buildLeaveMap(), closedSet, openCount, halfMap), carryMap()[p.id]) };
  }

  const demandSummary = useMemo(() => {
    if (!schedule) return null;
    let totalDemandHours = 0;
    if (multiOn) schedule.days.forEach((d) => { dayOrderedKeys.forEach((k) => { totalDemandHours += (shiftHours[k] || 0) * wantOn(d, k); }); });
    else schedule.days.forEach((d) => {
      if (closedSet.has(d.day)) return; // company closed: no demand
      const reduced = d.isWeekend || d.isHoliday;
      // people per shift: Mo–Fr number, Sa/So/holiday the weekend number (settings „Besetzung & Regeln“)
      dayOrderedKeys.forEach((k) => {
        if (dayShiftDefs.some((def) => def.key === k && def.frequency === "quota")) return;
        totalDemandHours += (shiftHours[k] || 0) * (reduced ? wkCount(k) : wdCount(k));
      });
    });
    if (!multiOn) dayShiftDefs.forEach((def) => {
      if (def.frequency === "quota") totalDemandHours += (shiftHours[def.key] || 0) * (def.quotaCount || 9);
    });
    const avgActual = staffList.length > 0
      ? staffList.reduce((s, p) => s + (schedule.hours[p.id] || 0), 0) / staffList.length
      : 0;
    const avgTarget = staffList.length > 0
      ? staffList.reduce((s, p) => s + (schedule.targetOf[p.id] || 0), 0) / staffList.length
      : 0;
    const suggestedStaff = avgTarget > 0 ? Math.round(totalDemandHours / avgTarget) : 0;
    return { totalDemandHours, avgActual, avgTarget, suggestedStaff };
  }, [schedule, staffList, perShiftCount, shiftHours, dayShiftDefs, closedSet, useLate, multiOn, dayOrderedKeys, placeShiftByKey, weekendCount, oncallCfg]); // eslint-disable-line react-hooks/exhaustive-deps

  function buildScheduleText() {
    if (!schedule) return "";
    const lines = [];
    if (viewMode === "byStaff") {
      lines.push(tx("Wunschplan {0} {1} — nach Mitarbeiter", monthName(monthIdx), year));
      const header = [tx("Mitarbeiter"), ...schedule.days.map((d) => `${d.day} ${wdLong(d.weekday).slice(0, 2)}`)];
      lines.push(header.join("\t"));
      staffList.forEach((s) => {
        const row = [s.name, ...schedule.days.map((d) => staffDayMatrix[s.id]?.[d.day] || "")];
        lines.push(row.join("\t"));
      });
    } else {
      lines.push(tx("Wunschplan {0} {1}", monthName(monthIdx), year));
      const header = [tx("Tag"), tx("Wochentag")];
      columnPlan.forEach((col) => header.push(`${shiftMeta[col.shiftType].label} ${shiftMeta[col.shiftType].time}`));
      header.push(tx("Urlaub/Überstundenfrei"));
      lines.push(header.join("\t"));
      schedule.days.forEach((d) => {
        const row = [d.day, wdLong(d.weekday)];
        columnPlan.forEach((col) => {
          const id = (d.shifts[col.shiftType] || [])[col.slotIndex];
          const isSkippedOnHoliday = multiOn ? (!id && col.slotIndex >= wantOn(d, col.shiftType)) : skipGen(d, col.shiftType, col.slotIndex, id);
          row.push(isSkippedOnHoliday ? "" : (staffMap[id] || ""));
        });
        row.push((absentByDay[d.day] || []).join("/"));
        lines.push(row.join("\t"));
      });
    }
    lines.push("");
    lines.push(tx("Gesamtstunden pro Mitarbeiter:"));
    staffList.forEach((s) => lines.push(tx("{0}\t{1} Std. (Ziel {2})\tSamstag:{3}\tSonntag:{4}", s.name, (schedule.hours[s.id] || 0).toFixed(1), (schedule.targetOf[s.id] || 0).toFixed(1), schedule.satCount[s.id] || 0, schedule.sunCount[s.id] || 0)));
    return lines.join("\n");
  }

  // same data for the Excel file and the print view
  function exportInput() {
    const codeOf = (k) => (typeof shiftCodes !== "undefined" && shiftCodes[k]) || k;
    const shifts = dayOrderedKeys.map((k) => ({ key: k, code: codeOf(k), label: shiftMeta[k].label, time: shiftMeta[k].time, hours: shiftHours[k], hex: shiftMeta[k].hex }));
    const columns = columnPlan.map((c) => ({ key: c.shiftType, label: shiftMeta[c.shiftType].label, time: shiftMeta[c.shiftType].time, slotIndex: c.slotIndex }));
    const now = new Date();
    return {
      monthName: monthName(monthIdx),
      title: tx("Dienstplan — {0} {1}", monthName(monthIdx), year),
      subtitle: tx("Erstellt am {0}.{1}.{2} · {3} Mitarbeitende", String(now.getDate()).padStart(2, "0"), String(now.getMonth() + 1).padStart(2, "0"), now.getFullYear(), staffList.length),
      weekdayNames: [0, 1, 2, 3, 4, 5, 6].map((i) => wdLong(i)),
      weekdayShort: [0, 1, 2, 3, 4, 5, 6].map((i) => wdLong(i).slice(0, 2)),
      staff: staffList.map((s) => ({ id: s.id, name: s.name })),
      days: schedule.days.map((d) => ({ ...d, isClosed: closedSet.has(d.day), half: halfMap[d.day] || null, blockedKeys: Object.keys(shiftParts).filter((k) => blockedHalf(d.day, k)),
        skipKeys: dayOrderedKeys.filter((k) => (multiOn ? wantOn(d, k) === 0 : (d.isWeekend || d.isHoliday) ? wkCount(k) === 0 : wdCount(k) === 0)) })), // shift not needed that day
      columns,
      shifts,
      skipKeys: new Set(dayOrderedKeys.filter((k) => !multiOn && wkCount(k) === 0)),
      quotaKeys: new Set(dayShiftDefs.filter((d) => d.frequency === "quota").map((d) => d.key)),
      wanted: multiOn ? Object.fromEntries(placeShifts.map((x) => [x.key, Math.max(1, x.count_weekday || 0)])) : Object.fromEntries(dayOrderedKeys.map((k) => [k, Math.max(1, wdCount(k))])), // places per shift that are wanted; more people (filled up) is extra, not "unbesetzt"
      weekendMax: multiOn ? Object.fromEntries(placeShifts.map((x) => [x.key, x.count_weekend || 0])) : Object.fromEntries(dayOrderedKeys.map((k) => [k, wkCount(k)])), // Sa/So/holiday
      matrix: staffDayMatrix,
      covers: new Set(staffList.flatMap((s) => schedule.days.filter((d) => (coverInfo(s.id, d.day, staffDayMatrix[s.id]?.[d.day]) || {}).kind === "rep").map((d) => `${s.id}|${d.day}`))), // red ↺ = eingesprungen (no reason on the board)
      swaps: new Set(staffList.flatMap((s) => schedule.days.filter((d) => (coverInfo(s.id, d.day, staffDayMatrix[s.id]?.[d.day]) || {}).kind === "swap").map((d) => `${s.id}|${d.day}`))), // violet ⇄ = getauscht
      nameOf: staffMap,
      absentByDay,
      hours: schedule.hours,
      targets: schedule.targetOf,
      satCount: schedule.satCount,
      sunCount: schedule.sunCount,
      warnings: schedule.warnings || [],
      notes: schedule.notes || [],
    };
  }

  async function downloadExcel() {
    if (!schedule) return;
    try {
      const bytes = buildScheduleXlsx(exportInput());
      await downloadXlsx(bytes, `Dienstplan_${year}-${String(monthIdx + 1).padStart(2, "0")}.xlsx`);
      setExcelState("done");
      setTimeout(() => setExcelState("idle"), 6000);
    } catch (err) {
      console.error(err);
      setExcelState("error");
      setTimeout(() => setExcelState("idle"), 6000);
    }
  }

  // "Drucken / PDF": clean A4 sheets for the notice board (no absences, no vacation, no sickness)
  function printPlan() {
    if (!schedule) return;
    if (orgCtx && changeCount > 0 && !window.confirm(changeCount === 1 ? tx("Dieser Plan hat 1 Änderung, die noch nicht veröffentlicht ist.\n\nTrotzdem drucken? Auf dem Ausdruck steht dann „Entwurf“.") : tx("Dieser Plan hat {0} Änderungen, die noch nicht veröffentlicht sind.\n\nTrotzdem drucken? Auf dem Ausdruck steht dann „Entwurf“.", changeCount))) return;
    setPrintState("busy");
    try {
      const status = !orgCtx ? "" : changeCount === 0 ? "published" : "draft";
      const input = exportInput();
      // Krank on the board = health data visible to everybody: only when the Leitung says so for this print
      const hasSick = Object.values(input.matrix || {}).some((m) => Object.values(m || {}).includes("K"));
      input.showSick = hasSick && window.confirm(tx("Krankheitstage im Ausdruck als „K – Krank“ zeigen?\n\nDer Aushang ist für alle sichtbar (Gesundheitsdaten, DSGVO).\n\nOK = „K – Krank“ zeigen · Abbrechen = nur „A – abwesend“"));
      const ok = openPrintView(input, { year, monthIdx, orgName: orgCtx ? orgCtx.orgName : "", status });
      setPrintState(ok ? "done" : "blocked");
    } catch (err) {
      console.error(err);
      setPrintState("error");
    }
    setTimeout(() => setPrintState("idle"), 6000);
  }

  function copyAsText() {
    if (!schedule) return;
    const text = buildScheduleText();
    navigator.clipboard?.writeText(text).then(
      () => { setCopyState("done"); setTimeout(() => setCopyState("idle"), 2000); },
      () => setCopyState("idle")
    );
  }

  function buildStaffEmailBody(staff) {
    // mailto: bodies are plain text only — no real HTML tables. This uses padded columns so
    // it still lines up like a table in most mail apps, while staying short enough that long
    // mailto: links don't silently fail to open.
    const lines = [];
    lines.push(tx("Hallo {0},", staff.name));
    lines.push("");
    lines.push(tx("Dienstplan {0} {1}:", monthName(monthIdx), year));
    lines.push("");
    lines.push(tx("Tag  Wochentag   Schicht"));
    lines.push("---  ----------  -----------");
    schedule.days.forEach((d) => {
      dayOrderedKeys.forEach((st) => {
        if ((d.shifts[st] || []).includes(staff.id)) {
          lines.push(`${String(d.day).padEnd(5)}${wdLong(d.weekday).padEnd(12)}${shiftMeta[st].label}`);
        }
      });
    });
    lines.push("");
    const h = schedule.hours[staff.id] || 0;
    const t = schedule.targetOf[staff.id] || 0;
    lines.push(tx("Stunden: {0} / {1} (Ziel)", h.toFixed(1), t.toFixed(1)));
    lines.push(tx("Samstage: {0}   Sonntage: {1}", schedule.satCount[staff.id] || 0, schedule.sunCount[staff.id] || 0));
    lines.push("");
    lines.push(tx("Gruß"));
    return lines.join("\n");
  }

  function buildMailtoUrl(staff) {
    if (!schedule || !staff.email) return "";
    const subject = tx("Dienstplan {0} {1}", monthName(monthIdx), year);
    const body = buildStaffEmailBody(staff);
    return `mailto:${encodeURIComponent(staff.email)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  }

  // The full multi-person table is too long to fit reliably in a mailto: body (many mail
  // apps silently refuse very long mailto: links). So instead: copy the whole table to the
  // clipboard (via the onClick, which still runs on a real click), and let the anchor's own
  // href open a blank e-mail with just the subject filled in — the admin pastes the table in
  // themselves, which works regardless of size and avoids programmatic-navigation blocking.
  function fullTableMailtoUrl() {
    const subject = tx("Dienstplan {0} {1}", monthName(monthIdx), year) + (viewMode === "byStaff" ? tx(" — nach Mitarbeiter") : "");
    return `mailto:?subject=${encodeURIComponent(subject)}`;
  }
  function copyFullTableForEmail() {
    if (!schedule) return;
    navigator.clipboard?.writeText(buildScheduleText()).then(() => {
      setEmailTableState("copied");
      setTimeout(() => setEmailTableState("idle"), 4000);
    });
  }

  return (
    <div dir="ltr" className="dg-root min-h-screen bg-slate-50 text-slate-900">
      <PlannerShell sidebar={orgCtx ? <OrgBar onLoadStaff={loadStaffFromDb} staffList={staffList} toDb={staffToDb} onIdsChanged={applyStaffIds} year={year} monthIdx={monthIdx} onLoadPlan={applyLoadedPlan} hasPlan={!!schedule} onImportWishes={importWishes} onImportRequests={importRequests} /> : null}>
        <header className="dg-pagehead">
          <div>
            <h1>{tx("Dienstplan")}</h1>
            <p>{tx("Frei definierbare Schichten unter Berücksichtigung der Wochenstunden, der Nachtdienstrotation und der Wochenendquote – nach dem Erstellen manuell bearbeitbar.")}</p>
          </div>
          {!orgCtx && <span className="text-sm text-slate-500">{tx("Ohne Anmeldung: Plan nur in diesem Browser")}</span>}
        </header>

        {/* Mehrere Standorte: only when /admin released it for this company */}
        {orgCtx && locAllowed && (
          <StandorteSettings orgCtx={orgCtx} canManage={canManagePlaces} multi={locMulti} locations={locations} locShifts={locShifts} teams={teams}
            year={year} monthIdx={monthIdx} staffList={staffList} hoursOf={placeHoursOf} onChanged={() => setLocBump((n) => n + 1)} />
        )}

        {/* Archive */}
        {archiveList.length > 0 && (
          <section className="bg-white border border-slate-200 rounded-2xl shadow-sm p-4">
            <h2 className="text-sm font-semibold text-slate-700 mb-2">{tx("Archiv gespeicherter Monate")}</h2>
            <div className="flex flex-wrap gap-1.5">
              {archiveList.map((a) => {
                const [ay, am] = a.monthValue.split("-").map((n) => parseInt(n, 10));
                const label = `${monthName(am - 1)} ${ay}`;
                const isOpen = viewingArchive?.monthValue === a.monthValue;
                return (
                  <span key={a.monthValue} className={`inline-flex items-center gap-1.5 border text-xs rounded-full pl-1 pr-2.5 py-1 ${isOpen ? "bg-sky-100 border-sky-300 text-sky-800" : "bg-slate-50 border-slate-200 text-slate-600"}`}>
                    <button onClick={() => (isOpen ? setViewingArchive(null) : loadArchivedMonth(a.monthValue))} className="hover:underline">
                      {label} ({a.staffCount}{tx(" MA)")}</button>
                    <button onClick={() => deleteArchivedMonth(a.monthValue)} className="hover:text-rose-600 rounded-full p-0.5" aria-label={tx("Löschen")}>
                      <Trash2 size={12} />
                    </button>
                  </span>
                );
              })}
            </div>

            {viewingArchive && (
              <div className="mt-4 border-t border-slate-100 pt-4">
                <h3 className="text-xs font-semibold text-slate-600 mb-2">
                  {(() => { const [ay, am] = viewingArchive.monthValue.split("-").map((n) => parseInt(n, 10)); return `${monthName(am - 1)} ${ay}`; })()}{tx(" — nur zur Ansicht (nicht bearbeitbar)")}</h3>
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="bg-slate-50 text-slate-500 border-b border-slate-100">
                        <th className="px-2 py-1.5 text-left font-medium whitespace-nowrap">{tx("Tag")}</th>
                        <th className="px-2 py-1.5 text-left font-medium whitespace-nowrap">{tx("Wochentag")}</th>
                        {dayOrderedKeys.map((st) => (
                          <th key={st} className="px-2 py-1.5 text-left font-medium whitespace-nowrap">{shiftMeta[st].label}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {viewingArchive.days.map((d) => {
                        const nameOfArchived = (id) => viewingArchive.staff.find((s) => s.id === id)?.name || "";
                        return (
                          <tr key={d.day} className="border-b border-slate-50">
                            <td className="px-2 py-1 whitespace-nowrap font-medium">{d.day}</td>
                            <td className="px-2 py-1 whitespace-nowrap text-slate-500">{wdLong(d.weekday)}</td>
                            {dayOrderedKeys.map((st) => (
                              <td key={st} className="px-2 py-1 whitespace-nowrap">{(d.shifts[st] || []).map(nameOfArchived).filter(Boolean).join(", ")}</td>
                            ))}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </section>
        )}

        {/* Setup card */}
        <section className="bg-white border border-slate-200 rounded-2xl shadow-sm p-4 space-y-5">
          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label className="flex items-center gap-1.5 text-sm font-medium text-slate-700 mb-1.5">
                <Calendar size={16} />{tx(" Planungsmonat")}</label>
              <input
                type="month"
                value={monthValue}
                onChange={(e) => { if (unsaved && !window.confirm(tx(LEAVE_MSG))) return; setMonthValue(e.target.value); setSchedule(null); setSavedDays(null); setEditMode(false); }}
                className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500"
              />
              <p className="text-xs text-slate-400 mt-1">{monthName(monthIdx)} {year} — {totalDays}{tx(" Tage")}</p>
              {tailInfo && <p className="text-xs text-teal-700 mt-1" title={tx("Nachtdienst-Blöcke laufen weiter (höchstens 4 Nächte) oder es folgen 2 freie Tage; endet der Vormonat an einem Samstag, bekommt der Sonntag dieselbe Schicht; kein Frühdienst nach Spätdienst; höchstens 6 Tage in Folge.")}>{tx("↪ Monatsübergang: Ende ")}{tailInfo.label}{tx(" wird berücksichtigt")}</p>}
            </div>

            {multiOn ? (
              <div className="text-xs text-slate-600 rounded-lg bg-teal-50 border border-teal-100 p-3">
                <div className="font-medium text-slate-700 mb-1">{tx("Mehrere Einsatzorte")}</div>{tx("Schichten, Besetzung und Teams stehen oben bei den Orten. Im Plan unten gibt es eine Spalte je Schicht und Ort; über die Reiter lässt sich ein Ort allein anzeigen.")}</div>
            ) : (
            <div>
              <label className="text-sm font-medium text-slate-700 mb-1.5 block">{tx("Benötigte Personen je Schicht (gleichzeitig)")}</label>
              <div className="overflow-x-auto" data-people-table>
                <table className="text-xs border-separate border-spacing-x-1 border-spacing-y-1">
                  <thead>
                    <tr>
                      <th />
                      {["F", ...dayShiftDefs.filter((d) => d.frequency !== "quota").map((d) => d.key), ...(useLate ? ["S"] : [])].map((st) => (
                        <th key={st} className={`text-[11px] font-medium text-center px-0.5 max-w-[84px] truncate ${shiftMeta[st].text}`} title={shiftMeta[st].label}>{ocIcon(st)}{shiftMeta[st].label}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {[["wd", tx("Mo–Fr")], ["we", tx("Sa, So, Feiertag")]].map(([row, rl]) => (
                      <tr key={row}>
                        <td className="text-[11px] text-slate-500 pr-1 whitespace-nowrap">{rl}</td>
                        {["F", ...dayShiftDefs.filter((d) => d.frequency !== "quota").map((d) => d.key), ...(useLate ? ["S"] : [])].map((st) => (
                          <td key={st}>
                            <input
                              type="number" min={row === "wd" && !oncallKind(st) ? 1 : 0} max={5}
                              data-count={`${row}-${st}`}
                              aria-label={`${shiftMeta[st].label} ${rl}`}
                              value={row === "wd" ? wdCount(st) : wkCount(st)}
                              onChange={(e) => (row === "wd"
                                ? setPerShiftCount((p) => ({ ...p, [st]: oncallKind(st) ? Math.max(0, Math.min(5, parseInt(e.target.value) || 0)) : Math.max(1, Math.min(5, parseInt(e.target.value) || 1)) }))
                                : setWeekendCount((p) => ({ ...p, [st]: Math.max(0, Math.min(5, parseInt(e.target.value) || 0)) })))}
                              className={`w-14 border rounded-lg px-1 py-1.5 text-sm text-center focus:outline-none focus:ring-2 focus:ring-teal-500 ${(row === "we" ? wkCount(st) : wdCount(st)) === 0 ? "border-slate-200 bg-slate-50 text-slate-400" : "border-slate-300"}`}
                            />
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="text-[11px] text-slate-400 mt-1">{tx("0 = an diesen Tagen keine Schicht.")}{settingsDirty && <> <button type="button" onClick={saveSettings} className="text-teal-700 font-medium underline">{tx("Als Standard speichern")}</button></>}</p>
              {dayShiftDefs.some((d) => d.frequency === "quota") && (
                <p className="text-[11px] text-slate-400 mt-1.5">
                  {dayShiftDefs.filter((d) => d.frequency === "quota").map((d) => tx("{0} ({1}x/Monat)", d.label, d.quotaCount || 9)).join(", ")}{tx(" laufen separat, bevorzugt die Teamleitung, sonst wer am wenigsten Schichten hat.")}</p>
              )}
            </div>
            )}
          </div>

          {multiOn ? null : (<>
          {/* Shift definitions: F/S keep their one special rule (adjacency) but are fully
              renameable/retimeable; every other shift is freely add/remove/editable, and the
              system always ASKS (via the checkbox below) whether a given shift needs the 2-day
              mandatory rest afterward — that's no longer tied to any fixed "night" slot. */}
          <Fold title={tx("Schichtzeiten")} hint={dayOrderedKeys.length === 1 ? tx("1 Schicht") : tx("{0} Schichten", dayOrderedKeys.length)}><div>
            <div className="space-y-2">
              {["F", ...(useLate ? ["S"] : [])].map((key) => (
                <div key={key} className="grid grid-cols-[auto,1fr,1fr,auto,auto] gap-1.5 items-center bg-slate-50/60 rounded-lg p-2">
                  <span className={`text-[11px] font-medium px-1.5 ${shiftMeta[key].text}`}>{key}</span>
                  <input
                    value={specialShifts[key].label}
                    onChange={(e) => setSpecialShifts((p) => ({ ...p, [key]: { ...p[key], label: e.target.value } }))}
                    className="border border-slate-300 rounded-lg px-2.5 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500"
                  />
                  <input
                    value={specialShifts[key].time}
                    onChange={(e) => setSpecialShifts((p) => ({ ...p, [key]: { ...p[key], time: e.target.value } }))}
                    placeholder="06:00-14:00"
                    className="border border-slate-300 rounded-lg px-2.5 py-1.5 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-teal-500"
                  />
                  <span className="text-[11px] text-slate-400 font-mono whitespace-nowrap">{shiftMeta[key].hours.toFixed(1)}{tx(" Std.")}</span>
                  {key === "S" ? (
                    <button type="button" onClick={() => setUseLate(false)} title={tx("Spätdienst entfernen")} aria-label={tx("Spätdienst entfernen")} className="text-slate-400 hover:text-rose-600 p-1 active:translate-y-px"><Trash2 size={14} /></button>
                  ) : <span />}
                </div>
              ))}
              {!useLate && (
                <button type="button" onClick={() => setUseLate(true)} className="inline-flex items-center gap-1 text-sm text-teal-700 hover:text-teal-800 font-medium px-2 py-1.5 rounded-lg border border-dashed border-teal-300 active:translate-y-px">
                  <Plus size={15} />{tx(" Spätdienst hinzufügen")}</button>
              )}
              {dayShiftDefs.map((def, idx) => {
                const guessedNight = /nacht|night|graveyard/i.test(def.label || "") || (() => {
                  const t = parseTimeRange(def.time);
                  return !!t && t.endMin <= t.startMin;
                })();
                return (
                <div key={def.key} className="bg-slate-50/60 rounded-lg p-2 space-y-1.5">
                  <div className="grid grid-cols-1 sm:grid-cols-[1fr,1fr,auto,auto,auto] gap-1.5 items-center">
                    <input
                      value={def.label}
                      onChange={(e) => setDayShiftDefs((prev) => prev.map((d, i) => (i === idx ? { ...d, label: e.target.value } : d)))}
                      className="border border-slate-300 rounded-lg px-2.5 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500"
                      placeholder={tx("Name")}
                    />
                    <input
                      value={def.time}
                      onChange={(e) => setDayShiftDefs((prev) => prev.map((d, i) => (i === idx ? { ...d, time: e.target.value } : d)))}
                      placeholder="08:00-16:00"
                      className="border border-slate-300 rounded-lg px-2.5 py-1.5 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-teal-500"
                    />
                    <select
                      value={oncallKind(def.key) ? `oc_${oncallKind(def.key)}` : def.frequency}
                      data-kind={def.key}
                      onChange={(e) => {
                        const v = e.target.value;
                        if (v.startsWith("oc_")) { // Bereitschaft: runs every day, never night-style rest
                          const kind = v.slice(3);
                          setDayShiftDefs((prev) => prev.map((d, i) => (i === idx ? { ...d, frequency: "daily", requiresRestAfter: false } : d)));
                          setOncallCfg((p) => ({ ...p, [def.key]: p[def.key] && p[def.key].kind === kind ? p[def.key] : { ...OC_DEFAULT[kind] } }));
                        } else {
                          setDayShiftDefs((prev) => prev.map((d, i) => (i === idx ? { ...d, frequency: v } : d)));
                          setOncallCfg((p) => { const n = { ...p }; delete n[def.key]; return n; });
                        }
                      }}
                      className="border border-slate-300 rounded-lg px-2 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-teal-500"
                    >
                      <option value="daily">{tx("Täglich")}</option>
                      <option value="quota">{tx("Kontingent/Monat")}</option>
                      <option value="oc_home">{tx("🏠 Rufbereitschaft (zu Hause)")}</option>
                      <option value="oc_site">{tx("🛏 Bereitschaftsdienst (vor Ort)")}</option>
                    </select>
                    {def.frequency === "quota" ? (
                      <div className="flex items-center gap-1.5">
                        <input
                          type="number"
                          min={1}
                          value={def.quotaCount || 9}
                          onChange={(e) => setDayShiftDefs((prev) => prev.map((d, i) => (i === idx ? { ...d, quotaCount: Math.max(1, parseInt(e.target.value) || 1) } : d)))}
                          className="w-16 border border-slate-300 rounded-lg px-2 py-1.5 text-xs text-center focus:outline-none focus:ring-2 focus:ring-teal-500"
                          title={tx("Wie oft pro Monat")}
                        />
                        <label className="flex items-center gap-1 text-[10px] text-fuchsia-700 whitespace-nowrap" title={tx("Bevorzugt die als „Teamleitung“ markierte Person")}>
                          <input type="checkbox" checked={!!def.preferLead} onChange={(e) => setDayShiftDefs((prev) => prev.map((d, i) => (i === idx ? { ...d, preferLead: e.target.checked } : d)))} />{tx("Leitung")}</label>
                      </div>
                    ) : (
                      <span className="text-[11px] text-slate-400 font-mono">{(oncallKind(def.key) ? oncallSpanHours(def.time) : computeShiftHours(def.time)).toFixed(1)}{tx(" Std.")}</span>
                    )}
                    <button onClick={() => setDayShiftDefs((prev) => prev.filter((_, i) => i !== idx))} className="justify-self-end text-slate-400 hover:text-rose-600 p-1.5 rounded-lg hover:bg-rose-50" aria-label={tx("Entfernen")}>
                      <Trash2 size={15} />
                    </button>
                  </div>
                  {def.frequency !== "quota" && !oncallKind(def.key) && (
                    <label className="flex items-start gap-1.5 text-[11px] text-indigo-700 bg-indigo-50 border border-indigo-100 rounded-lg px-2 py-1.5">
                      <input
                        type="checkbox"
                        className="mt-0.5"
                        checked={!!def.requiresRestAfter}
                        onChange={(e) => setDayShiftDefs((prev) => prev.map((d, i) => (i === idx ? { ...d, requiresRestAfter: e.target.checked } : d)))}
                      />
                      <span>{tx("Braucht diese Schicht danach mindestens 2 Tage Pause? (z. B. bei Nachtschichten)")}{guessedNight && !def.requiresRestAfter && <span className="text-indigo-500">{tx(" — sieht nach einer Nachtschicht aus, evtl. ankreuzen?")}</span>}
                      </span>
                    </label>
                  )}
                </div>
                );
              })}
            </div>
            <button
              onClick={() => setDayShiftDefs((prev) => [...prev, { key: `custom${Date.now()}`, label: tx("Neue Schicht"), time: "08:00-16:00", frequency: "daily", requiresRestAfter: false }])}
              className="dg-add mt-2 inline-flex items-center gap-1 text-sm text-teal-700 hover:text-teal-800 font-medium"
            >
              <Plus size={15} />{tx(" Schicht hinzufügen")}</button>
            {arbzgOn && <ArbzgShiftHint items={[...["F", ...(useLate ? ["S"] : [])].map((k) => ({ label: specialShifts[k].label, time: specialShifts[k].time })), ...dayShiftDefs.filter((d) => !oncallKind(d.key)).map((d) => ({ label: d.label, time: d.time }))]} />}
          </div></Fold>

          {/* Regeln & Bereitschaft (29 Nov 2026): weekly rotation, on-call kinds with own counting/pay, the fixed rules, save */}
          <Fold title={tx("Regeln & Bereitschaft")} hint={[rotation === "weekly" ? tx("wochenweise") : tx("täglich gemischt"), dayShiftDefs.filter((d) => oncallKind(d.key)).length ? tx("{0}× Bereitschaft", dayShiftDefs.filter((d) => oncallKind(d.key)).length) : null].filter(Boolean).join(" · ")}><div className="space-y-4" data-rules>
            <div>
              <div className="text-sm font-medium text-slate-700 mb-1.5">{tx("Schichtwechsel")}</div>
              <div className="grid sm:grid-cols-2 gap-2">
                {[["mixed", tx("Täglich gemischt"), tx("Wie bisher: jeden Tag wird neu verteilt, nach Stunden und Wochenenden.")],
                  ["weekly", tx("Wochenweise: {0}", rotCycle.map((k) => shiftMeta[k].label).join(" → ") || tx("Früh → Spät")),
                    [tx("Jede Person hat pro Woche eine Hauptschicht und wechselt jeden Montag weiter."),
                      restRequiringKeys.length ? tx("Nachtdienste bleiben in Blöcken von 2–4 Nächten. Wer vom Nachtdienst befreit ist, wechselt ohne Nachtdienst.") : tx("Ohne Nachtdienst: nur die Schichten oben. Eine Nachtschicht kommt erst dazu, wenn sie unter „Schichtzeiten“ angelegt ist."),
                    ].join(" ")]].map(([v, l, h]) => (
                  <label key={v} className={`flex items-start gap-2 rounded-xl border p-2.5 cursor-pointer ${rotation === v ? "border-teal-500 bg-teal-50/60" : "border-slate-200 hover:bg-slate-50"}`}>
                    <input type="radio" name="dg-rotation" className="mt-1" checked={rotation === v} onChange={() => setRotation(v)} data-rotation={v} />
                    <span><span className="block text-sm font-medium text-slate-800">{l}</span><span className="block text-[11px] text-slate-500 mt-0.5">{h}</span></span>
                  </label>
                ))}
              </div>
              {rotation === "weekly" && rotCycle.length < 2 && <p className="text-[11px] text-amber-700 mt-1">{tx("Für den Wechsel braucht es mindestens zwei Schichten: Frühdienst und Spätdienst (oder eine Nachtschicht mit 2 Tagen Pause danach). Sonst wird täglich gemischt verteilt.")}</p>}
            </div>

            <div>
              <div className="text-sm font-medium text-slate-700 mb-1.5">{tx("Bereitschaft")}</div>
              <div className="space-y-2">
                {dayShiftDefs.filter((d) => oncallKind(d.key)).map((def) => {
                  const c = oncallCfg[def.key];
                  const setC = (patch) => setOncallCfg((p) => ({ ...p, [def.key]: { ...p[def.key], ...patch } }));
                  const raw = oncallSpanHours(def.time);
                  return (
                    <div key={def.key} data-oncall={def.key} className={`rounded-xl border p-2.5 ${c.kind === "home" ? "border-sky-200 bg-sky-50/50" : "border-violet-200 bg-violet-50/50"}`}>
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
                        <span className="font-medium text-slate-800">{ocIcon(def.key)}{def.label}</span>
                        {(() => { // Von / Bis (same field as under „Schichtzeiten“); end before start = until the next morning
                          const [a0, b0] = String(def.time || "").split("-").map((x) => x.trim());
                          const setT = (a1, b1) => setDayShiftDefs((prev) => prev.map((d) => (d.key === def.key ? { ...d, time: `${a1 || "00:00"}-${b1 || "00:00"}` } : d)));
                          return (
                            <span className="inline-flex items-center gap-1 text-xs text-slate-600" data-oncall-time>
                              {tx("von")}<input type="time" value={a0 || ""} onChange={(e) => setT(e.target.value, b0)} className="border border-slate-300 rounded-lg px-1.5 py-0.5 font-mono" data-oc-from />
                              {tx("bis")}<input type="time" value={b0 || ""} onChange={(e) => setT(a0, e.target.value)} className="border border-slate-300 rounded-lg px-1.5 py-0.5 font-mono" data-oc-to />
                              <span className="text-[11px] text-slate-400 font-mono">= {dec(raw.toFixed(1))}{tx(" Std.")}{parseTimeRange(def.time) && parseTimeRange(def.time).endMin <= parseTimeRange(def.time).startMin ? tx(" (bis zum nächsten Tag)") : ""}</span>
                            </span>
                          );
                        })()}
                        <span className="text-[11px] text-slate-500">{c.kind === "home" ? tx("zu Hause, erreichbar – darf zusätzlich zu einer Schicht am selben Tag sein") : tx("vor Ort im Ruheraum – wie eine eigene Schicht, am nächsten Morgen kein Frühdienst")}</span>
                      </div>
                      <div className="mt-2 grid sm:grid-cols-2 gap-2 text-xs">
                        <label className="flex items-center gap-1.5 text-slate-600">{tx("Zählt als Arbeitszeit")}
                          <input type="number" min={0} max={100} value={c.workPct} onChange={(e) => setC({ workPct: Math.max(0, Math.min(100, parseInt(e.target.value) || 0)) })} className="w-16 border border-slate-300 rounded-lg px-1.5 py-1 text-center" data-workpct />%
                          <span className="text-slate-400">= {dec((raw * (c.workPct || 0) / 100).toFixed(1))}{tx(" Std. je Dienst")}</span>
                        </label>
                        <label className="flex flex-wrap items-center gap-1.5 text-slate-600">{tx("Vergütung")}
                          <select value={c.payMode} onChange={(e) => setC({ payMode: e.target.value })} className="border border-slate-300 rounded-lg px-1.5 py-1" data-paymode>
                            <option value="pct">{tx("% der Stunden")}</option>
                            <option value="flat">{tx("€ pauschal je Dienst")}</option>
                          </select>
                          <input type="number" min={0} step={c.payMode === "pct" ? 0.5 : 1} value={c.payValue} onChange={(e) => setC({ payValue: Math.max(0, Number(e.target.value) || 0) })} className="w-20 border border-slate-300 rounded-lg px-1.5 py-1 text-center" data-payvalue />
                          <span className="text-slate-400">{c.payMode === "pct" ? tx("% → {0} bezahlte Std. je Dienst", dec((raw * (c.payValue || 0) / 100).toFixed(2))) : tx("€ je Dienst")}</span>
                        </label>
                      </div>
                      {c.kind === "home" && (
                        <div className="mt-2 pt-2 border-t border-sky-100" data-callout>
                          <div className="text-[11px] font-medium text-slate-700">{tx("Einsatz – zur Arbeit gerufen")}</div>
                          <div className="mt-1 grid sm:grid-cols-2 gap-2 text-xs">
                            <label className="flex items-center gap-1.5 text-slate-600">{tx("Zählt als Arbeitszeit")}
                              <input type="number" min={0} max={100} value={c.calloutWorkPct ?? 100} onChange={(e) => setC({ calloutWorkPct: Math.max(0, Math.min(100, parseInt(e.target.value) || 0)) })} className="w-16 border border-slate-300 rounded-lg px-1.5 py-1 text-center" data-callout-workpct />%
                            </label>
                            <label className="flex flex-wrap items-center gap-1.5 text-slate-600">{tx("Vergütung")}
                              <select value={c.calloutPayMode || "pct"} onChange={(e) => setC({ calloutPayMode: e.target.value })} className="border border-slate-300 rounded-lg px-1.5 py-1" data-callout-paymode>
                                <option value="pct">{tx("% der Einsatzstunden")}</option>
                                <option value="flat">{tx("€ je Einsatzstunde")}</option>
                              </select>
                              <input type="number" min={0} step={c.calloutPayMode === "flat" ? 0.5 : 5} value={c.calloutPayValue ?? 100} onChange={(e) => setC({ calloutPayValue: Math.max(0, Number(e.target.value) || 0) })} className="w-20 border border-slate-300 rounded-lg px-1.5 py-1 text-center" data-callout-payvalue />
                              <span className="text-slate-400">{(c.calloutPayMode || "pct") === "pct" ? tx("% (z. B. 125 = mit 25 % Zuschlag)") : tx("€ je Std.")}</span>
                            </label>
                          </div>
                          <p className="text-[11px] text-slate-400 mt-1">{tx("Die Stunden im Einsatz tragen Sie nach dem Monat unten in der „Zusammenfassung pro Mitarbeiter“ ein.")}</p>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
              <div className="flex flex-wrap gap-2 mt-2">
                <button type="button" onClick={() => addOncallShift("home")} data-add-oncall="home" className="dg-add inline-flex items-center gap-1 text-sm text-sky-700 font-medium px-2 py-1.5 rounded-lg border border-dashed border-sky-300 hover:bg-sky-50"><Plus size={15} />{tx(" 🏠 Rufbereitschaft (zu Hause)")}</button>
                <button type="button" onClick={() => addOncallShift("site")} data-add-oncall="site" className="dg-add inline-flex items-center gap-1 text-sm text-violet-700 font-medium px-2 py-1.5 rounded-lg border border-dashed border-violet-300 hover:bg-violet-50"><Plus size={15} />{tx(" 🛏 Bereitschaftsdienst (vor Ort)")}</button>
              </div>
              <p className="text-[11px] text-slate-400 mt-1">{tx("Name und Uhrzeit stehen oben unter „Schichtzeiten“. Wie viele Personen: in der Tabelle „Benötigte Personen je Schicht“. Verteilt wird gerecht nach Anzahl der Bereitschaften.")}</p>
            </div>

            <div>
              <div className="text-sm font-medium text-slate-700 mb-1">{tx("Feste Regeln (gelten immer)")}</div>
              <ul className="text-[11px] text-slate-600 list-disc pl-4 space-y-0.5">
                <li>{tx("Höchstens 6 Arbeitstage am Stück, danach 2 freie Tage.")}</li>
                <li>{tx("Nachtdienste in Blöcken von 2–4 Nächten, danach 2 Ruhetage.")}</li>
                <li>{tx("Kein Frühdienst am Morgen nach einem Spätdienst oder Bereitschaftsdienst vor Ort.")}</li>
                <li>{tx("Jede Person mindestens 2 Samstage und 2 Sonntage im Monat (außer „Wochenende befreit“).")}</li>
                <li>{tx("Samstag und Sonntag bleiben möglichst bei derselben Person.")}</li>
                <li>{tx("Urlaub, Krankheit und Wünsche „Frei“ werden nie verplant.")}</li>
              </ul>
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-slate-100">
              <button type="button" onClick={saveSettings} disabled={settingsState.s === "saving" || (!settingsDirty && settingsState.s !== "error")} data-save-settings
                className="mt-2 inline-flex items-center gap-1.5 rounded-lg bg-teal-700 text-white text-sm font-medium px-3 py-1.5 hover:bg-teal-800 disabled:opacity-40 active:translate-y-px">
                <Check size={15} />{settingsState.s === "saving" ? tx("Speichert …") : tx("Einstellungen speichern")}</button>
              <span className="mt-2 text-[11px] text-slate-500">
                {settingsState.s === "error" ? <span className="text-rose-700">{settingsState.msg}</span>
                  : settingsDirty ? <span className="text-amber-700">{tx("Nicht gespeichert")}</span>
                  : settingsState.s === "saved" ? <span className="text-emerald-700">{tx("Gespeichert ✓")}</span>
                  : tx("Schichten, Besetzung, Schichtwechsel und Bereitschaft gelten dann für jeden neuen Plan.")}
              </span>
            </div>
          </div></Fold>

          </>)}

          {/* Staff list */}
          <Fold title={tx("Mitarbeiter")} hint={staffList.length === 1 ? tx("1 Person") : tx("{0} Personen", staffList.length)}><div>
            <div className="hidden sm:grid grid-cols-[1.1fr,1.3fr,0.8fr,1.6fr,auto] gap-2 text-[11px] text-slate-400 px-1 mb-1">
              <span>{tx("Name")}</span>
              <span>{tx("E-Mail (für Dienstplan-Versand)")}</span>
              <span>{tx("Wochenstunden")}</span>
              <span>{tx("Beschäftigungsart / Ausnahmen")}</span>
              <span></span>
            </div>
            <div className="space-y-2">
              {staffList.map((s) => (
                <div key={s.id} className="grid grid-cols-1 sm:grid-cols-[1.1fr,1.3fr,0.8fr,1.6fr,auto] gap-1.5 items-center bg-slate-50/60 sm:bg-transparent rounded-lg p-2 sm:p-0">
                  <input
                    value={s.name}
                    onChange={(e) => renameStaff(s.id, e.target.value)}
                    className="border border-slate-300 rounded-lg px-2.5 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500"
                  />
                  <input
                    type="email"
                    value={s.email || ""}
                    onChange={(e) => updateStaffField(s.id, "email", e.target.value)}
                    placeholder={tx("name@firma.de")}
                    className="border border-slate-300 rounded-lg px-2.5 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500"
                  />
                  <input
                    value={s.personnelNo || ""}
                    onChange={(e) => updateStaffField(s.id, "personnelNo", e.target.value.slice(0, 30))}
                    placeholder={tx("Personal-Nr.")}
                    aria-label={tx("Personalnummer {0}", s.name)}
                    className="w-28 border border-slate-300 rounded-lg px-2.5 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500"
                  />
                  <div className="flex items-center gap-1">
                    <input
                      type="number"
                      step="0.5"
                      min="1"
                      value={s.weeklyHours}
                      onChange={(e) => setStaffList((prev) => prev.map((p) => (p.id === s.id ? { ...p, weeklyHours: Math.max(0, parseFloat(e.target.value) || 0), employmentType: null } : p)))}
                      className="w-20 border border-slate-300 rounded-lg px-2 py-1.5 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-teal-500"
                    />
                    <span className="text-[11px] text-slate-400">{tx("Std.")}</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px]">
                    <div className="flex gap-1">
                      {[
                        { key: "full", label: "Vollzeit", hours: 38.5 },
                        { key: "part", label: "Teilzeit", hours: 20 },
                        { key: "mini", label: "Minijob", hours: 10 },
                      ].map((opt) => {
                        const active = s.employmentType === opt.key;
                        return (
                          <button
                            key={opt.key}
                            type="button"
                            onClick={() => setStaffList((prev) => prev.map((p) => (p.id === s.id ? { ...p, weeklyHours: opt.hours, employmentType: opt.key } : p)))}
                            className={`px-1.5 py-0.5 rounded-full border transition-colors ${
                              active
                                ? "bg-teal-600 border-teal-600 text-white"
                                : "border-slate-200 text-slate-500 hover:bg-slate-100"
                            }`}
                          >
                            {tx(opt.label)}
                          </button>
                        );
                      })}
                    </div>
                    <label className="flex items-center gap-1 text-slate-500">
                      <input type="checkbox" checked={!!s.nightExempt} onChange={(e) => updateStaffField(s.id, "nightExempt", e.target.checked)} />{tx("Befreit von Nachtschichten (Schichten mit Ruhepflicht)")}</label>
                    <label className="flex items-center gap-1 text-slate-500">
                      <input type="checkbox" checked={!!s.weekendExempt} onChange={(e) => updateStaffField(s.id, "weekendExempt", e.target.checked)} />{tx("Befreit von Wochenendquote")}</label>
                    <label className="flex items-center gap-1 text-fuchsia-700">
                      <input type="checkbox" checked={!!s.isTeamLead} onChange={(e) => updateStaffField(s.id, "isTeamLead", e.target.checked)} />{tx("Teamleitung (bevorzugt für Kontingent-Schichten)")}</label>
                    {sollCtx.contract && <WorkDaysPicker value={s.workDays} weeklyHours={s.weeklyHours} name={s.name} onChange={(v) => updateStaffField(s.id, "workDays", v)} />}
                  </div>
                  <button onClick={() => removeStaff(s.id)} className="justify-self-end sm:justify-self-auto text-slate-400 hover:text-rose-600 p-1.5 rounded-lg hover:bg-rose-50" aria-label={tx("Entfernen")}>
                    <Trash2 size={15} />
                  </button>
                </div>
              ))}
            </div>
            <button onClick={addStaff} className="dg-add mt-2 inline-flex items-center gap-1 text-sm text-teal-700 hover:text-teal-800 font-medium">
              <Plus size={15} />{tx(" Mitarbeiter hinzufügen")}</button>
            <button
              onClick={() => setStaffList((prev) => {
                // fill only the EMPTY ones: next free number after the highest one (start 1001); existing numbers stay
                const nums = prev.map((x) => parseInt(String(x.personnelNo || "").replace(/\D/g, ""), 10)).filter((n) => !isNaN(n));
                let next = Math.max(1000, ...nums) + 1;
                return prev.map((x) => (String(x.personnelNo || "").trim() ? x : { ...x, personnelNo: String(next++) }));
              })}
              className="mt-2 ml-4 inline-flex items-center gap-1 text-sm text-slate-600 hover:text-slate-800"
              title={tx("Nur Personen ohne Personalnummer bekommen eine; vorhandene bleiben. Danach „Personen speichern“.")}
            >{tx("# Fehlende Personalnummern vergeben")}</button>
          </div></Fold>

          {/* Leave (Urlaub) */}
          <Fold title={tx("Urlaub")} hint={leaveEntries.length ? (leaveEntries.length === 1 ? tx("1 Eintrag") : tx("{0} Einträge", leaveEntries.length)) : tx("keiner")}><div>
            <div className="flex flex-wrap gap-1.5 mb-2">
              {leaveEntries.length === 0 && <span className="text-xs text-slate-400">{tx("Bisher ist kein Urlaub eingetragen")}</span>}
              {leaveEntries.map((e) => (
                <span key={e.id} className="inline-flex items-center gap-1.5 bg-sky-50 border border-sky-200 text-sky-800 text-xs rounded-full pl-1 pr-2.5 py-1">
                  {staffMap[e.staffId] || "?"}{tx(" — Tag ")}<span className="font-mono">{e.days}</span>
                  <button onClick={() => removeLeaveEntry(e.id)} className="text-sky-400 hover:text-rose-600 rounded-full p-0.5" aria-label={tx("Entfernen")}>
                    <Trash2 size={12} />
                  </button>
                </span>
              ))}
            </div>
            <div className="flex flex-wrap gap-1.5 items-center">
              <select
                value={leaveDraft.staffId}
                onChange={(e) => setLeaveDraft((d) => ({ ...d, staffId: e.target.value }))}
                className="border border-slate-300 rounded-lg px-2.5 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500"
              >
                <option value="">{tx("Mitarbeiter auswählen...")}</option>
                {staffList.map((s) => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </select>
              <input
                value={leaveDraft.days}
                onChange={(e) => setLeaveDraft((d) => ({ ...d, days: e.target.value }))}
                placeholder={tx("Tage, z. B. 5,6,7 oder 5-9")}
                className="border border-slate-300 rounded-lg px-2.5 py-1.5 text-sm font-mono w-44 focus:outline-none focus:ring-2 focus:ring-teal-500"
              />
              <button onClick={addLeaveEntry} className="dg-add inline-flex items-center gap-1 text-sm text-teal-700 hover:text-teal-800 font-medium px-2 py-1.5">
                <Plus size={15} />{tx(" Hinzufügen")}</button>
            </div>
          </div></Fold>

          {/* Sick (Krank) */}
          <Fold title={tx("Krank")} hint={sickEntries.length ? (sickEntries.length === 1 ? tx("1 Eintrag") : tx("{0} Einträge", sickEntries.length)) : tx("niemand")}><div>
            <div className="flex flex-wrap gap-1.5 mb-2">
              {sickEntries.length === 0 && <span className="text-xs text-slate-400">{tx("Bisher ist niemand krankgemeldet")}</span>}
              {sickEntries.map((e) => (
                <span key={e.id} className="inline-flex items-center gap-1.5 bg-orange-50 border border-orange-200 text-orange-800 text-xs rounded-full pl-1 pr-2.5 py-1">
                  {staffMap[e.staffId] || "?"}{tx(" — Tag ")}<span className="font-mono">{e.days}</span>
                  <button onClick={() => removeSickEntry(e.id)} className="text-orange-400 hover:text-rose-600 rounded-full p-0.5" aria-label={tx("Entfernen")}>
                    <Trash2 size={12} />
                  </button>
                </span>
              ))}
            </div>
            <div className="flex flex-wrap gap-1.5 items-center">
              <select
                value={sickDraft.staffId}
                onChange={(e) => setSickDraft((d) => ({ ...d, staffId: e.target.value }))}
                className="border border-slate-300 rounded-lg px-2.5 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500"
              >
                <option value="">{tx("Mitarbeiter auswählen...")}</option>
                {staffList.map((s) => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </select>
              <input
                value={sickDraft.days}
                onChange={(e) => setSickDraft((d) => ({ ...d, days: e.target.value }))}
                placeholder={tx("Tage, z. B. 5,6,7 oder 5-9")}
                className="border border-slate-300 rounded-lg px-2.5 py-1.5 text-sm font-mono w-44 focus:outline-none focus:ring-2 focus:ring-teal-500"
              />
              <button onClick={addSickEntry} className="dg-add inline-flex items-center gap-1 text-sm text-teal-700 hover:text-teal-800 font-medium px-2 py-1.5">
                <Plus size={15} />{tx(" Hinzufügen")}</button>
            </div>
          </div></Fold>

          {/* Wishes (Wünsche): fixed shift requests, honored before the rest is auto-scheduled */}
          <Fold title={tx("Wünsche")} hint={wishEntries.length ? (wishEntries.length === 1 ? tx("1 Eintrag") : tx("{0} Einträge", wishEntries.length)) : tx("keine")}><div>
            <div className="flex flex-wrap gap-1.5 mb-2">
              {wishEntries.length === 0 && <span className="text-xs text-slate-400">{tx("Noch keine Schichtwünsche eingetragen")}</span>}
              {wishEntries.map((e) => {
                const isFrei = e.shiftType === "Frei";
                const chipClass = isFrei ? "bg-slate-100 text-slate-700 border-slate-300" : shiftMeta[e.shiftType] ? shiftMeta[e.shiftType].chip : "bg-slate-50 text-slate-400 border-slate-200";
                const label = isFrei ? tx("Frei") : shiftMeta[e.shiftType] ? shiftMeta[e.shiftType].label : tx("Schicht nicht mehr im Plan");
                return (
                  <span key={e.id} className={`inline-flex items-center gap-1.5 border text-xs rounded-full pl-1 pr-2.5 py-1 ${chipClass}`}>
                    {staffMap[e.staffId] || "?"} — {label}{tx(", Tag ")}<span className="font-mono">{e.days}</span>
                    <button onClick={() => removeWishEntry(e.id)} className="hover:text-rose-600 rounded-full p-0.5" aria-label={tx("Entfernen")}>
                      <Trash2 size={12} />
                    </button>
                  </span>
                );
              })}
            </div>
            <div className="flex flex-wrap gap-1.5 items-center">
              <select
                value={wishDraft.staffId}
                onChange={(e) => setWishDraft((d) => ({ ...d, staffId: e.target.value }))}
                className="border border-slate-300 rounded-lg px-2.5 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500"
              >
                <option value="">{tx("Mitarbeiter auswählen...")}</option>
                {staffList.map((s) => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </select>
              <select
                value={wishShift}
                onChange={(e) => setWishDraft((d) => ({ ...d, shiftType: e.target.value }))}
                className="border border-slate-300 rounded-lg px-2.5 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500"
              >
                {dayOrderedKeys.map((st) => (
                  <option key={st} value={st}>{shiftMeta[st].label}</option>
                ))}
                <option value="Frei">{tx("Frei (kein Dienst, keine Schicht)")}</option>
              </select>
              <input
                value={wishDraft.days}
                onChange={(e) => setWishDraft((d) => ({ ...d, days: e.target.value }))}
                placeholder={tx("Tage, z. B. 5,6,7 oder 5-9")}
                className="border border-slate-300 rounded-lg px-2.5 py-1.5 text-sm font-mono w-44 focus:outline-none focus:ring-2 focus:ring-teal-500"
              />
              <button onClick={addWishEntry} className="dg-add inline-flex items-center gap-1 text-sm text-teal-700 hover:text-teal-800 font-medium px-2 py-1.5">
                <Plus size={15} />{tx(" Hinzufügen")}</button>
            </div>
            <p className="text-[11px] text-slate-400 mt-1.5">{tx("Diese Schichten werden zuerst fest eingetragen; alle übrigen Schichten plant der Algorithmus automatisch drumherum.")}</p>
          </div></Fold>

          {/* Öffnungstage & Betriebsschließung */}
          <Fold defaultOpen title={tx("Öffnungstage & Betriebsschließung")} hint={tx("{0} von 7 Tagen geöffnet", openWeekdays.length)}><div>
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <label className="text-sm font-medium text-slate-700">{tx("Öffnungstage")}</label>
              {openingMsg && <span role="status" className={`text-xs ${openingMsg.startsWith("Nicht") || openingMsg.startsWith("Mindestens") ? "text-rose-700" : "text-teal-700"}`}>{tx(openingMsg)}</span>}
            </div>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {[1, 2, 3, 4, 5, 6, 0].map((wd) => {
                const on = openWeekdays.includes(wd);
                const mode = on ? (halfWeekdays[wd] || "full") : "closed";
                const word = { full: tx("ganztags"), am: tx("nur vorm."), pm: tx("nur nachm."), closed: tx("geschlossen") }[mode];
                const look = mode === "full" ? "bg-teal-600 border-teal-600 text-white"
                  : mode === "closed" ? "bg-white border-slate-300 text-slate-400"
                  : "bg-teal-50 border-teal-300 text-teal-800";
                return (
                  <button key={wd} type="button" disabled={!canEditOpening} onClick={() => cycleWeekday(wd)}
                    aria-label={tx("{0}: {1}. Klicken für die nächste Einstellung", wdLong(wd), word)}
                    title={tx("Klicken: ganztags → nur vormittags → nur nachmittags → geschlossen")}
                    className={`min-w-[64px] rounded-lg border px-2 py-1.5 font-medium leading-tight active:translate-y-px disabled:cursor-not-allowed ${look}`}>
                    <span className={`block text-xs ${mode === "closed" ? "line-through" : ""}`}>{wdLong(wd).slice(0, 2)}</span>
                    <span className="block text-[10px] font-normal opacity-90">{word}</span>
                  </button>
                );
              })}
            </div>
            <p className="text-[11px] text-slate-400 mt-1">{tx("Ein Klick auf einen Tag wechselt: ganztags → nur vormittags → nur nachmittags → geschlossen.")}</p>
            <label className="mt-2 flex items-center gap-2 text-xs text-slate-600">
              <input type="checkbox" checked={closedOnHolidays} disabled={!canEditOpening} onChange={(e) => saveOpening(openWeekdays, e.target.checked)} />{tx("An Feiertagen geschlossen")}</label>
            {(Object.keys(halfWeekdays).length > 0 || monthAm.length > 0 || monthPm.length > 0) && (
              <div className="mt-3 rounded-lg bg-slate-50 p-2">
                <div className="text-xs font-medium text-slate-700 mb-1">{tx("An halben Tagen gehört die Schicht zu …")}</div>
                {dayOrderedKeys.map((k) => (
                  <div key={k} className="flex flex-wrap items-center gap-2 py-0.5">
                    <span className="text-xs text-slate-700 min-w-[9rem]">{shiftMeta[k].label} <span className="text-slate-400">{shiftMeta[k].time}</span></span>
                    {[["am", tx("Vormittag")], ["pm", tx("Nachmittag")]].map(([part, word]) => (
                      <button key={part} type="button" disabled={!canEditOpening} aria-pressed={shiftParts[k] === part}
                        onClick={() => saveOpening(openWeekdays, closedOnHolidays, halfWeekdays, { ...shiftPartChoice, [k]: part })}
                        className={`text-xs rounded-md border px-2 py-1 active:translate-y-px ${shiftParts[k] === part ? "bg-teal-600 border-teal-600 text-white" : "bg-white border-slate-300 text-slate-600"}`}>{word}</button>
                    ))}
                  </div>
                ))}
                <p className="text-[11px] text-slate-400 mt-1">{tx("Ohne Auswahl: Beginn vor 12:00 Uhr = Vormittag.")}</p>
              </div>
            )}
            {!canEditOpening && <p className="text-[11px] text-slate-400 mt-1">{tx("Öffnungstage ändern nur Leitung oder Inhaber.")}</p>}
            <div className="mt-3">
              <label className="text-xs font-medium text-slate-700 block mb-1">{tx("Ganzer Betrieb geschlossen in diesem Monat (z. B. Betriebsurlaub)")}</label>
              <div className="flex flex-wrap items-center gap-2">
                <input value={monthClosedText} onChange={(e) => { setMonthClosedText(e.target.value); setClosedMsg(""); }} onKeyDown={(e) => { if (e.key === "Enter") saveMonthClosed(); }}
                  placeholder={tx("z. B. 24-31")} className="border border-slate-300 rounded-lg px-2.5 py-1.5 text-sm font-mono w-44 focus:outline-none focus:ring-2 focus:ring-teal-500" />
                <button type="button" onClick={saveMonthClosed} disabled={closedMsg === "Moment …"} className="text-sm text-teal-700 hover:text-teal-800 font-medium px-2 py-1.5 rounded-lg border border-teal-200 bg-teal-50 hover:bg-teal-100 active:translate-y-px disabled:opacity-60">{closedMsg === "Moment …" ? tx("Moment …") : tx("Übernehmen")}</button>
                {closedMsg && closedMsg !== "Moment …" && <span role="status" className={`text-xs ${closedMsg.startsWith("Nicht") || closedMsg.startsWith("Bitte") ? "text-rose-700" : "text-teal-700"}`}>{tx(closedMsg)}</span>}
              </div>
              <div className="mt-2 grid gap-2 sm:grid-cols-2">
                <label className="text-xs font-medium text-slate-700">{tx("Nur vormittags geöffnet (dieser Monat)")}<input value={monthAmText} onChange={(e) => { setMonthAmText(e.target.value); setClosedMsg(""); }} onKeyDown={(e) => { if (e.key === "Enter") saveMonthClosed(); }}
                    placeholder={tx("z. B. 24, 31")} className="mt-1 block border border-slate-300 rounded-lg px-2.5 py-1.5 text-sm font-mono w-44 focus:outline-none focus:ring-2 focus:ring-teal-500" />
                </label>
                <label className="text-xs font-medium text-slate-700">{tx("Nur nachmittags geöffnet (dieser Monat)")}<input value={monthPmText} onChange={(e) => { setMonthPmText(e.target.value); setClosedMsg(""); }} onKeyDown={(e) => { if (e.key === "Enter") saveMonthClosed(); }}
                    placeholder={tx("z. B. 2")} className="mt-1 block border border-slate-300 rounded-lg px-2.5 py-1.5 text-sm font-mono w-44 focus:outline-none focus:ring-2 focus:ring-teal-500" />
                </label>
              </div>
              <p className="text-[11px] text-slate-400 mt-1">{tx("„Übernehmen“ speichert alle drei Felder.")}</p>
            </div>
            <p className="text-[11px] text-slate-400 mt-2">{tx("An geschlossenen Tagen wird niemand eingeplant, an halben Tagen nur die passenden Schichten; das Stundenziel zählt nur die offenen Tage (halber Tag = halb). Gilt für neu erstellte Pläne – ein bestehender Plan ändert sich nicht von selbst.")}</p>
          </div></Fold>

          {/* Holidays */}
          {/* Feiertage */}<Fold title={tx("Feiertage")} hint={holidays.length ? tx("{0} in diesem Monat", holidays.length) : tx("keine in diesem Monat")}><div>
            <div className="flex flex-wrap gap-1.5">
              {Array.from({ length: totalDays }, (_, i) => i + 1).map((d) => {
                const wd = new Date(year, monthIdx, d).getDay();
                const isWeekend = wd === 0 || wd === 6;
                const active = holidaySet.has(d);
                return (
                  <button
                    key={d}
                    onClick={() => toggleHoliday(d)}
                    className={`w-9 h-9 rounded-lg text-xs font-medium border transition-colors ${
                      active
                        ? "bg-rose-500 border-rose-500 text-white"
                        : isWeekend
                        ? "bg-slate-300 border-slate-400 text-slate-800 font-semibold hover:bg-slate-400" // weekend: visible, but not too dark (user 8 Nov 2026)
                        : "bg-white border-slate-200 text-slate-600 hover:bg-slate-50"
                    }`}
                    title={wdLong(wd)}
                  >
                    {d}
                  </button>
                );
              })}
            </div>
          </div></Fold>

          {/* Carried-over balances from previous months */}
          {balancesLoaded && Object.values(balances).some((v) => Math.abs(v.hours || 0) > 0.05 || (v.satDeficit || 0) > 0 || (v.sunDeficit || 0) > 0 || (v.nightDeficit || 0) > 0) && (
            // collapsible (user 8 Nov 2026): closed by default, the number of people in the title
            <Fold title={tx("Saldo aus Vormonaten")} hint={tx("{0} Personen · wird berücksichtigt", Object.values(balances).filter((v) => Math.abs(v.hours || 0) > 0.05 || (v.satDeficit || 0) > 0 || (v.sunDeficit || 0) > 0 || (v.nightDeficit || 0) > 0).length)}><div className="text-xs">
              <div className="flex flex-wrap gap-1.5">
                {Object.entries(balances)
                  .filter(([, v]) => Math.abs(v.hours || 0) > 0.05 || (v.satDeficit || 0) > 0 || (v.sunDeficit || 0) > 0 || (v.nightDeficit || 0) > 0)
                  .map(([name, v]) => {
                    const parts = [];
                    if (Math.abs(v.hours || 0) > 0.05) parts.push(v.hours < 0 ? tx("{0} Überstunden (Ziel kleiner)", (-v.hours).toFixed(1)) : tx("{0} Minusstunden (Ziel größer)", v.hours.toFixed(1)));
                    if ((v.satDeficit || 0) > 0) parts.push(tx("{0} Sa offen", v.satDeficit.toFixed(1)));
                    if ((v.sunDeficit || 0) > 0) parts.push(tx("{0} So offen", v.sunDeficit.toFixed(1)));
                    if ((v.nightDeficit || 0) > 0) parts.push(tx("{0} Nächte offen", v.nightDeficit.toFixed(1)));
                    return (
                      <span key={name} className={`rounded-full px-2.5 py-1 border ${(v.hours || 0) > 0.05 ? "bg-white border-amber-300 text-amber-800" : (v.hours || 0) < -0.05 ? "bg-white border-sky-300 text-sky-800" : "bg-white border-slate-200 text-slate-700"}`}>
                        {name}: {parts.join(", ")}
                      </span>
                    );
                  })}
              </div>
              {!orgCtx && <button onClick={resetBalances} className="mt-2 text-violet-500 hover:text-rose-600 underline">{tx("Alle Salden löschen")}</button>}
            </div></Fold>
          )}

          {multiOn ? (
          <div className="flex flex-wrap items-center gap-3">
            <button onClick={createEmptyPlan} disabled={staffList.length === 0 || dayOrderedKeys.length === 0}
              className="inline-flex items-center gap-2 bg-teal-600 hover:bg-teal-700 disabled:bg-slate-300 text-white font-medium text-sm px-4 py-2.5 rounded-xl transition-colors active:translate-y-px">
              <Plus size={16} /> {schedule ? tx("Neuen leeren Plan anlegen") : tx("Leeren Plan anlegen")}
            </button>
            <span className="text-xs text-slate-500">{dayOrderedKeys.length === 0 ? tx("Zuerst oben bei den Orten Schichten anlegen.") : tx("Die automatische Planung für mehrere Orte kommt mit dem nächsten Paket. Bis dahin die Schichten in der Tabelle eintragen – zuerst wird das Team des Ortes angeboten.")}</span>
          </div>
          ) : (
          <div className="flex flex-wrap items-center gap-3">
            <button
              onClick={() => { if (genBusy) return;
                // 8 Nov 2026 (user): a plan already there -> always warn; a published one -> say it is published
                if (baseline && !window.confirm(tx("⚠ Ihr Plan ist schon veröffentlicht.\n\nBei „Neu generieren“ wird der GESAMTE Plan neu erstellt – fast alle Schichten ändern sich, auch für die Mitarbeitenden (nach dem nächsten Veröffentlichen).\n\nNur Urlaub/Krank nachtragen? Dann besser „Urlaub/Krank einarbeiten“ – es ändern sich nur die betroffenen Tage.\n\nOK = trotzdem alles neu · Abbrechen = zurück"))) return;
                if (!baseline && schedule && !window.confirm(tx("⚠ Der gesamte Plan wird neu erstellt – alle Schichten können sich ändern, auch Ihre Änderungen von Hand.\n\nOK = neu erstellen · Abbrechen = zurück"))) return;
                setGenBusy(true); setGenInfo(null); setTimeout(() => { try { runGenerate(); } finally { setGenBusy(false); } }, 40); }}
              disabled={staffList.length === 0 || genBusy}
              aria-busy={genBusy}
              title={schedule ? tx("Erstellt den GESAMTEN Plan neu – fast alle Schichten ändern sich") : tx("Erstellt den Plan für diesen Monat")}
              className={`inline-flex items-center gap-2 ${schedule ? "bg-amber-500 hover:bg-amber-600" : "bg-teal-600 hover:bg-teal-700"} disabled:bg-slate-300 text-white font-medium text-sm px-4 py-2.5 rounded-xl transition-colors active:translate-y-px`}
            >
              <RefreshCw size={16} className={genBusy ? "animate-spin" : ""} /> {genBusy ? tx("Moment …") : schedule ? tx("Neu generieren") : tx("Generieren")} {/* user 8 Nov 2026: "Generieren" for the first plan; "Neu generieren" (amber, with warning) when a plan is there */}
            </button>
            {schedule && baseline && <span className="text-xs font-semibold text-amber-800">{tx("⚠ Plan veröffentlicht – „Neu generieren“ ändert den ganzen Plan")}</span>}
            {/* 8 Nov 2026: Urlaub/Krank entered after the plan -> only the affected days, not the whole month */}
            {schedule && !multiOn && absentGroups.length > 0 && (
              <button onClick={() => openSick(absentGroups[0])} className="inline-flex items-center gap-2 bg-rose-600 hover:bg-rose-700 text-white font-medium text-sm px-4 py-2.5 rounded-xl active:translate-y-px" title={tx("Ersatz nur für die Tage mit Urlaub / Krank – der übrige Plan bleibt")}>
                <AlertTriangle size={16} />{tx(" Urlaub/Krank einarbeiten (")}{absentGroups.length})
              </button>
            )}
            {provisionalPrev != null && (
              <span role="note" className="text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5" title={tx("Wird automatisch ersetzt, sobald der Vormonat abgeschlossen ist")}>
                ⓘ {new Date(Math.floor(provisionalPrev / 12), provisionalPrev % 12, 1).toLocaleDateString(loc(), { month: "long", year: "numeric" })}{tx(" noch nicht abgeschlossen – vorläufiger Übertrag aus dem veröffentlichten Plan")}</span>
            )}
            {genInfo && !genBusy && (
              <span role="status" className="text-xs text-teal-800 bg-teal-50 border border-teal-200 rounded-lg px-2.5 py-1.5">
                {genInfo.first ? tx("Plan erstellt") : tx("Neu erstellt")}{tx(" um ")}{String(genInfo.at.getHours()).padStart(2, "0")}:{String(genInfo.at.getMinutes()).padStart(2, "0")}:{String(genInfo.at.getSeconds()).padStart(2, "0")}{tx(" Uhr")}{genInfo.variants ? tx(" · beste von {0} Varianten", genInfo.variants) : ""}
                {!genInfo.first && (genInfo.changed > 0 ? tx(" – {0} Einträge anders als vorher", genInfo.changed) : tx(" – gleiches Ergebnis (mit diesen Personen und Regeln gibt es keine andere Verteilung)"))}
              </span>
            )}
          </div>
          )}

          {generateError && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800">
              <strong>{tx("Fehler beim Erstellen des Plans:")}</strong>
              <div className="mt-1 font-mono whitespace-pre-wrap">{tx(generateError)}</div>
              <div className="mt-1 text-rose-600">{tx("Bitte diese Meldung weitergeben, damit sie behoben werden kann.")}</div>
            </div>
          )}
        </section>

        {schedule && demandSummary && (
          <>
            {/* Info banner */}
            <div className="bg-teal-50 border border-teal-200 rounded-2xl p-4 flex gap-3 text-sm text-teal-900">
              <Info size={18} className="shrink-0 mt-0.5" />
              <div className="space-y-1">
                <p>{tx("Bei ")}<span className="font-mono">{staffList.length}</span>{tx(" Mitarbeitern und der aktuellen Schichtbesetzung liegt die tatsächliche Durchschnittsstundenzahl pro Person bei")}<span className="font-mono font-semibold"> {demandSummary.avgActual.toFixed(1)} </span>{tx("Std.; das durchschnittliche Stundenziel pro Person (unter Berücksichtigung von Vollzeit/Teilzeit/Minijob) liegt bei ")}<span className="font-mono font-semibold">{demandSummary.avgTarget.toFixed(1)}</span>{tx(" Std.")}</p>
                {demandSummary.avgTarget > 0 && Math.abs(demandSummary.avgActual - demandSummary.avgTarget) / demandSummary.avgTarget > 0.1 && (
                  <p className="text-teal-700">{tx("Um das Stundenziel mit der aktuellen Schichtbesetzung genau zu erreichen, wären etwa")}<span className="font-mono font-semibold"> {demandSummary.suggestedStaff} </span>{tx("Mitarbeiter empfohlen. Alternativ können Sie die Anzahl der Personen je Schicht erhöhen oder diese Abweichung als Überlappung/Teilzeitarbeit akzeptieren.")}</p>
                )}
              </div>
            </div>

            {conflicts.length > 0 && (
              <div role="alert" className="rounded-2xl border-2 border-rose-300 bg-rose-50 p-4">
                <div className="flex items-center gap-2 text-sm font-semibold text-rose-800"><AlertTriangle size={16} /> {conflicts.length} {conflicts.length === 1 ? tx("Konflikt") : tx("Konflikte")}{tx(" im Plan: eingeteilt trotz Urlaub, Krankheit, Wunsch oder Befreiung")}</div>
                <ul className="mt-2 max-h-40 space-y-1 overflow-y-auto text-xs text-rose-800">
                  {conflicts.map((c, i) => (
                    <li key={i}>• {wdLong(c.weekday)} {String(c.day).padStart(2, "0")}.{String(monthIdx + 1).padStart(2, "0")}. · <b>{staffMap[c.staffId] || "?"}</b> · {(shiftMeta[c.st] && shiftMeta[c.st].label) || c.st} – {tx(c.kind)}</li>
                  ))}
                </ul>
                <div className="mt-2 text-xs text-rose-700">{tx("Im Plan unten rot markiert: dort eine andere Person wählen (oder „— leer —“)")}{!multiOn && absentGroups.length > 0 ? tx(" – oder hier Ersatz vorschlagen lassen:") : "."}</div>
                {!multiOn && absentGroups.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {absentGroups.map((g) => (
                      <button key={`${g.staffId}-${g.from}`} onClick={() => openSick(g)} className="inline-flex items-center gap-1 rounded-lg border border-rose-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-rose-800 hover:bg-rose-100 active:translate-y-px">
                        <AlertTriangle size={13} />{tx(" Ersatz für ")}{staffMap[g.staffId] || "?"} · {g.from === g.to ? `${g.from}.` : `${g.from}.–${g.to}.`} ({tx(g.kind)})
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            <ArbzgList list={arbzgList} nameOf={(id) => staffMap[id] || "?"} labelOf={(k) => (shiftMeta[k] && shiftMeta[k].label) || k} dayTxt={(day) => { const d = schedule.days[day - 1]; return d ? `${wdLong(d.weekday)} ${String(day).padStart(2, "0")}.${String(monthIdx + 1).padStart(2, "0")}.` : String(day); }} />
            <ArbzgDialog ask={arbzgAsk} onClose={() => setArbzgAsk(null)} labelOf={(k) => (shiftMeta[k] && shiftMeta[k].label) || k}
              dayTxt={(i) => { const d = schedule.days[i]; return d ? `${wdShort(d.weekday)} ${d.day}.` : tx("Vormonat"); }} />

            {/* Warnings */}
            <div className={`rounded-2xl border p-4 ${schedule.warnings.length ? "bg-amber-50 border-amber-200" : "bg-emerald-50 border-emerald-200"}`}>
              <div className={`flex items-center gap-2 text-sm font-medium ${schedule.warnings.length ? "text-amber-800" : "text-emerald-800"}`}>
                {schedule.warnings.length ? <AlertTriangle size={16} /> : <Check size={16} />}
                {schedule.warnings.length ? tx("{0} Punkte müssen überprüft werden", schedule.warnings.length) : tx("Alle Regeln eingehalten")}
              </div>
              {schedule.warnings.length > 0 && (
                <ul className="mt-2 space-y-1 text-xs text-amber-800 max-h-40 overflow-y-auto">
                  {schedule.warnings.map((w, i) => (
                    <li key={i}>• {w}</li>
                  ))}
                </ul>
              )}
            </div>

            {schedule.notes && schedule.notes.length > 0 && (
              <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
                <div className="flex items-center gap-2 text-sm font-medium text-slate-600">
                  <Info size={16} /> {schedule.notes.length}{tx(" Tage wurden wegen Personalmangel/Urlaub mit weniger als der idealen Personenzahl besetzt")}</div>
                <ul className="mt-2 space-y-1 text-xs text-slate-500 max-h-32 overflow-y-auto">
                  {schedule.notes.map((n, i) => (
                    <li key={i}>• {n}</li>
                  ))}
                </ul>
              </div>
            )}

            {/* Schedule table */}
            <section className="bg-white border border-slate-200 rounded-2xl shadow-sm overflow-hidden">
              <div className="flex items-center justify-between px-4 py-3 border-b border-slate-100 gap-2 flex-wrap">
                <div className="flex items-center gap-3">
                  <h2 className="text-sm font-semibold text-slate-700">{tx("Dienstplan — ")}{monthName(monthIdx)} {year}</h2>
                  <div className="inline-flex rounded-lg border border-slate-200 overflow-hidden text-xs">
                    <button
                      onClick={() => setViewMode("byDay")}
                      className={`px-2.5 py-1 ${viewMode === "byDay" ? "bg-teal-600 text-white" : "bg-white text-slate-600 hover:bg-slate-50"}`}
                    >{tx("Nach Tag")}</button>
                    <button
                      onClick={() => setViewMode("byStaff")}
                      className={`px-2.5 py-1 ${viewMode === "byStaff" ? "bg-teal-600 text-white" : "bg-white text-slate-600 hover:bg-slate-50"}`}
                    >{tx("Nach Mitarbeiter")}</button>
                    <button
                      onClick={() => setViewMode("byWeek")}
                      data-view-week
                      className={`px-2.5 py-1 ${viewMode === "byWeek" ? "bg-teal-600 text-white" : "bg-white text-slate-600 hover:bg-slate-50"}`}
                    >{tx("Woche")}</button>
                  </div>
                </div>
                <div className="flex items-center gap-2 flex-wrap">
                  <button
                    onClick={finalizeMonth}
                    disabled={archiveState === "saving" || !isMonthOver()}
                    className="inline-flex items-center gap-1.5 text-xs text-sky-700 hover:text-sky-800 border border-sky-200 bg-sky-50 rounded-lg px-2.5 py-1.5 hover:bg-sky-100 disabled:opacity-60 disabled:cursor-not-allowed"
                    title={isMonthOver() ? tx("Archiviert den Monat und überträgt automatisch Stunden-, Wochenend- und Nachtdienst-Saldo für den nächsten Monat") : tx("Erst möglich, wenn der Monat vorbei ist (ab 01.{0}.)", String(((monthIdx + 1) % 12) + 1).padStart(2, "0"))}
                  >
                    {archiveState === "saved" ? <Check size={14} /> : <ClipboardList size={14} />}
                    {archiveState === "saving" ? tx("Wird gespeichert...") : archiveState === "saved" ? tx("Gespeichert & Saldo übertragen") : archiveState === "error" ? tx("Fehler, bitte erneut versuchen") : isMonthOver() ? tx("Monat abschließen & archivieren") : tx("Monat abschließen – ab 01.{0}.", String(((monthIdx + 1) % 12) + 1).padStart(2, "0"))}
                  </button>
                  <button onClick={downloadExcel} title={tx("Schön formatierte Excel-Datei mit Plan, Mitarbeiter-Übersicht und Zusammenfassung")} className="inline-flex items-center gap-1.5 text-xs text-emerald-800 hover:text-emerald-900 border border-emerald-200 bg-emerald-50 rounded-lg px-2.5 py-1.5 hover:bg-emerald-100">
                    {excelState === "done" ? <Check size={14} /> : <Copy size={14} />}
                    {excelState === "done" ? tx("Excel-Datei erstellt") : excelState === "error" ? tx("Excel-Export fehlgeschlagen") : tx("Als Excel herunterladen (.xlsx)")}
                  </button>
                  <button onClick={printPlan} disabled={printState === "busy"} title={tx("Saubere A4-Seiten für den Aushang: nach Schicht und nach Mitarbeitenden. Im Druckfenster auch als PDF speicherbar.")} className="inline-flex items-center gap-1.5 text-xs text-indigo-800 hover:text-indigo-900 border border-indigo-200 bg-indigo-50 rounded-lg px-2.5 py-1.5 hover:bg-indigo-100 active:translate-y-px disabled:opacity-60">
                    {printState === "done" ? <Check size={14} /> : <Printer size={14} />}
                    {printState === "busy" ? tx("Moment …") : printState === "done" ? tx("Druckansicht geöffnet") : printState === "blocked" ? tx("Pop-up blockiert – bitte erlauben") : printState === "error" ? tx("Druckansicht fehlgeschlagen") : tx("Drucken / PDF (Aushang)")}
                  </button>
                  <button onClick={undoLast} disabled={undoCount === 0} title={tx("Letzte Änderung zurücknehmen (Strg+Z)")} className="inline-flex items-center gap-1.5 text-xs text-slate-700 border border-slate-200 bg-white rounded-lg px-2.5 py-1.5 hover:bg-slate-50 active:translate-y-px disabled:opacity-40 disabled:cursor-not-allowed">{tx("↶ Rückgängig")}</button>
                  <button onClick={discardChanges} disabled={!((baseline && changeCount > 0) || (unsaved && savedDays))} title={baseline ? tx("Alles wieder so, wie die Mitarbeitenden es sehen (veröffentlichte Fassung)") : tx("Zurück zum zuletzt gespeicherten Stand")} className="inline-flex items-center gap-1.5 text-xs text-slate-700 border border-slate-200 bg-white rounded-lg px-2.5 py-1.5 hover:bg-slate-50 active:translate-y-px disabled:opacity-40 disabled:cursor-not-allowed">{tx("Alle Änderungen verwerfen")}</button>
                  {undoMsg && <span role="status" className="text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5">{undoMsg}</span>}
                  {!multiOn && (
                    <button onClick={() => openSick()} className="inline-flex items-center gap-1.5 text-xs text-rose-800 border border-rose-200 bg-rose-50 rounded-lg px-2.5 py-1.5 hover:bg-rose-100 active:translate-y-px">
                      <AlertTriangle size={14} />{tx(" Krankmeldung / Ausfall")}</button>
                  )}
                  {sickCoverMsg && <span role="status" className="w-full text-xs text-teal-800 bg-teal-50 border border-teal-200 rounded-lg px-2.5 py-1.5">{sickCoverMsg}</span>}
                  {sickCoverOpen && (
                    <SickCoverDialog schedule={schedule} staffList={staffList} shiftMeta={shiftMeta} totalDays={totalDays} offDays={buildLeaveMap()}
                      orgCtx={orgCtx} year={year} monthIdx={monthIdx} onApply={applySickCover} onClose={closeSick}
                      initial={sickInit} groups={absentGroups} onPick={setSickInit} nightKey={restRequiringKeys[0] || "N"} />
                  )}
                </div>
              </div>
              {orgCtx && <PublishPanel conflicts={conflicts.length} arbzg={arbzgList.length} schedule={schedule} staffList={staffList} year={year} monthIdx={monthIdx} shiftList={shiftListForDb} holidays={holidays} changeCount={changeCount} editMode={editMode} unsaved={unsaved} multi={multiOn} onSaved={(d) => setSavedDays(cloneDays(d))} />}
              {(archiveState === "error" || saveState === "error") && (
                <div className="mx-4 mt-3 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800">
                  {archiveState === "error" && (
                    <div className="mb-1"><strong>{tx("Archivieren fehlgeschlagen:")}</strong> <span className="font-mono">{archiveErrorMsg}</span></div>
                  )}
                  {saveState === "error" && (
                    <div className="mb-1"><strong>{tx("Speichern fehlgeschlagen:")}</strong> <span className="font-mono">{saveErrorMsg}</span></div>
                  )}
                  <div className="text-rose-600">{tx("Diese Funktionen speichern Daten lokal in diesem Browser. In einem anderen Browser oder auf einem anderen Gerät sind sie nicht sichtbar. Bis das geklärt ist, am besten „Als Excel herunterladen\" nutzen, um die Daten extern zu sichern.")}</div>
                </div>
              )}
              {multiOn && viewMode !== "byStaff" && (
                <div role="tablist" aria-label={tx("Ort")} className="flex flex-wrap gap-1.5 px-4 pt-3">
                  {[{ id: "all", code: tx("Alle"), name: tx("alle Orte") }, ...locations.filter((l) => l.active && placeShifts.some((x) => x.location_id === l.id))].map((l) => (
                    <button key={l.id} role="tab" aria-selected={placeTab === l.id} onClick={() => setPlaceTab(l.id)} title={l.name}
                      className={`rounded-lg px-3 py-1.5 text-xs font-semibold border ${placeTab === l.id ? "bg-slate-800 text-white border-slate-800" : "bg-white text-slate-700 border-slate-300 hover:bg-slate-50"}`}>
                      {l.code}{l.id !== "all" && <span className="ml-1 font-normal opacity-75">{l.name}</span>}
                    </button>
                  ))}
                </div>
              )}
              {viewMode === "byWeek" ? (
                <WeekBoard
                  days={schedule.days} year={year} monthIdx={monthIdx}
                  rows={visibleCols.reduce((acc, c) => { const r = acc.find((x) => x.key === c.shiftType); if (r) r.slots.push(c.slotIndex); else acc.push({ key: c.shiftType, label: ocIcon(c.shiftType) + shiftMeta[c.shiftType].label, time: shiftMeta[c.shiftType].time, solid: shiftMeta[c.shiftType].hex && shiftMeta[c.shiftType].hex.solid, slots: [c.slotIndex] }); return acc; }, [])}
                  nameOf={(id) => (staffList.find((x) => x.id === id) || {}).name || "?"}
                  absent={(day) => absentByDay[day] || []}
                  available={(di) => weekFree(di).map((s) => ({ id: s.id, name: s.name, note: `${Math.round(schedule.hours[s.id] || 0)}/${Math.round(schedule.targetOf[s.id] || 0)} h` }))}
                  flags={(d) => [closedSet.has(d.day) ? tx("geschlossen") : null, halfMap[d.day] ? (halfMap[d.day] === "am" ? tx("nur vormittags") : tx("nur nachmittags")) : null].filter(Boolean)}
                  mark={(d) => !!(sickInit && d.day >= sickInit.from && d.day <= sickInit.to)}
                  cell={(di, st, slotIndex) => {
                    const d = schedule.days[di];
                    const val = (d.shifts[st] || [])[slotIndex];
                    if (multiOn
                    ? (!val && slotIndex >= wantOn(d, st))
                    : skipGen(d, st, slotIndex, val)) return { skip: true };
                    const baseIds = baseline ? (baseline[`${d.day}|${st}`] || []) : null;
                    const isNewHere = !!(baseIds && val && !baseIds.includes(val));
                    const saved = val && !isNewHere ? coverInfo(val, d.day, st) : null;
                    const conflict = val && conflictMap[conflictKey(d.day, st, val)];
                    return {
                      val, empty: null,
                      onChange: (v) => updateSlot(di, st, slotIndex, v),
                      options: multiOn ? <><option value="">{tx("— leer —")}</option>{placeOptions(d, st, val)}</> : cellOptions(di, st, val),
                      ring: conflict ? "ring-2 ring-rose-400" : isNewHere ? "ring-2 ring-amber-400" : saved ? (saved.kind === "swap" ? "ring-2 ring-violet-500" : "ring-2 ring-rose-500") : "",
                      notes: [
                        conflict ? <span className="text-rose-700">⚠ {tx(conflictMap[conflictKey(d.day, st, val)])}</span> : null,
                        isNewHere ? <span className="text-amber-700">{tx("Geändert")}</span> : null,
                        saved ? <span className={saved.kind === "swap" ? "text-violet-700" : "text-rose-700"}>{saved.kind === "swap" ? "⇄" : "↺"} {saved.text}</span> : null,
                        multiOn && val && !inTeam(st, val, d.day) ? <span className="text-rose-700">{tx("nicht im Team")}</span> : null,
                      ],
                    };
                  }}
                />
              ) : viewMode === "byStaff" ? (
              <div className="overflow-auto plan-scroll">
                <table className="text-xs border-collapse">
                  <thead>
                    <tr className="bg-slate-50 text-slate-500 border-b border-slate-100">
                      <th className="sticky left-0 bg-slate-50 px-2 py-2 text-left font-medium whitespace-nowrap z-10 border-r border-slate-200">{tx("Mitarbeiter")}</th>
                      {schedule.days.map((d) => (
                        <th key={d.day} className={`px-1.5 py-2 text-center font-medium whitespace-nowrap w-9 ${d.isWeekend || d.isHoliday ? "bg-slate-100" : ""}`}>
                          <div>{d.day}</div>
                          <div className="text-[9px] text-slate-400 font-normal">{wdLong(d.weekday).slice(0, 2)}</div>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {staffList.map((s) => (
                      <tr key={s.id} className="border-b border-slate-50">
                        <td className="sticky left-0 bg-white px-2 py-1.5 whitespace-nowrap font-medium border-r border-slate-200">{s.name}</td>
                        {schedule.days.map((d) => {
                          const code = staffDayMatrix[s.id]?.[d.day];
                          const rep = coverInfo(s.id, d.day, code);
                          if (rep) return (
                            <td key={d.day} className="px-1 py-1 text-center" title={rep.text}>
                              <span className={`inline-block rounded px-1 font-bold ${rep.kind === "swap" ? "bg-violet-600 text-white" : rep.kind === "draft" ? "bg-amber-200 text-amber-900 ring-1 ring-amber-400" : "bg-rose-600 text-white"}`}>{rep.kind === "swap" ? "⇄" : rep.kind === "draft" ? "" : "↺"}{code}</span>
                            </td>
                          );
                          return (
                            <td key={d.day} className={`px-1.5 py-1.5 text-center ${d.isWeekend || d.isHoliday ? "bg-slate-50/70" : ""} ${code === "U" || code === "K" ? "text-rose-500" : "text-slate-700"}`}>
                              {code || ""}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
                <p className="text-[11px] text-slate-400 mt-2 px-2">
                  {dayOrderedKeys.map((k) => `${shiftCodes[k]} = ${shiftMeta[k].label}`).join(" · ")}{tx(" · U = Urlaub · K = Krank")}</p>
              </div>
              ) : (
              <div className="overflow-auto plan-scroll">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="bg-slate-50 text-slate-500 border-b border-slate-100">
                      <th className="px-2 py-2 text-left font-medium whitespace-nowrap">{tx("Tag")}</th>
                      <th className="px-2 py-2 text-left font-medium whitespace-nowrap">{tx("Wochentag")}</th>
                      {visibleCols.map((col, ci) => (
                        <th key={ci} className={`px-2 py-2 text-left font-medium whitespace-nowrap ${shiftMeta[col.shiftType].text}`}>
                          <span dir="ltr">{shiftMeta[col.shiftType].label}</span>
                          <div className="font-normal text-slate-400">{shiftMeta[col.shiftType].time}</div>
                        </th>
                      ))}
                      <th className="px-2 py-2 text-left font-medium whitespace-nowrap text-slate-600">{tx("Urlaub/Überstundenfrei")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {schedule.days.map((d, di) => (
                      <tr
                        key={d.day}
                        className={`border-b border-slate-50 ${sickInit && d.day >= sickInit.from && d.day <= sickInit.to ? "bg-rose-100 outline outline-2 outline-rose-400" : closedSet.has(d.day) ? "bg-slate-100" : d.isHoliday ? "bg-rose-50/60" : d.isWeekend ? "bg-slate-50/70" : ""}`}
                      >
                        <td className="px-2 py-1.5 whitespace-nowrap align-top font-semibold">{d.day}</td>
                        <td className="px-2 py-1.5 whitespace-nowrap align-top text-slate-500">
                          {wdLong(d.weekday)}
                          {d.isHoliday && <div className="text-rose-600 font-medium text-[10px]">{tx("Feiertag")}</div>}
                          {closedSet.has(d.day) && <div className="text-slate-500 font-medium text-[10px]">{tx("geschlossen")}</div>}
                          {halfMap[d.day] && <div className="text-teal-700 font-medium text-[10px]">{halfMap[d.day] === "am" ? tx("nur vormittags") : tx("nur nachmittags")}</div>}
                        </td>
                        {visibleCols.map((col, ci) => {
                          const { shiftType: st, slotIndex } = col;
                          const val = (d.shifts[st] || [])[slotIndex];
                          const isSkippedOnHoliday = multiOn
                            ? (!val && slotIndex >= wantOn(d, st)) // places: not needed that day (or more people than wanted); an entry stays editable
                            : skipGen(d, st, slotIndex, val); // weekend number reached / closed / other half of the day: nothing to fill (an old entry stays editable)
                          // marks versus the published version (only when a saved month was opened for editing)
                          const baseIds = baseline ? (baseline[`${d.day}|${st}`] || []) : null;
                          const isNewHere = !!(baseIds && val && !baseIds.includes(val));
                          // stays after publishing (from the database): ↺ eingesprungen / ⇄ getauscht – also in "Nach Tag"
                          const saved = val && !isNewHere ? coverInfo(val, d.day, st) : null;
                          const goneHere = baseIds && slotIndex === 0 ? baseIds.filter((id) => !(d.shifts[st] || []).includes(id)) : [];
                          const nameById = (id) => (staffList.find((x) => x.id === id) || {}).name || "?";
                          return (
                            <td key={ci} data-cell={`${d.day}|${st}|${slotIndex}`} data-val={val || ""} className={`px-2 py-1.5 align-top ${isNewHere || goneHere.length ? "bg-amber-50" : ""}`}>
                              {isSkippedOnHoliday ? (
                                <span className="text-slate-300">—</span>
                              ) : (
                                <select
                                  value={val || ""}
                                  onChange={(e) => updateSlot(di, st, slotIndex, e.target.value)}
                                  className={`w-full text-[11px] rounded-md border px-1.5 py-1 ${val ? shiftMeta[st].chip : "bg-slate-50 border-slate-200 text-slate-400"} ${isNewHere ? "ring-2 ring-amber-400" : saved ? (saved.kind === "swap" ? "ring-2 ring-violet-500" : "ring-2 ring-rose-500") : ""} ${val && conflictMap[conflictKey(d.day, st, val)] ? "!border-rose-500 ring-2 ring-rose-400" : ""}`}
                                >
                                  {multiOn ? <><option value="">{tx("— leer —")}</option>{placeOptions(d, st, val)}</> : cellOptions(di, st, val)}
                                </select>
                              )}
                              {multiOn && val && !inTeam(st, val, d.day) && <div className="mt-0.5 text-[10px] font-semibold text-rose-700">{tx("nicht im Team")}</div>}
                              {val && conflictMap[conflictKey(d.day, st, val)] && <div className="mt-0.5 text-[10px] font-semibold text-rose-700">⚠ {tx(conflictMap[conflictKey(d.day, st, val)])}</div>}
                              {isNewHere && <div className="mt-0.5 text-[10px] font-semibold text-amber-700">{tx("Geändert")}</div>}
                              {saved && <div className={`mt-0.5 text-[10px] font-semibold ${saved.kind === "swap" ? "text-violet-700" : "text-rose-700"}`}>{saved.kind === "swap" ? "⇄" : "↺"} {saved.text}</div>}
                              {goneHere.length > 0 && <div className="mt-0.5 text-[10px] text-amber-700">{tx("entfällt: ")}{goneHere.map((id) => { const why = reasonOff(id, d.day); return `${nameById(id)}${why ? ` (${tx(why)})` : ""}`; }).join(", ")}</div>}
                            </td>
                          );
                        })}
                        <td className="px-2 py-1.5 align-top text-slate-600 whitespace-nowrap">
                          {(absentByDay[d.day] || []).join(" / ")}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              )}
            </section>

            {/* Per-staff summary */}
            <section className="bg-white border border-slate-200 rounded-2xl shadow-sm p-4">
              <h2 className="text-sm font-semibold text-slate-700 mb-3">{tx("Zusammenfassung pro Mitarbeiter")}</h2>
              {einsatzMsg && <p className="text-[11px] text-rose-700 mb-2">{einsatzMsg}</p>}
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="text-slate-500 border-b border-slate-100">
                      <th className="px-2 py-2 text-left font-medium">{tx("Name")}</th>
                      <th className="px-2 py-2 text-left font-medium" title={tx("Wie im Zeitkonto der Mitarbeitenden: − = Minusstunden (bekommt jetzt mehr Schichten), + = Überstunden (bekommt jetzt weniger)")}>{tx("Saldo Vormonat")}<div className="text-[10px] font-normal text-slate-400">{tx("− Minus · + Über")}</div></th>
                      <th className="px-2 py-2 text-left font-medium">{tx("Geleistete Std.")}</th>
                      <th className="px-2 py-2 text-left font-medium" title={tx("Vertragsstunden dieses Monats (Wochenstunden ÷ Öffnungstage pro Woche × offene Tage, ohne Urlaub) ± Saldo aus Vormonaten")}>{tx("Ziel")}</th>
                      <th className="px-2 py-2 text-left font-medium">{tx("Differenz")}</th>
                      <th className="px-2 py-2 text-left font-medium">{tx("Samstage")}</th>
                      <th className="px-2 py-2 text-left font-medium">{tx("Sonntage")}</th>
                      {oncallKeys.length > 0 && <th className="px-2 py-2 text-left font-medium" title={tx("Anzahl Bereitschaften und Vergütung nach den Einstellungen „Regeln & Bereitschaft“")}>{tx("Bereitschaft")}<div className="text-[10px] font-normal text-slate-400">{tx("Anzahl · Vergütung")}</div></th>}
                      <th className="px-2 py-2 text-left font-medium">{tx("E-Mail")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {staffList.map((s) => {
                      const h = schedule.hours[s.id] || 0;
                      const t = schedule.targetOf[s.id] || 0;
                      const diff = h - t;
                      const bigDev = t > 0 && Math.abs(diff) / t > 0.15;
                      const satBad = !s.weekendExempt && (schedule.satCount[s.id] || 0) < 2;
                      const sunBad = !s.weekendExempt && (schedule.sunCount[s.id] || 0) < 2;
                      const carried = balances[s.name.trim()] || { hours: 0, satDeficit: 0, sunDeficit: 0, nightDeficit: 0 };
                      const carriedHours = carried.hours || 0;
                      return (
                        <tr key={s.id} className="border-b border-slate-50">
                          <td className="px-2 py-2 font-medium">{s.name}</td>
                          <td className={`px-2 py-2 font-mono ${Math.abs(carriedHours) > 0.05 ? (carriedHours < 0 ? "text-amber-700" : "text-sky-700") : "text-slate-300"}`} title={Math.abs(carriedHours) > 0.05 ? (carriedHours < 0 ? tx("Überstunden aus Vormonaten – das Ziel ist darum kleiner") : tx("Minusstunden aus Vormonaten – das Ziel ist darum größer")) : ""}>
                            {Math.abs(carriedHours) > 0.05 ? `${carriedHours < 0 ? "+" : "−"}${Math.abs(carriedHours).toFixed(1)}` : "—"}
                          </td>
                          <td className={`px-2 py-2 font-mono ${bigDev ? "text-amber-700 font-semibold" : ""}`}>{h.toFixed(1)}</td>
                          <td className="px-2 py-2 font-mono text-slate-400">{t.toFixed(1)}</td>
                          <td className={`px-2 py-2 font-mono ${bigDev ? "text-amber-700 font-semibold" : "text-slate-400"}`}>{diff >= 0 ? "+" : ""}{diff.toFixed(1)}</td>
                          <td className={`px-2 py-2 font-mono ${satBad ? "text-amber-700 font-semibold" : ""}`}>{schedule.satCount[s.id] || 0}</td>
                          <td className={`px-2 py-2 font-mono ${sunBad ? "text-amber-700 font-semibold" : ""}`}>{schedule.sunCount[s.id] || 0}</td>
                          {oncallKeys.length > 0 && (() => { const o = oncallSumOf(s.id); return (
                            <td className="px-2 py-2 whitespace-nowrap" data-oncall-sum>
                              {o.parts.length ? <><span className="font-mono">{o.parts.join(" · ")}</span>
                                {o.home.map((x) => (
                                  <label key={x.key} className="mt-1 flex items-center gap-1 text-[10px] text-slate-600" title={tx("Stunden, in denen die Person während „{0}“ zur Arbeit gerufen wurde", shiftMeta[x.key] ? shiftMeta[x.key].label : x.key)}>
                                    {tx("Einsatz")}{o.home.length > 1 ? ` ${shiftMeta[x.key] ? shiftMeta[x.key].label : ""}` : ""}
                                    <input key={`${x.key}-${x.hours}`} type="text" inputMode="decimal" defaultValue={x.hours ? dec(String(x.hours)) : ""} placeholder="0" onBlur={(e) => saveEinsatz(s.id, x.key, e.target.value)}
                                      className="w-12 border border-slate-300 rounded px-1 py-0.5 text-center font-mono" data-einsatz={x.key} />{tx(" Std.")}
                                  </label>
                                ))}
                                <div className="text-[10px] text-slate-500 mt-0.5">{tx("Vergütung")}: {[o.h > 0 ? tx("{0} Std.", dec(o.h.toFixed(1))) : null, o.eur > 0 ? `${dec(o.eur.toFixed(2))} €` : null].filter(Boolean).join(" + ") || "—"}</div>
                                {o.work > 0 && <div className="text-[10px] text-teal-700">{tx("+{0} Std. Arbeitszeit (Einsatz)", dec(o.work.toFixed(1)))}</div>}
                              </> : <span className="text-slate-300">—</span>}
                            </td>); })()}
                          <td className="px-2 py-2">
                            {s.email ? (
                              <a
                                href={buildMailtoUrl(s)}
                                onClick={markMailto}
                                title={tx("Dienstplan an {0} senden", s.email)}
                                className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] border border-teal-200 bg-teal-50 text-teal-700 hover:bg-teal-100 no-underline"
                              >
                                <Info size={12} />{tx(" Senden")}</a>
                            ) : (
                              <span
                                title={tx("Keine E-Mail hinterlegt")}
                                className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] border border-slate-200 bg-slate-50 text-slate-300 cursor-not-allowed"
                              >
                                <Info size={12} />{tx(" Senden")}</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>
          </>
        )}

        <footer className="text-center text-[11px] text-slate-400 pb-4">{tx("Dieses Tool erstellt eine erste Verteilung nach den festgelegten Regeln; verbleibende Punkte im Bereich „zu überprüfen\" können Sie direkt in der Tabelle korrigieren.")}</footer>
      </PlannerShell>
    </div>
  );
}

export default function GenericShiftScheduler() {
  return (
    <ErrorBoundary>
      <LabShiftSchedulerInner />
    </ErrorBoundary>
  );
}
