// Arbeitszeitgesetz-Prüfung (20 Dec 2026) – a help "nach unserer Auslegung des ArbZG", no legal advice.
// Wish of the user: the planners must keep the German working-time rules; the automatic plan and the
// replacement suggestions never break them, a manual entry that does gets a warning bubble
// ("Trotzdem eintragen" stays possible) and an orange mark in the plan.
//   § 5 ArbZG  at least 11 hours rest between the end of one shift and the start of the next (always 11, no 10-h option)
//   § 3 ArbZG  at most 10 hours working time on one day (net, the legal break of § 4 deducted)
// Rufbereitschaft / Bereitschaftsdienst keys are left out (they follow their own rules, often by Tarifvertrag).
import { tx, dec } from "./i18n";

export const MIN_REST_H = 11;
export const MAX_DAY_H = 10;

// "06:00-14:00" -> { s: 360, e: 840 }; a shift that ends at or before its start ends the next day
export function spanOf(time) {
  const m = String(time || "").match(/(\d{1,2}):(\d{2})\s*[-–]\s*(\d{1,2}):(\d{2})/);
  if (!m) return null;
  const s = Number(m[1]) * 60 + Number(m[2]);
  let e = Number(m[3]) * 60 + Number(m[4]);
  if (e <= s) e += 1440;
  return { s, e };
}
// legal break (§ 4 ArbZG): more than 6 h -> 30 min, more than 9 h -> 45 min
export const breakMin = (min) => (min > 9 * 60 ? 45 : min > 6 * 60 ? 30 : 0);
export function netHours(time) {
  const sp = spanOf(time); if (!sp) return 0;
  const len = sp.e - sp.s;
  return (len - breakMin(len)) / 60;
}
const fmtH = (h) => {
  const r = Math.round(h * 4) / 4; // quarter hours
  return dec(r);
};

// intervals of one person: [{ i (day index, may be < 0 for last month), key, a, b }] in minutes since day 0, 00:00
function intervalsOf(id, shiftsAt, from, to, times, skip) {
  const out = [];
  for (let i = from; i <= to; i++) {
    const sh = shiftsAt(i); if (!sh) continue;
    Object.keys(sh).forEach((k) => {
      if (skip.has(k) || !(sh[k] || []).includes(id)) return;
      const sp = spanOf(times[k]); if (!sp) return;
      out.push({ i, key: k, a: i * 1440 + sp.s, b: i * 1440 + sp.e });
    });
  }
  return out.sort((x, y) => x.a - y.a);
}

/**
 * @param {object} p
 *  days   schedule.days [{ day, shifts: { key: [id] } }]   tail = last days of the previous month (may be [])
 *  times  { key: "06:00-14:00" }   skipKeys = Set/array of keys not to check (Rufbereitschaft, Bereitschaftsdienst)
 * @returns {{ list: Array<{ staffId, day, st, kind: "rest"|"day", hours, prevDay, prevSt }>, at: (id, di, st) => object|null }}
 */
export function makeArbzg({ days, tail, times, skipKeys }) {
  days = days || []; tail = tail || [];
  const skip = skipKeys instanceof Set ? skipKeys : new Set(skipKeys || []);
  const shiftsAt = (i) => (i >= 0 ? (days[i] ? days[i].shifts || {} : null) : (tail[tail.length + i] ? tail[tail.length + i].shifts || {} : null));

  // problem of one person if (extra) shift `st` were on day `di` too (the plan as it is when st is not given)
  function checkPerson(id, di, st, add) {
    const from = di - 2, to = di + 2;
    const base = intervalsOf(id, shiftsAt, from, to, times, skip);
    let list = base;
    if (add && st && !skip.has(st)) {
      const sp = spanOf(times[st]);
      if (sp) list = [...base, { i: di, key: st, a: di * 1440 + sp.s, b: di * 1440 + sp.e, added: true }].sort((x, y) => x.a - y.a);
    }
    const res = [];
    // rest between two following shifts
    for (let n = 1; n < list.length; n++) {
      const p = list[n - 1], c = list[n];
      if (p.i === c.i) continue; // two shifts the same day are judged by the 10 hours
      const gap = (c.a - p.b) / 60;
      if (gap < MIN_REST_H && (c.i === di || p.i === di)) res.push({ kind: "rest", hours: Math.max(0, gap), cur: c, prev: p });
    }
    // net hours on day di
    // (one shift that is longer than 10 h by its own times is shown in the settings „Schichtzeiten“, not here)
    const today = list.filter((x) => x.i === di);
    if (today.length > 1) {
      const net = today.reduce((t, x) => { const len = x.b - x.a; return t + (len - breakMin(len)) / 60; }, 0);
      if (net > MAX_DAY_H + 1e-9) res.push({ kind: "day", hours: net, cur: today[today.length - 1] });
    }
    return res;
  }

  // all problems in the plan (one entry per person, day and kind) – worked out on first use
  let cache = null;
  function allProblems() {
  if (cache) return cache;
  const list = [];
  const ids = new Set();
  days.forEach((d) => Object.keys(d.shifts || {}).forEach((k) => (d.shifts[k] || []).forEach((id) => id && ids.add(id))));
  ids.forEach((id) => {
    const all = intervalsOf(id, shiftsAt, -tail.length, days.length - 1, times, skip);
    for (let n = 1; n < all.length; n++) {
      const p = all[n - 1], c = all[n];
      if (c.i < 0 || p.i === c.i) continue;
      const gap = (c.a - p.b) / 60;
      if (gap < MIN_REST_H) list.push({ staffId: id, day: days[c.i].day, st: c.key, kind: "rest", hours: Math.max(0, gap), prevDay: p.i >= 0 ? days[p.i].day : null, prevSt: p.key });
    }
    const perDay = {};
    all.forEach((x) => { if (x.i >= 0) (perDay[x.i] = perDay[x.i] || []).push(x); });
    Object.keys(perDay).forEach((i) => {
      const arr = perDay[i];
      if (arr.length < 2) return; // a single long shift: see settings „Schichtzeiten“
      const net = arr.reduce((t, x) => { const len = x.b - x.a; return t + (len - breakMin(len)) / 60; }, 0);
      if (net > MAX_DAY_H + 1e-9) list.push({ staffId: id, day: days[i].day, st: arr[arr.length - 1].key, kind: "day", hours: net });
    });
  });
  list.sort((a, b) => a.day - b.day);
  cache = list;
  return list;
  }

  return {
    get list() { return allProblems(); },
    // would placing `id` into shift `st` on day index `di` break a rule? -> first problem or null
    at(id, di, st) { const r = checkPerson(id, di, st, true); return r.length ? r[0] : null; },
    // short reason for lists / cells ("Ruhezeit 8 Std." / "11,25 Std. am Tag")
    why(id, di, st) { const r = this.at(id, di, st); return r ? shortText(r) : null; },
  };
}

export function shortText(r) {
  return r.kind === "rest" ? tx("Ruhezeit {0} Std.", fmtH(r.hours)) : tx("{0} Std. am Tag", fmtH(r.hours));
}

// text of the warning bubble (Hinweis zum Arbeitszeitgesetz)
export function bubbleText(r, labelOf, dayTxt) {
  const lab = (k) => (labelOf ? labelOf(k) : k);
  if (r.kind === "rest") {
    return tx("Zwischen „{0}“ ({1}) und „{2}“ ({3}) liegen nur {4} Std. Ruhezeit. Nach unserer Auslegung des ArbZG (§ 5) sind mindestens 11 Std. vorgeschrieben. Ein Verstoß kann für den Arbeitgeber ein Bußgeld zur Folge haben.",
      lab(r.prev.key), dayTxt(r.prev.i), lab(r.cur.key), dayTxt(r.cur.i), fmtH(r.hours));
  }
  return tx("An diesem Tag wären es {0} Std. Arbeitszeit. Nach unserer Auslegung des ArbZG (§ 3) sind höchstens 10 Std. zulässig. Ein Verstoß kann für den Arbeitgeber ein Bußgeld zur Folge haben.", fmtH(r.hours));
}

// shifts that are longer than 10 h by their own times (warning in the plan and in the settings)
export function longShifts(times, skipKeys) {
  const skip = skipKeys instanceof Set ? skipKeys : new Set(skipKeys || []);
  return Object.keys(times || {}).filter((k) => !skip.has(k) && netHours(times[k]) > MAX_DAY_H + 1e-9);
}

// Touren (20 Dec 2026): problem from lib/tourenSuggest lawCheck → short reason / text of the warning bubble
export function tourenShort(a) {
  if (a.kind === "day") return tx("ArbZG: {0} Std. an diesem Tag (mit Fahrt)", fmtH(a.hours));
  return a.side === "next" ? tx("ArbZG: nur {0} Std. Ruhezeit (Folgetag ab {1})", fmtH(a.hours), a.to) : tx("ArbZG: nur {0} Std. Ruhezeit (Vortag bis {1})", fmtH(a.hours), a.from);
}
export function tourenText(a) {
  if (a.kind === "day") return tx("Mit diesem Einsatz wären es {0} Std. Arbeitszeit an diesem Tag (Einsätze und Fahrt dazwischen, ohne Pause). Nach unserer Auslegung des ArbZG (§ 3) sind höchstens 10 Std. zulässig. Ein Verstoß kann für den Arbeitgeber ein Bußgeld zur Folge haben.", fmtH(a.hours));
  return a.side === "next"
    ? tx("Zwischen diesem Tag (bis {0}) und dem ersten Einsatz am Folgetag (ab {1}) liegen nur {2} Std. Ruhezeit. Nach unserer Auslegung des ArbZG (§ 5) sind mindestens 11 Std. vorgeschrieben. Ein Verstoß kann für den Arbeitgeber ein Bußgeld zur Folge haben.", a.from, a.to, fmtH(a.hours))
    : tx("Zwischen dem letzten Einsatz am Vortag (bis {0}) und diesem Tag (ab {1}) liegen nur {2} Std. Ruhezeit. Nach unserer Auslegung des ArbZG (§ 5) sind mindestens 11 Std. vorgeschrieben. Ein Verstoß kann für den Arbeitgeber ein Bußgeld zur Folge haben.", a.from, a.to, fmtH(a.hours));
}
