// Dienstplan (29 Nov 2026): who is really free for a day / for one cell – by the same rules the generator uses.
// Wish of the user: „Verfügbar must follow the rules of the system, e.g. someone after night shifts who now has his
// rest days is not available; and when I tap a cell, the available people must fit that cell.“
// Used by GenericShiftScheduler and LabShiftScheduler (row „Verfügbar“ in Woche, lists of the cells).
//   days       schedule.days of the month; tail = last days of the previous month (lib/monthTail), may be []
//   offKind    staffId -> { day: "Urlaub" | "Krank" | … }
//   restKeys   night-style shifts (block of at most 4, then 2 free days), homeKeys = Rufbereitschaft zu Hause (not work)
//   lateKeys   after these no early shift the next morning; earlyKey = "F"
// Returns { dayWhy(id, di), cellWhy(id, di, st) } – a short reason (German key for tx) or null = available.
import { tx } from "./i18n";
import { makeArbzg } from "./arbzg";

export function makeAvailability({ days, tail, staffList, offKind, restKeys, homeKeys, lateKeys, earlyKey, labelOf, maxRun, maxNight, times, skipKeys }) {
  tail = tail || [];
  // ArbZG (20 Dec 2026): 11 h rest / 10 h a day by the shift TIMES, for every shift the customer defines (lib/arbzg.js)
  const arbzg = times ? makeArbzg({ days, tail, times, skipKeys }) : null;
  const rest = new Set(restKeys || []);
  const home = homeKeys instanceof Set ? homeKeys : new Set(homeKeys || []);
  const late = new Set(lateKeys || []);
  const early = earlyKey || "F";
  const MAX_RUN = maxRun || 6;
  const MAX_NIGHT = maxNight || 4;
  const label = labelOf || ((k) => k);
  const person = new Map((staffList || []).map((s) => [s.id, s]));
  const shiftsAt = (i) => (i >= 0 ? (days[i] ? days[i].shifts || {} : null) : (tail[tail.length + i] ? tail[tail.length + i].shifts || {} : null));
  const keysAt = (i, id) => { const sh = shiftsAt(i); return sh ? Object.keys(sh).filter((k) => (sh[k] || []).includes(id)) : []; };
  const works = (i, id, skip) => keysAt(i, id).some((k) => !home.has(k) && k !== skip);
  const night = (i, id) => keysAt(i, id).some((k) => rest.has(k));
  const isWeekend = (i) => !!(days[i] && (days[i].weekday === 0 || days[i].weekday === 6));
  // days in a row if the person also worked on day di
  const runIf = (id, di) => {
    let b = 0; for (let i = di - 1; i >= -tail.length && works(i, id); i--) b++;
    let a = 0; for (let i = di + 1; i < days.length && works(i, id); i++) a++;
    return b + a + 1;
  };
  const nightsBefore = (id, di) => { let n = 0; for (let i = di - 1; i >= -tail.length && night(i, id); i--) n++; return n; };
  const common = (id, di) => {
    const d = days[di]; if (!d) return "—";
    const off = offKind && offKind[id] && offKind[id][d.day];
    if (off) return off;
    const s = person.get(id);
    if (s && s.weekendExempt && isWeekend(di)) return "Wochenende befreit";
    return null;
  };
  const restWhy = (id, di) => ((night(di - 1, id) || night(di - 2, id)) ? "Ruhetage nach Nachtdienst" : null);
  const runWhy = (id, di) => { const n = runIf(id, di); return n > MAX_RUN ? tx("wäre {0}. Tag in Folge", n) : null; };

  // Verfügbar row: free for an ordinary shift that day
  function dayWhy(id, di) {
    if (works(di, id)) return "eingeteilt";
    return common(id, di) || restWhy(id, di) || runWhy(id, di);
  }

  // one cell: shift st on day di
  function cellWhy(id, di, st) {
    const c = common(id, di); if (c) return c;
    if (home.has(st)) { // Rufbereitschaft zu Hause: also next to a shift, not with/after a night
      if (night(di, id) || night(di - 1, id)) return "Nachtdienst";
      return null;
    }
    const other = keysAt(di, id).find((k) => !home.has(k) && k !== st);
    if (other) return tx("hat schon {0}", label(other));
    const s = person.get(id);
    if (rest.has(st)) {
      if (s && s.nightExempt) return "vom Nachtdienst befreit";
      if (night(di - 1, id)) { if (nightsBefore(id, di) >= MAX_NIGHT) return tx("schon {0} Nächte", MAX_NIGHT); }
      else if (night(di - 2, id)) return "Ruhetage nach Nachtdienst";
      if (!night(di + 1, id) && (works(di + 1, id) || works(di + 2, id))) return "danach keine 2 Ruhetage";
    } else {
      const r = restWhy(id, di); if (r) return r;
    }
    if (st === early && keysAt(di - 1, id).some((k) => late.has(k))) return "nach Spätdienst";
    if (late.has(st) && keysAt(di + 1, id).includes(early)) return "danach Frühdienst";
    const z = arbzg ? arbzg.why(id, di, st) : null; if (z) return z;
    return runWhy(id, di);
  }
  return { dayWhy, cellWhy };
}
