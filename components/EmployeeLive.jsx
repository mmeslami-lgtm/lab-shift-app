"use client";

import React, { useContext, useEffect, useMemo, useState } from "react";
import { CalendarDays, Users, FileText, Clock, Gift, ChevronLeft, ChevronRight, Sunrise, Sunset, Moon, MapPin, Truck, Receipt } from "lucide-react";
import { OrgContext } from "../lib/orgContext";
import EmployeeWishes from "./EmployeeWishes";
import EmployeeTimes from "./EmployeeTimes";
import { MyExpenses } from "./SpesenView";
import EmployeeRequests from "./EmployeeRequests";
import EmployeeJobs from "./EmployeeJobs";
import EmployeeTrips from "./EmployeeTrips";
import StampReminder from "./StampReminder";
import ScanStamp from "./ScanStamp";
import MobileStamp from "./MobileStamp";
import Schulung from "./Schulung";
import { withPlaceCodes, routeHref } from "../lib/locations";
import { mapsHref } from "../lib/maps";
import { tx, monthName, dayMonth, dec } from "../lib/i18n";

// ---------------------------------------------------------------------------------------------
// Employee app on REAL data. Reads only what the database rules allow for this login:
//   * the published shifts of the company (shift_definitions + scheduled_shifts, status 'published')
//   * the names of the team (team_directory)
// Requests, times and wishes are still being connected and show a note for now.
// ---------------------------------------------------------------------------------------------

const INK = "#1B2433";
const PRIMARY = "#243B6B";
const PAPER = "#E9EEF8";
const MUTED = "#6B7588";
const LINE = "#D9DEE7";
const GRID_HEAD = ["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"];

// Colours are handed out in the order the supervisor listed the shifts.
const PALETTE = [
  { solid: "#F2B544", soft: "#FFF1D2", ink: "#7A4E00" },
  { solid: "#D9586F", soft: "#FCE5EA", ink: "#8A2A3E" },
  { solid: "#3D4BA8", soft: "#E3E6F8", ink: "#222C7E" },
  { solid: "#2F9E8F", soft: "#DDF3EF", ink: "#17625A" },
  { solid: "#8E5CC9", soft: "#EDE3F8", ink: "#4F2A82" },
  { solid: "#E07B39", soft: "#FCE9DA", ink: "#8A4313" },
  { solid: "#6B8E23", soft: "#EAF1D8", ink: "#3D5210" },
];

const pad = (n) => String(n).padStart(2, "0");
const isoOf = (y, m, d) => `${y}-${pad(m + 1)}-${pad(d)}`;
const daysIn = (y, m) => new Date(y, m + 1, 0).getDate();
const hhmm = (t) => String(t || "").slice(0, 5);
const toMin = (t) => { const [h, m] = String(t).split(":"); return (+h || 0) * 60 + (+m || 0); };
const parseIso = (s) => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); };
const fmtH = (h) => dec(h.toFixed(1));

function shiftIcon(def) {
  if (def.requires_rest_after) return Moon;
  const s = toMin(def.start_time), e = toMin(def.end_time);
  if (e <= s) return Moon;
  return s < 11 * 60 ? Sunrise : Sunset;
}
function netHours(def) {
  const s = toMin(def.start_time); let e = toMin(def.end_time); if (e <= s) e += 1440;
  return Math.max(0, (e - s - 30) / 60);
}
// short unique code per shift for the calendar cells
function makeCodes(defs) {
  const used = new Set(); const codes = {};
  defs.forEach((d) => {
    const letters = String(d.label || "").replace(/[^A-Za-zÄÖÜäöüß]/g, "").toUpperCase();
    let len = 1, code = letters.slice(0, 1) || "X";
    while (used.has(code) && len < letters.length) { len++; code = letters.slice(0, len); }
    let n = 2; const base = code; while (used.has(code)) { code = base + n; n++; }
    used.add(code); codes[d.key] = code;
  });
  return codes;
}

const navBtn = { width: 34, height: 34, borderRadius: 12, border: `1px solid ${LINE}`, background: "#fff", display: "grid", placeItems: "center", color: INK, cursor: "pointer", padding: 0 };
const Card = ({ children, style }) => <div style={{ background: "#fff", borderRadius: 20, padding: 16, border: "1px solid #A9BBDA", boxShadow: "0 6px 18px -12px rgba(36,59,107,.35)", ...style }}>{children}</div>;

// Einsatzort of a shift (Mehrere Standorte): code, name, address and „Route“ (opens the maps app of the phone)
function PlaceLine({ place, dark }) {
  if (!place) return null;
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 10, marginTop: 10, padding: "8px 10px", borderRadius: 12, background: dark ? "rgba(255,255,255,0.12)" : "#F3F5F8" }}>
      {place.code && <span style={{ flex: "none", fontSize: 12, fontWeight: 800, padding: "2px 7px", borderRadius: 6, border: `1.5px solid ${dark ? "#FFFFFF" : "#1B2433"}` }}>{place.code}</span>}
      <div style={{ flex: 1, minWidth: 0, fontSize: 13 }}>
        <div style={{ fontWeight: 700 }}>📍 {place.name}</div>
        {place.address && <div style={{ opacity: 0.75, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{place.address}</div>}
      </div>
      {place.address && <a href={routeHref(place)} target="_blank" rel="noopener noreferrer" style={{ flex: "none", fontSize: 13, fontWeight: 700, padding: "6px 12px", borderRadius: 999, background: dark ? "#FFFFFF" : "#1B2433", color: dark ? "#1B2433" : "#FFFFFF", textDecoration: "none" }}>{tx("Route")}</a>}
    </div>
  );
}

export default function EmployeeLive() {
  const org = useContext(OrgContext);
  const now = useMemo(() => new Date(), []);
  const todayIso = isoOf(now.getFullYear(), now.getMonth(), now.getDate());
  // Touren D3b: Firmen mit „touren“ bekommen den Reiter „Einsätze“ (My jobs) und starten dort; alle anderen unverändert
  const hasTouren = (org.products || []).includes("touren");
  // 21.12.2026: Reiter merken (sessionStorage), damit Neuladen (↻ oder automatisch beim Zurückkehren) auf demselben Reiter bleibt
  const [tab, setTabRaw] = useState(() => { try { return sessionStorage.getItem("dg_emp_tab") || (hasTouren ? "jobs" : "plan"); } catch (e) { return hasTouren ? "jobs" : "plan"; } });
  const setTab = (k) => { setTabRaw(k); try { sessionStorage.setItem("dg_emp_tab", k); } catch (e) { /* egal */ } };
  // Touren-Fahrer:in (23.11.2026): Reiter „Fahrten“ nur, wenn my_trips „is_driver“ meldet – bei Fehlern einfach kein Reiter
  const [trips, setTrips] = useState(null);
  useEffect(() => {
    if (!hasTouren) return undefined;
    let alive = true;
    org.supabase.rpc("my_trips", { p_org: org.orgId }).then((r) => { if (alive && !r.error && r.data && r.data.is_driver) setTrips(r.data); }, () => {});
    return () => { alive = false; };
  }, [hasTouren, org.supabase, org.orgId]);
  // Touren (24.11.2026): eigene Einsätze im Kalender „Plan“ (Monat) und als nächster Einsatz oben – my_jobs_range (56)
  const [tJobs, setTJobs] = useState([]); // Einsätze im angezeigten Monat
  const [tNext, setTNext] = useState(null); // nächster Einsatz ab jetzt (bis 60 Tage)
  const [scanOpen, setScanOpen] = useState(false); // "📷 Stempeln": camera inside the app
  const [mobilOpen, setMobilOpen] = useState(false);
  const [schulung, setSchulung] = useState(false); // 🎓 Schulung (free, no AI) // "Mobil stempeln" (company feature mobil_stempeln)
  const mobil = (org.features || []).includes("mobil_stempeln");
  // Mehrere Standorte (released in /admin + switched on by the company): wishes only for the shifts of the places
  const multiPlaces = ["einsatzorte_standorte", "einsatzorte"].every((k) => (org.features || []).includes(k));
  // 21.12.2026 (Skript 98): „Ausgaben“ nur, wenn die Firma Spesen-Einreichen hat UND die Leitung diese Person ausgewählt hat
  const [canSpesen, setCanSpesen] = useState(false);
  useEffect(() => {
    if (!org.staffId || !(org.products || []).includes("spesen") || !(org.features || []).includes("spesen_mitarbeiter")) { setCanSpesen(false); return; }
    let on = true;
    org.supabase.rpc("is_spesen_submitter", { o: org.orgId }).then((r) => { if (on) setCanSpesen(!r.error && r.data === true); });
    return () => { on = false; };
  }, [org.supabase, org.orgId, org.staffId, org.products, org.features]);
  const [view, setView] = useState({ y: now.getFullYear(), m: now.getMonth() });
  const [selIso, setSelIso] = useState(todayIso);
  const [teamMode, setTeamMode] = useState("people");
  const [defs, setDefs] = useState(null);
  const [people, setPeople] = useState([]);
  const [myMonth, setMyMonth] = useState({});   // iso -> shift key, for the viewed month
  const [nextShift, setNextShift] = useState(undefined);
  const [myPlaces, setMyPlaces] = useState({}); // Mehrere Standorte: iso -> { name, code, address } (published only)
  const [dayShifts, setDayShifts] = useState([]); // all published shifts on the selected day
  const [myChanges, setMyChanges] = useState({});   // iso -> [{ key, kind }] changes of MY shifts that have not happened yet
  const [error, setError] = useState("");
  const [closedDays, setClosedDays] = useState(new Set()); // iso dates the whole company is closed (Betriebsschließung)
  const [halfDays, setHalfDays] = useState({}); // iso date -> "am" (nur vormittags) / "pm" (nur nachmittags)

  const sb = org.supabase;
  const my = org.staffId;

  // static data: shift kinds + team names
  useEffect(() => {
    (async () => {
      let d = await sb.from("shift_definitions").select("key, label, start_time, end_time, requires_rest_after, sort_order, active, location_id").eq("org_id", org.orgId).order("sort_order");
      if (d.error) d = await sb.from("shift_definitions").select("key, label, start_time, end_time, requires_rest_after, sort_order, active").eq("org_id", org.orgId).order("sort_order"); // script 32 not run
      const p = await sb.from("team_directory").select("id, name").eq("org_id", org.orgId);
      if (d.error || p.error) { setError((d.error || p.error).message); return; }
      // Mehrere Standorte: shift names with the code of their place („N1 · Früh“)
      const wl = d.data.some((x) => x.location_id) ? await sb.from("work_locations").select("id, code").eq("org_id", org.orgId) : null;
      setDefs(withPlaceCodes(d.data, wl && !wl.error ? wl.data : [])); setPeople(p.data);
    })();
  }, [sb, org.orgId]);

  // my published shifts in the viewed month
  useEffect(() => {
    if (!my) return;
    (async () => {
      const from = isoOf(view.y, view.m, 1);
      const nx = new Date(view.y, view.m + 1, 1);
      const to = isoOf(nx.getFullYear(), nx.getMonth(), 1);
      const r = await sb.from("scheduled_shifts").select("shift_date, shift_key").eq("org_id", org.orgId).eq("staff_id", my).eq("status", "published").gte("shift_date", from).lt("shift_date", to);
      if (r.error) { setError(r.error.message); return; }
      const map = {}; r.data.forEach((x) => { map[x.shift_date] = x.shift_key; });
      setMyMonth(map);
    })();
  }, [sb, org.orgId, my, view]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      let r = await sb.from("month_closures").select("days, am_days, pm_days").eq("org_id", org.orgId).eq("year", view.y).eq("month", view.m + 1);
      if (r.error) r = await sb.from("month_closures").select("days").eq("org_id", org.orgId).eq("year", view.y).eq("month", view.m + 1);
      const o = await sb.from("organizations").select("half_day_config").eq("id", org.orgId);
      if (cancelled) return;
      const row = !r.error && r.data && r.data[0] ? r.data[0] : {}; // table missing (script 10 not run) = nothing closed
      const closed = new Set((row.days || []).map((d) => isoOf(view.y, view.m, Number(d))));
      setClosedDays(closed);
      const weekly = (!o.error && o.data && o.data[0] && o.data[0].half_day_config && o.data[0].half_day_config.weekdays) || {};
      const half = {};
      const last = new Date(view.y, view.m + 1, 0).getDate();
      for (let d = 1; d <= last; d++) {
        const iso = isoOf(view.y, view.m, d);
        if (closed.has(iso)) continue;
        if ((row.am_days || []).includes(d)) half[iso] = "am";
        else if ((row.pm_days || []).includes(d)) half[iso] = "pm";
        else if (weekly[new Date(view.y, view.m, d).getDay()]) half[iso] = weekly[new Date(view.y, view.m, d).getDay()];
      }
      setHalfDays(half);
    })();
    return () => { cancelled = true; };
  }, [sb, org.orgId, view]);

  // Mehrere Standorte (Dienstplaner allgemein): the place is part of my published shift – for the viewed month and the next weeks
  useEffect(() => {
    if (!my) return undefined;
    let alive = true;
    (async () => {
      const from = [isoOf(view.y, view.m, 1), todayIso].sort()[0];
      const nx = new Date(view.y, view.m + 1, 1); const soon = new Date(); soon.setDate(soon.getDate() + 62);
      const to = [isoOf(nx.getFullYear(), nx.getMonth(), 1), isoOf(soon.getFullYear(), soon.getMonth(), soon.getDate())].sort()[1];
      const r = await sb.from("scheduled_shifts").select("shift_date, location_id").eq("org_id", org.orgId).eq("staff_id", my).eq("status", "published").not("location_id", "is", null).gte("shift_date", from).lt("shift_date", to);
      if (!alive || r.error || !r.data || !r.data.length) { if (alive) setMyPlaces({}); return; } // one place / script 32 not run: nothing shown
      const l = await sb.from("work_locations").select("id, name, code, address").eq("org_id", org.orgId);
      const byId = Object.fromEntries(((!l.error && l.data) || []).map((x) => [x.id, x]));
      const m = {}; r.data.forEach((x) => { if (byId[x.location_id]) m[String(x.shift_date).slice(0, 10)] = byId[x.location_id]; });
      if (alive) setMyPlaces(m);
    })();
    return () => { alive = false; };
  }, [sb, org.orgId, my, view, todayIso]);

  // Touren: Einsätze im Monat + nächster Einsatz (bei Fehler einfach keine – der Kalender bleibt wie bisher)
  useEffect(() => {
    if (!hasTouren) return undefined;
    let alive = true;
    const from = isoOf(view.y, view.m, 1), to = isoOf(view.y, view.m, daysIn(view.y, view.m));
    sb.rpc("my_jobs_range", { p_org: org.orgId, p_from: from, p_to: to }).then((r) => { if (alive) setTJobs(!r.error && Array.isArray(r.data) ? r.data : []); }, () => {});
    return () => { alive = false; };
  }, [hasTouren, sb, org.orgId, view]);
  useEffect(() => {
    if (!hasTouren) return undefined;
    let alive = true;
    const soon = new Date(); soon.setDate(soon.getDate() + 60);
    sb.rpc("my_jobs_range", { p_org: org.orgId, p_from: todayIso, p_to: isoOf(soon.getFullYear(), soon.getMonth(), soon.getDate()) }).then((r) => {
      if (!alive || r.error || !Array.isArray(r.data)) return;
      const n = new Date(); const nowMin = n.getHours() * 60 + n.getMinutes();
      const toM = (t) => { const [h, m] = String(t).split(":"); return (+h || 0) * 60 + (+m || 0); };
      setTNext(r.data.find((j) => j.work_date > todayIso || toM(j.start_time) + (j.duration_min || 0) > nowMin) || null);
    }, () => {});
    return () => { alive = false; };
  }, [hasTouren, sb, org.orgId, todayIso]);

  // my next shift from today on
  useEffect(() => {
    if (!my) { setNextShift(null); return; }
    (async () => {
      const r = await sb.from("scheduled_shifts").select("shift_date, shift_key").eq("org_id", org.orgId).eq("staff_id", my).eq("status", "published").gte("shift_date", todayIso).order("shift_date").limit(3);
      if (r.error) { setError(r.error.message); return; }
      setNextShift(r.data[0] || null);
    })();
  }, [sb, org.orgId, my, todayIso]);

  // changes of my own shifts (new / extra / cancelled) from today on. Only date + shift + kind: never who was
  // replaced and never the reason.
  useEffect(() => {
    if (!my) return;
    (async () => {
      const r = await sb.from("my_shift_changes").select("change_date, shift_key, kind").eq("org_id", org.orgId).gte("change_date", todayIso);
      if (r.error) return; // view is created by changes-schema.sql; the app works without it
      const m = {}; r.data.forEach((c) => { (m[c.change_date] = m[c.change_date] || []).push({ key: c.shift_key, kind: c.kind }); });
      setMyChanges(m);
    })();
  }, [sb, org.orgId, my, todayIso]);

  // everyone's shifts on the selected day (team tab)
  useEffect(() => {
    (async () => {
      const r = await sb.from("scheduled_shifts").select("staff_id, shift_key").eq("org_id", org.orgId).eq("status", "published").eq("shift_date", selIso);
      if (r.error) { setError(r.error.message); return; }
      setDayShifts(r.data);
    })();
  }, [sb, org.orgId, selIso]);

  const defByKey = useMemo(() => { const m = {}; (defs || []).forEach((d) => { m[d.key] = d; }); return m; }, [defs]);
  const shownDefs = useMemo(() => (defs || []).filter((d) => d.active !== false), [defs]);
  const codes = useMemo(() => makeCodes(shownDefs), [shownDefs]);
  const styleOf = (key) => { const i = Math.max(0, shownDefs.findIndex((d) => d.key === key)); return PALETTE[i % PALETTE.length]; };
  const nameOf = (id) => (people.find((p) => p.id === id) || {}).name || tx("Unbekannt");

  const grid = useMemo(() => {
    const lead = (new Date(view.y, view.m, 1).getDay() + 6) % 7;
    const cells = []; for (let i = 0; i < lead; i++) cells.push(null);
    for (let d = 1; d <= daysIn(view.y, view.m); d++) cells.push(d);
    return cells;
  }, [view]);
  function shiftMonth(delta) { setView((v) => { const dt = new Date(v.y, v.m + delta, 1); return { y: dt.getFullYear(), m: dt.getMonth() }; }); }
  function moveSel(delta) {
    const dt = parseIso(selIso); dt.setDate(dt.getDate() + delta);
    setSelIso(isoOf(dt.getFullYear(), dt.getMonth(), dt.getDate())); setView({ y: dt.getFullYear(), m: dt.getMonth() });
  }

  function DayStrip({ def }) {
    const s = toMin(def.start_time), e = toMin(def.end_time);
    const segs = e > s ? [[s, e]] : [[s, 1440], [0, e]];
    const col = styleOf(def.key).solid;
    return (
      <div>
        <div style={{ position: "relative", height: 10, borderRadius: 10, background: "rgba(255,255,255,.18)" }}>
          {segs.map(([a, b], i) => <div key={i} style={{ position: "absolute", left: `${(a / 1440) * 100}%`, width: `${((b - a) / 1440) * 100}%`, top: 0, bottom: 0, background: col, borderRadius: 10 }} />)}
        </div>
        <div style={{ display: "flex", justifyContent: "space-between", fontSize: 10, marginTop: 5, opacity: 0.7 }}><span>0</span><span>6</span><span>12</span><span>18</span><span>24</span></div>
      </div>
    );
  }
  const relDay = (iso) => {
    if (iso === todayIso) return tx("Heute");
    const t = parseIso(todayIso); t.setDate(t.getDate() + 1);
    if (iso === isoOf(t.getFullYear(), t.getMonth(), t.getDate())) return tx("Morgen");
    const d = parseIso(iso); return dayMonth(d, { weekday: "short", month: "short" });
  };

  const selDate = parseIso(selIso);
  const selKey = myMonth[selIso];
  const tByIso = {}; tJobs.forEach((j) => { (tByIso[j.work_date] = tByIso[j.work_date] || []).push(j); });
  const tEnd = (j) => { const [h, m] = String(j.start_time).split(":"); const e = ((+h || 0) * 60 + (+m || 0) + (j.duration_min || 0)) % 1440; return `${String(Math.floor(e / 60)).padStart(2, "0")}:${String(e % 60).padStart(2, "0")}`; };
  const tHours = tJobs.reduce((a, j) => a + (j.duration_min || 0) / 60, 0);
  const monthHours = Object.values(myMonth).reduce((sum, k) => sum + (defByKey[k] ? netHours(defByKey[k]) : 0), 0) + tHours;
  const TCOL = { soft: "#DCE8FB", solid: "#2F80ED", ink: "#1E4E9A" }; // Farbe für Touren-Einsätze
  const tabs = [...(hasTouren ? [["jobs", tx("Einsätze"), MapPin]] : []), ...(trips ? [["trips", tx("Fahrten"), Truck]] : []), ["plan", tx("Plan"), CalendarDays], ["team", tx("Team"), Users], ["requests", tx("Anträge"), FileText], ["time", tx("Zeiten"), Clock], ...(canSpesen ? [["spesen", tx("Ausgaben"), Receipt]] : []), ["wishes", tx("Wünsche"), Gift]];
  // gemerkter Reiter gibt es (nicht mehr)? Nach kurzer Wartezeit (Fahrten/Ausgaben laden nach) zurück zum Start-Reiter
  const tabKeys = tabs.map((t) => t[0]).join(",");
  useEffect(() => {
    if (tabKeys.split(",").includes(tab)) return undefined;
    const t = setTimeout(() => setTab(hasTouren ? "jobs" : "plan"), 2500);
    return () => clearTimeout(t);
  }, [tab, tabKeys, hasTouren]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div dir="ltr" style={{ background: PAPER, color: INK, fontFamily: "system-ui, -apple-system, 'Segoe UI', sans-serif", minHeight: "100vh", paddingBottom: 96 }}>
      <style>{`.tn{font-variant-numeric:tabular-nums} button:focus-visible{outline:2px solid ${PRIMARY};outline-offset:2px}`}</style>
      <div style={{ maxWidth: 440, margin: "0 auto", padding: "20px 16px 0" }}>

        {/* 30.11.2026: name/e-mail may be long (account without a person) – it is cut with „…“, the buttons always stay on screen */}
        <div data-emp-head style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 8, marginBottom: 14 }}>
          <div style={{ flex: "1 1 auto", minWidth: 0 }}>
            <div style={{ fontSize: 13, color: MUTED, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{org.orgName}</div>
            {(() => { const nm = (people.find((p) => p.id === my) || {}).name; const label = nm || org.session.user.email; return (
              <div title={label} style={{ fontSize: nm ? 22 : 16, fontWeight: 700, letterSpacing: -0.3, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{label}</div>
            ); })()}
          </div>
          <div style={{ display: "flex", gap: 6, flexShrink: 0 }}>
            {org.switchArea && <button onClick={org.switchArea} data-switch-area aria-label={tx("Bereich wechseln")} style={{ border: "1.5px solid #9AAED0", borderRadius: 12, background: "#fff", color: INK, fontSize: 14, fontWeight: 600, padding: "9px 10px", cursor: "pointer" }}>⇄</button>}
            <button onClick={() => window.location.reload()} aria-label={tx("Aktualisieren")} title={tx("Aktualisieren")} data-emp-reload style={{ border: "1.5px solid #9AAED0", borderRadius: 12, background: "#fff", color: INK, fontSize: 15, fontWeight: 700, padding: "9px 11px", cursor: "pointer" }}>↻</button>
            <button onClick={() => setSchulung(true)} aria-label={tx("Schulung und Hilfe")} style={{ border: "1.5px solid #9AAED0", borderRadius: 12, background: "#fff", color: INK, fontSize: 14, fontWeight: 600, padding: "9px 10px", cursor: "pointer", whiteSpace: "nowrap" }}>{tx("🎓 Hilfe")}</button>
            <button onClick={() => sb.auth.signOut()} style={{ border: "1.5px solid #9AAED0", borderRadius: 12, background: "#fff", color: INK, fontSize: 14, fontWeight: 600, padding: "9px 10px", cursor: "pointer", whiteSpace: "nowrap" }}>{tx("Abmelden")}</button>
          </div>
        </div>

        {error && <Card style={{ background: "#FCE5EA", color: "#8A2A3E", fontSize: 13, marginBottom: 12 }}>{tx("Fehler beim Laden:")} {tx(error)}</Card>}
        {!my && <Card style={{ background: "#FFF1D2", color: "#7A4E00", fontSize: 14, marginBottom: 12 }}>{tx("Dein Konto ist noch keiner Person zugeordnet. Die Leitung muss das einrichten, dann siehst du deine Schichten.")}</Card>}

        {tab === "plan" && (
          <>
            {my && nextShift !== undefined && (
              <div style={{ background: PRIMARY, color: "#fff", borderRadius: 22, padding: "18px 18px 16px", marginBottom: 18 }}>
                {nextShift && defByKey[nextShift.shift_key] ? (() => {
                  const def = defByKey[nextShift.shift_key]; const Icon = shiftIcon(def);
                  return (
                    <>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start" }}>
                        <div>
                          <div style={{ fontSize: 13, opacity: 0.75 }}>{tx("Deine nächste Schicht ·")} {relDay(nextShift.shift_date)}
                            {(myChanges[nextShift.shift_date] || []).some((c) => c.key === nextShift.shift_key && c.kind !== "cancelled") && <span style={{ marginLeft: 8, background: "#F59E0B", color: "#1B2433", borderRadius: 999, padding: "2px 8px", fontSize: 11, fontWeight: 700 }}>{tx("Geändert")}</span>}
                          </div>
                          <div style={{ fontSize: 26, fontWeight: 700, marginTop: 4, letterSpacing: -0.4 }}>{def.label}</div>
                        </div>
                        <div style={{ width: 40, height: 40, borderRadius: 14, background: styleOf(def.key).solid, display: "grid", placeItems: "center", color: INK }}><Icon size={22} /></div>
                      </div>
                      <div className="tn" style={{ fontSize: 34, fontWeight: 700, margin: "10px 0 14px", letterSpacing: -0.8 }}>{hhmm(def.start_time)} – {hhmm(def.end_time)}</div>
                      <DayStrip def={def} />
                      <PlaceLine place={myPlaces[nextShift.shift_date]} dark />
                    </>
                  );
                })() : hasTouren && tNext ? (
                  <>
                    <div style={{ fontSize: 13, opacity: 0.75 }}>{tx("Dein nächster Einsatz")} · {relDay(tNext.work_date)}</div>
                    <div className="tn" style={{ fontSize: 34, fontWeight: 700, margin: "6px 0 4px", letterSpacing: -0.8 }}>{tNext.start_time} – {tEnd(tNext)}</div>
                    <div style={{ fontSize: 17, fontWeight: 650 }}>{tNext.customer}</div>
                    <div style={{ fontSize: 14, opacity: 0.85, marginTop: 2 }}>{tNext.address}</div>
                  </>
                ) : <div style={{ fontSize: 15 }}>{hasTouren ? tx("Noch kein Einsatz geplant.") : tx("Für dich ist noch keine Schicht veröffentlicht.")}</div>}
              </div>
            )}

            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 10 }}>
              <button aria-label={tx("Vorheriger Monat")} onClick={() => shiftMonth(-1)} style={navBtn}><ChevronLeft size={18} /></button>
              <div style={{ fontSize: 17, fontWeight: 650 }}>{monthName(view.m)} {view.y}</div>
              <button aria-label={tx("Nächster Monat")} onClick={() => shiftMonth(1)} style={navBtn}><ChevronRight size={18} /></button>
            </div>
            <Card style={{ padding: "12px 10px" }}>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(7, 1fr)", marginBottom: 6 }}>
                {GRID_HEAD.map((h) => <div key={h} style={{ textAlign: "center", fontSize: 11, color: MUTED }}>{tx(h)}</div>)}
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(7, 1fr)", gap: 4 }}>
                {grid.map((d, i) => {
                  if (d === null) return <div key={`e${i}`} />;
                  const iso = isoOf(view.y, view.m, d); const key = myMonth[iso]; const tj = tByIso[iso] || []; const st = key ? styleOf(key) : tj.length ? TCOL : null;
                  const today = iso === todayIso;
                  return (
                    <button key={d} onClick={() => setSelIso(iso)} aria-label={`${dayMonth(new Date(view.y, view.m, d))}${key && defByKey[key] ? ", " + defByKey[key].label : (tByIso[isoOf(view.y, view.m, d)] || []).length ? ", " + tx("{0} Einsätze", (tByIso[isoOf(view.y, view.m, d)] || []).length) : tx(", frei")}${(myChanges[iso] || []).length ? tx(" (geändert)") : ""}`}
                      style={{ position: "relative", height: 54, borderRadius: 12, border: iso === selIso ? `2px solid ${PRIMARY}` : "2px solid transparent", background: st ? st.soft : PAPER, padding: "5px 0", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "space-between", cursor: "pointer" }}>
                      <span className="tn" style={{ fontSize: 13, fontWeight: today ? 800 : 500, color: today ? "#fff" : INK, background: today ? PRIMARY : "transparent", borderRadius: 10, minWidth: 22, lineHeight: "22px", textAlign: "center" }}>{d}</span>
                      {key ? <span style={{ fontSize: 11, fontWeight: 700, color: st.ink }}>{codes[key] || "?"}</span>
                        : tj.length ? <span className="tn" style={{ fontSize: 10.5, fontWeight: 700, color: TCOL.ink }}>{tj.length === 1 ? tj[0].start_time : tx("{0} Eins.", tj.length)}</span>
                        : (myChanges[iso] || []).some((c) => c.kind === "cancelled") ? <span style={{ fontSize: 11, fontWeight: 700, color: "#B45309" }}>✕</span>
                        : closedDays.has(iso) ? <span style={{ fontSize: 10, fontWeight: 600, color: MUTED }}>{tx("zu")}</span>
                        : halfDays[iso] ? <span style={{ fontSize: 10, fontWeight: 600, color: MUTED }}>½</span> : <span style={{ height: 14 }} />}
                      {(myChanges[iso] || []).length > 0 && <i aria-hidden="true" style={{ position: "absolute", top: 4, right: 5, width: 7, height: 7, borderRadius: 7, background: "#F59E0B" }} />}
                      {key && tj.length > 0 && <i aria-hidden="true" style={{ position: "absolute", top: 4, left: 5, width: 7, height: 7, borderRadius: 7, background: TCOL.solid }} />}
                    </button>
                  );
                })}
              </div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: "6px 14px", marginTop: 12, paddingLeft: 4, fontSize: 11, color: MUTED }}>
                {shownDefs.map((d) => <span key={d.key} style={{ display: "inline-flex", alignItems: "center", gap: 5 }}><i style={{ width: 9, height: 9, borderRadius: 3, background: styleOf(d.key).solid, display: "inline-block" }} />{codes[d.key]} {d.label}</span>)}
                {hasTouren && tJobs.length > 0 && <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}><i style={{ width: 9, height: 9, borderRadius: 3, background: TCOL.solid, display: "inline-block" }} />{tx("Einsatz")}</span>}
              </div>
              {Object.keys(myChanges).length > 0 && <div style={{ fontSize: 11, color: "#B45309", marginTop: 8, paddingLeft: 4 }}>{tx("● geändert · ✕ entfällt")}</div>}
              {(closedDays.size > 0 || Object.keys(halfDays).length > 0) && <div style={{ fontSize: 11, color: MUTED, marginTop: 6, paddingLeft: 4 }}>{[closedDays.size > 0 && tx("zu = Betrieb geschlossen"), Object.keys(halfDays).length > 0 && tx("½ = nur halber Tag geöffnet")].filter(Boolean).join(" · ")}</div>}
              <div className="tn" style={{ fontSize: 12, color: MUTED, marginTop: 10, paddingLeft: 4 }}>{tx("Geplant in diesem Monat:")} {fmtH(monthHours)} {tx("Std.")}{hasTouren && tJobs.length > 0 ? ` · ${tJobs.length === 1 ? tx("1 Einsatz") : tx("{0} Einsätze", tJobs.length)}` : ""}</div>
            </Card>

            <Card style={{ marginTop: 14 }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 10 }}>
                <div style={{ fontSize: 15, fontWeight: 650 }}>{dayMonth(selDate, { weekday: "long" })}</div>
                <div style={{ display: "flex", gap: 6 }}>
                  <button aria-label={tx("Vorheriger Tag")} onClick={() => moveSel(-1)} style={{ ...navBtn, width: 30, height: 30 }}><ChevronLeft size={16} /></button>
                  <button aria-label={tx("Nächster Tag")} onClick={() => moveSel(1)} style={{ ...navBtn, width: 30, height: 30 }}><ChevronRight size={16} /></button>
                </div>
              </div>
              {selKey && defByKey[selKey] ? (() => {
                const def = defByKey[selKey]; const st = styleOf(selKey); const Icon = shiftIcon(def);
                return (
                  <div style={{ display: "flex", alignItems: "center", gap: 12, background: st.soft, borderRadius: 14, padding: 12 }}>
                    <div style={{ width: 40, height: 40, borderRadius: 12, background: st.solid, display: "grid", placeItems: "center", color: INK }}><Icon size={20} /></div>
                    <div style={{ flex: 1 }}>
                      <div style={{ fontWeight: 650, color: st.ink }}>{def.label}</div>
                      <div className="tn" style={{ fontSize: 13, color: MUTED }}>{hhmm(def.start_time)} – {hhmm(def.end_time)}</div>
                    </div>
                    <div className="tn" style={{ fontSize: 13, fontWeight: 650, color: st.ink }}>{fmtH(netHours(def))} {tx("Std.")}</div>
                  </div>
                );
              })() : (tByIso[selIso] || []).length ? null : <div style={{ fontSize: 14, color: MUTED }}>{closedDays.has(selIso) ? tx("Der Betrieb ist an diesem Tag geschlossen.") : halfDays[selIso] ? tx("Kein Dienst. Der Betrieb ist an diesem Tag nur {0} geöffnet.", halfDays[selIso] === "am" ? "vormittags" : "nachmittags") : tx("Kein Dienst. Der Tag ist frei.")}</div>}
              {selKey && defByKey[selKey] && <PlaceLine place={myPlaces[selIso]} />}
              {(tByIso[selIso] || []).map((j) => { const href = mapsHref({ lat: j.lat, lng: j.lng, maps_url: j.maps_url, address: j.address }); return (
                <div key={j.id} style={{ display: "flex", gap: 12, alignItems: "flex-start", background: TCOL.soft, borderRadius: 14, padding: 12, marginTop: selKey ? 10 : 0, marginBottom: 8 }}>
                  <i aria-hidden="true" style={{ width: 5, alignSelf: "stretch", borderRadius: 3, background: TCOL.solid }} />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div className="tn" style={{ fontWeight: 700, color: TCOL.ink }}>{j.start_time} – {tEnd(j)}</div>
                    <div style={{ fontWeight: 650, marginTop: 2 }}>{j.customer}</div>
                    <div style={{ fontSize: 13, color: MUTED }}>{j.address}{j.service ? ` · ${j.service}` : ""}</div>
                  </div>
                  {href && <a href={href} target="_blank" rel="noopener noreferrer" aria-label={tx("Route")} style={{ display: "grid", placeItems: "center", width: 40, height: 40, borderRadius: 12, background: "#fff", color: TCOL.ink, flex: "0 0 auto" }}><MapPin size={18} /></a>}
                </div>); })}
              {(tByIso[selIso] || []).length > 0 && selIso !== todayIso && <div style={{ fontSize: 12, color: MUTED }}>{tx("Hinweise zum Einsatz stehen am Tag selbst unter „Einsätze“.")}</div>}
              {(myChanges[selIso] || []).map((c, i) => (
                <div key={i} style={{ marginTop: 10, background: "#FFF1D2", color: "#7A4E00", borderRadius: 12, padding: "9px 12px", fontSize: 13, fontWeight: 600 }}>
                  {c.kind === "cancelled"
                    ? tx("Deine Schicht „{0}“ an diesem Tag entfällt.", (defByKey[c.key] || {}).label || c.key)
                    : tx("Geändert: Du bist neu für „{0}“ eingeteilt.", (defByKey[c.key] || {}).label || c.key)}
                </div>
              ))}
            </Card>
          </>
        )}

        {tab === "team" && (() => {
          const working = dayShifts.map((x) => ({ id: x.staff_id, key: x.shift_key }));
          const freePeople = people.filter((p) => !working.some((w) => w.id === p.id));
          return (
            <>
              <div style={{ display: "flex", background: "#E7EBF2", borderRadius: 14, padding: 3, marginBottom: 12 }}>
                {[["people", tx("Mitarbeitende")], ["shifts", tx("Schichten")]].map(([k, l]) => (
                  <button key={k} onClick={() => setTeamMode(k)} style={{ flex: 1, border: 0, borderRadius: 11, padding: "9px 0", fontSize: 14, fontWeight: 650, cursor: "pointer", background: teamMode === k ? "#fff" : "transparent", color: teamMode === k ? PRIMARY : MUTED }}>{l}</button>
                ))}
              </div>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 10 }}>
                <button aria-label={tx("Vorheriger Tag")} onClick={() => moveSel(-1)} style={navBtn}><ChevronLeft size={18} /></button>
                <div style={{ fontSize: 16, fontWeight: 650 }}>{dayMonth(selDate, { weekday: "short", month: "short" })}</div>
                <button aria-label={tx("Nächster Tag")} onClick={() => moveSel(1)} style={navBtn}><ChevronRight size={18} /></button>
              </div>
              <div style={{ fontSize: 12, color: MUTED, margin: "0 2px 8px" }}>{working.length} {tx("im Dienst ·")} {freePeople.length} {tx("nicht im Dienst")}</div>

              {teamMode === "people" && (
                <>
                  {working.map((w) => { const d = defByKey[w.key]; const st = styleOf(w.key); return (
                    <div key={w.id + w.key} style={{ background: "#fff", borderRadius: 16, padding: "12px 14px", marginBottom: 8, display: "flex", gap: 12, alignItems: "center" }}>
                      <i style={{ width: 5, alignSelf: "stretch", borderRadius: 3, background: st.solid }} />
                      <div><div style={{ fontSize: 15, fontWeight: w.id === my ? 700 : 600 }}>{nameOf(w.id)}{w.id === my ? tx(" (du)") : ""}</div>
                        <div className="tn" style={{ fontSize: 13, color: st.ink }}>{d ? `${d.label} · ${hhmm(d.start_time)} – ${hhmm(d.end_time)}` : w.key}</div></div>
                    </div>); })}
                  {freePeople.map((p) => (
                    <div key={p.id} style={{ background: "#EDEFF4", borderRadius: 16, padding: "12px 14px", marginBottom: 8, display: "flex", gap: 12, alignItems: "center" }}>
                      <i style={{ width: 5, alignSelf: "stretch", borderRadius: 3, background: "#C4CAD6" }} />
                      <div><div style={{ fontSize: 15, fontWeight: p.id === my ? 700 : 600 }}>{p.name}{p.id === my ? tx(" (du)") : ""}</div><div style={{ fontSize: 13, color: MUTED }}>{tx("Frei")}</div></div>
                    </div>))}
                  {!people.length && <div style={{ fontSize: 14, color: MUTED }}>{tx("Keine Personen sichtbar.")}</div>}
                </>
              )}
              {teamMode === "shifts" && shownDefs.map((d) => {
                const list = working.filter((w) => w.key === d.key); const st = styleOf(d.key);
                return (
                  <div key={d.key} style={{ background: "#fff", borderRadius: 16, padding: "12px 14px", marginBottom: 8 }}>
                    <div style={{ display: "flex", gap: 12, alignItems: "center" }}>
                      <i style={{ width: 5, alignSelf: "stretch", minHeight: 38, borderRadius: 3, background: st.solid }} />
                      <div style={{ flex: 1 }}><div style={{ fontSize: 15, fontWeight: 650 }}>{d.label}</div><div className="tn" style={{ fontSize: 13, color: MUTED }}>{hhmm(d.start_time)} – {hhmm(d.end_time)}</div></div>
                      <span style={{ fontSize: 13, color: MUTED }}>{list.length === 1 ? tx("{0} Person", list.length) : tx("{0} Personen", list.length)}</span>
                    </div>
                    {list.map((w) => <div key={w.id} style={{ fontSize: 14, padding: "4px 0 0 17px", fontWeight: w.id === my ? 700 : 400 }}>{nameOf(w.id)}{w.id === my ? tx(" (du)") : ""}</div>)}
                  </div>
                );
              })}
            </>
          );
        })()}

        {tab === "wishes" && <EmployeeWishes org={org} defs={defs ? defs.filter((d) => (multiPlaces ? !!d.location_id : !d.location_id)) : defs} />}

        <StampReminder org={org} onOpenTimes={() => setTab("time")} />
        {(org.products || []).includes("time_tracking") && org.staffId && (
          <button onClick={() => (mobil ? setMobilOpen(true) : setScanOpen(true))} aria-label={mobil ? tx("Stempeln: Kommen oder Gehen") : tx("Stempeln: QR-Code am Terminal scannen")}
            style={{ position: "fixed", right: 16, bottom: "calc(84px + env(safe-area-inset-bottom))", zIndex: 40, border: 0, borderRadius: 999, background: "#243B6B", color: "#fff", fontSize: 16, fontWeight: 700, padding: "14px 18px", boxShadow: "0 6px 18px rgba(15,34,56,.35)", cursor: "pointer" }}>
            {mobil ? tx("⏱ Stempeln") : tx("📷 Stempeln")}
          </button>
        )}
        {scanOpen && <ScanStamp org={org} onClose={() => setScanOpen(false)} onOpenTimes={() => setTab("time")} />}
        {mobilOpen && <MobileStamp org={org} withLocation={(org.features || []).includes("mobil_standort")} onClose={() => setMobilOpen(false)} onOpenTimes={() => setTab("time")} onScanQr={() => { setMobilOpen(false); setScanOpen(true); }} />}
        {schulung && <Schulung role="mitarbeiter" who={`${org.orgId}-${org.staffId}`} onShow={(k) => setTab(k)} onClose={() => setSchulung(false)} />}
        {tab === "time" && <EmployeeTimes org={org} />}

        {tab === "requests" && <EmployeeRequests org={org} />}
        {tab === "spesen" && canSpesen && <MyExpenses org={org} />}
        {tab === "jobs" && hasTouren && <EmployeeJobs org={org} />}
        {tab === "trips" && trips && <EmployeeTrips org={org} initial={trips} />}
      </div>

      <nav style={{ position: "fixed", left: 0, right: 0, bottom: 0, background: "#fff", borderTop: "1px solid #E1E5EC", paddingBottom: "env(safe-area-inset-bottom, 0px)", zIndex: 10 }}>
        <div style={{ maxWidth: 440, margin: "0 auto", display: "grid", gridTemplateColumns: `repeat(${tabs.length}, 1fr)` }}>
          {tabs.map(([k, label, Icon]) => (
            <button key={k} onClick={() => setTab(k)} aria-current={tab === k ? "page" : undefined}
              style={{ background: "none", border: 0, padding: "10px 0 9px", display: "flex", flexDirection: "column", alignItems: "center", gap: 3, color: tab === k ? PRIMARY : "#8A93A5", fontWeight: tab === k ? 700 : 500, cursor: "pointer" }}>
              <Icon size={21} /><span style={{ fontSize: 11 }}>{label}</span>
            </button>
          ))}
        </div>
      </nav>
    </div>
  );
}
