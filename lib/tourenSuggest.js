// Touren D3b: Vorschlag, wer einen Auftrag übernimmt – nur eine Reihenfolge, entschieden wird von Hand.
// Regeln (Entscheidungen Nutzer 20./21./22.11.2026), für alle Branchen:
//   nicht möglich: abwesend · Kunde „bitte nicht“ · zur selben Zeit schon eingeteilt
//   1) vom Kunden bevorzugt
//   2) in der Nähe (≤ near_km): erster Einsatz des Tages ab Startpunkt (Unterkunft/Büro/Zuhause), sonst ab dem letzten Einsatz davor –
//      aber nur, wenn die Person nicht schon deutlich mehr gearbeitet hat (Fairness-Bremse: % über Durchschnitt + fairness_pp)
//   3) alle anderen nach Fairness (% der Vertragsstunden in diesem Monat, wenig zuerst)
//   4) mit Hinweis: fehlende Fähigkeit oder knappe Fahrzeit
// 26.11.2026 (mehrere Leistungen): Fähigkeiten zählen für das TEAM – „hat eine Person nicht alle, geben wir separates Personal“.
//   Was die schon Eingeteilten können, gilt als abgedeckt. Wer eine noch fehlende Fähigkeit mitbringt, steht in seiner Gruppe vorn.
//   Ein Hinweis „Fähigkeit fehlt“ kommt nur, wenn die Person keine fehlende Fähigkeit mitbringt und kein weiterer Platz mehr frei ist.
// Bei Pflege & Betreuung zählt die bekannte Bezugsperson (schon beim Kunden gewesen) zuerst, sonst nur als Gleichstand-Entscheider.
import { distanceKm } from "./maps";
import { driveMin } from "./tourenTrips";
import { breakMin, MIN_REST_H, MAX_DAY_H } from "./arbzg";
// 20.12.2026 (Wunsch, nur Firmen in Deutschland): Arbeitszeitgesetz – höchstens 10 Std. am Tag (Einsätze + Fahrt zwischen
// den Einsätzen, minus gesetzliche Pause) und mindestens 11 Std. Ruhezeit zum letzten Einsatz am Vortag / ersten am Folgetag.
// Wer das brechen würde, wird nicht vorgeschlagen (row.arbzg); von Hand zuteilen bleibt nach einem Hinweis möglich.
// law = { prevEnd: { staffId: Minute des Endes am Vortag }, nextStart: { staffId: Minute des Beginns am Folgetag } } | null
// 12.12.2026 (Wunsch): wer den Einsatz wegen der Fahrzeit vom Einsatz davor (oder zum nächsten) nicht rechtzeitig schafft,
// wird NICHT mehr vorgeschlagen (vorher nur Hinweis „knapp“). Fahrzeit wie im Transport-Blatt (Entfernung, sonst Einstellung).

const toMin = (t) => { const [h, m] = String(t || "0:0").split(":"); return (+h || 0) * 60 + (+m || 0); };
const hm = (min) => `${String(Math.floor(min / 60) % 24).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
const coords = (j) => (j && j.lat !== null && j.lat !== undefined && j.lng !== null && j.lng !== undefined ? { lat: Number(j.lat), lng: Number(j.lng) } : null);

export function teamSkillGap({ job, assign, staff, requiredSkills = [] }) {
  const here = staff.filter((p) => !p.absent && (assign || []).some((a) => a.staff_id === p.id && a.job_id === job.id));
  const covered = new Set(here.flatMap((p) => p.skills || []));
  return requiredSkills.filter((k) => !covered.has(k));
}

export function suggestStaff({ job, dayJobs, assign, staff, settings, history = [], prefs = [], requiredSkills = [], law = null }) {
  const s = { near_km: 3, fairness_pp: 10, travel_min: 30, industry: "general", ...(settings || {}) };
  const near = Number(s.near_km), brake = Number(s.fairness_pp), travel = Number(s.travel_min);
  const jStart = toMin(job.start_time), jEnd = jStart + (job.duration_min || 0);
  const others = (dayJobs || []).filter((x) => x.id !== job.id && x.status !== "cancelled");
  const byStaff = {};
  for (const a of assign || []) (byStaff[a.staff_id] = byStaff[a.staff_id] || []).push(a.job_id);
  const pcts = staff.filter((p) => !p.absent && p.pct !== null && p.pct !== undefined).map((p) => Number(p.pct));
  const avg = pcts.length ? pcts.reduce((a, b) => a + b, 0) / pcts.length : null;
  const care = s.industry === "care";
  const hereStaff = staff.filter((p) => (byStaff[p.id] || []).includes(job.id) && !p.absent);
  const covered = new Set(hereStaff.flatMap((p) => p.skills || []));
  const uncovered = requiredSkills.filter((k) => !covered.has(k));
  const slotsLeft = Math.max(0, (job.staff_needed || 1) - hereStaff.length);

  const rows = staff.map((p) => {
    const mine = (byStaff[p.id] || []);
    const here = mine.includes(job.id);
    const theirJobs = others.filter((x) => mine.includes(x.id)).map((x) => ({ ...x, s: toMin(x.start_time), e: toMin(x.start_time) + (x.duration_min || 0) }));
    const pref = prefs.find((x) => x.customer_id === job.customer_id && x.staff_id === p.id);
    const visits = (history.find((h) => h.customer_id === job.customer_id && h.staff_id === p.id) || {}).n || 0;
    const row = { staff: p, here, blocked: null, warns: [], km: null, from: null, pct: p.pct ?? null, visits, preferred: pref && pref.kind === "preferred", group: 9 };
    if (p.absent) row.blocked = { kind: "absent" };
    else if (pref && pref.kind === "excluded") row.blocked = { kind: "excluded" };
    else {
      const clash = theirJobs.find((x) => x.s < jEnd && jStart < x.e);
      if (clash) row.blocked = { kind: "busy", from: hm(clash.s), to: hm(clash.e), job: clash };
    }
    const prev = theirJobs.filter((x) => x.e <= jStart).sort((a, b) => b.e - a.e)[0] || null;
    const next = theirJobs.filter((x) => x.s >= jEnd).sort((a, b) => a.s - b.s)[0] || null;
    if (prev) {
      row.from = { kind: "job", job: prev, until: hm(prev.e) };
      const a = coords(prev), b = coords(job);
      row.km = a && b ? Math.round(distanceKm(a, b) * 10) / 10 : null;
      const need = driveMin(coords(prev), coords(job), travel);
      if (!row.blocked && prev.e + need > jStart) row.blocked = { kind: "late", job: prev, until: hm(prev.e), need, minutes: prev.e + need - jStart };
    } else {
      row.from = p.start_label ? { kind: "start", label: p.start_label } : null;
      const k = p.start_km ? p.start_km[job.id] : undefined;
      row.km = k === undefined || k === null ? null : Math.round(Number(k) * 10) / 10;
    }
    if (next && !row.blocked) {
      const need = driveMin(coords(job), coords(next), travel);
      if (jEnd + need > next.s) row.blocked = { kind: "late_next", job: next, at: hm(next.s), need, minutes: jEnd + need - next.s };
    }
    if (!here && uncovered.length) {
      const mine2 = p.skills || [];
      row.covers = uncovered.filter((k) => mine2.includes(k)).length;
      const missing = uncovered.filter((k) => !mine2.includes(k));
      if (missing.length && slotsLeft <= 1) row.warns.push({ kind: "skill", missing });
    }
    if (law && !p.absent && !row.here && !row.blocked) row.arbzg = lawCheck(p.id, [...theirJobs, { ...job, s: jStart, e: jEnd }], law, travel);
    row.isNear = row.km !== null && row.km <= near;
    row.braked = row.isNear && avg !== null && row.pct !== null && row.pct > avg + brake;
    if (row.here) row.group = -1;
    else if (row.blocked || row.arbzg) row.group = 5;
    else if (row.warns.length) row.group = 4;
    else if (row.preferred) row.group = 1;
    else if (care && visits > 0) row.group = 2;
    else if (row.isNear && !row.braked) row.group = 2;
    else row.group = 3;
    return row;
  });

  const pctKey = (r) => (r.pct === null ? 1e9 : r.pct);
  const kmKey = (r) => (r.km === null ? 1e9 : r.km);
  rows.sort((a, b) => a.group - b.group
    || (b.covers || 0) - (a.covers || 0)
    || (care ? b.visits - a.visits : 0)
    || pctKey(a) - pctKey(b)
    || b.visits - a.visits
    || kmKey(a) - kmKey(b)
    || String(a.staff.name).localeCompare(String(b.staff.name)));
  return rows;
}


// ArbZG für eine Person an diesem Tag (list = ihre Einsätze inkl. des neuen, mit s/e in Minuten) → Problem oder null
function lawCheck(id, list, law, travel) {
  const xs = list.filter((x) => x.status !== "cancelled").sort((a, b) => a.s - b.s);
  if (!xs.length) return null;
  const first = xs[0].s, last = Math.max(...xs.map((x) => x.e));
  const pe = law.prevEnd ? law.prevEnd[id] : undefined;
  if (pe !== undefined && pe !== null && (first + 1440 - pe) / 60 < MIN_REST_H) return { kind: "rest", side: "prev", hours: Math.max(0, (first + 1440 - pe) / 60), from: hm(pe), to: hm(first) };
  const ns = law.nextStart ? law.nextStart[id] : undefined;
  if (ns !== undefined && ns !== null && (ns + 1440 - last) / 60 < MIN_REST_H) return { kind: "rest", side: "next", hours: Math.max(0, (ns + 1440 - last) / 60), from: hm(last), to: hm(ns) };
  if (xs.length > 1) { // one long job alone is not judged here
    let work = 0;
    xs.forEach((x, i) => { work += x.e - x.s; if (i > 0) work += Math.max(0, Math.min(driveMin(coords(xs[i - 1]), coords(x), travel), x.s - xs[i - 1].e)); });
    const net = (work - breakMin(work)) / 60;
    if (net > MAX_DAY_H + 1e-9) return { kind: "day", hours: net };
  }
  return null;
}

// Vortag / Folgetag eines Tages: Ende des letzten bzw. Beginn des ersten Einsatzes je Person (Minuten)
export function lawNeighbors(jobs, links, day) {
  const d0 = new Date(`${day}T12:00:00Z`);
  const iso = (n) => new Date(d0.getTime() + n * 86400000).toISOString().slice(0, 10);
  const prev = iso(-1), next = iso(1);
  const byId = {}; (jobs || []).forEach((j) => { if (j.status !== "cancelled") byId[j.id] = j; });
  const prevEnd = {}, nextStart = {};
  (links || []).forEach((l) => {
    const j = byId[l.job_id]; if (!j) return;
    const s = toMin(j.start_time), e = s + (j.duration_min || 0);
    if (j.work_date === prev) prevEnd[l.staff_id] = Math.max(prevEnd[l.staff_id] ?? -1e9, e);
    if (j.work_date === next) nextStart[l.staff_id] = Math.min(nextStart[l.staff_id] ?? 1e9, s);
  });
  return { prevEnd, nextStart, prev, next };
}
