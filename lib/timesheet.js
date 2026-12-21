// "Stundenzettel" for the payroll office (Lohnbuchhaltung / Personalabteilung): one A4 page per person
// and month, made from the stamps (Zeiterfassung), the published plan and the absences.
// Same rules as the employee app ("Zeiten"):
//   Netto = time between Kommen and Gehen minus the legal break (> 6 h: 30 min, > 9 h: 45 min, § 4 ArbZG)
//   Soll  = planned shifts of the published plan (shift length minus 30 min break)
//   Tag GLZ = Netto − Soll; Krank / Urlaub / Fortbildung / Sonstiges count as Soll (no minus)
//   GLZ (Zeitkonto) runs on from the closed months + all days since Zeiterfassung started
// Surcharge hours (no euro amounts – the rates are the payroll office's business):
//   Nacht 22–6 Uhr, Sonntag, Feiertag (nationwide German public holidays)
import { ABSENCE, absenceMap, isNeutral, isSick } from "./absence";
import { walkBalance, monthPayout } from "./overtime";
import { tx, dmy, wdLong, monthName, dec, loc, getLang } from "./i18n";
import { addPrintBar } from "./printBar";

const pad = (n) => String(n).padStart(2, "0");
export const isoOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const WD = ["Sonntag", "Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag"];
export const MONTHS = ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"];
const breakFor = (gross) => (gross > 9 * 60 ? 45 : gross > 6 * 60 ? 30 : 0);
const plannedOf = (s) => { const d = (new Date(s.planned_end) - new Date(s.planned_start)) / 60000; return d > 6 * 60 ? d - 30 : d; };
export const hm = (min, sign = false) => { const neg = min < 0; const a = Math.round(Math.abs(min)); return `${neg ? "−" : sign ? "+" : ""}${pad(Math.floor(a / 60))}:${pad(a % 60)}`; };
const clock = (ts) => { const d = new Date(ts); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const esc = (s) => String(s == null ? "" : s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

// Soll "Vertrag" (feature soll_vertrag): weekly hours ÷ 5 on Monday–Friday that are not a
// public holiday, 0 on weekends and holidays – so the monthly Soll changes with the number of workdays.
// 20.12.2026: Arbeitstage pro Person (staff.work_days, SQL 97; JS-Wochentage 0 = So … 6 = Sa). Leer = Mo–Fr wie bisher.
// Soll pro Arbeitstag = Wochenstunden ÷ Zahl der Arbeitstage (30 h an Mo–Do = 7,5 h). Feiertag an einem Arbeitstag = Soll 0;
// Feiertag an einem freien Tag = ohne Wirkung.
export const DEFAULT_WORK_DAYS = [1, 2, 3, 4, 5];
export const workDaysOf = (v) => {
  const a = Array.isArray(v) ? [...new Set(v.map(Number).filter((n) => Number.isInteger(n) && n >= 0 && n <= 6))] : [];
  return a.length ? a.sort((x, y) => x - y) : DEFAULT_WORK_DAYS;
};
export const contractDailyMin = (weeklyHours, workDays) => (Number(weeklyHours) || 0) * 60 / workDaysOf(workDays).length;
export function isWorkday(iso, workDays) {
  const d = new Date(iso + "T12:00:00"); const wd = d.getDay();
  return workDaysOf(workDays).includes(wd) && !holidaysOf(d.getFullYear())[iso];
}
// Soll of one day: mode "vertrag" -> contract, else the published plan
export function sollOf(mode, weeklyHours, iso, plannedMin, workDays) {
  return mode === "vertrag" ? (isWorkday(iso, workDays) ? contractDailyMin(weeklyHours, workDays) : 0) : plannedMin;
}

// Feiertage des Landes der Firma (Paket D1). <ProductGate> ruft setCountryHolidays() einmal auf:
// Deutschland = wie bisher berechnet; UAE = Liste aus country_holidays (vom Admin eingetragen).
// Ohne Aufruf (z. B. /admin, Terminal) gilt Deutschland – dann ändert sich nichts.
let activeCountry = "DE";
let activeList = {};
export function setCountryHolidays(country, list) {
  activeCountry = country === "AE" ? "AE" : "DE";
  activeList = {};
  (list || []).forEach((h) => { if (h && h.day) activeList[String(h.day).slice(0, 10)] = h.name || "Feiertag"; });
}
export function holidayCountry() { return activeCountry; }
export function holidaysOf(year) {
  if (activeCountry !== "AE") return germanHolidays(year);
  const out = {}; const pre = `${year}-`;
  Object.keys(activeList).forEach((iso) => { if (iso.startsWith(pre)) out[iso] = activeList[iso]; });
  return out;
}

// nationwide public holidays in Germany (state holidays are not included)
export function germanHolidays(year) {
  const a = year % 19, b = Math.floor(year / 100), c = year % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
  const easter = new Date(year, month - 1, day, 12);
  const plus = (n) => { const x = new Date(easter); x.setDate(x.getDate() + n); return isoOf(x); };
  return {
    [`${year}-01-01`]: "Neujahr", [plus(-2)]: "Karfreitag", [plus(0)]: "Ostersonntag", [plus(1)]: "Ostermontag", [`${year}-05-01`]: "Tag der Arbeit",
    [plus(39)]: "Christi Himmelfahrt", [plus(49)]: "Pfingstsonntag", [plus(50)]: "Pfingstmontag", [`${year}-10-03`]: "Tag der Deutschen Einheit",
    [`${year}-12-25`]: "1. Weihnachtstag", [`${year}-12-26`]: "2. Weihnachtstag",
  };
}

// minutes of [a, b) that fall into the windows produced by winOf(dayStart) for each calendar day
function overlap(a, b, winOf) {
  let t = 0;
  for (let d = new Date(a.getFullYear(), a.getMonth(), a.getDate() - 1); d < b; d.setDate(d.getDate() + 1)) {
    (winOf(new Date(d)) || []).forEach(([s, e]) => { const x = Math.max(a, s), y = Math.min(b, e); if (y > x) t += (y - x) / 60000; });
  }
  return t;
}

// all days of one person: { iso: { sessions, gross, pause, worked, planned, daily, absence, labels, night, sunday, holiday } }
export function computeDays({ sessions, shifts, absences, approved, holidaysOf }) {
  const map = {};
  const get = (iso) => map[iso] || (map[iso] = { iso, sessions: [], shifts: [], gross: 0, pause: 0, worked: 0, planned: 0, daily: 0, night: 0, saturday: 0, sunday: 0, holiday: 0 });
  (sessions || []).forEach((s) => get(isoOf(new Date(s.check_in || s.check_out))).sessions.push(s));
  (shifts || []).forEach((s) => get(String(s.shift_date).slice(0, 10)).shifts.push(s));
  const am = absenceMap(absences, approved);
  Object.keys(am).forEach((iso) => { get(iso).absence = am[iso]; });
  Object.values(map).forEach((d) => {
    d.sessions.sort((x, y) => new Date(x.check_in || x.check_out) - new Date(y.check_in || y.check_out));
    d.gross = d.sessions.reduce((t, s) => t + (s.check_in && s.check_out ? (new Date(s.check_out) - new Date(s.check_in)) / 60000 : 0), 0);
    d.pause = breakFor(d.gross);
    d.worked = Math.max(0, d.gross - d.pause);
    d.planned = d.shifts.reduce((t, s) => t + plannedOf(s), 0);
    const credit = d.absence && ABSENCE[d.absence.kind] && ABSENCE[d.absence.kind].credit;
    d.daily = isNeutral(d.absence) ? d.worked : credit ? Math.max(d.worked, d.planned) - d.planned : d.worked - d.planned;
    d.sessions.forEach((s) => {
      if (!s.check_in || !s.check_out) return;
      const a = new Date(s.check_in), b = new Date(s.check_out);
      const n = overlap(a, b, (day) => [[new Date(day.getFullYear(), day.getMonth(), day.getDate(), 22), new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1, 6)]]);
      if (n > 120) d.night += Math.max(0, n - breakFor((b - a) / 60000)); // Nachtarbeit = more than 2 h in 22–6 (§ 2 ArbZG), minus the break
      d.saturday += overlap(a, b, (day) => (day.getDay() === 6 ? [[new Date(day), new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1)]] : []));
      d.sunday += overlap(a, b, (day) => (day.getDay() === 0 ? [[new Date(day), new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1)]] : []));
      d.holiday += overlap(a, b, (day) => (holidaysOf(day.getFullYear())[isoOf(day)] ? [[new Date(day), new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1)]] : []));
    });
    // 20.12.2026: Samstag/Sonntag/Feiertag nur Arbeitszeit – die gesetzliche Pause anteilig abziehen (wie bei Nacht).
    // Anteil = netto ÷ brutto des Tages (z. B. 8:12 Anwesenheit am Sonntag → 7:42 Sonntagsstunden).
    if (d.gross > 0 && d.pause > 0) { const f = d.worked / d.gross; d.saturday *= f; d.sunday *= f; d.holiday *= f; }
  });
  return map;
}

// one person, one month -> data for one page
// places: { iso: "Filiale Nord" } – Einsatzort of the day (Dienstplaner allgemein, published), shown under Information
export function buildSheet({ name, year, month, days, startIso, closedRows, corrected, mobile, covers, mode, weeklyHours, workDays, vacation, overtime, places , startBalance}) {
  const first = `${year}-${pad(month + 1)}-01`;
  const last = isoOf(new Date(year, month + 1, 0));
  const todayIso = isoOf(new Date());
  const EMPTY = { sessions: [], shifts: [], worked: 0, pause: 0, planned: 0, daily: 0, night: 0, saturday: 0, sunday: 0, holiday: 0 };
  // Soll + day difference by the company's rule (plan or contract)
  const evalDay = (iso) => {
    const d = days[iso] || EMPTY;
    const soll = isNeutral(d.absence) ? 0 : sollOf(mode, weeklyHours, iso, d.planned, workDays); // Mutterschutz/Elternzeit: no work obligation
    const credit = d.absence && ABSENCE[d.absence.kind] && ABSENCE[d.absence.kind].credit;
    const netto = credit ? Math.max(d.worked, soll) : d.worked; // paid absence counts as worked time
    return { d, soll, netto, daily: netto - soll };
  };
  // Urlaub / Krank of this year BEFORE the month (workdays only) – for "Stand Monatsanfang"
  let urlaubBefore = 0, krankBefore = 0;
  for (let dt = new Date(year, 0, 1, 12); isoOf(dt) < first; dt.setDate(dt.getDate() + 1)) {
    const iso = isoOf(dt), d = days[iso];
    if (!d || !d.absence || !isWorkday(iso, workDays)) continue;
    if (d.absence.kind === "urlaub") urlaubBefore++;
    if (isSick(d.absence)) krankBefore++;
  }
  // contract mode: the closed months (plan vs. contract) are already inside the day differences
  // plan mode: a closed month adds plan − contract at its end ("Monatsabschluss"); contract mode: already in the days
  const closedMap = {};
  if (mode !== "vertrag") (closedRows || []).forEach((r) => { const k = r.year * 12 + r.month - 1; closedMap[k] = (closedMap[k] || 0) + (Number(r.planned_hours) - Number(r.contract_hours)) * 60; });
  const ckeys = Object.keys(closedMap).map(Number).sort((a, b) => a - b);
  const firstClosedIso = ckeys.length ? `${Math.floor(ckeys[0] / 12)}-${pad((ckeys[0] % 12) + 1)}-01` : null;
  const fromIso = [startIso, firstClosedIso].filter(Boolean).sort()[0] || null;
  const ot = overtime || { mode: "konto", stored: {} };
  const dailyOf = (iso) => (startIso && iso >= startIso && iso < todayIso ? evalDay(iso).daily : 0);
  let glz = walkBalance({ fromIso, untilIso: first, dailyOf, closedOf: (k) => closedMap[k] || 0, mode: ot.mode, stored: ot.stored, start: startBalance }).balance;
  const glzStart = glz;
  const hol = holidaysOf(year);
  const rows = [];
  let coverDays = 0, coverHours = 0;
  let netto = 0, soll = 0, krank = 0, urlaub = 0, night = 0, saturday = 0, sunday = 0, holiday = 0, satDays = 0, sunDays = 0, holDays = 0, nightDays = 0;
  for (let dt = new Date(year, month, 1, 12); isoOf(dt) <= last; dt.setDate(dt.getDate() + 1)) {
    const iso = isoOf(dt), { d, soll: dSoll, netto: dNetto, daily } = evalDay(iso);
    const counts = startIso && iso >= startIso && iso < todayIso;
    if (counts) glz += daily;
    netto += dNetto; soll += dSoll; night += d.night; sunday += d.sunday; holiday += d.holiday;
    saturday += d.saturday;
    if (d.saturday > 0) satDays++; if (d.sunday > 0) sunDays++; if (d.holiday > 0) holDays++; if (d.night > 0) nightDays++;
    // Urlaub / Krank are counted on workdays only
    const workday = workDaysOf(workDays).includes(dt.getDay()) && !hol[iso]; // Urlaub/Krank zählen an den Arbeitstagen der Person
    if (isSick(d.absence) && workday) krank++;
    const covered = covers && covers.has(iso); // eingesprungen (Ersatz für jemanden / Zusatzschicht nach Veröffentlichung)
    if (covered) { coverDays++; coverHours += d.worked || 0; }
    if (d.absence && d.absence.kind === "urlaub" && workday) urlaub++;
    const info = [];
    if (hol[iso]) info.push(tx("Feiertag ({0})", hol[iso])); else if (dt.getDay() === 0 || dt.getDay() === 6) info.push(tx("Wochenende"));
    d.shifts.forEach((s) => info.push(s.shift_label || s.shift_key));
    if (places && places[iso]) info.push(tx("Ort: {0}", places[iso]));
    if (d.absence) info.push(tx(ABSENCE[d.absence.kind].label) + (d.absence.source === "antrag" ? tx(" (Antrag)") : ""));
    if (d.sessions.some((s) => corrected && corrected.has(s.id))) info.push(tx("korrigiert ✎"));
    if (d.sessions.some((s) => mobile && mobile.has(s.id))) info.push(tx("mobil"));
    if (covered) info.push(tx("eingesprungen"));
    const open = d.sessions.find((s) => s.check_in && !s.check_out);
    if (open && Date.now() - new Date(open.check_in).getTime() > 12 * 3600000) info.push(tx("Gehen fehlt"));
    rows.push({
      date: dmy(dt), wd: wdLong(dt.getDay()),
      begin: d.sessions.length ? (d.sessions[0].check_in ? clock(d.sessions[0].check_in) : "?") : "",
      end: d.sessions.length ? (() => { const s = d.sessions[d.sessions.length - 1]; if (!s.check_out) return "?"; const plus = isoOf(new Date(s.check_out)) !== iso ? " (+1)" : ""; return clock(s.check_out) + plus; })() : "",
      multi: d.sessions.length > 1 ? tx("{0} Einträge", d.sessions.length) : "",
      pause: d.sessions.length ? hm(d.pause) : "", netto: hm(dNetto), soll: hm(dSoll),
      day: counts ? hm(daily, true) : "", glz: counts ? hm(glz, true) : "",
      zus: [d.night ? tx("Nacht {0}", hm(d.night)) : "", d.sunday ? tx("Sonntag {0}", hm(d.sunday)) : "", d.holiday ? tx("Feiertag {0}", hm(d.holiday)) : ""].filter(Boolean).join(" · "),
      info: info.join("; "), weekend: dt.getDay() === 0 || dt.getDay() === 6 || !!hol[iso],
    });
  }
  // end of the month: Monatsabschluss (plan mode) and Überstunden-Auszahlung – only once the month is over
  const dayDiff = glz - glzStart;
  const key = year * 12 + month;
  let closedAdj = 0, paidOut = 0;
  if (last < todayIso) {
    closedAdj = closedMap[key] || 0; glz += closedAdj;
    paidOut = monthPayout(ot.mode, glz, ot.stored && ot.stored[key]); glz -= paidOut;
  }
  const avail = vacation ? Number(vacation.entitlement || 0) + Number(vacation.carryover || 0) - urlaubBefore : null;
  return { name, year, month, rows, netto, soll, glzStart, glzEnd: glz, dayDiff, closedAdj, paidOut, otMode: ot.mode, otCode: ot.code || "", krank, urlaub, krankBefore, urlaubBefore, vacCut: vacation && vacation.cut ? vacation.cut : 0, coverDays, coverHours, vacAvailStart: avail, vacAvailEnd: avail == null ? null : avail - urlaub, night, saturday, sunday, holiday, satDays, sunDays, holDays, nightDays };
}

// Zuschläge (optional, set by the Leitung in "Anwesenheit"): per kind either a percentage (the sheet shows the
// hours, payroll calculates) or a fixed amount per day (the sheet shows amount × days). Nothing set = hours only.
export const SURCHARGES = [
  { key: "nacht", label: "Nachtzuschlag (22–6 Uhr)", hours: (s) => s.night, days: (s) => s.nightDays },
  { key: "samstag", label: "Samstagszuschlag", hours: (s) => s.saturday, days: (s) => s.satDays },
  { key: "sonntag", label: "Sonntagszuschlag", hours: (s) => s.sunday, days: (s) => s.sunDays },
  { key: "feiertag", label: "Feiertagszuschlag", hours: (s) => s.holiday, days: (s) => s.holDays },
  { key: "einspringen", label: "Einspringen (Ersatz / Zusatzschicht)", hours: (s) => s.coverHours, days: (s) => s.coverDays },
];
const fmtDays = (n) => dec(String(Math.round(Number(n) * 10) / 10));
const euro = (n) => (Math.round(n * 100) / 100).toLocaleString(loc(), { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " €";
function surchargeRows(s, cfg) {
  if (!cfg) return null; // never set up
  return SURCHARGES.filter((z) => cfg[z.key] && cfg[z.key].mode && cfg[z.key].mode !== "off").map((z) => {
    const c = cfg[z.key], h = z.hours(s), d = z.days(s);
    const total = c.mode === "perDay" ? tx("{0} × {1} Tag(e) = {2}", euro(Number(c.value) || 0), d, euro((Number(c.value) || 0) * d)) : tx("{0} Std. × {1} %", hm(h), dec(String(c.value || 0)));
    return { label: tx(z.label), code: c.code || "", total, used: h > 0 || d > 0 };
  });
}

export function buildTimesheetHtml(sheets, meta) {
  // Paket D2b: Texte zweisprachig (tx, HTML-sicher); deutsches Recht (§ 4 ArbZG, § 17 BEEG, Feiertagsregel) nur für Firmen in Deutschland
  const T = (...a) => esc(tx(...a));
  const de = meta.country !== "AE";
  const page = (s) => `
<section class="page">
  <div class="head">
    <div><div class="org">${esc(meta.orgName || "")}</div><div class="who">${esc(s.name)}</div><div class="what">${T("Stundenzettel {0} {1}", monthName(s.month), s.year)}</div></div>
    <table class="sum"><tr><th>${T("Netto")}</th><th>${T("Soll")}</th><th>${T("Zeitkonto")}</th></tr><tr><td>${hm(s.netto)}</td><td>${hm(s.soll)}</td><td>${hm(s.glzEnd, true)}</td></tr></table>
  </div>
  <div class="boxes">
    <div class="box"><b>${T("Zeitkonto")}</b><div>${T("Stand Monatsanfang")} <span>${hm(s.glzStart, true)}</span></div><div>${T("Veränderung")} <span>${hm(s.dayDiff, true)}</span></div>${s.closedAdj ? `<div>${T("Monatsabschluss (Plan/Vertrag)")} <span>${hm(s.closedAdj, true)}</span></div>` : ""}${s.paidOut ? `<div>${T("Ausgezahlt")} <span>${hm(-s.paidOut, true)}</span></div>` : ""}<div class="end">${T("Stand Monatsende")} <span>${hm(s.glzEnd, true)}</span></div></div>
    <div class="box"><b>${T("Urlaub")}</b>${s.vacAvailStart == null ? `<div>${T("Genommen (Werktage)")} <span>${s.urlaub}</span></div><div class="sm">${T("Urlaubsanspruch nicht eingetragen")}</div>` : `${s.vacCut ? `<div class="sm">${de ? T("Anspruch gekürzt (Elternzeit, § 17 BEEG)") : T("Anspruch gekürzt (Elternzeit)")} <span>−${fmtDays(s.vacCut)}</span></div>` : ""}<div>${T("Verfügbar Monatsanfang")} <span>${fmtDays(s.vacAvailStart)}</span></div><div>${T("Genommen")} <span>${s.urlaub ? "−" + s.urlaub : "0"}</span></div><div class="end">${T("Verfügbar Monatsende")} <span>${fmtDays(s.vacAvailEnd)}</span></div>`}</div>
    <div class="box"><b>${T("Krankheit")}</b><div>${T("Stand Monatsanfang")} <span>${s.krankBefore}</span></div><div>${T("Veränderung")} <span>${s.krank}</span></div><div class="end">${T("Stand Monatsende")} <span>${s.krankBefore + s.krank}</span></div>${s.coverDays ? `<div>${T("Eingesprungen")} <span>${T("{0} Tag(e)", s.coverDays)}</span></div>` : ""}</div>
    ${meta.noSurcharges || (meta.surcharges && !surchargeRows(s, meta.surcharges).length) ? "" : `<div class="box"><b>${T("Zuschlagsstunden")}</b><div>${T("Nacht (22–6 Uhr)")} <span>${hm(s.night)}</span></div><div>${T("Sonntag")} <span>${T("{0} Tag(e)", s.sunDays)} · ${hm(s.sunday)}</span></div><div>${T("Feiertag")} <span>${T("{0} Tag(e)", s.holDays)} · ${hm(s.holiday)}</span></div></div>`}
  </div>
  <table class="days">
    <thead><tr><th>${T("Datum")}</th><th>${T("Wochentag")}</th><th>${T("Beginn")}</th><th>${T("Ende")}</th><th>${T("Pause")}</th><th>${T("Netto")}</th><th>${T("Soll")}</th><th>${T("Tag")}</th><th>${T("Zeitkonto")}</th>${meta.noSurcharges ? "" : `<th>${T("Zuschläge")}</th>`}<th>${T("Information")}</th></tr></thead>
    <tbody>${s.rows.map((r) => `<tr class="${r.weekend ? "we" : ""}"><td>${r.date}</td><td>${r.wd}</td><td>${r.begin}</td><td>${r.end}${r.multi ? `<div class="sm">${r.multi}</div>` : ""}</td><td>${r.pause}</td><td class="b">${r.netto}</td><td>${r.soll}</td><td>${r.day}</td><td>${r.glz}</td>${meta.noSurcharges ? "" : `<td class="sm">${esc(r.zus)}</td>`}<td class="sm">${esc(r.info)}</td></tr>`).join("")}</tbody>
    <tfoot><tr><td colspan="5">${T("Summe {0} {1}", monthName(s.month), s.year)}</td><td class="b">${hm(s.netto)}</td><td>${hm(s.soll)}</td><td>${hm(s.dayDiff, true)}</td><td>${hm(s.glzEnd, true)}</td><td colspan="${meta.noSurcharges ? 1 : 2}"></td></tr></tfoot>
  </table>
  ${(() => { const zr = (surchargeRows(s, meta.surcharges) || []).concat(s.paidOut ? [{ label: T("Überstunden ausgezahlt"), code: s.otCode, total: T("{0} Std.", hm(s.paidOut)) }] : []); return zr && zr.length ? `<table class="zus"><thead><tr><th>${T("Zuschläge")}</th><th>${T("Code")}</th><th>${T("Gesamt")}</th></tr></thead><tbody>${zr.map((z) => `<tr><td>${esc(z.label)}</td><td>${esc(z.code)}</td><td>${esc(z.total)}</td></tr>`).join("")}</tbody></table>` : ""; })()}
  <div class="foot">${de ? T("Netto = Anwesenheit laut Zeiterfassung minus gesetzliche Pause (§ 4 ArbZG).") : T("Netto = Anwesenheit laut Zeiterfassung minus Pause.")} ${meta.mode === "vertrag" ? T("Soll = Vertrag (Wochenstunden ÷ 5 an Werktagen Mo–Fr ohne Feiertage).") : T("Soll = veröffentlichter Dienstplan.")} ${T("Urlaub/Krank/Fortbildung zählen als Arbeitszeit (Netto = Soll).")} ${de ? T("Nachtstunden: nur Nachtarbeit (mehr als 2 Std. zwischen 22 und 6 Uhr), ohne Pause. Feiertage: bundesweit + Oster-/Pfingstsonntag.") : T("Feiertage: UAE (eingetragene Liste).")} ${T("Erstellt am {0} · Dienstplaner", new Date().toLocaleDateString(loc()))}</div>
</section>`;
  return `<!doctype html><html lang="${getLang()}"><head><meta charset="utf-8"><title>${T("Stundenzettel {0} {1}", monthName(meta.month), meta.year)}</title><style>
@page { size: A4 portrait; margin: 10mm; }
* { box-sizing: border-box; } body { font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif; color: #1B2433; margin: 0; }
.page { page-break-after: always; padding: 4mm 2mm; } .page:last-child { page-break-after: auto; }
.head { display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 8px; }
.org { font-size: 11px; color: #5B6578; } .who { font-size: 18px; font-weight: 750; } .what { font-size: 14px; font-weight: 650; }
.sum th { font-size: 10px; color: #5B6578; font-weight: 600; padding: 0 8px; text-align: right; } .sum td { font-size: 14px; font-weight: 700; padding: 0 8px; text-align: right; }
.boxes { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 8px; margin: 6px 0 10px; }
.box { border: 1px solid #D9DEE7; border-radius: 8px; padding: 6px 8px; font-size: 11px; } .box b { display: block; margin-bottom: 3px; font-size: 12px; }
.box div { display: flex; justify-content: space-between; padding: 1px 0; } .box .end { border-top: 1px solid #D9DEE7; margin-top: 2px; font-weight: 700; }
table.days { width: 100%; border-collapse: collapse; font-size: 9.5px; }
.days th { text-align: left; border-bottom: 1.5px solid #1B2433; padding: 3px 3px; font-size: 9px; }
.days td { border-bottom: 1px solid #E3E7EE; padding: 2.5px 3px; vertical-align: top; white-space: nowrap; }
.days td.sm, .days .sm { font-size: 8.5px; color: #4B5568; white-space: normal; } .days td.b { font-weight: 700; }
.days tr.we td { background: #F3F5F9; } .days tfoot td { border-top: 1.5px solid #1B2433; font-weight: 700; padding-top: 4px; }
.foot { margin-top: 8px; font-size: 8.5px; color: #6B7588; }
table.zus { width: 100%; border-collapse: collapse; font-size: 10.5px; margin-top: 10px; }
.zus th { text-align: left; border-bottom: 1.5px solid #1B2433; padding: 3px 4px; } .zus td { border-bottom: 1px solid #E3E7EE; padding: 4px; }
.zus th:last-child, .zus td:last-child { text-align: right; }
.bar { position: sticky; top: 0; background: #12485A; color: #fff; padding: 10px 14px; display: flex; gap: 10px; align-items: center; font-size: 14px; }
.bar button { border: 0; border-radius: 10px; padding: 8px 14px; font-weight: 650; cursor: pointer; }
@media print { .bar { display: none; } }
</style></head><body>
<div class="bar"><button onclick="window.print()">${T("Drucken / Als PDF speichern")}</button><span>${T("{0} Stundenzettel · {1} {2}", sheets.length, monthName(meta.month), meta.year)}</span></div>
${sheets.map(page).join("")}
<script>window.addEventListener("load", function () { setTimeout(function () { try { window.focus(); window.print(); } catch (e) {} }, 400); });</script>
</body></html>`;
}

// print right on top of the page (hidden frame); iPhone/iPad: new tab
export function openHtmlPrint(html) {
  const ios = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  if (ios) { const w = window.open("", "_blank"); if (!w) return false; w.document.open(); w.document.write(html); w.document.close(); addPrintBar(w); return true; }
  const old = document.getElementById("stundenzettel-print-frame"); if (old) old.remove();
  const f = document.createElement("iframe");
  f.id = "stundenzettel-print-frame"; f.setAttribute("aria-hidden", "true"); f.tabIndex = -1;
  f.style.cssText = "position:fixed;left:-12000px;top:0;width:900px;height:1200px;border:0;opacity:0;pointer-events:none;";
  f.srcdoc = html; document.body.appendChild(f);
  return true;
}
