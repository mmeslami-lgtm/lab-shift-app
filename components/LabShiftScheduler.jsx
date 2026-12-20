"use client";

import React, { useState, useMemo, useRef, useEffect } from "react";
import { OrgContext } from "../lib/orgContext";
import { holidaysOf, workDaysOf } from "../lib/timesheet";
import WorkDaysPicker from "./WorkDaysPicker";
import { overtimeMode, payoutMinutesByMonth, planCarryHours } from "../lib/overtime";
import OrgBar from "./OrgBar";
import PlannerShell from "./PlannerShell";
import Fold from "./Fold";
import SickCoverDialog from "./SickCoverDialog";
import { scorePlan, VARIANTS } from "../lib/planScore";
import PublishPanel from "./PublishPanel";
import WeekBoard from "./WeekBoard";
import { absentConflicts, conflictKey, offKindMap, loadCovers, coverIndex, draftPairs, shortNote } from "../lib/absentConflicts";
import { fetchAll } from "../lib/fetchAll";
import { computeChanges } from "../lib/planDiff";
import { planSig, cloneDays, useUnsavedWarning, LEAVE_MSG, markMailto } from "../lib/draftGuard";
import { tailFor, tailKey, tailRun, loadMonthTail } from "../lib/monthTail";
import { makeAvailability } from "../lib/availability";
import { makeArbzg, longShifts, shortText as arbzgShort } from "../lib/arbzg";
import ArbzgDialog, { ArbzgList, ArbzgShiftHint } from "./ArbzgDialog";
import { openPrintView } from "../lib/printPlan";
import { Calendar, Users, AlertTriangle, RefreshCw, Plus, Trash2, Copy, Check, ClipboardList, Info, Printer } from "lucide-react";
import { storage } from "../lib/storage";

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
            <h2 className="text-rose-800 font-semibold text-sm mb-2">Es ist ein Fehler aufgetreten</h2>
            <p className="text-xs text-slate-600 mb-3">Bitte diese Meldung weitergeben, damit sie behoben werden kann.</p>
            <pre className="text-[11px] font-mono whitespace-pre-wrap bg-rose-50 border border-rose-100 rounded-lg p-3 text-rose-800 max-h-64 overflow-auto">
              {this.state.error.message}
              {"\n\n"}
              {this.state.error.stack}
            </pre>
            <button
              onClick={() => this.setState({ error: null })}
              className="mt-3 text-xs bg-teal-600 hover:bg-teal-700 text-white rounded-lg px-3 py-1.5"
            >
              Erneut versuchen
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}



const MONTHLY_HOUR_CAP = 160; // hard ceiling on paid hours per person per month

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

// Extra shifts (Mitteldienst, Büro, own shifts) run Monday-Thursday always, Friday / Saturday / Sunday
// only when switched on for that shift ("auch Fr / Sa / So"). Never on holidays.
function extraShiftRuns(def, day) {
  if (!def || day.isHoliday) return false;
  if (day.weekday === 5) return def.onFriday !== false;
  if (day.weekday === 6) return !!def.onSaturday;
  if (day.weekday === 0) return !!def.onSunday;
  return true;
}

function generateSchedule(staffList, year, monthIdx, holidaySet, shiftHours, shiftLabels, dayShiftDefs, perShiftCount, leaveMap, carryOver, wishes, fillUp, opts) {
  opts = opts || {};
  carryOver = carryOver || {};
  wishes = wishes || [];
  dayShiftDefs = dayShiftDefs || [];
  const total = daysInMonth(year, monthIdx);
  const dailyKeys = dayShiftDefs.filter((d) => d.frequency !== "quota").map((d) => d.key);
  const extraDefByKey = {}; dayShiftDefs.forEach((d) => { extraDefByKey[d.key] = d; });
  const quotaDefs = dayShiftDefs.filter((d) => d.frequency === "quota");
  const allKeys = ["F", ...dayShiftDefs.map((d) => d.key), "S", "N"];

  const days = [];
  for (let d = 1; d <= total; d++) {
    const weekday = new Date(year, monthIdx, d).getDay();
    const shifts = {};
    allKeys.forEach((k) => { shifts[k] = []; });
    days.push({ day: d, weekday, isWeekend: weekday === 0 || weekday === 6, isHoliday: holidaySet.has(d), shifts });
  }

  const ids = staffList.map((s) => s.id);
  const hours = {}, satCount = {}, sunCount = {}, forcedRest = {}, consecutiveWorkDays = {}, nightCooldown = {}, shiftCount = {}, nightCountSoFar = {};
  const targetOf = {};
  const MAX_CONSECUTIVE_WORKDAYS = 6;
  const NIGHT_COOLDOWN_EXTRA_DAYS = 2;
  ids.forEach((id) => { hours[id] = 0; satCount[id] = 0; sunCount[id] = 0; forcedRest[id] = new Set(); consecutiveWorkDays[id] = 0; nightCooldown[id] = new Set(); shiftCount[id] = 0; nightCountSoFar[id] = 0; });
  // Fortbildung (Wunsch): the day is blocked like leave, but counts like a Frühdienst (hours + goal unchanged)
  const credit = (leaveMap && leaveMap.__credit) || {};
  ids.forEach((id) => { if (credit[id]) hours[id] += credit[id].size * (shiftHours.F || 0); });
  staffList.forEach((s) => {
    const leaveDays = ((leaveMap[s.id] && leaveMap[s.id].size) || 0) - ((leaveMap.__credit && leaveMap.__credit[s.id] && leaveMap.__credit[s.id].size) || 0);
    const availableDays = Math.max(0, total - leaveDays);
    targetOf[s.id] = sollCtx.contract ? contractMonthTarget(s, total, leaveMap) : Math.min((s.weeklyHours || 38.5) * (availableDays / 7), MONTHLY_HOUR_CAP);
  });
  const warnings = [];
  const notes = [];
  const isOnLeave = (id, dayNum) => leaveMap[id] && leaveMap[id].has(dayNum);
  const nameOf = (id) => staffList.find((s) => s.id === id)?.name || id;
  const labelOf = (key) => shiftLabels[key] || key;

  if (ids.length === 0) return { days, hours, satCount, sunCount, targetOf, warnings: ["Keine Mitarbeiter eingetragen."], notes };

  // ---- Wishes ----
  const validWishes = [];
  let droppedWishCount = 0;
  wishes.forEach((w) => {
    if (!ids.includes(w.staffId) || !shiftHours[w.shiftType] || w.day < 1 || w.day > total) return;
    if (isOnLeave(w.staffId, w.day)) { droppedWishCount++; return; }
    const wDay = days[w.day - 1];
    if (wDay && dailyKeys.includes(w.shiftType) && !extraShiftRuns(extraDefByKey[w.shiftType], wDay)) { droppedWishCount++; return; }
    validWishes.push(w);
  });
  if (droppedWishCount > 0) notes.push(`${droppedWishCount} Schichtwunsch/-wünsche wurden wegen Urlaub/Krankheit oder Feiertagsregel ignoriert`);

  const nonNightWishes = validWishes.filter((w) => w.shiftType !== "N");
  nonNightWishes.forEach((w) => {
    const day = days[w.day - 1];
    const desired = Math.max(1, perShiftCount[w.shiftType] || 1);
    if (day.shifts[w.shiftType].includes(w.staffId)) return;
    if (day.shifts[w.shiftType].length >= desired) {
      notes.push(`Tag ${w.day}: Wunsch von ${nameOf(w.staffId)} für ${labelOf(w.shiftType)} konnte nicht berücksichtigt werden (Schicht bereits voll)`);
      return;
    }
    day.shifts[w.shiftType].push(w.staffId);
    hours[w.staffId] += shiftHours[w.shiftType];
    if (day.weekday === 6) satCount[w.staffId]++;
    if (day.weekday === 0) sunCount[w.staffId]++;
  });

  const nightWishesByStaff = {};
  validWishes.filter((w) => w.shiftType === "N").forEach((w) => {
    if (!nightWishesByStaff[w.staffId]) nightWishesByStaff[w.staffId] = [];
    if (!nightWishesByStaff[w.staffId].includes(w.day)) nightWishesByStaff[w.staffId].push(w.day);
  });

  const nightNeeded = Math.max(1, perShiftCount.N || 1);
  const nightOf = Array.from({ length: total }, () => []);
  const dayNightUsed = Array.from({ length: total }, () => new Set());
  let nightPool = staffList.filter((s) => !s.nightExempt).map((s) => s.id);
  const fullTimeSet = new Set(staffList.filter((s) => (s.weeklyHours || 38.5) >= 35).map((s) => s.id));
  const FULLTIME_OVERTIME_CEILING = 190;
  const miniSet = new Set(staffList.filter((s) => s.employmentType === "mini" || (s.weeklyHours || 0) < 12).map((s) => s.id));
  const MINI_MAX_NIGHTS = 2; // Minijob: at most 2 nights a month
  function hardCapFor(id) {
    return fullTimeSet.has(id) ? Math.max(MONTHLY_HOUR_CAP, FULLTIME_OVERTIME_CEILING) : targetOf[id];
  }
  if (nightPool.length === 0) { nightPool = [...ids]; if (ids.length > 0) warnings.push("Alle Mitarbeiter waren von Nachtdiensten befreit; diese Einschränkung wurde ignoriert, um den Nachtdienst zu besetzen"); }

  // ---- Monatswechsel: the new month starts where the previous month ended (lib/monthTail) ----
  // Night block at the end of last month: continue up to 4 nights in a row in total, then 2 free days;
  // if it already ended: the free days are the first days of this month. Max 6 working days in a row also counts.
  const tail = tailFor(year, monthIdx);
  const busyOn = (id, d) => allKeys.some((k) => (days[d].shifts[k] || []).includes(id));
  if (tail.length) {
    ids.forEach((id) => {
      const nm = nameOf(id);
      const streak = tailRun(tail, id, (k) => !!k);
      if (streak >= MAX_CONSECUTIVE_WORKDAYS) {
        forcedRest[id].add(0); if (total > 1) forcedRest[id].add(1);
        notes.push(`Monatswechsel: ${nm} hatte am Monatsende ${streak} Arbeitstage in Folge → Tag 1 und 2 frei`);
      } else consecutiveWorkDays[id] = streak;
      const k = tailRun(tail, id, (x) => x === "N");
      if (k > 0) {
        const person = staffList.find((x) => x.id === id) || {};
        let want = person.nightExempt ? 0 : Math.max(0, Math.min(4 - k, MAX_CONSECUTIVE_WORKDAYS - streak));
        if (miniSet.has(id)) want = Math.min(want, MINI_MAX_NIGHTS);
        const free = (d) => d < total && !isOnLeave(id, d + 1) && !busyOn(id, d) && nightOf[d].length < nightCapForDay(d);
        let cont = 0;
        while (cont < want && free(cont)) cont++;
        // Saturday + Sunday stay together: the block does not end on a Saturday when the Sunday follows
        // (it already took every possible night, so it ends on Friday instead – same rule as inside the month)
        if (cont > 0 && days[cont - 1].weekday === 6 && cont < total) cont--;
        for (let d = 0; d < cont; d++) {
          nightOf[d].push(id); dayNightUsed[d].add(id); hours[id] += shiftHours.N; shiftCount[id]++; nightCountSoFar[id]++;
          if (days[d].weekday === 6) satCount[id]++;
          if (days[d].weekday === 0) sunCount[id]++;
        }
        for (let d = cont; d <= cont + 1 && d < total; d++) forcedRest[id].add(d);
        for (let d = cont; d <= cont + 1 + NIGHT_COOLDOWN_EXTRA_DAYS && d < total; d++) nightCooldown[id].add(d);
        notes.push(cont > 0
          ? `Monatswechsel: ${nm} setzt den Nachtdienst aus dem Vormonat fort (${k} + ${cont} = ${k + cont} Nächte, bis Tag ${cont}), danach 2 Tage frei`
          : `Monatswechsel: ${nm} hatte bis Monatsende Nachtdienst (${k} Nächte) → Tag 1 und 2 frei`);
      } else if (tailKey(tail, id, 2) === "N") {
        forcedRest[id].add(0);
        for (let d = 0; d <= NIGHT_COOLDOWN_EXTRA_DAYS && d < total; d++) nightCooldown[id].add(d);
        notes.push(`Monatswechsel: ${nm} – Tag 1 ist der 2. freie Tag nach dem Nachtdienst`);
      }
    });
  }

  Object.entries(nightWishesByStaff).forEach(([staffId, dayList]) => {
    const sorted = [...dayList].sort((a, b) => a - b);
    let i = 0;
    while (i < sorted.length) {
      let j = i;
      while (j + 1 < sorted.length && sorted[j + 1] === sorted[j] + 1) j++;
      for (let k = i; k <= j; k++) {
        const dIdx = sorted[k] - 1;
        if (nightOf[dIdx].includes(staffId)) continue;
        nightOf[dIdx].push(staffId);
        dayNightUsed[dIdx].add(staffId);
        hours[staffId] += shiftHours.N;
        nightCountSoFar[staffId]++;
        const wd = days[dIdx].weekday;
        if (wd === 6) satCount[staffId]++;
        if (wd === 0) sunCount[staffId]++;
      }
      const runLen = j - i + 1;
      if (runLen < 2 || runLen > 4) notes.push(`${nameOf(staffId)}: Nachtdienst-Wunsch über ${runLen} Tag(e) (Tag ${sorted[i]} bis ${sorted[j]}) weicht von der üblichen 2-4-Tage-Blocklänge ab`);
      const lastDay = sorted[j];
      for (let d = lastDay; d <= lastDay + 1 && d < total; d++) forcedRest[staffId].add(d);
      for (let d = lastDay; d <= lastDay + 1 + NIGHT_COOLDOWN_EXTRA_DAYS && d < total; d++) nightCooldown[staffId].add(d);
      i = j + 1;
    }
  });

  function nightCapForDay(dIdx) {
    const day = days[dIdx];
    return (day.isWeekend || day.isHoliday) ? 1 : nightNeeded;
  }

  // ---- fair share of nights ----
  // Every night place of the month, divided among the people who can do nights, in proportion to
  // the days they are NOT on leave (+ nights still owed from last month, at most 2). Someone who is
  // behind their share is preferred; more than share + 1 nights only when nobody else is possible.
  let nightPlaces = 0;
  for (let d = 0; d < total; d++) nightPlaces += nightCapForDay(d);
  const nightAvail = {};
  nightPool.forEach((c) => { let n = 0; for (let d = 1; d <= total; d++) if (!isOnLeave(c, d)) n++; nightAvail[c] = n; });
  const nightAvailSum = nightPool.reduce((sum, c) => sum + nightAvail[c], 0) || 1;
  const nightShareOf = {};
  nightPool.forEach((c) => { nightShareOf[c] = nightPlaces * nightAvail[c] / nightAvailSum + Math.min(2, Math.max(0, (carryOver[c] && carryOver[c].nightDeficit) || 0)); });
  const nightMaxOf = (c) => Math.round(nightShareOf[c] || 0) + 1;

  for (let track = 0; track < nightNeeded; track++) {
    let dayIdx = 0;
    while (dayIdx < total) {
      if (nightOf[dayIdx].length >= nightCapForDay(dayIdx)) { dayIdx += 1; continue; }

      if (days[dayIdx].weekday === 0 && dayIdx > 0 && days[dayIdx - 1].weekday === 6) {
        for (const satPerson of [...nightOf[dayIdx - 1]]) {
          if (nightOf[dayIdx].length >= nightCapForDay(dayIdx)) break;
          if (nightOf[dayIdx].includes(satPerson) || dayNightUsed[dayIdx].has(satPerson)) continue;
          if (isOnLeave(satPerson, dayIdx + 1)) continue;
          if (hours[satPerson] + shiftHours.N > hardCapFor(satPerson)) continue;
          if (miniSet.has(satPerson) && nightCountSoFar[satPerson] >= MINI_MAX_NIGHTS) continue;
          let priorLen = 0, dd = dayIdx - 1;
          while (dd >= 0 && nightOf[dd].includes(satPerson)) { priorLen++; dd--; }
          if (priorLen >= 4) continue;
          const oldRestDays = [...forcedRest[satPerson]].filter((d) => d >= dayIdx);
          oldRestDays.forEach((d) => forcedRest[satPerson].delete(d));
          oldRestDays.forEach((d) => { if (d + 1 < total) forcedRest[satPerson].add(d + 1); });
          const oldCooldownDays = [...nightCooldown[satPerson]].filter((d) => d >= dayIdx);
          oldCooldownDays.forEach((d) => nightCooldown[satPerson].delete(d));
          oldCooldownDays.forEach((d) => { if (d + 1 < total) nightCooldown[satPerson].add(d + 1); });
          nightOf[dayIdx].push(satPerson);
          dayNightUsed[dayIdx].add(satPerson);
          hours[satPerson] += shiftHours.N;
          shiftCount[satPerson]++;
          nightCountSoFar[satPerson]++;
          sunCount[satPerson]++;
        }
        if (nightOf[dayIdx].length >= nightCapForDay(dayIdx)) { dayIdx += 1; continue; }
      }

      function searchNightCandidate(hourCapFor, restrictToFullTime, keepNightMax) {
        let best = null, bestFeasibleLen = 0, bestScore = Infinity;
        let fallback = null, fallbackFeasibleLen = 0, fallbackScore = Infinity;
        for (const c of nightPool) {
          if (restrictToFullTime && !fullTimeSet.has(c)) continue;
          if (forcedRest[c].has(dayIdx) || dayNightUsed[dayIdx].has(c) || isOnLeave(c, dayIdx + 1) || nightCooldown[c].has(dayIdx) || hours[c] + shiftHours.N > hourCapFor(c)) continue;
          let len = 0;
          for (let d = dayIdx; d < Math.min(dayIdx + 4, total); d++) {
            if (forcedRest[c].has(d) || dayNightUsed[d].has(c) || isOnLeave(c, d + 1) || nightOf[d].length >= nightCapForDay(d) || hours[c] + shiftHours.N * (len + 1) > hourCapFor(c)) break;
            if (keepNightMax && nightCountSoFar[c] + len + 1 > nightMaxOf(c)) break;
            if (miniSet.has(c) && (nightCountSoFar[c] + len + 1 > MINI_MAX_NIGHTS || (days[d].weekday === 6 && nightCountSoFar[c] + len + 2 > MINI_MAX_NIGHTS))) break;
            if (keepNightMax && days[d].weekday === 6 && d + 1 < total && nightCountSoFar[c] + len + 2 > nightMaxOf(c)) break; // Saturday night needs room for Sunday too
            len++;
          }
          if (len === 0) continue;
          const t = targetOf[c] > 0 ? targetOf[c] : 1;
          // Same pacing idea as pickBest: score by how far ahead/behind pace they are, not raw
          // hours/target, so low-target people aren't exhausted early in the month.
          const expectedByNow = t * ((dayIdx + 1) / total);
          const share = Math.max(1, nightShareOf[c] || 0);
          const nightPace = (nightCountSoFar[c] - (nightShareOf[c] || 0) * ((dayIdx + 1) / total)) / share; // behind on nights = negative
          const score = nightPace * 2 + (hours[c] - expectedByNow) / t + Math.random() * 0.01;
          if (len >= 2 && score < bestScore) { best = c; bestFeasibleLen = len; bestScore = score; }
          if (score < fallbackScore) { fallback = c; fallbackFeasibleLen = len; fallbackScore = score; }
        }
        return { best, bestFeasibleLen, fallback, fallbackFeasibleLen };
      }
      let { best, bestFeasibleLen, fallback, fallbackFeasibleLen } = searchNightCandidate((c) => targetOf[c], false, true);
      if (best === null && fallback === null) {
        ({ best, bestFeasibleLen, fallback, fallbackFeasibleLen } = searchNightCandidate((c) => targetOf[c], false, false));
        if (best !== null || fallback !== null) notes.push(`Tag ${dayIdx + 1}: Nachtdienst – mehr Nächte als der faire Anteil, weil sonst niemand verfügbar war`);
      }
      if (best === null && fallback === null) {
        let r = searchNightCandidate((c) => hardCapFor(c), true, false);
        if (r.best === null && r.fallback === null) r = searchNightCandidate((c) => hardCapFor(c), false, false);
        ({ best, bestFeasibleLen, fallback, fallbackFeasibleLen } = r);
        if (best !== null || fallback !== null) warnings.push(`Tag ${dayIdx + 1}: persönliches Stundenziel für Nachtdienst überschritten, da niemand anders verfügbar war`);
      }
      const candidate = best !== null ? best : fallback;
      const feasibleLen = best !== null ? bestFeasibleLen : fallbackFeasibleLen;
      if (candidate === null || feasibleLen === 0) {
        warnings.push(`Tag ${dayIdx + 1}: Keine verfügbare Person für den Nachtdienst gefunden`);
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
      if (blockLen < 2) notes.push(`Tag ${dayIdx + 1}: Nachtdienst-Block wurde auf 1 Tag begrenzt (wegen Urlaub/anstehender Einschränkung)`);
      for (let d = dayIdx; d < dayIdx + blockLen; d++) {
        nightOf[d].push(candidate);
        dayNightUsed[d].add(candidate);
        hours[candidate] += shiftHours.N;
        shiftCount[candidate]++;
        nightCountSoFar[candidate]++;
        const wd = days[d].weekday;
        if (wd === 6) satCount[candidate]++;
        if (wd === 0) sunCount[candidate]++;
      }
      const restStart = dayIdx + blockLen;
      const restEnd = Math.min(restStart + 1, total - 1);
      for (let d = restStart; d <= restEnd; d++) forcedRest[candidate].add(d);
      const cooldownEnd = Math.min(restStart + NIGHT_COOLDOWN_EXTRA_DAYS + 1, total - 1);
      for (let d = restStart; d <= cooldownEnd; d++) nightCooldown[candidate].add(d);
      dayIdx += blockLen;
    }
  }
  for (let d = 0; d < total; d++) days[d].shifts.N = nightOf[d];

  const weekendExemptSet = new Set(staffList.filter((s) => s.weekendExempt).map((s) => s.id));
  const leadMTLASet = new Set(staffList.filter((s) => s.isLeadMTLA).map((s) => s.id));

  // shift mix: nobody only mornings, nobody only lates – people who had few of THIS kind so far come first
  const MIX_KEYS = ["F", "M", "S"];
  const kindCount = {}; ids.forEach((id) => { kindCount[id] = { F: 0, M: 0, S: 0 }; });
  function pickBest(pool, day, kind) {
    if (pool.length === 0) return null;
    const scored = pool.map((id) => {
      const t = targetOf[id] > 0 ? targetOf[id] : 1;
      const carry = carryOver[id] || {};
      // Score by how far AHEAD OF or BEHIND PACE this person is (not raw hours/target ratio) —
      // this spreads everyone's work evenly across the whole month instead of exhausting anyone
      // with a low target (e.g. Minijob) in the first couple of weeks, leaving nothing left to
      // help with shortages (leave, sick) that land later in the month.
      const expectedByNow = t * (day.day / total);
      const actualSoFar = hours[id] - (carry.hours || 0);
      let score = (actualSoFar - expectedByNow) / t;
      score += (consecutiveWorkDays[id] || 0) * 0.05;
      if (fullTimeSet.has(id)) score += (shiftCount[id] || 0) * 0.01;
      score += Math.random() * 0.01;
      if (kind && MIX_KEYS.includes(kind) && !day.isWeekend) { // weekends: weekend fairness + Sa=So rules first
        const kc = kindCount[id] || { F: 0, M: 0, S: 0 };
        const tot = kc.F + kc.M + kc.S;
        score += ((kc[kind] + 1) / (tot + 3) - 1 / 3) * 0.1; // above the fair third -> later, below -> earlier
      }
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

  // ---- Quota shifts (was just "Büro"): each defined quota shift gets its own ~N target days a
  // month, spread across weekdays, preferring its designated lead staff (or the least-loaded
  // person as fallback). Generalizes what used to be hardcoded specifically to "B".
  const quotaTargetDaysByKey = {};
  quotaDefs.forEach((qd) => {
    const candidateDays = [];
    for (let d = 1; d <= total; d++) {
      const wd = new Date(year, monthIdx, d).getDay();
      if (extraShiftRuns(qd, { weekday: wd, isHoliday: holidaySet.has(d) })) candidateDays.push(d);
    }
    const targetDays = new Set();
    const qCount = Math.max(1, qd.quotaCount || 9);
    const step = candidateDays.length / qCount;
    for (let i = 0; i < qCount && i < candidateDays.length; i++) {
      targetDays.add(candidateDays[Math.min(candidateDays.length - 1, Math.round(i * step))]);
    }
    quotaTargetDaysByKey[qd.key] = targetDays;
  });
  // "Befreit von Büro": never planned for the Büro shift (key B or a shift called "Büro")
  const noOfficeSet = new Set(staffList.filter((s) => s.noOffice).map((s) => s.id));
  function pickQuotaPerson(qd, day, todayAssigned) {
    const officeShift = qd.key === "B" || /büro/i.test(qd.label || "");
    const eligible = ids.filter((id) => !(officeShift && noOfficeSet.has(id)) && !todayAssigned.has(id) && !forcedRest[id].has(day.day - 1) && !isOnLeave(id, day.day) && !restBad(id, day.day - 1, qd.key) && hours[id] + shiftHours[qd.key] <= hardCapFor(id));
    if (eligible.length === 0) return null;
    const preferred = qd.preferLead ? eligible.filter((id) => leadMTLASet.has(id)) : [];
    const pool = preferred.length > 0 ? preferred : eligible;
    pool.sort((a, b) => (shiftCount[a] - shiftCount[b]) || Math.random() - 0.5);
    return pool[0];
  }

  // ArbZG (20 Dec 2026): the automatic plan never breaks 11 h rest / 10 h a day (by the shift times, lib/arbzg.js)
  const arb = opts.times ? makeArbzg({ days, tail, times: opts.times }) : null;
  const restBad = (id, d, st) => !!(arb && arb.at(id, d, st));
  if (opts.times) longShifts(opts.times, opts.skipKeys).forEach((k) => warnings.push(`„${labelOf(k)}“ ist länger als 10 Std. Arbeitszeit – nach unserer Auslegung des ArbZG (§ 3) sind höchstens 10 Std. am Tag zulässig (siehe Schichtzeiten)`));
  let weekendPairPick = {};
  // Monatswechsel: last month ended on a Saturday and this month starts on Sunday -> Sunday like that Saturday
  if (tail.length && days[0].weekday === 0 && tail[tail.length - 1].weekday === 6) {
    Object.entries(tail[tail.length - 1].shifts).forEach(([k, list]) => { if (k !== "N") { const id = (list || []).find((x) => ids.includes(x)); if (id) weekendPairPick[k] = id; } });
  }

  for (let d = 0; d < total; d++) {
    const day = days[d];
    const todayAssigned = new Set(allKeys.flatMap((k) => day.shifts[k]));
    const prevDay = d > 0 ? days[d - 1] : null;
    const prevDayS = prevDay ? new Set(prevDay.shifts.S || []) : new Set((tail.length && tail[tail.length - 1].shifts.S) || []); // day 1: Spätdienst of last month
    // Daily extra shifts (Mitteldienst and others): Monday-Thursday, and Friday / Saturday / Sunday
    // only if switched on for that shift; never on holidays. F/S/N run every day.
    const neededShifts = ["F", ...dailyKeys.filter((k) => extraShiftRuns(extraDefByKey[k], day)), "S"];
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
          notes.push(`Tag ${d + 1}: ${labelOf(qd.key)} konnte an diesem geplanten Tag nicht besetzt werden`);
        }
      } else if (day.shifts[qd.key].length > 0) {
        day.shifts[qd.key].forEach((id) => shiftCount[id]++);
      }
    });

    // Two rounds so that a shortage hits the right shifts:
    //  1) every shift gets its FIRST person (Spät- and Nachtdienst are never left empty for a 2nd Frühdienst)
    //  2) extra people: Mitteldienst & other extra shifts first, the 2nd Frühdienst last —
    //     when people are missing, Frühdienst runs with 1 person (allowed by the lab) and no rule is broken.
    const desiredOf = (st) => ((day.isWeekend || day.isHoliday) ? 1 : Math.max(1, perShiftCount[st] || 1));
    const minRequired = 1;
    const fillUpTo = (shiftType, upto) => {
      let filled = day.shifts[shiftType].length;
        for (let k = filled; k < upto; k++) {
          let pool = ids.filter((id) => {
            if (todayAssigned.has(id)) return false;
            if (forcedRest[id].has(d)) return false;
            if (isOnLeave(id, day.day)) return false;
            if (shiftType === "F" && prevDayS.has(id)) return false;
            if (restBad(id, d, shiftType)) return false;
            if (hours[id] + shiftHours[shiftType] > targetOf[id]) return false;
            return true;
          });
          let relaxedNote = null;
          // The mandatory 2-day rest after a night block is a hard rule — never relaxed, even to
          // guarantee minimum coverage. A shift running short-staffed is the correct outcome, not
          // pulling someone out of their post-night rest.
          if (pool.length === 0 && k < minRequired) {
            pool = ids.filter((id) => !todayAssigned.has(id) && !forcedRest[id].has(d) && !isOnLeave(id, day.day) && !restBad(id, d, shiftType) && hours[id] + shiftHours[shiftType] <= targetOf[id]);
            if (pool.length > 0) relaxedNote = "Die Regel „nach Spätdienst kein Frühdienst am nächsten Tag\u201c wurde ignoriert";
          }
          if (pool.length === 0 && k < minRequired) {
            const overTargetPool = ids.filter((id) => !todayAssigned.has(id) && !forcedRest[id].has(d) && !isOnLeave(id, day.day) && !restBad(id, d, shiftType) && hours[id] + shiftHours[shiftType] <= hardCapFor(id));
            const fullTimeFirst = overTargetPool.filter((id) => fullTimeSet.has(id));
            pool = fullTimeFirst.length > 0 ? fullTimeFirst : overTargetPool;
            if (pool.length > 0) relaxedNote = "Das persönliche Stundenziel wurde überschritten (nur bei Vollzeit-Personal), da niemand anders verfügbar war";
          }
          if (pool.length === 0) break;
          // Saturday: prefer people who can also do the SAME shift on Sunday (weekend pairs stay together)
          if (day.weekday === 6 && d + 1 < total && days[d + 1].weekday === 0 && (!extraDefByKey[shiftType] || extraShiftRuns(extraDefByKey[shiftType], days[d + 1]))) {
            const sun = days[d + 1];
            const sunOk = pool.filter((id) => !isOnLeave(id, sun.day) && !forcedRest[id].has(d + 1) && (consecutiveWorkDays[id] || 0) + 1 < MAX_CONSECUTIVE_WORKDAYS && !allKeys.some((k) => (sun.shifts[k] || []).includes(id)) && hours[id] + 2 * shiftHours[shiftType] <= hardCapFor(id));
            if (sunOk.length > 0) pool = sunOk;
          }
          const chosen = pickBest(pool, day, shiftType);
          if (kindCount[chosen] && MIX_KEYS.includes(shiftType)) kindCount[chosen][shiftType]++;
          if (relaxedNote) warnings.push(`Tag ${d + 1} (${labelOf(shiftType)}): ${relaxedNote}`);
          day.shifts[shiftType].push(chosen);
          todayAssigned.add(chosen);
          hours[chosen] += shiftHours[shiftType];
          shiftCount[chosen]++;
          if (day.weekday === 6) satCount[chosen]++;
          if (day.weekday === 0) sunCount[chosen]++;
          filled++;
        }
      return filled;
    };
    for (const shiftType of neededShifts) {
      const desired = desiredOf(shiftType);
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

      fillUpTo(shiftType, Math.min(minRequired, desired));
      if (day.weekday === 6 && day.shifts[shiftType].length > 0) {
        weekendPairPick[shiftType] = day.shifts[shiftType][0];
      }
    }
    const extraOrder = [...neededShifts.filter((k) => k !== "F"), ...(neededShifts.includes("F") ? ["F"] : [])];
    for (const shiftType of extraOrder) fillUpTo(shiftType, desiredOf(shiftType));
    for (const shiftType of neededShifts) {
      const desired = desiredOf(shiftType), filled = day.shifts[shiftType].length;
      if (filled < minRequired) {
        warnings.push(`Tag ${d + 1}: Schicht ${labelOf(shiftType)} war unbesetzt (starker Personalmangel)`);
      } else if (filled < desired) {
        notes.push(shiftType === "F" && filled === 1
          ? `Tag ${d + 1}: Frühdienst mit 1 Person (Personalmangel – erlaubt, keine Regel gebrochen)`
          : `Tag ${d + 1}: ${labelOf(shiftType)} wurde mit ${filled} statt ${desired} Personen besetzt (Personalmangel/Urlaub)`);
      }
    }

    for (const id of ids) {
      const workedToday = allKeys.some((k) => day.shifts[k].includes(id));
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

  // ---- after the plan: (A) fill wanted places that stayed empty, (B) use free hours ----
  // Only the CORE rules apply here (user decision): Saturday and Sunday the same person, 2 free days after
  // nights, no Frühdienst after Spätdienst, at most MAX_CONSECUTIVE_WORKDAYS days in a row, leave/wishes, Minijob never above goal.
  const keyOn = (id, d) => (d < 0 ? tailKey(tail, id, -d) : d >= total ? null : allKeys.find((k) => (days[d].shifts[k] || []).includes(id)) || null);
  const runLenIf = (id, d) => { let n = 1; for (let i = d - 1; i >= -tail.length && keyOn(id, i); i--) n++; for (let i = d + 1; i < total && keyOn(id, i); i++) n++; return n; };
  const coreOk = (id, d, key) => {
    if (keyOn(id, d) || isOnLeave(id, d + 1) || days[d].isClosed) return false;
    if (keyOn(id, d - 1) === "N") return false;                                   // 1st free day after nights
    if (keyOn(id, d - 2) === "N" && keyOn(id, d - 1) !== "N") return false;       // 2nd free day after nights
    if (key === "F" && keyOn(id, d - 1) === "S") return false;                    // no Früh after Spät
    if (key === "S" && keyOn(id, d + 1) === "F") return false;
    if (keyOn(id, d + 1) === "N" && key === "N") return false;
    if (runLenIf(id, d) > MAX_CONSECUTIVE_WORKDAYS) return false;
    if (hours[id] + shiftHours[key] > (miniSet.has(id) ? targetOf[id] : hardCapFor(id))) return false;
    return true;
  };
  const putOn = (id, d, key) => {
    days[d].shifts[key].push(id); hours[id] += shiftHours[key]; shiftCount[id]++;
    if (days[d].weekday === 6) satCount[id]++; if (days[d].weekday === 0) sunCount[id]++;
  };
  const byDeficit = (list) => list.sort((a, b) => ((hours[a] - targetOf[a]) / (targetOf[a] || 1)) - ((hours[b] - targetOf[b]) / (targetOf[b] || 1)) || Math.random() - 0.5);
  const wantedOn = (day) => (day.isClosed ? [] : ["F", ...dailyKeys.filter((k) => extraShiftRuns(extraDefByKey[k], day)), "S"]);
  const desiredOn = (day, k) => ((day.isWeekend || day.isHoliday) ? 1 : Math.max(1, perShiftCount[k] || 1));
  // (A) empty wanted places
  for (let d = 0; d < total; d++) {
    const day = days[d];
    if (day.weekday === 0 && d > 0 && days[d - 1].weekday === 6) continue; // Sundays are filled together with Saturday
    for (const k of wantedOn(day)) {
      while ((day.shifts[k] || []).filter(Boolean).length < desiredOn(day, k)) {
        const pair = day.weekday === 6 && d + 1 < total && days[d + 1].weekday === 0 && wantedOn(days[d + 1]).includes(k) && (days[d + 1].shifts[k] || []).filter(Boolean).length < desiredOn(days[d + 1], k);
        const cand = byDeficit(ids.filter((id) => coreOk(id, d, k) && (!pair || (coreOk(id, d + 1, k) && runLenIf(id, d) + 1 <= MAX_CONSECUTIVE_WORKDAYS && hours[id] + 2 * shiftHours[k] <= (miniSet.has(id) ? targetOf[id] : hardCapFor(id))))));
        if (!cand.length) break;
        putOn(cand[0], d, k); if (pair) putOn(cand[0], d + 1, k);
      }
    }
  }
  // (B) [switched off by default] everyone still below the goal: extra people on the day shifts of normal workdays, step by step
  //     1st extra in the Frühdienst, then 1st extra in the Mitteldienst (and other daily day shifts),
  //     then a 2nd extra in the Frühdienst – always the person furthest below the goal first, only core rules,
  //     never above the goal, never Minijob.
  // OFF by decision of the user (10/2026): no extra people – missing hours go to the next month (Saldo).
  // Kept for a customer who wants it: generateSchedule(..., fillUp = true).
  if (fillUp === true) {
    const addedBy = {};
    const layers = [["F", 1], ...dailyKeys.map((k) => [k, 1]), ["F", 2]];
    for (const [k, extra] of layers) {
      for (let round = 0; round < 3; round++) {
        for (let d = 0; d < total; d++) {
          const day = days[d];
          if (day.isWeekend || day.isHoliday || day.isClosed || !wantedOn(day).includes(k)) continue;
          if ((day.shifts[k] || []).filter(Boolean).length >= desiredOn(day, k) + extra) continue;
          const cand = byDeficit(ids.filter((id) => !miniSet.has(id) && targetOf[id] - hours[id] >= shiftHours[k] && coreOk(id, d, k)));
          if (cand.length) { putOn(cand[0], d, k); addedBy[k] = (addedBy[k] || 0) + 1; }
        }
      }
    }
    Object.keys(addedBy).forEach((k) => notes.push(`${addedBy[k]}× eine zusätzliche Person im ${labelOf(k)}, damit die Stunden besser zum Ziel passen (alle lagen darunter)`));
  }
  // notes about places that are full now are no longer true
  for (let i = notes.length - 1; i >= 0; i--) {
    const m = notes[i].match(/^Tag (\d+): (Frühdienst mit 1 Person|(.+) wurde mit \d+ statt (\d+) Personen)/);
    if (!m) continue;
    const day = days[Number(m[1]) - 1];
    const key = m[2].startsWith("Frühdienst") ? "F" : Object.keys(shiftLabels || {}).find((k) => labelOf(k) === m[3]);
    if (key && (day.shifts[key] || []).filter(Boolean).length >= desiredOn(day, key)) notes.splice(i, 1);
  }

  return { days, hours, satCount, sunCount, targetOf, warnings, notes };
}

// tail = last days of the previous month (lib/monthTail), so the rules are also checked across the month boundary
function computeStatsAndWarnings(days, staffList, leaveMap, shiftHours, allKeys, tail) {
  tail = tail || [];
  leaveMap = leaveMap || {};
  const ids = staffList.map((s) => s.id);
  const hours = {}, satCount = {}, sunCount = {};
  ids.forEach((id) => { hours[id] = 0; satCount[id] = 0; sunCount[id] = 0; });
  const creditMap = leaveMap.__credit || {};
  ids.forEach((id) => { if (creditMap[id]) hours[id] += creditMap[id].size * (shiftHours.F || 0); }); // Fortbildung = like a Frühdienst
  days.forEach((day) => {
    allKeys.forEach((st) => {
      (day.shifts[st] || []).forEach((id) => {
        if (!(id in hours)) return;
        hours[id] += shiftHours[st] || 0;
        if (day.weekday === 6) satCount[id]++;
        if (day.weekday === 0) sunCount[id]++;
      });
    });
  });
  const total = days.length;
  const targetOf = {};
  staffList.forEach((s) => {
    const leaveDays = ((leaveMap[s.id] && leaveMap[s.id].size) || 0) - ((leaveMap.__credit && leaveMap.__credit[s.id] && leaveMap.__credit[s.id].size) || 0);
    const availableDays = Math.max(0, total - leaveDays);
    targetOf[s.id] = sollCtx.contract ? contractMonthTarget(s, total, leaveMap) : Math.min((s.weeklyHours || 38.5) * (availableDays / 7), MONTHLY_HOUR_CAP);
  });
  const warnings = [];
  staffList.forEach((s) => {
    if (s.weekendExempt) return;
    if (satCount[s.id] < 2) warnings.push(`${s.name}: weniger als 2 Samstage gearbeitet (${satCount[s.id]})`);
    if (sunCount[s.id] < 2) warnings.push(`${s.name}: weniger als 2 Sonntage gearbeitet (${sunCount[s.id]})`);
  });
  staffList.forEach((s) => {
    const t = targetOf[s.id];
    const dev = t > 0 ? Math.abs(hours[s.id] - t) / t : 0;
    if (dev > 0.15) warnings.push(`${s.name}: große Abweichung vom Stundenziel (${hours[s.id].toFixed(1)} von ${t.toFixed(1)} Std.)`);
  });
  for (let d = 0; d < days.length; d++) {
    const prevS = new Set(d > 0 ? days[d - 1].shifts.S || [] : (tail.length && tail[tail.length - 1].shifts.S) || []);
    (days[d].shifts.F || []).forEach((id) => {
      if (prevS.has(id)) {
        const name = staffList.find((s) => s.id === id)?.name || id;
        warnings.push(`Tag ${days[d].day}: ${name} hat nach dem Spätdienst am Vortag einen Frühdienst`);
      }
    });
  }
  staffList.forEach((s) => {
    if (tail.length && !(days[0] && (days[0].shifts.N || []).includes(s.id))) {
      const endBack = tailKey(tail, s.id, 1) === "N" ? 1 : tailKey(tail, s.id, 2) === "N" ? 2 : 0; // night block ended 1 or 2 days before day 1
      if (endBack) {
        const bad = [0, 1].slice(0, 3 - endBack).filter((k) => k < days.length && allKeys.some((st) => (days[k].shifts[st] || []).includes(s.id)));
        if (bad.length) warnings.push(`${s.name}: nach dem Nachtdienst am Ende des Vormonats wurden nicht 2 Ruhetage eingehalten (Tag ${bad.map((k) => k + 1).join(", ")})`);
      }
    }
    let i = 0;
    while (i < days.length) {
      if ((days[i].shifts.N || []).includes(s.id)) {
        let j = i;
        while (j < days.length && (days[j].shifts.N || []).includes(s.id)) j++;
        const before = i === 0 ? tailRun(tail, s.id, (x) => x === "N") : 0; // nights of last month in the same block
        const len = j - i + before;
        if (len < 2 || len > 4) warnings.push(`${s.name}: Nachtdienst-Block über ${len} Tage (${before ? `${before} im Vormonat + ` : ""}Tag ${days[i].day} bis ${days[j - 1].day}) — sollte 2 bis 4 Tage sein`);
        let restOk = true;
        for (let k = j; k < Math.min(j + 2, days.length); k++) {
          if (allKeys.some((st) => (days[k].shifts[st] || []).includes(s.id))) restOk = false;
        }
        if (!restOk) warnings.push(`${s.name}: nach dem Nachtdienst bis Tag ${days[j - 1].day}, wurden nicht mindestens 2 Ruhetage eingehalten`);
        i = j;
      } else i++;
    }
  });
  staffList.forEach((s) => {
    if (s.nightExempt) {
      const worksNight = days.some((d) => (d.shifts.N || []).includes(s.id));
      if (worksNight) warnings.push(`${s.name}: ist von Nachtdiensten befreit, hat aber einen Nachtdienst im Plan`);
    }
  });
  staffList.forEach((s) => {
    let i = 0;
    while (i < days.length) {
      const worksDay = (idx) => allKeys.some((st) => (days[idx].shifts[st] || []).includes(s.id));
      if (worksDay(i)) {
        let j = i;
        while (j < days.length && worksDay(j)) j++;
        const len = j - i;
        if (len > 6) warnings.push(`${s.name}: ${len} Tage am Stück gearbeitet (Tag ${days[i].day} bis ${days[j - 1].day}) — sollte alle 5–7 Arbeitstage mindestens 2 freie Tage haben`);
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
function computeShiftHours(timeRange) {
  const m = String(timeRange || "").match(/^(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})$/);
  if (!m) return 8;
  const startMin = parseInt(m[1], 10) * 60 + parseInt(m[2], 10);
  let endMin = parseInt(m[3], 10) * 60 + parseInt(m[4], 10);
  if (endMin <= startMin) endMin += 24 * 60; // crosses midnight
  const hours = (endMin - startMin - 30) / 60;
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
  const ws1 = xlsxSheet("Dienstplan", "134E4A");
  const nCols = 2 + input.columns.length + 1;
  ws1.cols = [6, 16, ...input.columns.map(() => 22), 30];
  xlsxSet(ws1, 1, 1, input.title, sTitle); xlsxMerge(ws1, 1, 1, 1, nCols, sTitle); ws1.rowH.set(1, 28);
  xlsxSet(ws1, 2, 1, input.subtitle, sSub); xlsxMerge(ws1, 2, 1, 2, nCols, sSub);
  ws1.rowH.set(3, 6);
  xlsxSet(ws1, 4, 1, "Tag", sHead); xlsxSet(ws1, 4, 2, "Wochentag", sHeadLeft);
  input.columns.forEach((col, i) => xlsxSet(ws1, 4, 3 + i, `${col.label}\n${col.time}`, shiftHead(shiftByKey[col.key])));
  xlsxSet(ws1, 4, nCols, "Urlaub / Überstundenfrei", sHead);
  ws1.rowH.set(4, 36);
  input.days.forEach((d, di) => {
    const r = 5 + di;
    const reduced = d.isWeekend || d.isHoliday;
    xlsxSet(ws1, r, 1, d.day, d.isHoliday ? sDayNumHol : d.isWeekend ? sDayNumWk : sDayNum);
    xlsxSet(ws1, r, 2, input.weekdayNames[d.weekday] + (d.isHoliday ? " (Feiertag)" : ""), d.isHoliday ? sWdHol : d.isWeekend ? sWdWk : sWd);
    input.columns.forEach((col, i) => {
      const s = shiftByKey[col.key];
      const id = (d.shifts[col.key] || [])[col.slotIndex];
      if ((d.skipKeys ? d.skipKeys.includes(col.key) : reduced && input.skipKeys.has(col.key)) || (reduced && col.slotIndex >= 1)) xlsxSet(ws1, r, 3 + i, "–", sSkip); // extra shift not that day / weekends: 1 person per shift
      else if (id) xlsxSet(ws1, r, 3 + i, input.nameOf[id] || "", shiftCell(s));
      else if (input.quotaKeys && input.quotaKeys.has(col.key)) xlsxSet(ws1, r, 3 + i, "–", sSkip); // monthly-quota shift: most days are simply not needed
      else if (input.wanted && col.slotIndex >= (input.wanted[col.key] || 1)) xlsxSet(ws1, r, 3 + i, "–", sSkip); // extra place beyond the wanted number
      else if (input.softSecondSlot && input.softSecondSlot.includes(col.key) && col.slotIndex >= 1) xlsxSet(ws1, r, 3 + i, "(1 Person)", sSkip); // 2nd Frühdienst may stay empty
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
  const sheet2Name = "Nach Mitarbeiter";
  const sumName = "Zusammenfassung";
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
  xlsxSet(ws2, 1, 1, input.title + " — nach Mitarbeiter", sTitle); xlsxMerge(ws2, 1, 1, 1, diffC, sTitle); ws2.rowH.set(1, 28);
  xlsxSet(ws2, 2, 1, input.subtitle, sSub); xlsxMerge(ws2, 2, 1, 2, diffC, sSub);
  ws2.rowH.set(3, 6);
  xlsxSet(ws2, 4, 1, "Mitarbeiter", sHeadLeft); xlsxMerge(ws2, 4, 1, 5, 1, sHeadLeft);
  const sDayHead = st.xf({ font: { b: true, color: WHITE }, fill: TEAL, border: box, al: center });
  const sDayHeadWk = st.xf({ font: { b: true, color: WHITE }, fill: "0F766E", border: box, al: center });
  input.days.forEach((d, i) => {
    const wk = d.isWeekend || d.isHoliday;
    xlsxSet(ws2, 4, 2 + i, d.day, wk ? sDayHeadWk : sDayHead);
    xlsxSet(ws2, 5, 2 + i, input.weekdayShort[d.weekday], wk ? sDayHeadWk : sDayHead);
  });
  [["Std.", stdC], ["Soll", sollC], ["Diff.", diffC]].forEach(([t, c]) => { xlsxSet(ws2, 4, c, t, sHead); xlsxMerge(ws2, 4, c, 5, c, sHead); });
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
  xlsxSet(ws2, noteRow, 1, "Tipp: Ändere ein Kürzel im Plan (z. B. M → A), die Stunden rechnen sich neu. „Soll“ (blau) kommt aus der App und berücksichtigt Urlaub/Krankheit.", sSub);
  xlsxMerge(ws2, noteRow, 1, noteRow, diffC, sSub);
  ws2.freeze = [5, 1];
  ws2.titleRows = [4, 5];

  // ===== Sheet 3: Zusammenfassung =====
  const ws3 = xlsxSheet(sumName, "6366F1");
  const countCols = input.shifts.length + 2; // shifts + U + K
  ws3.cols = [26, 14, 14, 14, 11, 11, ...Array(countCols).fill(10)];
  const totalCols = 6 + countCols;
  xlsxSet(ws3, 1, 1, input.title + " — Zusammenfassung", sTitle); xlsxMerge(ws3, 1, 1, 1, totalCols, sTitle); ws3.rowH.set(1, 28);
  xlsxSet(ws3, 2, 1, "Die Stunden pro Schicht (blau) kannst du ändern, alle Summen im Blatt „Nach Mitarbeiter“ rechnen neu.", sSub); xlsxMerge(ws3, 2, 1, 2, totalCols, sSub);
  ["Kürzel", "Schicht", "Zeit", "Std. pro Schicht"].forEach((t, i) => xlsxSet(ws3, 4, 1 + i, t, sHead));
  ws3.rowH.set(4, 22);
  input.shifts.forEach((s, i) => {
    const r = legendFirst + i;
    xlsxSet(ws3, r, 1, s.code, shiftCell(s));
    xlsxSet(ws3, r, 2, s.label, st.xf({ border: box, al: { h: "left", v: "center" } }));
    xlsxSet(ws3, r, 3, s.time, st.xf({ border: box, al: center }));
    xlsxSet(ws3, r, 4, round2(s.hours), sInputHours);
  });
  xlsxSet(ws3, legendLast + 1, 1, "U", sLeave); xlsxSet(ws3, legendLast + 1, 2, "Urlaub", st.xf({ border: box, al: { h: "left", v: "center" } }));
  xlsxSet(ws3, legendLast + 2, 1, "K", sSick); xlsxSet(ws3, legendLast + 2, 2, "Krank", st.xf({ border: box, al: { h: "left", v: "center" } }));
  const tHead = legendLast + 4;
  const heads = ["Mitarbeiter", "Std. Ist", "Soll", "Differenz", "Samstage", "Sonntage", ...input.shifts.map((s) => s.code), "U", "K"];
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
  xlsxSet(ws3, totR, 1, "Gesamt", sTotLabel);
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
    const ws4 = xlsxSheet("Hinweise", "F59E0B");
    ws4.cols = [12, 110];
    xlsxSet(ws4, 1, 1, "Hinweise zum erstellten Plan", sTitle); xlsxMerge(ws4, 1, 1, 1, 2, sTitle); ws4.rowH.set(1, 28);
    xlsxSet(ws4, 3, 1, "Art", sHeadLeft); xlsxSet(ws4, 3, 2, "Text", sHeadLeft);
    const sWarn = st.xf({ font: { b: true, color: "B45309" }, fill: "FEF3C7", border: box, al: { h: "left", v: "center" } });
    const sInfo = st.xf({ font: { color: "475569" }, fill: "F1F5F9", border: box, al: { h: "left", v: "center" } });
    const sMsg = st.xf({ border: box, al: { h: "left", v: "center", wrap: true } });
    messages.forEach(([kind, text], i) => { xlsxSet(ws4, 4 + i, 1, kind, kind === "Hinweis" ? sWarn : sInfo); xlsxSet(ws4, 4 + i, 2, text, sMsg); });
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
    Array.from({ length: 9 }, (_, i) => ({ id: `s${i + 1}`, name: `Mitarbeiter ${i + 1}`, weeklyHours: 38.5, employmentType: "full", nightExempt: false, weekendExempt: false, isLeadMTLA: false, email: "" }))
  );
  const nextIdRef = useRef(10);
  const nextEntryIdRef = useRef(1);
  const [perShiftCount, setPerShiftCount] = useState({ F: 2, M: 1, B: 1, S: 1, N: 1 });
  // Editable time ranges for the 3 shifts with special built-in rules (F: no-Frühdienst-after-
  // Spätdienst rule; S: the other half of that rule; N: full night rotation). The key/role stays
  // fixed so those rules keep working, but label/time/hours are fully editable.
  const [specialShifts, setSpecialShifts] = useState({
    F: { label: "Frühdienst", time: "06:00-14:00" },
    S: { label: "Spätdienst", time: "13:30-22:00" },
    N: { label: "Nachtdienst", time: "21:45-06:30" },
  });
  // The "middle" shifts — fully user-defined: add/remove/rename/retime freely, each either
  // "daily" (needed every non-holiday day) or "quota" (needed only N times a month, optionally
  // preferring the Leitende MTLA). Starts out matching the original Mitteldienst + Büro.
  const [dayShiftDefs, setDayShiftDefs] = useState([
    { key: "M", label: "Mitteldienst", time: "08:00-16:30", frequency: "daily", onFriday: true, onSaturday: false, onSunday: false },
    { key: "B", label: "Büro", time: "08:00-16:00", frequency: "quota", quotaCount: 9, preferLead: true, onFriday: true, onSaturday: false, onSunday: false },
  ]);
  const [holidays, setHolidays] = useState([]); // array of day numbers
  const [editMode, setEditMode] = useState(false); // true only after a saved month was opened with "Plan bearbeiten"
  const [baseline, setBaseline] = useState(null); // published version of the opened month: "day|shiftKey" -> [staffIds]
  const [leaveEntries, setLeaveEntries] = useState([]); // {id, staffId, days}
  const [sickEntries, setSickEntries] = useState([]); // {id, staffId, days}
  const [leaveDraft, setLeaveDraft] = useState({ staffId: "", days: "" });
  const [sickDraft, setSickDraft] = useState({ staffId: "", days: "" });
  const [sickCoverOpen, setSickCoverOpen] = useState(false); // popup "Krankmeldung / Ausfall"
  const [sickCoverMsg, setSickCoverMsg] = useState("");
  const [sickInit, setSickInit] = useState(null); // { staffId, from, to } – pre-filled from the red box, rows highlighted
  const [wishEntries, setWishEntries] = useState([]); // {id, staffId, days, shiftType}
  const [wishDraft, setWishDraft] = useState({ staffId: "", days: "", shiftType: "F" });
  const [schedule, setSchedule] = useState(null); // {days, hours, satCount, sunCount, target, warnings}
  // Entwurf: the plan on screen is only a draft. savedDays = how the plan is stored in the database right now
  // (opened with „Plan laden“, „Zwischenspeichern“ or „Veröffentlichen“). Anything else is an unsaved change.
  const [savedDays, setSavedDays] = useState(null);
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
      staffList.forEach((s) => { nightCountOf[s.id] = schedule.days.filter((d) => (d.shifts.N || []).includes(s.id)).length; });
      const avgNightCount = nightEligible.length > 0 ? nightEligible.reduce((sum, s) => sum + nightCountOf[s.id], 0) / nightEligible.length : 0;

      if (orgCtx) {
        // company login: one row per person and month in the database (pressing again overwrites the month)
        const openSat = schedule.days.filter((d) => d.weekday === 6).length;
        const openSun = schedule.days.filter((d) => d.weekday === 0).length;
        const rows = staffList.filter((x) => /^[0-9a-f-]{36}$/i.test(String(x.id))).map((x) => ({
          staff_id: x.id,
          contract_hours: Math.round((schedule.targetOf[x.id] || 0) * 100) / 100,
          planned_hours: Math.round((schedule.hours[x.id] || 0) * 100) / 100,
          sat_short: x.weekendExempt || openSat < 2 ? 0 : Math.max(0, 2 - (schedule.satCount[x.id] || 0)),
          sun_short: x.weekendExempt || openSun < 2 ? 0 : Math.max(0, 2 - (schedule.sunCount[x.id] || 0)),
          night_short: x.nightExempt ? 0 : Math.round(Math.max(0, avgNightCount - nightCountOf[x.id]) * 100) / 100,
        }));
        const { error: balErr } = await orgCtx.supabase.rpc("save_month_balances", { p_org: orgCtx.orgId, p_year: year, p_month: monthIdx + 1, p_rows: rows });
        if (balErr) throw new Error("Saldo nicht gespeichert: " + balErr.message);
        setBalanceBump((b) => b + 1);
        setArchiveState("saved");
        setTimeout(() => setArchiveState("idle"), 2500);
        return;
      }

      const updated = { ...balances };
      for (const s of staffList) {
        const name = s.name.trim();
        if (!name) continue;
        const actual = schedule.hours[s.id] || 0;
        const target = schedule.targetOf[s.id] || 0;
        const prev = balances[name] || { hours: 0, satDeficit: 0, sunDeficit: 0, nightDeficit: 0 };
        const newHours = prev.hours + (target - actual); // positive = worked less than target, owed hours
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

  // Derived from specialShifts + dayShiftDefs: everything the algorithm and UI need in one place.
  // F/S/N keep the SAME internal keys (so their special rules keep working) but fully editable
  // label/time; the day-shift-defs (was just Mitteldienst+Büro) are freely add/remove/editable.
  const shiftMeta = useMemo(() => {
    const meta = {};
    ["F", "S", "N"].forEach((key, i) => {
      const def = specialShifts[key];
      meta[key] = { label: def.label, time: def.time, hours: computeShiftHours(def.time), ...SHIFT_COLOR_PALETTE[i % SHIFT_COLOR_PALETTE.length] };
    });
    dayShiftDefs.forEach((def, i) => {
      meta[def.key] = {
        label: def.label, time: def.time, hours: computeShiftHours(def.time),
        frequency: def.frequency, quotaCount: def.quotaCount, preferLead: def.preferLead,
        ...SHIFT_COLOR_PALETTE[(i + 3) % SHIFT_COLOR_PALETTE.length],
      };
    });
    return meta;
  }, [specialShifts, dayShiftDefs]);
  const shiftHours = useMemo(() => {
    const h = {};
    Object.keys(shiftMeta).forEach((k) => { h[k] = shiftMeta[k].hours; });
    return h;
  }, [shiftMeta]);
  const shiftLabels = useMemo(() => {
    const l = {};
    Object.keys(shiftMeta).forEach((k) => { l[k] = shiftMeta[k].label; });
    return l;
  }, [shiftMeta]);
  // Display/column order: Frühdienst, then the user-defined day shifts in their own order, then
  // Spätdienst, then Nachtdienst — matches the original Frühdienst/Mitteldienst/Büro/Spätdienst/Nachtdienst layout.
  const dayOrderedKeys = useMemo(() => ["F", ...dayShiftDefs.map((d) => d.key), "S", "N"], [dayShiftDefs]);
  // Which day-shift-def keys are "quota" (not needed every day) — used to know which columns
  // go blank on holidays (the daily ones do; quota ones like Büro were never scheduled there anyway).
  const dailyDayShiftKeys = useMemo(() => new Set(dayShiftDefs.filter((d) => d.frequency !== "quota").map((d) => d.key)), [dayShiftDefs]);

  // ---- connection to the shared database (only active when the page runs behind the login gate) ----
  const orgCtx = React.useContext(OrgContext);
  // ArbZG check (20 Dec 2026): the time of every shift
  // only for companies in Germany (UAE: other law, not checked)
  const arbzgOn = !orgCtx || orgCtx.country !== "AE";
  const shiftTimes = useMemo(() => (arbzgOn ? Object.fromEntries(Object.keys(shiftMeta).map((k) => [k, shiftMeta[k].time])) : null), [shiftMeta, arbzgOn]);
  dbBalanceRef.current = !!orgCtx;
  sollCtx.contract = !!(orgCtx && (orgCtx.features || []).includes("soll_vertrag")); sollCtx.year = year; sollCtx.monthIdx = monthIdx;
  // With a company login the saldo comes from the database (staff_month_balance, script 12), like in the
  // general planner: sum of all months BEFORE the month on screen – the same on every device and browser.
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
    const saved = { ...sollCtx }; sollCtx.year = py; sollCtx.monthIdx = pm;
    let st;
    try { st = computeStatsAndWarnings(days, people, leaveMap, shiftHours, dayOrderedKeys); } finally { Object.assign(sollCtx, saved); }
    const nightOf = {}; people.forEach((x) => { nightOf[x.id] = days.filter((d) => (d.shifts.N || []).includes(x.id)).length; });
    const elig = people.filter((x) => !x.nightExempt);
    const avgN = elig.length ? elig.reduce((t, x) => t + nightOf[x.id], 0) / elig.length : 0;
    const openSat = days.filter((d) => d.weekday === 6).length, openSun = days.filter((d) => d.weekday === 0).length;
    return people.map((x) => ({
      staff_id: x.id, year: py, month: pm + 1,
      contract_hours: Math.round((st.targetOf[x.id] || 0) * 100) / 100,
      planned_hours: Math.round((st.hours[x.id] || 0) * 100) / 100,
      sat_short: x.weekendExempt || openSat < 2 ? 0 : Math.max(0, 2 - (st.satCount[x.id] || 0)),
      sun_short: x.weekendExempt || openSun < 2 ? 0 : Math.max(0, 2 - (st.sunCount[x.id] || 0)),
      night_short: x.nightExempt ? 0 : Math.round(Math.max(0, avgN - nightOf[x.id]) * 100) / 100,
    }));
  }
  const staffIdKey = staffList.map((s) => s.id + ":" + s.name).join("|");
  useEffect(() => {
    if (!orgCtx) return undefined;
    let cancelled = false;
    (async () => {
      let rows = [];
      try { rows = await fetchAll(() => orgCtx.supabase.from("staff_month_balance").select("staff_id, year, month, contract_hours, planned_hours, sat_short, sun_short, night_short").eq("org_id", orgCtx.orgId)); }
      catch (_) { rows = []; }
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
  const savedSig = useMemo(() => planSig(savedDays), [savedDays]);
  const curSig = useMemo(() => (schedule ? planSig(schedule.days) : null), [schedule]);
  const unsaved = !!(orgCtx && schedule && curSig !== savedSig);
  useUnsavedWarning(unsaved); // „Seite verlassen?“ while the draft is not saved
  const shiftListForDb = dayOrderedKeys.map((k) => {
    const def = dayShiftDefs.find((d) => d.key === k);
    return {
      key: k, label: shiftMeta[k].label, time: shiftMeta[k].time,
      frequency: def ? def.frequency : "daily", quotaCount: def ? def.quotaCount : null, preferLead: def ? !!def.preferLead : false,
      requiresRestAfter: k === "N", runsOnWeekends: !dailyDayShiftKeys.has(k) || !!(def && (def.onSaturday || def.onSunday)),
      onFriday: def ? def.onFriday !== false : true, onSaturday: def ? !!def.onSaturday : true, onSunday: def ? !!def.onSunday : true,
    };
  });
  const loadStaffFromDb = (rows) => {
    if (unsaved && !window.confirm(LEAVE_MSG)) return false;
    setStaffList(rows.map((r) => ({
      id: r.id, name: r.name, weeklyHours: Number(r.weekly_hours) || 38.5, employmentType: r.employment_type || "full",
      nightExempt: !!r.night_exempt, weekendExempt: !!r.weekend_exempt, isLeadMTLA: !!r.is_team_lead, noOffice: !!r.no_office, email: r.email || "", personnelNo: r.personnel_no || "", workDays: Array.isArray(r.work_days) && r.work_days.length ? r.work_days : null,
    })));
    setLeaveEntries([]); setSickEntries([]); setWishEntries([]); setSchedule(null); setEditMode(false);
  };
  const staffToDb = (s) => ({
    email: s.email ? String(s.email).trim() : null, personnel_no: s.personnelNo && String(s.personnelNo).trim() ? String(s.personnelNo).trim() : null, weekly_hours: Number(s.weeklyHours) || 0, employment_type: s.employmentType || "full",
    night_exempt: !!s.nightExempt, weekend_exempt: !!s.weekendExempt, is_team_lead: !!s.isLeadMTLA, no_office: !!s.noOffice,
    work_days: s.workDays && s.workDays.length ? workDaysOf(s.workDays) : null,
  });
  // after saving, local ids ("s3") are replaced by the database ids everywhere they are used
  const applyStaffIds = (idMap) => {
    setStaffList((prev) => prev.map((s) => (idMap[s.id] ? { ...s, id: idMap[s.id] } : s)));
    const remap = (prev) => prev.map((e) => (idMap[e.staffId] ? { ...e, staffId: idMap[e.staffId] } : e));
    setLeaveEntries(remap); setSickEntries(remap); setWishEntries(remap); setSchedule(null); setEditMode(false);
  };
  // Reopen a saved month (draft or published) exactly as stored, so it can be edited (e.g. sick leave)
  const applyLoadedPlan = ({ year: y, month: m, rows, holidays: hol, defs, staffRows, baselineRows, fromArchive }) => {
    clearUndo();
    const hh = (t) => String(t).slice(0, 5);
    const hasKeys = (...ks) => ks.every((k) => defs.some((d) => d.key === k));
    const restore = defs.length > 0 && hasKeys("F", "S", "N");
    const keysOrdered = restore ? defs.map((d) => d.key) : dayOrderedKeys;
    const unknown = rows.filter((r) => !keysOrdered.includes(r.shift_key));
    if (unknown.length) {
      return { ok: false, message: `Der gespeicherte Plan enthält Schichtarten (${[...new Set(unknown.map((r) => r.shift_key))].join(", ")}), die zu den aktuellen Einstellungen dieses Dienstplaners nicht passen. Bitte im passenden Dienstplaner öffnen.` };
    }
    // paid hours per shift kind: time span minus the 30 minute break (same rule as the planner)
    const toMin = (t) => { const [a, b] = String(t).split(":"); return (+a || 0) * 60 + (+b || 0); };
    const hoursByKey = {};
    if (restore) defs.forEach((d) => { const s = toMin(d.start_time); let e = toMin(d.end_time); if (e <= s) e += 1440; hoursByKey[d.key] = Math.max(0, (e - s - 30) / 60); });
    const useHours = restore ? hoursByKey : shiftHours;
    if (restore) {
      const specialOf = (k, prev) => { const d = defs.find((x) => x.key === k); return d ? { ...prev, label: d.label, time: `${hh(d.start_time)}-${hh(d.end_time)}` } : prev; };
      setSpecialShifts((prev) => ({ ...prev, F: specialOf("F", prev.F), S: specialOf("S", prev.S), N: specialOf("N", prev.N) }));
      setDayShiftDefs(defs.filter((d) => !["F", "S", "N"].includes(d.key)).map((d) => ({
        key: d.key, label: d.label, time: `${hh(d.start_time)}-${hh(d.end_time)}`, frequency: d.frequency === "quota" ? "quota" : "daily",
        ...(d.frequency === "quota" ? { quotaCount: d.quota_per_month || 9 } : {}), preferLead: !!d.prefer_team_lead,
        onFriday: d.on_friday !== false, onSaturday: !!d.on_saturday, onSunday: !!d.on_sunday,
      })));
    }
    const people = staffRows.map((r) => ({
      id: r.id, name: r.name, weeklyHours: Number(r.weekly_hours) || 38.5, employmentType: r.employment_type || "full",
      nightExempt: !!r.night_exempt, weekendExempt: !!r.weekend_exempt, isLeadMTLA: !!r.is_team_lead, noOffice: !!r.no_office, email: r.email || "", personnelNo: r.personnel_no || "", workDays: Array.isArray(r.work_days) && r.work_days.length ? r.work_days : null,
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
    const counts = {};
    keysOrdered.forEach((k) => { counts[k] = 1; days.forEach((dd) => { if (!dd.isWeekend && !dd.isHoliday) counts[k] = Math.max(counts[k], dd.shifts[k].length); }); });
    setPerShiftCount((prev) => ({ ...prev, ...counts }));
    const leaveMap = {}; people.forEach((p) => { leaveMap[p.id] = new Set(); });
    const stats = computeStatsAndWarnings(days, people, leaveMap, useHours, keysOrdered, tailFor(y, m - 1));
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
      const maxSlots = Math.max(perShiftCount[st] || 1, ...schedule.days.map((d) => (d.shifts[st] || []).length));
      for (let i = 0; i < maxSlots; i++) plan.push({ shiftType: st, slotIndex: i });
    });
    return plan;
  }, [schedule, perShiftCount, dayOrderedKeys]);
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
  const conflicts = useMemo(() => absentConflicts(schedule, leaveEntries, sickEntries, totalDays, parseDayList, { wishEntries, staffList }), [schedule, leaveEntries, sickEntries, wishEntries, staffList, totalDays]);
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
    || (cover.swapGone[`${id}|${day}`] ? `Tausch mit ${staffMap[cover.swapGone[`${id}|${day}`]] || "?"}` : "")
    || shortNote((cover.byReplaced[`${id}|${day}`] || {}).note);
  // Wochenansicht (29.11.2026): wer ist an diesem Tag frei? – nicht schon eingeteilt, kein Urlaub/Krank/Wunsch-frei,
  // nicht am Vortag im Nachtdienst (Ruhezeit). Minijob/Teilzeit zählen mit; Stunden „ist/Ziel“ helfen beim Auswählen.
  // Verfügbar (29.11.2026) nach den Regeln des Plans (lib/availability.js): Urlaub/Krank/Wunsch-frei, 2 Ruhetage nach
  // Nachtdienst, höchstens 6 Tage in Folge, Wochenende befreit; je Karte: kein Frühdienst nach Spätdienst, Nachtblock ≤ 4.
  const avail = useMemo(() => makeAvailability({
    days: schedule ? schedule.days : [], tail: tailFor(year, monthIdx), staffList, offKind,
    restKeys: ["N"], homeKeys: [], lateKeys: ["S"], earlyKey: "F", labelOf: (k) => shiftLabels[k] || k, times: shiftTimes,
  }), [schedule, staffList, offKind, shiftLabels, year, monthIdx, shiftTimes]); // eslint-disable-line react-hooks/exhaustive-deps
  // Arbeitszeitgesetz (20 Dec 2026, lib/arbzg.js): 11 h rest, at most 10 h a day – by the shift times
  const arbzg = useMemo(() => makeArbzg({ days: schedule ? schedule.days : [], tail: tailFor(year, monthIdx), times: shiftTimes || {} }),
    [schedule, shiftTimes, year, monthIdx]); // eslint-disable-line react-hooks/exhaustive-deps
  const arbzgList = arbzg.list;
  const [arbzgAsk, setArbzgAsk] = useState(null); // { r, go } – warning bubble before a manual entry
  const byNeed = (a, b) => (((schedule && schedule.hours[a.id]) || 0) - ((schedule && schedule.targetOf[a.id]) || 0)) - (((schedule && schedule.hours[b.id]) || 0) - ((schedule && schedule.targetOf[b.id]) || 0));
  const weekFree = (di) => staffList.filter((s) => !avail.dayWhy(s.id, di)).sort(byNeed);
  const cellOptions = (di, st, val, emptyLabel) => {
    const free = staffList.filter((s) => !avail.cellWhy(s.id, di, st)).sort(byNeed); const ids = new Set(free.map((s) => s.id));
    const note = (s) => (schedule ? ` · ${Math.round(schedule.hours[s.id] || 0)}/${Math.round(schedule.targetOf[s.id] || 0)} h` : "");
    return <>
      <option value="">{emptyLabel || "— leer —"}</option>
      {free.length > 0 && <optgroup label="✓ Verfügbar">{free.map((s) => <option key={s.id} value={s.id}>{s.name}{note(s)}</option>)}</optgroup>}
      <optgroup label="Alle anderen">{staffList.filter((s) => !ids.has(s.id)).map((s) => { const why = s.id === val ? null : avail.cellWhy(s.id, di, st); return <option key={s.id} value={s.id}>{s.name}{why ? ` (${why})` : ""}</option>; })}</optgroup>
    </>;
  };
  // "Nach Mitarbeiter" + print: violet ⇄ = getauscht, red ↺ = eingesprungen (or a new draft change). { kind, text } | null
  const coverInfo = (id, day, code) => {
    if (!code || code === "U" || code === "K") return null;
    const k = `${id}|${day}`;
    const sw = cover.swapBy[k];
    if (sw) return { kind: "swap", text: `Getauscht mit ${staffMap[sw.with] || "?"}${sw.draft ? " – noch nicht veröffentlicht" : ""}` };
    const c = cover.byStaff[k];
    if (!c) return null;
    if (c.draft) return { kind: "draft", text: `Neu eingeteilt${c.replacedId ? ` für ${staffMap[c.replacedId] || "?"}` : ""} – noch nicht veröffentlicht` };
    const why = c.replacedId ? reasonOff(c.replacedId, day) : shortNote(c.note);
    return { kind: "rep", text: `Eingesprungen${c.replacedId ? ` für ${staffMap[c.replacedId] || "?"}` : ""}${why ? ` (${why})` : ""}` };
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
        (d.shifts[st] || []).forEach((id) => { if (matrix[id]) matrix[id][d.day] = st; });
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
  }, [schedule, staffList, leaveEntries, sickEntries, wishEntries, totalDays, dayOrderedKeys]);

  function addStaff() {
    const id = `s${nextIdRef.current++}`;
    setStaffList((prev) => [...prev, { id, name: `Mitarbeiter ${prev.length + 1}`, weeklyHours: 38.5, employmentType: "full", nightExempt: false, weekendExempt: false, isLeadMTLA: false, email: "" }]);
  }
  async function removeStaff(id) {
    if (orgCtx && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(id))) {
      if (!window.confirm("Diese Person ist in der Datenbank gespeichert. Wirklich entfernen? Sie wird deaktiviert und erscheint nicht mehr in der Liste. Bisherige Schichten bleiben erhalten.")) return;
      const res = await orgCtx.supabase.from("staff").update({ active: false }).eq("id", id);
      if (res.error) { window.alert("Fehler: " + res.error.message); return; }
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
      window.alert(`Nicht in der Datenbank gespeichert (${(err && err.message) || err}). Der Eintrag gilt nur in diesem Browser.`);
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
  function addWishEntry() {
    if (!wishDraft.staffId || !wishDraft.days.trim()) return;
    const entry = { id: `we${nextEntryIdRef.current++}`, staffId: wishDraft.staffId, days: wishDraft.days.trim(), shiftType: wishDraft.shiftType };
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
    const valid = new Set([...Object.keys(shiftMeta), "Frei", "Fortbildung"]);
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
    const credit = {};
    wishEntries.forEach((e) => {
      if ((e.shiftType !== "Frei" && e.shiftType !== "Fortbildung") || !leaveMap[e.staffId]) return;
      parseDayList(e.days, totalDays).forEach((d) => {
        if (e.shiftType === "Fortbildung" && !leaveMap[e.staffId].has(d)) (credit[e.staffId] = credit[e.staffId] || new Set()).add(d);
        leaveMap[e.staffId].add(d);
      });
    });
    Object.defineProperty(leaveMap, "__credit", { value: credit, enumerable: false }); // not a person, just extra info
    return leaveMap;
  }

  function runGenerate() {
    if (schedule) pushUndo("Neu generieren");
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
      const carryOver = {};
      staffList.forEach((s) => { carryOver[s.id] = balances[s.name.trim()] || { hours: 0, satDeficit: 0, sunDeficit: 0, nightDeficit: 0 }; });
      const wishes = [];
      wishEntries.forEach((e) => {
        if (e.shiftType === "Frei" || e.shiftType === "Fortbildung") return; // handled above via leaveMap, not a real shift wish
        parseDayList(e.days, totalDays).forEach((d) => wishes.push({ staffId: e.staffId, day: d, shiftType: e.shiftType }));
      });
      // "Beste von N Varianten": build the plan many times (ties are decided by chance) and keep the one
      // that fits ALL rules best (lib/planScore.js). Every variant is built by the same rules.
      let result = null, stats = null, bestScore = Infinity;
      for (let v = 0; v < VARIANTS; v++) {
        const r = generateSchedule(staffList, year, monthIdx, holidaySet, shiftHours, shiftLabels, dayShiftDefs, perShiftCount, leaveMap, carryOver, wishes, false, { times: shiftTimes });
        // Recompute + validate from the final `days` (same pass used after manual edits)
        const st = computeStatsAndWarnings(r.days, staffList, leaveMap, shiftHours, dayOrderedKeys, tailFor(year, monthIdx));
        const sc = scorePlan({ days: r.days, hours: st.hours, targetOf: st.targetOf, warnings: [...r.warnings, ...st.warnings], notes: r.notes }, staffList, ["N"], ["F", "M", "S"]);
        if (sc < bestScore) { bestScore = sc; result = r; stats = st; }
      }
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

  // "Übernehmen" in the Krankmeldung popup: change exactly these cells, note the sickness (K)
  function applySickCover(option, sickId, from, to, kind) {
    pushUndo(`Krankmeldung: ${option.title}`);
    setSchedule((prev) => {
      if (!prev) return prev;
      const days = prev.days.map((d) => {
        const mine = option.changes.filter((c) => c.day === d.day);
        if (!mine.length) return d;
        const shifts = { ...d.shifts };
        mine.forEach((c) => { const arr = [...(shifts[c.key] || [])]; arr[c.slot] = c.to || ""; shifts[c.key] = arr; });
        return { ...d, shifts };
      });
      return { days, ...computeStatsAndWarnings(days, staffList, buildLeaveMap(), shiftHours, dayOrderedKeys, tailFor(year, monthIdx)) };
    });
    const range = from === to ? String(from) : `${from}-${to}`;
    // only a NEW Krankmeldung adds "Krank"; an absence from the red box (Urlaub, Krank, …) is already entered
    if (!kind && !sickEntries.some((e) => e.staffId === sickId && e.days === range)) {
      const entry = { id: `ke${nextEntryIdRef.current++}`, staffId: sickId, days: range };
      setSickEntries((prev) => [...prev, entry]);
      persistAbsence(entry, "krank", setSickEntries);
    }
    setSickCoverOpen(false); setSickInit(null);
    setSickCoverMsg(`„${option.title}“ übernommen – die Änderungen sind gelb markiert. Erst „Veröffentlichen“ zeigt sie den Mitarbeitenden.`);
    setTimeout(() => setSickCoverMsg(""), 12000);
  }

  function pushUndo(label) {
    if (!schedule) return;
    undoRef.current.push({ schedule, sick: sickEntries, label });
    if (undoRef.current.length > 40) undoRef.current.shift();
    setUndoCount(undoRef.current.length);
  }
  function clearUndo() { undoRef.current = []; setUndoCount(0); }
  function undoLast() {
    const snap = undoRef.current.pop();
    setUndoCount(undoRef.current.length);
    if (!snap) return;
    setSchedule(snap.schedule);
    if (snap.sick) setSickEntries(snap.sick);
    setUndoMsg(`Rückgängig: ${snap.label}`);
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
      ? "Alle Änderungen verwerfen?\n\nDer Plan wird wieder so angezeigt, wie die Mitarbeitenden ihn sehen (veröffentlichte Fassung)."
        + (storedDraft ? `\n\nAuch der gespeicherte Entwurf${st.status === "pending" ? ", der auf Freigabe wartet," : ""} wird gelöscht. Das lässt sich nicht rückgängig machen.` : "\n\nDas kann mit „Rückgängig“ wieder aufgehoben werden.")
      : "Alle nicht gespeicherten Änderungen verwerfen?\n\nDer Plan wird wieder so angezeigt, wie er zuletzt gespeichert wurde.";
    if (!window.confirm(question)) return;
    if (storedDraft) {
      const r = await orgCtx.supabase.rpc("discard_draft", { p_org: orgCtx.orgId, p_year: year, p_month: monthIdx + 1 });
      if (r.error) { window.alert("Der Entwurf konnte nicht verworfen werden: " + r.error.message); return; }
      window.dispatchEvent(new Event("schedule-status-changed"));
    }
    pushUndo("Alle Änderungen verwerfen");
    let days;
    if (baseline) {
      days = schedule.days.map((d) => {
        const shifts = {};
        Object.keys(d.shifts).forEach((k) => { shifts[k] = [...(baseline[`${d.day}|${k}`] || [])]; });
        Object.keys(baseline).forEach((bk) => { const [day, k] = bk.split("|"); if (Number(day) === d.day && !shifts[k]) shifts[k] = [...baseline[bk]]; });
        return { ...d, shifts };
      });
    } else days = cloneDays(savedDays);
    setSchedule({ days, ...computeStatsAndWarnings(days, staffList, buildLeaveMap(), shiftHours, dayOrderedKeys, tailFor(year, monthIdx)) });
    if (baseline) setSavedDays(cloneDays(days)); // the database holds exactly the published version now
    setUndoMsg(baseline ? "Zurück zur veröffentlichten Fassung" : "Zurück zum gespeicherten Stand");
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
    pushUndo(`Tag ${dayIndex + 1}, ${shiftLabels[shiftType] || shiftType}`);
    setSchedule((prev) => {
      if (!prev) return prev;
      const days = prev.days.map((d, i) => {
        if (i !== dayIndex) return d;
        const arr = [...(d.shifts[shiftType] || [])];
        arr[slotIndex] = newId; // keep position stable — columns are now fixed, so never splice/shift
        return { ...d, shifts: { ...d.shifts, [shiftType]: arr } };
      });
      const stats = computeStatsAndWarnings(days, staffList, buildLeaveMap(), shiftHours, dayOrderedKeys, tailFor(year, monthIdx));
      return { days, ...stats };
    });
  }

  const demandSummary = useMemo(() => {
    if (!schedule) return null;
    let totalDemandHours = 0;
    schedule.days.forEach((d) => {
      const reduced = d.isWeekend || d.isHoliday;
      totalDemandHours += shiftHours.F * (reduced ? 1 : perShiftCount.F) + shiftHours.S * (reduced ? 1 : perShiftCount.S) + shiftHours.N * (reduced ? 1 : perShiftCount.N);
      dayShiftDefs.forEach((def) => {
        if (def.frequency !== "quota" && extraShiftRuns(def, d)) totalDemandHours += (shiftHours[def.key] || 0) * (d.isWeekend ? 1 : perShiftCount[def.key] || 1);
      });
    });
    dayShiftDefs.forEach((def) => {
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
  }, [schedule, staffList, perShiftCount, shiftHours, dayShiftDefs]);

  function buildScheduleText() {
    if (!schedule) return "";
    const lines = [];
    if (viewMode === "byStaff") {
      lines.push(`Wunschplan ${MONTH_DE[monthIdx]} ${year} — nach Mitarbeiter`);
      const header = ["Mitarbeiter", ...schedule.days.map((d) => `${d.day} ${WEEKDAY_DE[d.weekday].slice(0, 2)}`)];
      lines.push(header.join("\t"));
      staffList.forEach((s) => {
        const row = [s.name, ...schedule.days.map((d) => staffDayMatrix[s.id]?.[d.day] || "")];
        lines.push(row.join("\t"));
      });
    } else {
      lines.push(`Wunschplan ${MONTH_DE[monthIdx]} ${year}`);
      const header = ["Tag", "Wochentag"];
      columnPlan.forEach((col) => header.push(`${shiftMeta[col.shiftType].label} ${shiftMeta[col.shiftType].time}`));
      header.push("Urlaub/Überstundenfrei");
      lines.push(header.join("\t"));
      schedule.days.forEach((d) => {
        const row = [d.day, WEEKDAY_DE[d.weekday]];
        columnPlan.forEach((col) => {
          const isSkippedOnHoliday = dailyDayShiftKeys.has(col.shiftType) && !extraShiftRuns(dayShiftDefs.find((x) => x.key === col.shiftType), d);
          const id = (d.shifts[col.shiftType] || [])[col.slotIndex];
          row.push(isSkippedOnHoliday ? "" : (staffMap[id] || ""));
        });
        row.push((absentByDay[d.day] || []).join("/"));
        lines.push(row.join("\t"));
      });
    }
    lines.push("");
    lines.push("Gesamtstunden pro Mitarbeiter:");
    staffList.forEach((s) => lines.push(`${s.name}\t${(schedule.hours[s.id] || 0).toFixed(1)} Std. (Ziel ${(schedule.targetOf[s.id] || 0).toFixed(1)})\tSamstag:${schedule.satCount[s.id] || 0}\tSonntag:${schedule.sunCount[s.id] || 0}`));
    return lines.join("\n");
  }

  // same data for the Excel file and the print view
  function exportInput() {
    const codeOf = (k) => (typeof shiftCodes !== "undefined" && shiftCodes[k]) || k;
    const shifts = dayOrderedKeys.map((k) => ({ key: k, code: codeOf(k), label: shiftMeta[k].label, time: shiftMeta[k].time, hours: shiftMeta[k].hours, hex: shiftMeta[k].hex }));
    const columns = columnPlan.map((c) => ({ key: c.shiftType, label: shiftMeta[c.shiftType].label, time: shiftMeta[c.shiftType].time, slotIndex: c.slotIndex }));
    const now = new Date();
    return {
      monthName: MONTH_DE[monthIdx],
      title: `Dienstplan — ${MONTH_DE[monthIdx]} ${year}`,
      subtitle: `Erstellt am ${String(now.getDate()).padStart(2, "0")}.${String(now.getMonth() + 1).padStart(2, "0")}.${now.getFullYear()} · ${staffList.length} Mitarbeitende`,
      weekdayNames: WEEKDAY_DE,
      weekdayShort: WEEKDAY_DE.map((x) => x.slice(0, 2)),
      staff: staffList.map((s) => ({ id: s.id, name: s.name })),
      days: schedule.days.map((d) => ({ ...d, skipKeys: dayShiftDefs.filter((x) => x.frequency !== "quota" && !extraShiftRuns(x, d)).map((x) => x.key) })),
      columns,
      shifts,
      skipKeys: dailyDayShiftKeys,
      softSecondSlot: ["F"], // Frühdienst with 1 person is allowed in the lab (print: no red "unbesetzt")
      quotaKeys: new Set(dayShiftDefs.filter((d) => d.frequency === "quota").map((d) => d.key)),
      wanted: perShiftCount, // places per shift that are wanted; more people (filled up) is extra, not "unbesetzt"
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
    if (orgCtx && changeCount > 0 && !window.confirm(`Dieser Plan hat ${changeCount} Änderung${changeCount === 1 ? "" : "en"}, die noch nicht veröffentlicht ${changeCount === 1 ? "ist" : "sind"}.\n\nTrotzdem drucken? Auf dem Ausdruck steht dann „Entwurf“.`)) return;
    setPrintState("busy");
    try {
      const status = !orgCtx ? "" : changeCount === 0 ? "published" : "draft";
      const input = exportInput();
      // Krank on the board = health data visible to everybody: only when the Leitung says so for this print
      const hasSick = Object.values(input.matrix || {}).some((m) => Object.values(m || {}).includes("K"));
      input.showSick = hasSick && window.confirm("Krankheitstage im Ausdruck als „K – Krank“ zeigen?\n\nDer Aushang ist für alle sichtbar (Gesundheitsdaten, DSGVO).\n\nOK = „K – Krank“ zeigen · Abbrechen = nur „A – abwesend“");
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
    lines.push(`Hallo ${staff.name},`);
    lines.push("");
    lines.push(`Dienstplan ${MONTH_DE[monthIdx]} ${year}:`);
    lines.push("");
    lines.push("Tag  Wochentag   Schicht");
    lines.push("---  ----------  -----------");
    schedule.days.forEach((d) => {
      dayOrderedKeys.forEach((st) => {
        if ((d.shifts[st] || []).includes(staff.id)) {
          lines.push(`${String(d.day).padEnd(5)}${WEEKDAY_DE[d.weekday].padEnd(12)}${shiftMeta[st].label}`);
        }
      });
    });
    lines.push("");
    const h = schedule.hours[staff.id] || 0;
    const t = schedule.targetOf[staff.id] || 0;
    lines.push(`Stunden: ${h.toFixed(1)} / ${t.toFixed(1)} (Ziel)`);
    lines.push(`Samstage: ${schedule.satCount[staff.id] || 0}   Sonntage: ${schedule.sunCount[staff.id] || 0}`);
    lines.push("");
    lines.push("Gruß");
    return lines.join("\n");
  }

  function buildMailtoUrl(staff) {
    if (!schedule || !staff.email) return "";
    const subject = `Dienstplan ${MONTH_DE[monthIdx]} ${year}`;
    const body = buildStaffEmailBody(staff);
    return `mailto:${encodeURIComponent(staff.email)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  }

  // The full multi-person table is too long to fit reliably in a mailto: body (many mail
  // apps silently refuse very long mailto: links). So instead: copy the whole table to the
  // clipboard (via the onClick, which still runs on a real click), and let the anchor's own
  // href open a blank e-mail with just the subject filled in — the admin pastes the table in
  // themselves, which works regardless of size and avoids programmatic-navigation blocking.
  function fullTableMailtoUrl() {
    const subject = `Dienstplan ${MONTH_DE[monthIdx]} ${year}${viewMode === "byStaff" ? " — nach Mitarbeiter" : ""}`;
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
            <h1>Dienstplan Labor</h1>
            <p>Vier feste Schichten unter Berücksichtigung der Wochenstunden, der Nachtdienstrotation und der Wochenendquote – nach dem Erstellen manuell bearbeitbar.</p>
          </div>
          {!orgCtx && <span className="text-sm text-slate-500">Ohne Anmeldung: Plan nur in diesem Browser</span>}
        </header>

        {/* Archive */}
        {archiveList.length > 0 && (
          <section className="bg-white border border-slate-200 rounded-2xl shadow-sm p-4">
            <h2 className="text-sm font-semibold text-slate-700 mb-2">Archiv gespeicherter Monate</h2>
            <div className="flex flex-wrap gap-1.5">
              {archiveList.map((a) => {
                const [ay, am] = a.monthValue.split("-").map((n) => parseInt(n, 10));
                const label = `${MONTH_DE[am - 1]} ${ay}`;
                const isOpen = viewingArchive?.monthValue === a.monthValue;
                return (
                  <span key={a.monthValue} className={`inline-flex items-center gap-1.5 border text-xs rounded-full pl-1 pr-2.5 py-1 ${isOpen ? "bg-sky-100 border-sky-300 text-sky-800" : "bg-slate-50 border-slate-200 text-slate-600"}`}>
                    <button onClick={() => (isOpen ? setViewingArchive(null) : loadArchivedMonth(a.monthValue))} className="hover:underline">
                      {label} ({a.staffCount} MA)
                    </button>
                    <button onClick={() => deleteArchivedMonth(a.monthValue)} className="hover:text-rose-600 rounded-full p-0.5" aria-label="Löschen">
                      <Trash2 size={12} />
                    </button>
                  </span>
                );
              })}
            </div>

            {viewingArchive && (
              <div className="mt-4 border-t border-slate-100 pt-4">
                <h3 className="text-xs font-semibold text-slate-600 mb-2">
                  {(() => { const [ay, am] = viewingArchive.monthValue.split("-").map((n) => parseInt(n, 10)); return `${MONTH_DE[am - 1]} ${ay}`; })()} — nur zur Ansicht (nicht bearbeitbar)
                </h3>
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="bg-slate-50 text-slate-500 border-b border-slate-100">
                        <th className="px-2 py-1.5 text-left font-medium whitespace-nowrap">Tag</th>
                        <th className="px-2 py-1.5 text-left font-medium whitespace-nowrap">Wochentag</th>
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
                            <td className="px-2 py-1 whitespace-nowrap text-slate-500">{WEEKDAY_DE[d.weekday]}</td>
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
                <Calendar size={16} /> Planungsmonat
              </label>
              <input
                type="month"
                value={monthValue}
                onChange={(e) => { if (unsaved && !window.confirm(LEAVE_MSG)) return; setMonthValue(e.target.value); setSchedule(null); setSavedDays(null); setEditMode(false); }}
                className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500"
              />
              <p className="text-xs text-slate-400 mt-1">{MONTH_DE[monthIdx]} {year} — {totalDays} Tage</p>
              {tailInfo && <p className="text-xs text-teal-700 mt-1" title="Nachtdienst-Blöcke laufen weiter (höchstens 4 Nächte) oder es folgen 2 freie Tage; endet der Vormonat an einem Samstag, bekommt der Sonntag dieselbe Schicht; kein Frühdienst nach Spätdienst; höchstens 6 Tage in Folge.">↪ Monatsübergang: Ende {tailInfo.label} wird berücksichtigt</p>}
            </div>

            <div>
              <label className="text-sm font-medium text-slate-700 mb-1.5 block">Benötigte Personen je Schicht (gleichzeitig)</label>
              <div className="grid grid-cols-4 gap-2">
                {["F", ...dayShiftDefs.filter((d) => d.frequency !== "quota").map((d) => d.key), "S", "N"].map((st) => (
                  <div key={st} className="text-center">
                    <div className={`text-[11px] mb-1 ${shiftMeta[st].text}`}>{shiftMeta[st].label}</div>
                    <input
                      type="number"
                      min={1}
                      max={5}
                      value={perShiftCount[st] || 1}
                      onChange={(e) => setPerShiftCount((p) => ({ ...p, [st]: Math.max(1, parseInt(e.target.value) || 1) }))}
                      className="w-full border border-slate-300 rounded-lg px-2 py-1.5 text-sm text-center focus:outline-none focus:ring-2 focus:ring-teal-500"
                    />
                  </div>
                ))}
              </div>
              {dayShiftDefs.some((d) => d.frequency === "quota") && (
                <p className="text-[11px] text-slate-400 mt-1.5">
                  {dayShiftDefs.filter((d) => d.frequency === "quota").map((d) => `${d.label} (${d.quotaCount || 9}x/Monat)`).join(", ")} laufen separat, meist die Leitende MTLA, sonst wer am wenigsten Schichten hat.
                </p>
              )}
            </div>
          </div>

          {/* Shift definitions: F/S/N keep their special rules but are fully renameable/retimeable;
              the "middle" shifts are freely add/remove/editable. */}
          <Fold title="Schichtzeiten" hint={`${dayOrderedKeys.length} Schichten`}><div>
            <div className="space-y-2">
              {["F", "S", "N"].map((key) => (
                <div key={key} className="grid grid-cols-[auto,1fr,1fr,auto] gap-1.5 items-center bg-slate-50/60 rounded-lg p-2">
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
                  <span className="text-[11px] text-slate-400 font-mono whitespace-nowrap">{shiftMeta[key].hours.toFixed(1)} Std.</span>
                </div>
              ))}
              {dayShiftDefs.map((def, idx) => (
                <div key={def.key} className="grid grid-cols-1 sm:grid-cols-[1fr,1fr,auto,auto,auto] gap-1.5 items-center bg-slate-50/60 rounded-lg p-2">
                  <input
                    value={def.label}
                    onChange={(e) => setDayShiftDefs((prev) => prev.map((d, i) => (i === idx ? { ...d, label: e.target.value } : d)))}
                    className="border border-slate-300 rounded-lg px-2.5 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500"
                    placeholder="Name"
                  />
                  <input
                    value={def.time}
                    onChange={(e) => setDayShiftDefs((prev) => prev.map((d, i) => (i === idx ? { ...d, time: e.target.value } : d)))}
                    placeholder="08:00-16:00"
                    className="border border-slate-300 rounded-lg px-2.5 py-1.5 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-teal-500"
                  />
                  <select
                    value={def.frequency}
                    onChange={(e) => setDayShiftDefs((prev) => prev.map((d, i) => (i === idx ? { ...d, frequency: e.target.value } : d)))}
                    className="border border-slate-300 rounded-lg px-2 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-teal-500"
                  >
                    <option value="daily">Täglich</option>
                    <option value="quota">Kontingent/Monat</option>
                  </select>
                  {def.frequency === "quota" ? (
                    <div className="flex items-center gap-1.5">
                      <input
                        type="number"
                        min={1}
                        value={def.quotaCount || 9}
                        onChange={(e) => setDayShiftDefs((prev) => prev.map((d, i) => (i === idx ? { ...d, quotaCount: Math.max(1, parseInt(e.target.value) || 1) } : d)))}
                        className="w-16 border border-slate-300 rounded-lg px-2 py-1.5 text-xs text-center focus:outline-none focus:ring-2 focus:ring-teal-500"
                        title="Wie oft pro Monat"
                      />
                      <label className="flex items-center gap-1 text-[10px] text-fuchsia-700 whitespace-nowrap" title="Bevorzugt die als „Leitende MTLA“ markierte Person">
                        <input type="checkbox" checked={!!def.preferLead} onChange={(e) => setDayShiftDefs((prev) => prev.map((d, i) => (i === idx ? { ...d, preferLead: e.target.checked } : d)))} />
                        Leitung
                      </label>
                    </div>
                  ) : (
                    <span className="text-[11px] text-slate-400 font-mono">{computeShiftHours(def.time).toFixed(1)} Std.</span>
                  )}
                  <button onClick={() => setDayShiftDefs((prev) => prev.filter((_, i) => i !== idx))} className="justify-self-end text-slate-400 hover:text-rose-600 p-1.5 rounded-lg hover:bg-rose-50" aria-label="Entfernen">
                    <Trash2 size={15} />
                  </button>
                  <div className="sm:col-span-5 flex flex-wrap items-center gap-3 text-xs text-slate-600 pl-0.5">
                    <span className="text-slate-500">Mo–Do immer, außerdem:</span>
                    {[["onFriday", "Freitag", true], ["onSaturday", "Samstag", false], ["onSunday", "Sonntag", false]].map(([field, word, dflt]) => (
                      <label key={field} className="flex items-center gap-1.5">
                        <input type="checkbox" checked={def[field] === undefined ? dflt : !!def[field]}
                          onChange={(e) => setDayShiftDefs((prev) => prev.map((d, i) => (i === idx ? { ...d, [field]: e.target.checked } : d)))} />
                        {word}
                      </label>
                    ))}
                    <span className="text-slate-400">(nie an Feiertagen)</span>
                  </div>
                </div>
              ))}
            </div>
            <button
              onClick={() => setDayShiftDefs((prev) => [...prev, { key: `custom${Date.now()}`, label: "Neue Schicht", time: "08:00-16:00", frequency: "daily", onFriday: true, onSaturday: false, onSunday: false }])}
              className="dg-add mt-2 inline-flex items-center gap-1 text-sm text-teal-700 hover:text-teal-800 font-medium"
            >
              <Plus size={15} /> Schicht hinzufügen
            </button>
            {arbzgOn && <ArbzgShiftHint items={[...["F", "S", "N"].map((k) => ({ label: specialShifts[k].label, time: specialShifts[k].time })), ...dayShiftDefs.map((d) => ({ label: d.label, time: d.time }))]} />}
          </div></Fold>

          {/* Staff list */}
          <Fold title="Mitarbeiter" hint={`${staffList.length} Person${staffList.length === 1 ? "" : "en"}`}><div>
            <div className="hidden sm:grid grid-cols-[1.1fr,1.3fr,0.8fr,1.6fr,auto] gap-2 text-[11px] text-slate-400 px-1 mb-1">
              <span>Name</span>
              <span>E-Mail (für Dienstplan-Versand)</span>
              <span>Wochenstunden</span>
              <span>Beschäftigungsart / Ausnahmen</span>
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
                    placeholder="name@firma.de"
                    className="border border-slate-300 rounded-lg px-2.5 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500"
                  />
                  <input
                    value={s.personnelNo || ""}
                    onChange={(e) => updateStaffField(s.id, "personnelNo", e.target.value.slice(0, 30))}
                    placeholder="Personal-Nr."
                    aria-label={`Personalnummer ${s.name}`}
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
                    <span className="text-[11px] text-slate-400">Std.</span>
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
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                    <label className="flex items-center gap-1 text-slate-500">
                      <input type="checkbox" checked={!!s.nightExempt} onChange={(e) => updateStaffField(s.id, "nightExempt", e.target.checked)} />
                      Befreit von Nachtdienst
                    </label>
                    <label className="flex items-center gap-1 text-slate-500">
                      <input type="checkbox" checked={!!s.weekendExempt} onChange={(e) => updateStaffField(s.id, "weekendExempt", e.target.checked)} />
                      Befreit von Wochenendquote
                    </label>
                    <label className="flex items-center gap-1 text-slate-500">
                      <input type="checkbox" checked={!!s.noOffice} onChange={(e) => updateStaffField(s.id, "noOffice", e.target.checked)} />
                      Befreit von Büro
                    </label>
                    <label className="flex items-center gap-1 text-fuchsia-700">
                      <input type="checkbox" checked={!!s.isLeadMTLA} onChange={(e) => updateStaffField(s.id, "isLeadMTLA", e.target.checked)} />
                      Leitende MTLA (übernimmt meist Büro)
                    </label>
                    {sollCtx.contract && <WorkDaysPicker value={s.workDays} weeklyHours={s.weeklyHours} name={s.name} onChange={(v) => updateStaffField(s.id, "workDays", v)} />}
                  </div>
                  <button onClick={() => removeStaff(s.id)} className="justify-self-end sm:justify-self-auto text-slate-400 hover:text-rose-600 p-1.5 rounded-lg hover:bg-rose-50" aria-label="Entfernen">
                    <Trash2 size={15} />
                  </button>
                </div>
              ))}
            </div>
            <button onClick={addStaff} className="dg-add mt-2 inline-flex items-center gap-1 text-sm text-teal-700 hover:text-teal-800 font-medium">
              <Plus size={15} /> Mitarbeiter hinzufügen
            </button>
            <button
              onClick={() => setStaffList((prev) => {
                // fill only the EMPTY ones: next free number after the highest one (start 1001); existing numbers stay
                const nums = prev.map((x) => parseInt(String(x.personnelNo || "").replace(/\D/g, ""), 10)).filter((n) => !isNaN(n));
                let next = Math.max(1000, ...nums) + 1;
                return prev.map((x) => (String(x.personnelNo || "").trim() ? x : { ...x, personnelNo: String(next++) }));
              })}
              className="mt-2 ml-4 inline-flex items-center gap-1 text-sm text-slate-600 hover:text-slate-800"
              title="Nur Personen ohne Personalnummer bekommen eine; vorhandene bleiben. Danach „Personen speichern“."
            >
              # Fehlende Personalnummern vergeben
            </button>
          </div></Fold>

          {/* Leave (Urlaub) */}
          <Fold title="Urlaub" hint={leaveEntries.length ? `${leaveEntries.length} Eintr${leaveEntries.length === 1 ? "ag" : "äge"}` : "keiner"}><div>
            <div className="flex flex-wrap gap-1.5 mb-2">
              {leaveEntries.length === 0 && <span className="text-xs text-slate-400">Bisher ist kein Urlaub eingetragen</span>}
              {leaveEntries.map((e) => (
                <span key={e.id} className="inline-flex items-center gap-1.5 bg-sky-50 border border-sky-200 text-sky-800 text-xs rounded-full pl-1 pr-2.5 py-1">
                  {staffMap[e.staffId] || "?"} — Tag <span className="font-mono">{e.days}</span>
                  <button onClick={() => removeLeaveEntry(e.id)} className="text-sky-400 hover:text-rose-600 rounded-full p-0.5" aria-label="Entfernen">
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
                <option value="">Mitarbeiter auswählen...</option>
                {staffList.map((s) => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </select>
              <input
                value={leaveDraft.days}
                onChange={(e) => setLeaveDraft((d) => ({ ...d, days: e.target.value }))}
                placeholder="Tage, z. B. 5,6,7 oder 5-9"
                className="border border-slate-300 rounded-lg px-2.5 py-1.5 text-sm font-mono w-44 focus:outline-none focus:ring-2 focus:ring-teal-500"
              />
              <button onClick={addLeaveEntry} className="dg-add inline-flex items-center gap-1 text-sm text-teal-700 hover:text-teal-800 font-medium px-2 py-1.5">
                <Plus size={15} /> Hinzufügen
              </button>
            </div>
          </div></Fold>

          {/* Sick (Krank) */}
          <Fold title="Krank" hint={sickEntries.length ? `${sickEntries.length} Eintr${sickEntries.length === 1 ? "ag" : "äge"}` : "niemand"}><div>
            <div className="flex flex-wrap gap-1.5 mb-2">
              {sickEntries.length === 0 && <span className="text-xs text-slate-400">Bisher ist niemand krankgemeldet</span>}
              {sickEntries.map((e) => (
                <span key={e.id} className="inline-flex items-center gap-1.5 bg-orange-50 border border-orange-200 text-orange-800 text-xs rounded-full pl-1 pr-2.5 py-1">
                  {staffMap[e.staffId] || "?"} — Tag <span className="font-mono">{e.days}</span>
                  <button onClick={() => removeSickEntry(e.id)} className="text-orange-400 hover:text-rose-600 rounded-full p-0.5" aria-label="Entfernen">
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
                <option value="">Mitarbeiter auswählen...</option>
                {staffList.map((s) => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </select>
              <input
                value={sickDraft.days}
                onChange={(e) => setSickDraft((d) => ({ ...d, days: e.target.value }))}
                placeholder="Tage, z. B. 5,6,7 oder 5-9"
                className="border border-slate-300 rounded-lg px-2.5 py-1.5 text-sm font-mono w-44 focus:outline-none focus:ring-2 focus:ring-teal-500"
              />
              <button onClick={addSickEntry} className="dg-add inline-flex items-center gap-1 text-sm text-teal-700 hover:text-teal-800 font-medium px-2 py-1.5">
                <Plus size={15} /> Hinzufügen
              </button>
            </div>
          </div></Fold>

          {/* Wishes (Wünsche): fixed shift requests, honored before the rest is auto-scheduled */}
          <Fold title="Wünsche" hint={wishEntries.length ? `${wishEntries.length} Eintr${wishEntries.length === 1 ? "ag" : "äge"}` : "keine"}><div>
            <div className="flex flex-wrap gap-1.5 mb-2">
              {wishEntries.length === 0 && <span className="text-xs text-slate-400">Noch keine Schichtwünsche eingetragen</span>}
              {wishEntries.map((e) => {
                const isFrei = e.shiftType === "Frei", isFb = e.shiftType === "Fortbildung";
                const chipClass = isFrei ? "bg-slate-100 text-slate-700 border-slate-300" : isFb ? "bg-violet-50 text-violet-800 border-violet-200" : shiftMeta[e.shiftType].chip;
                const label = isFrei ? "Frei" : isFb ? "Fortbildung" : shiftMeta[e.shiftType].label;
                return (
                  <span key={e.id} className={`inline-flex items-center gap-1.5 border text-xs rounded-full pl-1 pr-2.5 py-1 ${chipClass}`}>
                    {staffMap[e.staffId] || "?"} — {label}, Tag <span className="font-mono">{e.days}</span>
                    <button onClick={() => removeWishEntry(e.id)} className="hover:text-rose-600 rounded-full p-0.5" aria-label="Entfernen">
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
                <option value="">Mitarbeiter auswählen...</option>
                {staffList.map((s) => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </select>
              <select
                value={wishDraft.shiftType}
                onChange={(e) => setWishDraft((d) => ({ ...d, shiftType: e.target.value }))}
                className="border border-slate-300 rounded-lg px-2.5 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500"
              >
                {dayOrderedKeys.map((st) => (
                  <option key={st} value={st}>{shiftMeta[st].label}</option>
                ))}
                <option value="Frei">Frei (kein Dienst, keine Schicht)</option>
                <option value="Fortbildung">Fortbildung (zählt wie ein Frühdienst)</option>
              </select>
              <input
                value={wishDraft.days}
                onChange={(e) => setWishDraft((d) => ({ ...d, days: e.target.value }))}
                placeholder="Tage, z. B. 5,6,7 oder 5-9"
                className="border border-slate-300 rounded-lg px-2.5 py-1.5 text-sm font-mono w-44 focus:outline-none focus:ring-2 focus:ring-teal-500"
              />
              <button onClick={addWishEntry} className="dg-add inline-flex items-center gap-1 text-sm text-teal-700 hover:text-teal-800 font-medium px-2 py-1.5">
                <Plus size={15} /> Hinzufügen
              </button>
            </div>
            <p className="text-[11px] text-slate-400 mt-1.5">Diese Schichten werden zuerst fest eingetragen; alle übrigen Schichten plant der Algorithmus automatisch drumherum.</p>
          </div></Fold>

          {/* Holidays */}
          <Fold title="Feiertage" hint={holidays.length ? `${holidays.length} in diesem Monat` : "keine in diesem Monat"}><div>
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
                    title={WEEKDAY_DE[wd]}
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
            <Fold title="Saldo aus Vormonaten" hint={`${Object.values(balances).filter((v) => Math.abs(v.hours || 0) > 0.05 || (v.satDeficit || 0) > 0 || (v.sunDeficit || 0) > 0 || (v.nightDeficit || 0) > 0).length} Personen · wird berücksichtigt`}><div className="text-xs">
              <div className="flex flex-wrap gap-1.5">
                {Object.entries(balances)
                  .filter(([, v]) => Math.abs(v.hours || 0) > 0.05 || (v.satDeficit || 0) > 0 || (v.sunDeficit || 0) > 0 || (v.nightDeficit || 0) > 0)
                  .map(([name, v]) => {
                    const parts = [];
                    if (Math.abs(v.hours || 0) > 0.05) parts.push(v.hours < 0 ? `+${(-v.hours).toFixed(1)} Überstunden (Ziel kleiner)` : `−${v.hours.toFixed(1)} Minusstunden (Ziel größer)`); // same words as allgemein
                    if ((v.satDeficit || 0) > 0) parts.push(`${v.satDeficit.toFixed(1)} Sa offen`);
                    if ((v.sunDeficit || 0) > 0) parts.push(`${v.sunDeficit.toFixed(1)} So offen`);
                    if ((v.nightDeficit || 0) > 0) parts.push(`${v.nightDeficit.toFixed(1)} Nächte offen`);
                    return (
                      <span key={name} className={`rounded-full px-2.5 py-1 border ${(v.hours || 0) > 0.05 ? "bg-white border-amber-300 text-amber-800" : (v.hours || 0) < -0.05 ? "bg-white border-sky-300 text-sky-800" : "bg-white border-slate-200 text-slate-700"}`}>
                        {name}: {parts.join(", ")}
                      </span>
                    );
                  })}
              </div>
              {!orgCtx && <button onClick={resetBalances} className="mt-2 text-violet-500 hover:text-rose-600 underline">Alle Salden löschen</button>}
            </div></Fold>
          )}

          <div className="flex flex-wrap items-center gap-3">
            <button
              onClick={() => { if (genBusy) return;
                // 8 Nov 2026 (user): a plan already there -> always warn; a published one -> say it is published
                if (baseline && !window.confirm("⚠ Ihr Plan ist schon veröffentlicht.\n\nBei „Neu generieren“ wird der GESAMTE Plan neu erstellt – fast alle Schichten ändern sich, auch für die Mitarbeitenden (nach dem nächsten Veröffentlichen).\n\nNur Urlaub/Krank nachtragen? Dann besser „Urlaub/Krank einarbeiten“ – es ändern sich nur die betroffenen Tage.\n\nOK = trotzdem alles neu · Abbrechen = zurück")) return;
                if (!baseline && schedule && !window.confirm("⚠ Der gesamte Plan wird neu erstellt – alle Schichten können sich ändern, auch Ihre Änderungen von Hand.\n\nOK = neu erstellen · Abbrechen = zurück")) return;
                setGenBusy(true); setGenInfo(null); setTimeout(() => { try { runGenerate(); } finally { setGenBusy(false); } }, 40); }}
              disabled={staffList.length === 0 || genBusy}
              aria-busy={genBusy}
              title={schedule ? "Erstellt den GESAMTEN Plan neu – fast alle Schichten ändern sich" : "Erstellt den Plan für diesen Monat"}
              className={`inline-flex items-center gap-2 ${schedule ? "bg-amber-500 hover:bg-amber-600" : "bg-teal-600 hover:bg-teal-700"} disabled:bg-slate-300 text-white font-medium text-sm px-4 py-2.5 rounded-xl transition-colors active:translate-y-px`}
            >
              <RefreshCw size={16} className={genBusy ? "animate-spin" : ""} /> {genBusy ? "Moment …" : schedule ? "Neu generieren" : "Generieren"} {/* user 8 Nov 2026: "Generieren" for the first plan; "Neu generieren" (amber, with warning) when a plan is there */}
            </button>
            {schedule && baseline && <span className="text-xs font-semibold text-amber-800">⚠ Plan veröffentlicht – „Neu generieren“ ändert den ganzen Plan</span>}
            {/* 8 Nov 2026: Urlaub/Krank entered after the plan -> only the affected days, not the whole month */}
            {schedule && absentGroups.length > 0 && (
              <button onClick={() => openSick(absentGroups[0])} className="inline-flex items-center gap-2 bg-rose-600 hover:bg-rose-700 text-white font-medium text-sm px-4 py-2.5 rounded-xl active:translate-y-px" title="Ersatz nur für die Tage mit Urlaub / Krank – der übrige Plan bleibt">
                <AlertTriangle size={16} /> Urlaub/Krank einarbeiten ({absentGroups.length})
              </button>
            )}
            {provisionalPrev != null && (
              <span role="note" className="text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5" title="Wird automatisch ersetzt, sobald der Vormonat abgeschlossen ist">
                ⓘ {new Date(Math.floor(provisionalPrev / 12), provisionalPrev % 12, 1).toLocaleDateString("de-DE", { month: "long", year: "numeric" })} noch nicht abgeschlossen – vorläufiger Übertrag aus dem veröffentlichten Plan
              </span>
            )}
            {genInfo && !genBusy && (
              <span role="status" className="text-xs text-teal-800 bg-teal-50 border border-teal-200 rounded-lg px-2.5 py-1.5">
                {genInfo.first ? "Plan erstellt" : "Neu erstellt"} um {String(genInfo.at.getHours()).padStart(2, "0")}:{String(genInfo.at.getMinutes()).padStart(2, "0")}:{String(genInfo.at.getSeconds()).padStart(2, "0")} Uhr{genInfo.variants ? ` · beste von ${genInfo.variants} Varianten` : ""}
                {!genInfo.first && (genInfo.changed > 0 ? ` – ${genInfo.changed} Einträge anders als vorher` : " – gleiches Ergebnis (mit diesen Personen und Regeln gibt es keine andere Verteilung)")}
              </span>
            )}
          </div>

          {generateError && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800">
              <strong>Fehler beim Erstellen des Plans:</strong>
              <div className="mt-1 font-mono whitespace-pre-wrap">{generateError}</div>
              <div className="mt-1 text-rose-600">Bitte diese Meldung weitergeben, damit sie behoben werden kann.</div>
            </div>
          )}
        </section>

        {schedule && demandSummary && (
          <>
            {/* Info banner */}
            <div className="bg-teal-50 border border-teal-200 rounded-2xl p-4 flex gap-3 text-sm text-teal-900">
              <Info size={18} className="shrink-0 mt-0.5" />
              <div className="space-y-1">
                <p>
                  Bei <span className="font-mono">{staffList.length}</span> Mitarbeitern und der aktuellen Schichtbesetzung liegt die tatsächliche Durchschnittsstundenzahl pro Person bei
                  <span className="font-mono font-semibold"> {demandSummary.avgActual.toFixed(1)} </span>
                  Std.; das durchschnittliche Stundenziel pro Person (unter Berücksichtigung von Vollzeit/Teilzeit/Minijob) liegt bei <span className="font-mono font-semibold">{demandSummary.avgTarget.toFixed(1)}</span> Std.
                </p>
                {demandSummary.avgTarget > 0 && Math.abs(demandSummary.avgActual - demandSummary.avgTarget) / demandSummary.avgTarget > 0.1 && (
                  <p className="text-teal-700">
                    Um das Stundenziel mit der aktuellen Schichtbesetzung genau zu erreichen, wären etwa
                    <span className="font-mono font-semibold"> {demandSummary.suggestedStaff} </span>
                    Mitarbeiter empfohlen. Alternativ können Sie die Anzahl der Personen je Schicht erhöhen oder diese Abweichung als Überlappung/Teilzeitarbeit akzeptieren.
                  </p>
                )}
              </div>
            </div>

            {conflicts.length > 0 && (
              <div role="alert" className="rounded-2xl border-2 border-rose-300 bg-rose-50 p-4">
                <div className="flex items-center gap-2 text-sm font-semibold text-rose-800"><AlertTriangle size={16} /> {conflicts.length} {conflicts.length === 1 ? "Konflikt" : "Konflikte"} im Plan: eingeteilt trotz Urlaub, Krankheit, Wunsch oder Befreiung</div>
                <ul className="mt-2 max-h-40 space-y-1 overflow-y-auto text-xs text-rose-800">
                  {conflicts.map((c, i) => (
                    <li key={i}>• {WEEKDAY_DE[c.weekday]} {String(c.day).padStart(2, "0")}.{String(monthIdx + 1).padStart(2, "0")}. · <b>{staffMap[c.staffId] || "?"}</b> · {(shiftMeta[c.st] && shiftMeta[c.st].label) || c.st} – {c.kind}</li>
                  ))}
                </ul>
                <div className="mt-2 text-xs text-rose-700">Im Plan unten rot markiert: dort eine andere Person wählen (oder „— leer —“) – oder hier Ersatz vorschlagen lassen:</div>
                {absentGroups.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {absentGroups.map((g) => (
                      <button key={`${g.staffId}-${g.from}`} onClick={() => openSick(g)} className="inline-flex items-center gap-1 rounded-lg border border-rose-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-rose-800 hover:bg-rose-100 active:translate-y-px">
                        <AlertTriangle size={13} /> Ersatz für {staffMap[g.staffId] || "?"} · {g.from === g.to ? `${g.from}.` : `${g.from}.–${g.to}.`} ({g.kind})
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            <ArbzgList list={arbzgList} nameOf={(id) => staffMap[id] || "?"} labelOf={(k) => (shiftMeta[k] && shiftMeta[k].label) || k} dayTxt={(day) => { const d = schedule.days[day - 1]; return d ? `${WEEKDAY_DE[d.weekday]} ${String(day).padStart(2, "0")}.${String(monthIdx + 1).padStart(2, "0")}.` : String(day); }} />
            <ArbzgDialog ask={arbzgAsk} onClose={() => setArbzgAsk(null)} labelOf={(k) => (shiftMeta[k] && shiftMeta[k].label) || k}
              dayTxt={(i) => { const d = schedule.days[i]; return d ? `${WEEKDAY_DE[d.weekday].slice(0, 2)} ${d.day}.` : "Vormonat"; }} />

            {/* Warnings */}
            <div className={`rounded-2xl border p-4 ${schedule.warnings.length ? "bg-amber-50 border-amber-200" : "bg-emerald-50 border-emerald-200"}`}>
              <div className={`flex items-center gap-2 text-sm font-medium ${schedule.warnings.length ? "text-amber-800" : "text-emerald-800"}`}>
                {schedule.warnings.length ? <AlertTriangle size={16} /> : <Check size={16} />}
                {schedule.warnings.length ? `${schedule.warnings.length} Punkte müssen überprüft werden` : "Alle Regeln eingehalten"}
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
                  <Info size={16} /> {schedule.notes.length} Tage wurden wegen Personalmangel/Urlaub mit weniger als der idealen Personenzahl besetzt
                </div>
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
                  <h2 className="text-sm font-semibold text-slate-700">Dienstplan — {MONTH_DE[monthIdx]} {year}</h2>
                  <div className="inline-flex rounded-lg border border-slate-200 overflow-hidden text-xs">
                    <button
                      onClick={() => setViewMode("byDay")}
                      className={`px-2.5 py-1 ${viewMode === "byDay" ? "bg-teal-600 text-white" : "bg-white text-slate-600 hover:bg-slate-50"}`}
                    >
                      Nach Tag
                    </button>
                    <button
                      onClick={() => setViewMode("byStaff")}
                      className={`px-2.5 py-1 ${viewMode === "byStaff" ? "bg-teal-600 text-white" : "bg-white text-slate-600 hover:bg-slate-50"}`}
                    >
                      Nach Mitarbeiter
                    </button>
                    <button
                      onClick={() => setViewMode("byWeek")}
                      data-view-week
                      className={`px-2.5 py-1 ${viewMode === "byWeek" ? "bg-teal-600 text-white" : "bg-white text-slate-600 hover:bg-slate-50"}`}
                    >Woche</button>
                  </div>
                </div>
                <div className="flex items-center gap-2 flex-wrap">
                  <button
                    onClick={finalizeMonth}
                    disabled={archiveState === "saving" || !isMonthOver()}
                    className="inline-flex items-center gap-1.5 text-xs text-sky-700 hover:text-sky-800 border border-sky-200 bg-sky-50 rounded-lg px-2.5 py-1.5 hover:bg-sky-100 disabled:opacity-60 disabled:cursor-not-allowed"
                    title={isMonthOver() ? "Archiviert den Monat und überträgt automatisch Stunden-, Wochenend- und Nachtdienst-Saldo für den nächsten Monat" : `Erst möglich, wenn der Monat vorbei ist (ab 01.${String(((monthIdx + 1) % 12) + 1).padStart(2, "0")}.)`}
                  >
                    {archiveState === "saved" ? <Check size={14} /> : <ClipboardList size={14} />}
                    {archiveState === "saving" ? "Wird gespeichert..." : archiveState === "saved" ? "Gespeichert & Saldo übertragen" : archiveState === "error" ? "Fehler, bitte erneut versuchen" : isMonthOver() ? "Monat abschließen & archivieren" : `Monat abschließen – ab 01.${String(((monthIdx + 1) % 12) + 1).padStart(2, "0")}.`}
                  </button>
                  <button onClick={downloadExcel} title="Schön formatierte Excel-Datei mit Plan, Mitarbeiter-Übersicht und Zusammenfassung" className="inline-flex items-center gap-1.5 text-xs text-emerald-800 hover:text-emerald-900 border border-emerald-200 bg-emerald-50 rounded-lg px-2.5 py-1.5 hover:bg-emerald-100">
                    {excelState === "done" ? <Check size={14} /> : <Copy size={14} />}
                    {excelState === "done" ? "Excel-Datei erstellt" : excelState === "error" ? "Excel-Export fehlgeschlagen" : "Als Excel herunterladen (.xlsx)"}
                  </button>
                  <button onClick={printPlan} disabled={printState === "busy"} title="Saubere A4-Seiten für den Aushang: nach Schicht und nach Mitarbeitenden. Im Druckfenster auch als PDF speicherbar." className="inline-flex items-center gap-1.5 text-xs text-indigo-800 hover:text-indigo-900 border border-indigo-200 bg-indigo-50 rounded-lg px-2.5 py-1.5 hover:bg-indigo-100 active:translate-y-px disabled:opacity-60">
                    {printState === "done" ? <Check size={14} /> : <Printer size={14} />}
                    {printState === "busy" ? "Moment …" : printState === "done" ? "Druckansicht geöffnet" : printState === "blocked" ? "Pop-up blockiert – bitte erlauben" : printState === "error" ? "Druckansicht fehlgeschlagen" : "Drucken / PDF (Aushang)"}
                  </button>
                  <button onClick={undoLast} disabled={undoCount === 0} title="Letzte Änderung zurücknehmen (Strg+Z)" className="inline-flex items-center gap-1.5 text-xs text-slate-700 border border-slate-200 bg-white rounded-lg px-2.5 py-1.5 hover:bg-slate-50 active:translate-y-px disabled:opacity-40 disabled:cursor-not-allowed">
                    ↶ Rückgängig
                  </button>
                  <button onClick={discardChanges} disabled={!((baseline && changeCount > 0) || (unsaved && savedDays))} title={baseline ? "Alles wieder so, wie die Mitarbeitenden es sehen (veröffentlichte Fassung)" : "Zurück zum zuletzt gespeicherten Stand"} className="inline-flex items-center gap-1.5 text-xs text-slate-700 border border-slate-200 bg-white rounded-lg px-2.5 py-1.5 hover:bg-slate-50 active:translate-y-px disabled:opacity-40 disabled:cursor-not-allowed">
                    Alle Änderungen verwerfen
                  </button>
                  {undoMsg && <span role="status" className="text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5">{undoMsg}</span>}
                  <button onClick={() => openSick()} className="inline-flex items-center gap-1.5 text-xs text-rose-800 border border-rose-200 bg-rose-50 rounded-lg px-2.5 py-1.5 hover:bg-rose-100 active:translate-y-px">
                    <AlertTriangle size={14} /> Krankmeldung / Ausfall
                  </button>
                  {sickCoverMsg && <span role="status" className="w-full text-xs text-teal-800 bg-teal-50 border border-teal-200 rounded-lg px-2.5 py-1.5">{sickCoverMsg}</span>}
                  {sickCoverOpen && (
                    <SickCoverDialog schedule={schedule} staffList={staffList} shiftMeta={shiftMeta} totalDays={totalDays} offDays={buildLeaveMap()}
                      orgCtx={orgCtx} year={year} monthIdx={monthIdx} onApply={applySickCover} onClose={closeSick}
                      initial={sickInit} groups={absentGroups} onPick={setSickInit} />
                  )}
                </div>
              </div>
              {orgCtx && <PublishPanel conflicts={conflicts.length} arbzg={arbzgList.length} schedule={schedule} staffList={staffList} year={year} monthIdx={monthIdx} shiftList={shiftListForDb} holidays={holidays} changeCount={changeCount} editMode={editMode} unsaved={unsaved} onSaved={(d) => setSavedDays(cloneDays(d))} />}
              {(archiveState === "error" || saveState === "error") && (
                <div className="mx-4 mt-3 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800">
                  {archiveState === "error" && (
                    <div className="mb-1"><strong>Archivieren fehlgeschlagen:</strong> <span className="font-mono">{archiveErrorMsg}</span></div>
                  )}
                  {saveState === "error" && (
                    <div className="mb-1"><strong>Speichern fehlgeschlagen:</strong> <span className="font-mono">{saveErrorMsg}</span></div>
                  )}
                  <div className="text-rose-600">
                    Diese Funktionen speichern Daten lokal in diesem Browser. In einem anderen Browser oder auf einem anderen Gerät sind sie nicht sichtbar.
                    Bis das geklärt ist, am besten „Als Excel herunterladen" nutzen, um die Daten extern zu sichern.
                  </div>
                </div>
              )}
              {viewMode === "byWeek" ? (
                <WeekBoard
                  days={schedule.days} year={year} monthIdx={monthIdx}
                  rows={columnPlan.reduce((acc, c) => { const r = acc.find((x) => x.key === c.shiftType); if (r) r.slots.push(c.slotIndex); else acc.push({ key: c.shiftType, label: shiftMeta[c.shiftType].label, time: shiftMeta[c.shiftType].time, solid: shiftMeta[c.shiftType].hex && shiftMeta[c.shiftType].hex.solid, slots: [c.slotIndex] }); return acc; }, [])}
                  nameOf={(id) => (staffList.find((x) => x.id === id) || {}).name || "?"}
                  absent={(day) => absentByDay[day] || []}
                  available={(di) => weekFree(di).map((s) => ({ id: s.id, name: s.name, note: `${Math.round(schedule.hours[s.id] || 0)}/${Math.round(schedule.targetOf[s.id] || 0)} h` }))}
                  flags={null}
                  mark={(d) => !!(sickInit && d.day >= sickInit.from && d.day <= sickInit.to)}
                  cell={(di, st, slotIndex) => {
                    const d = schedule.days[di];
                    const val = (d.shifts[st] || [])[slotIndex];
                    if (dailyDayShiftKeys.has(st) && !extraShiftRuns(dayShiftDefs.find((x) => x.key === st), d)) return { skip: true };
                    const baseIds = baseline ? (baseline[`${d.day}|${st}`] || []) : null;
                    const isNewHere = !!(baseIds && val && !baseIds.includes(val));
                    const saved = val && !isNewHere ? coverInfo(val, d.day, st) : null;
                    const conflict = val && conflictMap[conflictKey(d.day, st, val)];
                    return {
                      val, empty: slotIndex >= (perShiftCount[st] || 1) ? "Zusätzlich" : st === "F" && slotIndex >= 1 ? "Mangel" : null,
                      onChange: (v) => updateSlot(di, st, slotIndex, v),
                      options: cellOptions(di, st, val),
                      ring: conflict ? "ring-2 ring-rose-400" : isNewHere ? "ring-2 ring-amber-400" : saved ? (saved.kind === "swap" ? "ring-2 ring-violet-500" : "ring-2 ring-rose-500") : "",
                      notes: [
                        conflict ? <span className="text-rose-700">⚠ {conflictMap[conflictKey(d.day, st, val)]}</span> : null,
                        isNewHere ? <span className="text-amber-700">{"Geändert"}</span> : null,
                        saved ? <span className={saved.kind === "swap" ? "text-violet-700" : "text-rose-700"}>{saved.kind === "swap" ? "⇄" : "↺"} {saved.text}</span> : null,
                        
                      ],
                    };
                  }}
                />
              ) : viewMode === "byStaff" ? (
              <div className="overflow-auto plan-scroll">
                <table className="text-xs border-collapse">
                  <thead>
                    <tr className="bg-slate-50 text-slate-500 border-b border-slate-100">
                      <th className="sticky left-0 bg-slate-50 px-2 py-2 text-left font-medium whitespace-nowrap z-10 border-r border-slate-200">Mitarbeiter</th>
                      {schedule.days.map((d) => (
                        <th key={d.day} className={`px-1.5 py-2 text-center font-medium whitespace-nowrap w-9 ${d.isWeekend || d.isHoliday ? "bg-slate-100" : ""}`}>
                          <div>{d.day}</div>
                          <div className="text-[9px] text-slate-400 font-normal">{WEEKDAY_DE[d.weekday].slice(0, 2)}</div>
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
              </div>
              ) : (
              <div className="overflow-auto plan-scroll">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="bg-slate-50 text-slate-500 border-b border-slate-100">
                      <th className="px-2 py-2 text-left font-medium whitespace-nowrap">Tag</th>
                      <th className="px-2 py-2 text-left font-medium whitespace-nowrap">Wochentag</th>
                      {columnPlan.map((col, ci) => (
                        <th key={ci} className={`px-2 py-2 text-left font-medium whitespace-nowrap ${shiftMeta[col.shiftType].text}`}>
                          <span dir="ltr">{shiftMeta[col.shiftType].label}</span>
                          <div className="font-normal text-slate-400">{shiftMeta[col.shiftType].time}</div>
                        </th>
                      ))}
                      <th className="px-2 py-2 text-left font-medium whitespace-nowrap text-slate-600">Urlaub/Überstundenfrei</th>
                    </tr>
                  </thead>
                  <tbody>
                    {schedule.days.map((d, di) => (
                      <tr
                        key={d.day}
                        className={`border-b border-slate-50 ${sickInit && d.day >= sickInit.from && d.day <= sickInit.to ? "bg-rose-100 outline outline-2 outline-rose-400" : d.isHoliday ? "bg-rose-50/60" : d.isWeekend ? "bg-slate-50/70" : ""}`}
                      >
                        <td className="px-2 py-1.5 whitespace-nowrap align-top font-semibold">{d.day}</td>
                        <td className="px-2 py-1.5 whitespace-nowrap align-top text-slate-500">
                          {WEEKDAY_DE[d.weekday]}
                          {d.isHoliday && <div className="text-rose-600 font-medium text-[10px]">Feiertag</div>}
                        </td>
                        {columnPlan.map((col, ci) => {
                          const { shiftType: st, slotIndex } = col;
                          const isSkippedOnHoliday = dailyDayShiftKeys.has(st) && !extraShiftRuns(dayShiftDefs.find((x) => x.key === st), d);
                          const val = (d.shifts[st] || [])[slotIndex];
                          // marks versus the published version (only when a saved month was opened for editing)
                          const baseIds = baseline ? (baseline[`${d.day}|${st}`] || []) : null;
                          const isNewHere = !!(baseIds && val && !baseIds.includes(val));
                          // stays after publishing (from the database): ↺ eingesprungen / ⇄ getauscht – also in "Nach Tag"
                          const saved = val && !isNewHere ? coverInfo(val, d.day, st) : null;
                          const goneHere = baseIds && slotIndex === 0 ? baseIds.filter((id) => !(d.shifts[st] || []).includes(id)) : [];
                          const nameById = (id) => (staffList.find((x) => x.id === id) || {}).name || "?";
                          return (
                            <td key={ci} className={`px-2 py-1.5 align-top ${isNewHere || goneHere.length ? "bg-amber-50" : ""}`}>
                              {isSkippedOnHoliday ? (
                                <span className="text-slate-300">—</span>
                              ) : (
                                <select
                                  value={val || ""}
                                  onChange={(e) => updateSlot(di, st, slotIndex, e.target.value)}
                                  className={`w-full text-[11px] rounded-md border px-1.5 py-1 ${val ? shiftMeta[st].chip : "bg-slate-50 border-slate-200 text-slate-400"} ${isNewHere ? "ring-2 ring-amber-400" : saved ? (saved.kind === "swap" ? "ring-2 ring-violet-500" : "ring-2 ring-rose-500") : ""} ${val && conflictMap[conflictKey(d.day, st, val)] ? "!border-rose-500 ring-2 ring-rose-400" : ""}`}
                                >
                                  {cellOptions(di, st, val, slotIndex >= (perShiftCount[st] || 1) ? "— (zusätzlich) —" : st === "F" && slotIndex >= 1 ? "— 1 Person (Mangel) —" : "— leer —")}
                                </select>
                              )}
                              {val && conflictMap[conflictKey(d.day, st, val)] && <div className="mt-0.5 text-[10px] font-semibold text-rose-700">⚠ {conflictMap[conflictKey(d.day, st, val)]}</div>}
                              {isNewHere && <div className="mt-0.5 text-[10px] font-semibold text-amber-700">Geändert</div>}
                              {saved && <div className={`mt-0.5 text-[10px] font-semibold ${saved.kind === "swap" ? "text-violet-700" : "text-rose-700"}`}>{saved.kind === "swap" ? "⇄" : "↺"} {saved.text}</div>}
                              {goneHere.length > 0 && <div className="mt-0.5 text-[10px] text-amber-700">entfällt: {goneHere.map((id) => { const why = reasonOff(id, d.day); return `${nameById(id)}${why ? ` (${why})` : ""}`; }).join(", ")}</div>}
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
              <h2 className="text-sm font-semibold text-slate-700 mb-3">Zusammenfassung pro Mitarbeiter</h2>
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="text-slate-500 border-b border-slate-100">
                      <th className="px-2 py-2 text-left font-medium">Name</th>
                      <th className="px-2 py-2 text-left font-medium" title="Wie im Zeitkonto der Mitarbeitenden: − = Minusstunden (bekommt jetzt mehr Schichten), + = Überstunden (bekommt jetzt weniger)">Saldo Vormonat<div className="text-[10px] font-normal text-slate-400">− Minus · + Über</div></th>
                      <th className="px-2 py-2 text-left font-medium">Geleistete Std.</th>
                      <th className="px-2 py-2 text-left font-medium">Ziel</th>
                      <th className="px-2 py-2 text-left font-medium">Differenz</th>
                      <th className="px-2 py-2 text-left font-medium">Samstage</th>
                      <th className="px-2 py-2 text-left font-medium">Sonntage</th>
                      <th className="px-2 py-2 text-left font-medium">E-Mail</th>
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
                          {/* internal carry: > 0 = worked less (catch up). Shown like the Zeitkonto: − = Minusstunden, + = Überstunden (8 Nov 2026) */}
                          <td className={`px-2 py-2 font-mono ${Math.abs(carriedHours) > 0.05 ? (carriedHours < 0 ? "text-amber-700" : "text-sky-700") : "text-slate-300"}`} title={Math.abs(carriedHours) > 0.05 ? (carriedHours < 0 ? "Überstunden aus Vormonaten – bekommt jetzt weniger Schichten" : "Minusstunden aus Vormonaten – bekommt jetzt mehr Schichten") : ""}>
                            {Math.abs(carriedHours) > 0.05 ? `${carriedHours < 0 ? "+" : "−"}${Math.abs(carriedHours).toFixed(1)}` : "—"}
                          </td>
                          <td className={`px-2 py-2 font-mono ${bigDev ? "text-amber-700 font-semibold" : ""}`}>{h.toFixed(1)}</td>
                          <td className="px-2 py-2 font-mono text-slate-400">{t.toFixed(1)}</td>
                          <td className={`px-2 py-2 font-mono ${bigDev ? "text-amber-700 font-semibold" : "text-slate-400"}`}>{diff >= 0 ? "+" : ""}{diff.toFixed(1)}</td>
                          <td className={`px-2 py-2 font-mono ${satBad ? "text-amber-700 font-semibold" : ""}`}>{schedule.satCount[s.id] || 0}</td>
                          <td className={`px-2 py-2 font-mono ${sunBad ? "text-amber-700 font-semibold" : ""}`}>{schedule.sunCount[s.id] || 0}</td>
                          <td className="px-2 py-2">
                            {s.email ? (
                              <a
                                href={buildMailtoUrl(s)}
                                onClick={markMailto}
                                title={`Dienstplan an ${s.email} senden`}
                                className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] border border-teal-200 bg-teal-50 text-teal-700 hover:bg-teal-100 no-underline"
                              >
                                <Info size={12} /> Senden
                              </a>
                            ) : (
                              <span
                                title="Keine E-Mail hinterlegt"
                                className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] border border-slate-200 bg-slate-50 text-slate-300 cursor-not-allowed"
                              >
                                <Info size={12} /> Senden
                              </span>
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

        <footer className="text-center text-[11px] text-slate-400 pb-4">
          Dieses Tool erstellt eine erste Verteilung nach den festgelegten Regeln; verbleibende Punkte im Bereich „zu überprüfen" können Sie direkt in der Tabelle korrigieren.
        </footer>
      </PlannerShell>
    </div>
  );
}

export default function LabShiftScheduler() {
  return (
    <ErrorBoundary>
      <LabShiftSchedulerInner />
    </ErrorBoundary>
  );
}
