"use client";

import React, { useContext, useEffect, useRef, useState } from "react";
import StartSaldoDialog from "./StartSaldoDialog";
import { OrgContext } from "../lib/orgContext";
import { fetchAll } from "../lib/fetchAll";
import WishesDialog from "./WishesDialog";
import AttendanceDialog from "./AttendanceDialog";
import RequestsDialog from "./RequestsDialog";
import ZugaengeDialog from "./ZugaengeDialog";
import MobileStamp from "./MobileStamp";
import Schulung from "./Schulung";
import { loadReview } from "../lib/review";
import ScanStamp from "./ScanStamp";
import EmployeeTimes from "./EmployeeTimes";
import { CalendarDays, PencilLine, Heart, Inbox, CheckCircle2, Users, Download, Upload, Clock, KeyRound, GraduationCap, LogOut, Timer, MapPin, Boxes, Receipt } from "lucide-react";
import { tx, loc, monthName, wdLong, wdShort, dm, dmy, isoDmy, dec } from "../lib/i18n";

const ROLE_LABEL = { owner: "Inhaber", supervisor: "Leitung", planner: "Schichtplaner", employee: "Mitarbeitende", office: "Büro" };
const PRODUCT_LABEL = { lab_planner: "Dienstplaner Labor", generic_planner: "Dienstplaner allgemein", employee_app: "Mitarbeiter-App" };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SAMPLE_NAME = /^Mitarbeiter \d+$/;
const MONTHS = ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"];

// Slim bar at the top of a planner: which company you work for, and the two buttons that keep the
// planner's list of people and the company's real list of people (in the database) in sync.
//   onLoadStaff(rows)   replace the planner list with the rows from the database
//   staffList, toDb(s)  the planner's current people and how one becomes a database row
//   onIdsChanged(map)   tell the planner that local ids were replaced by database ids
export default function OrgBar({ onLoadStaff, staffList, toDb, onIdsChanged, year, monthIdx, onLoadPlan, hasPlan, onImportWishes, onImportRequests }) {
  const org = useContext(OrgContext);
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState("");
  const [row, setRow] = useState(null);
  const [bump, setBump] = useState(0);
  const [editOpen, setEditOpen] = useState(false);
  const [editMonth, setEditMonth] = useState(1);
  const [editYear, setEditYear] = useState(2026);
  const [saved, setSaved] = useState([]); // months that already have a saved plan
  const [versionId, setVersionId] = useState("current"); // "current" = newest state, otherwise an archived published version
  const [versions, setVersions] = useState([]);
  const [openJumps, setOpenJumps] = useState(0); // Einspringer entries the Leitung has not looked at yet
  const [wishesOpen, setWishesOpen] = useState(false); // popup "Wünsche"
  const [loadBump, setLoadBump] = useState(0);
  const autoYmRef = React.useRef("");
  const [autoMsg, setAutoMsg] = useState(""); // "n genehmigte Abwesenheiten automatisch übernommen"
  // a plain "taken over" notice disappears after a few seconds; "stornierte entfernt – bitte prüfen" stays (needs action)
  useEffect(() => {
    if (!autoMsg || /storniert/.test(autoMsg)) return undefined;
    const tm = setTimeout(() => setAutoMsg(""), 6000);
    return () => clearTimeout(tm);
  }, [autoMsg]);
  // plans sent by the Schichtplaner, waiting for Leitung/Inhaber (checked every minute and when the window gets focus)
  const isLeader = org && (org.role === "owner" || org.role === "supervisor");
  const [pendingMonths, setPendingMonths] = useState([]);
  const [attOpen, setAttOpen] = useState(false); // popup "Anwesenheit" (Zeiterfassung)
  useEffect(() => {
    if (!org || !org.supabase || !(org.role === "owner" || org.role === "supervisor") || !(org.products || []).includes("time_tracking")) return;
    let off = false;
    loadReview(org.supabase, org.orgId).then((r) => { if (!off) setToReview(r.items.length + (r.later || []).length); }).catch(() => {});
    return () => { off = true; };
  }, [org && org.orgId, attOpen]); // eslint-disable-line react-hooks/exhaustive-deps
  // Leitung/Inhaber who also work in the plan (account linked to a person): stamp themselves and see "Meine Zeiten".
  // Own corrections are requests – the owner or another Leitung decides them (database rule).
  const [selfStamp, setSelfStamp] = useState(null); // null | "mobil" | "qr"
  const [myTimesOpen, setMyTimesOpen] = useState(false);
  const [schulung, setSchulung] = useState(false); // 🎓 Schulung (free, no AI)
  const [reqOpen, setReqOpen] = useState(false); // popup "Anträge"
  const [zugOpen, setZugOpen] = useState(false); // popup "Zugänge"
  const [openReq, setOpenReq] = useState(0);
  const [openCorr, setOpenCorr] = useState(0); // open Zeit-Korrekturanträge
  const [toReview, setToReview] = useState(0); // Anwesenheit "Zu prüfen" incl. "Später klären" (reminder until closed)
  const [reqBump, setReqBump] = useState(0);
  const hasApp = org && (org.products || []).includes("employee_app");
  const hasTime = org && (org.products || []).includes("time_tracking");

  // Approved requests (Urlaub, Fortbildung, Krankmeldung) and absences entered by the Leitung are taken over
  // into the plan's Urlaub/Krank lists automatically – only APPROVED ones, never open requests – as soon as the
  // people are loaded and for every month that is chosen. So nobody can be planned on a day of approved leave.
  const staffKey = (staffList || []).map((x) => x.id).sort().join(",");
  useEffect(() => {
    if (!org || !org.supabase || !onImportRequests || !staffKey) return;
    let cancelled = false;
    (async () => {
      const pad = (n) => String(n).padStart(2, "0");
      const ym = `${year}-${pad(monthIdx + 1)}`;
      const lastDay = new Date(year, monthIdx + 1, 0).getDate();
      const first = `${ym}-01`, last = `${ym}-${pad(lastDay)}`;
      try {
        const [rq, ab] = await Promise.all([
          org.supabase.from("requests").select("id, staff_id, type_key, date_from, date_to, status").eq("org_id", org.orgId).eq("status", "approved").lte("date_from", last).gte("date_to", first),
          org.supabase.from("attendance_absences").select("id, staff_id, work_date, kind, voided_at").eq("org_id", org.orgId).gte("work_date", first).lte("work_date", last),
        ]);
        if (cancelled) return;
        const list = [];
        (rq.data || []).forEach((r) => {
          const a = r.date_from < first ? 1 : Number(r.date_from.slice(8));
          const b = r.date_to > last ? lastDay : Number(r.date_to.slice(8));
          list.push({ dbId: `${r.id}@${ym}`, ym, staffId: r.staff_id, days: a === b ? String(a) : `${a}-${b}`, kind: ["krank", "krank_ohne", "kur"].includes(r.type_key) ? "sick" : "leave" });
        });
        (ab.data || []).forEach((x) => {
          if (x.voided_at || x.kind === "unentschuldigt") return;
          list.push({ dbId: `abs${x.id}@${ym}`, ym, staffId: x.staff_id, days: String(Number(String(x.work_date).slice(8, 10))), kind: ["krank", "krank_ohne", "kur"].includes(x.kind) ? "sick" : x.kind === "fortbildung" ? "training" : "leave" });
        });
        const res = onImportRequests(list, { sync: true, ym });
        const parts = [];
        if (res && res.added) parts.push(tx("{0} genehmigte Abwesenheit(en) für {1}/{2} automatisch übernommen (Urlaub/Krank)", res.added, pad(monthIdx + 1), year));
        if (res && res.removed) parts.push(tx("{0} stornierte entfernt – bitte den Plan für diese Tage prüfen", res.removed));
        if (autoYmRef.current !== ym) { autoYmRef.current = ym; setAutoMsg(parts.join(" · ")); } // new month: fresh notice
        else if (parts.length) setAutoMsg(parts.join(" · "));            // same month: keep the last notice unless something changed
      } catch (e) { /* the manual button in „Anträge“ still works */ }
    })();
    return () => { cancelled = true; };
  }, [staffKey, year, monthIdx, reqBump, loadBump]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!org || !hasApp) return undefined;
    let alive = true;
    const check = async () => {
      const r = await org.supabase.from("requests").select("id").eq("org_id", org.orgId).eq("status", "open");
      if (alive && !r.error) setOpenReq((r.data || []).length);
      if (isLeader && hasTime) {
        const c = await org.supabase.from("attendance_correction_requests").select("id").eq("org_id", org.orgId).eq("status", "open");
        if (alive && !c.error) setOpenCorr((c.data || []).length);
      }
    };
    check(); const t = setInterval(check, 60000); window.addEventListener("focus", check);
    return () => { alive = false; clearInterval(t); window.removeEventListener("focus", check); };
  }, [org, hasApp, reqBump, isLeader, hasTime]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!org || !isLeader) return undefined;
    let alive = true;
    const check = async () => {
      const r = await org.supabase.from("schedule_months").select("year, month, status").eq("org_id", org.orgId).eq("status", "pending");
      if (alive && !r.error) setPendingMonths([...r.data].sort((a, b) => a.year - b.year || a.month - b.month));
    };
    check();
    const t = setInterval(check, 60000);
    const onFocus = () => check();
    window.addEventListener("focus", onFocus);
    return () => { alive = false; clearInterval(t); window.removeEventListener("focus", onFocus); };
  }, [org, isLeader, bump]);
  const [openWishes, setOpenWishes] = useState(0);     // wishes sent by employees, not decided yet
  const [wishBump, setWishBump] = useState(0);
  useEffect(() => {
    if (!org) return undefined;
    let alive = true;
    (async () => {
      const r = await org.supabase.from("wishes").select("id").eq("org_id", org.orgId).eq("status", "submitted");
      if (alive) setOpenWishes(!r.error && r.data ? r.data.length : 0); // before script 11 the column is missing: show 0
    })();
    return () => { alive = false; };
  }, [org, wishBump]);

  // status of the month shown in the planner (and the reason, if the Leitung rejected it)
  useEffect(() => {
    if (!org || year === undefined) return;
    let alive = true;
    (async () => {
      const r = await org.supabase.from("schedule_months").select("status, has_newer_draft, review_note").eq("org_id", org.orgId).eq("year", year).eq("month", monthIdx + 1);
      if (alive) setRow(!r.error && r.data && r.data[0] ? r.data[0] : null);
    })();
    return () => { alive = false; };
  }, [org, year, monthIdx, bump]);
  useEffect(() => {
    if (!org) return;
    let alive = true;
    (async () => {
      const r = await org.supabase.from("shift_changes").select("id, kind, manager_status").eq("org_id", org.orgId).eq("manager_status", "open");
      if (alive && !r.error) setOpenJumps(r.data.filter((x) => x.kind !== "cancelled").length);
    })();
    return () => { alive = false; };
  }, [org, bump]);
  useEffect(() => {
    const h = () => setBump((n) => n + 1);
    window.addEventListener("schedule-status-changed", h);
    return () => window.removeEventListener("schedule-status-changed", h);
  }, []);

  useEffect(() => {
    if (!org || !editOpen) return;
    let alive = true;
    (async () => {
      const r = await org.supabase.from("schedule_months").select("year, month, status").eq("org_id", org.orgId);
      if (alive && !r.error) setSaved([...r.data].sort((a, b) => b.year - a.year || b.month - a.month));
    })();
    return () => { alive = false; };
  }, [org, editOpen, bump]);

  // earlier published versions of the chosen month (for going back after a mistake)
  useEffect(() => {
    if (!org || !editOpen) return;
    let alive = true;
    (async () => {
      const r = await org.supabase.from("schedule_versions").select("id, event, actor_email, note, created_at").eq("org_id", org.orgId).eq("year", Number(editYear)).eq("month", Number(editMonth)).eq("event", "published");
      if (alive) { setVersions(!r.error ? [...r.data].sort((a, b) => String(b.created_at).localeCompare(String(a.created_at))) : []); setVersionId("current"); }
    })();
    return () => { alive = false; };
  }, [org, editOpen, editYear, editMonth, bump]);

  if (!org) return null;
  const sb = org.supabase;

  function openEdit() {
    setEditMonth((year !== undefined ? monthIdx : new Date().getMonth()) + 1);
    setEditYear(year !== undefined ? year : new Date().getFullYear());
    setEditOpen((o) => !o);
  }
  const STATUS_TXT = { draft: tx("Entwurf"), pending: tx("wartet auf Freigabe"), published: tx("veröffentlicht") };
  const yearOptions = [...new Set([...saved.map((x) => x.year), new Date().getFullYear() - 1, new Date().getFullYear(), new Date().getFullYear() + 1])].sort();

  // Reopen a saved month (the newest draft, otherwise the published version) in the editor
  async function loadPlan() {
    const y = Number(editYear), m = Number(editMonth);
    if (hasPlan && !window.confirm(tx("Der Plan im Editor wird durch den gespeicherten Plan ersetzt. Nicht gespeicherte Änderungen gehen verloren. Fortfahren?"))) return;
    setBusy("plan"); setMsg("");
    try {
      const from = `${y}-${String(m).padStart(2, "0")}-01`;
      const nx = new Date(y, m, 1); const to = `${nx.getFullYear()}-${String(nx.getMonth() + 1).padStart(2, "0")}-01`;
      const mrow = await sb.from("schedule_months").select("status, holidays, has_newer_draft").eq("org_id", org.orgId).eq("year", y).eq("month", m);
      if (mrow.error) throw mrow.error;
      const q = (status) => fetchAll(() => sb.from("scheduled_shifts").select("staff_id, shift_date, shift_key").eq("org_id", org.orgId).eq("status", status).gte("shift_date", from).lt("shift_date", to));
      // a published month with no newer draft is loaded from the published rows; otherwise the newest draft wins
      const info = mrow.data[0] || {};
      let source, rows;
      if (versionId !== "current") {
        // an archived published version, e.g. the one from before a mistake
        const v = await sb.from("schedule_versions").select("snapshot, created_at").eq("id", versionId);
        if (v.error) throw v.error;
        if (!v.data[0]) { setMsg(tx("Diese Fassung wurde nicht gefunden.")); setBusy(""); return; }
        source = "version";
        rows = (v.data[0].snapshot.shifts || []).map((x) => ({ staff_id: x.staff_id, shift_date: x.date, shift_key: x.key }));
      } else {
        const first = info.status === "published" && !info.has_newer_draft ? "published" : "draft";
        source = first; rows = await q(first);
        if (!rows.length) { source = first === "draft" ? "published" : "draft"; rows = await q(source); }
      }
      if (!rows.length) { setMsg(tx("Für {0} {1} ist kein gespeicherter Plan vorhanden.", monthName(m - 1), y)); setBusy(""); return; }
      const defCols = "key, label, start_time, end_time, frequency, quota_per_month, prefer_team_lead, requires_rest_after, sort_order";
      let d = source === "version" ? { data: [], error: null } : await sb.from("shift_definitions").select(defCols + ", location_id").eq("org_id", org.orgId).eq("active", true);
      if (d.error && /location_id/.test(d.error.message || "")) d = await sb.from("shift_definitions").select(defCols).eq("org_id", org.orgId).eq("active", true); // script 32 not run
      if (d.error) throw d.error;
      const st = await sb.from("staff").select("id, name, email, weekly_hours, employment_type, night_exempt, weekend_exempt, is_team_lead, no_office, personnel_no, work_days, active").eq("org_id", org.orgId).order("name");
      if (st.error) throw st.error;
      // what the employees currently see, to mark every manual change in the editor
      // (an archived version is compared with what is published right now, so going back shows every difference)
      const baselineRows = source === "published" ? rows : (info.status === "published" ? await q("published") : []);
      const used = new Set([...rows, ...baselineRows].map((r) => r.staff_id));
      const staffRows = st.data.filter((s) => s.active !== false || used.has(s.id));
      const res = onLoadPlan({
        year: y, month: m, rows, baselineRows, holidays: (mrow.data[0] && mrow.data[0].holidays) || [], fromArchive: source === "version",
        defs: [...d.data].sort((a, b) => a.sort_order - b.sort_order), staffRows,
      });
      if (res && res.ok) {
        const what = source === "version" ? tx("frühere veröffentlichte Fassung; Unterschiede zur jetzt gültigen sind markiert") : source === "published" ? tx("veröffentlichte Fassung") : info.status === "pending" ? tx("Entwurf, der auf Freigabe wartet") : info.status === "published" ? tx("neuerer, noch nicht veröffentlichter Entwurf") : tx("gespeicherter Entwurf");
        setMsg(tx("{0} {1} geladen ({2}). Schichten in der Tabelle ändern, dann „Entwurf speichern“ oder „Zur Freigabe einreichen“. Mitarbeitende sehen Änderungen erst nach Veröffentlichung.", monthName(m - 1), y, what));
        setEditOpen(false);
      } else setMsg((res && res.message) || tx("Der Plan konnte nicht geladen werden."));
    } catch (e) {
      const t = e && e.message ? e.message : String(e);
      setMsg(tx("Fehler: ") + (/column .*holidays|does not exist/i.test(t) ? tx("Die Datenbank ist noch nicht umgestellt. Bitte edit-month-schema.sql im SQL Editor ausführen.") : t));
    }
    setBusy("");
  }

  // 8 Nov 2026: on opening the page, take the people from the database automatically (after a reload the planner
  // starts with the 9 sample people "Mitarbeiter 1…9", so Urlaub/Krank of the database matched nobody). Not when
  // people were typed in by hand and not saved yet – then only a hint. Nothing happens if the list is already the database's.
  const autoStaffRef = useRef(false);
  useEffect(() => {
    if (!org || !org.supabase || !onLoadStaff || autoStaffRef.current) return;
    autoStaffRef.current = true;
    (async () => {
      const { data, error } = await org.supabase.from("staff")
        .select("id, name, email, weekly_hours, employment_type, night_exempt, weekend_exempt, is_team_lead, no_office, personnel_no, work_days")
        .eq("org_id", org.orgId).eq("active", true).order("name");
      if (error || !data || !data.length) return;
      const same = data.map((x) => x.id).sort().join(",") === (staffList || []).map((s) => String(s.id)).sort().join(",");
      if (same) return;
      const unsaved = (staffList || []).filter((s) => !UUID.test(String(s.id)) && !SAMPLE_NAME.test(String(s.name).trim()));
      if (unsaved.length) { setMsg(tx("Diese Personenliste stammt aus dem Browser ({0} Person(en) nicht gespeichert). Für den Stand der Datenbank: „Personen aus Datenbank laden“.", unsaved.length)); return; }
      if (onLoadStaff(data) === false) return;
      setLoadBump((n) => n + 1); // silent: no message (user 8 Nov 2026: the sidebar was too full)
    })();
  }, [org]); // eslint-disable-line react-hooks/exhaustive-deps

  async function load() {
    // do not silently throw away people the boss typed in by hand
    const unsaved = staffList.filter((s) => !UUID.test(String(s.id)) && !SAMPLE_NAME.test(String(s.name).trim()));
    if (unsaved.length && !window.confirm(tx("Die Liste wird durch die Datenbank ersetzt. {0} nicht gespeicherte Person(en) gehen verloren. Fortfahren?", unsaved.length))) return;
    setBusy("load"); setMsg("");
    const { data, error } = await sb
      .from("staff")
      .select("id, name, email, weekly_hours, employment_type, night_exempt, weekend_exempt, is_team_lead, no_office, personnel_no, work_days")
      .eq("org_id", org.orgId)
      .eq("active", true)
      .order("name");
    setBusy("");
    if (error) { setMsg(tx("Fehler: ") + tx(error.message)); return; }
    if (!data.length) { setMsg(tx("In der Datenbank sind für diese Firma noch keine Personen gespeichert. Trage Personen unten ein und tippe auf „Personen in Datenbank speichern“.")); return; }
    if (onLoadStaff(data) === false) return; // the planner kept its unsaved changes
    setLoadBump((n) => n + 1); // loading clears Urlaub/Krank -> take the approved ones over again
    setMsg(tx("{0} Personen aus der Datenbank geladen. Urlaub, Krankheit und Wünsche wurden zurückgesetzt.", data.length));
  }

  async function save() {
    setBusy("save"); setMsg("");
    try {
      const names = staffList.map((s) => String(s.name).trim().toLowerCase());
      if (names.some((n) => !n)) throw new Error(tx("Eine Person hat keinen Namen."));
      if (new Set(names).size !== names.length) throw new Error(tx("Zwei Personen haben denselben Namen. Bitte eindeutige Namen vergeben."));
      const ex = await sb.from("staff").select("id, name").eq("org_id", org.orgId).eq("active", true);
      if (ex.error) throw ex.error;
      const idMap = {}; let created = 0, updated = 0;
      for (const s of staffList) {
        const row = { ...toDb(s), name: String(s.name).trim() };
        if (UUID.test(String(s.id))) {
          const r = await sb.from("staff").update(row).eq("id", s.id);
          if (r.error) throw r.error; updated++; continue;
        }
        const match = ex.data.find((x) => String(x.name).trim().toLowerCase() === row.name.toLowerCase());
        if (match) {
          const r = await sb.from("staff").update(row).eq("id", match.id);
          if (r.error) throw r.error; idMap[s.id] = match.id; updated++;
        } else {
          const id = crypto.randomUUID();
          const r = await sb.from("staff").insert({ ...row, id, org_id: org.orgId, active: true });
          if (r.error) throw r.error; idMap[s.id] = id; created++;
        }
      }
      const changed = Object.keys(idMap).length > 0;
      if (changed) onIdsChanged(idMap);
      setMsg(tx("{0} neu gespeichert, {1} aktualisiert.{2}", created, updated, changed ? tx(" Der Plan wurde zurückgesetzt, bitte neu erstellen.") : ""));
    } catch (e) {
      const m = e && e.message ? e.message : String(e);
      setMsg(/personnel_no/.test(m) ? tx("Fehler: Diese Personalnummer ist in Ihrer Firma schon vergeben. Jede Nummer darf nur einmal vorkommen.") : tx("Fehler: ") + m);
    }
    setBusy("");
  }

  // Seitenleiste (Erscheinungsbild D): dieselben Knöpfe und Fenster wie vorher, nur als Menü links.
  const item = ({ icon: Icon, label, onClick, href, badge, tone, current, disabled, expanded, title }) => {
    // Etwas wartet (badge): der ganze Knopf wird farbig wie früher – rot = Wünsche/Anträge, gelb = Anwesenheit/Einspringen
    const cls = `dg-item${badge && tone ? ` dg-item-${tone}` : ""}`;
    const inner = (<>{Icon && <Icon size={18} strokeWidth={1.9} aria-hidden="true" />}<span className="dg-item-label">{tx(label)}</span>{badge ? <span className="dg-badge">{badge}</span> : null}</>);
    // Seite, auf der man schon ist: nicht neu laden (sonst gehen ungespeicherte Änderungen am Plan verloren), nur nach oben
    const stay = current ? (e) => { e.preventDefault(); window.scrollTo({ top: 0, behavior: "smooth" }); } : undefined;
    if (href) return <a href={href} onClick={stay} className={cls} aria-current={current ? "page" : undefined} title={current ? tx("Sie sind hier – nach oben") : title}>{inner}</a>;
    return <button type="button" onClick={onClick} disabled={disabled} aria-expanded={expanded} className={cls} title={title}>{inner}</button>;
  };
  const here = typeof window !== "undefined" ? window.location.pathname : "/";
  return (
    <nav aria-label={tx("Hauptmenü")} className="dg-nav">
      <div className="dg-brand">
        <span className="dg-mark" aria-hidden="true"><CalendarDays size={18} strokeWidth={2} /></span>
        <span className="dg-brand-text"><span className="dg-brand-name">Dienstigo</span><span className="dg-brand-org">{org.orgName} · {tx(ROLE_LABEL[org.role]) || org.role}</span></span>
      </div>
      {isLeader && pendingMonths.length > 0 && (
        <a href="/freigaben" role="status" className="dg-alert">
          <span>{pendingMonths.length === 1 ? tx("Ein Plan wartet") : tx("{0} Pläne warten", pendingMonths.length)}{tx(" auf deine Freigabe: ")}{pendingMonths.map((m) => `${monthName(m.month - 1)} ${m.year}`).join(", ")}</span>
          <span className="dg-alert-btn">{tx("Jetzt prüfen")}</span>
        </a>
      )}
      <div className="dg-group">
        <div className="dg-group-label">{tx("Planung")}</div>
        {item({ icon: CalendarDays, label: "Dienstplan", href: here, current: true })}
        {item({ icon: PencilLine, label: tx("Plan bearbeiten"), onClick: openEdit, disabled: !!busy, expanded: editOpen, title: tx("Gespeicherten Plan oder eine frühere Fassung öffnen") })}
        {item({ icon: Heart, label: tx("Wünsche"), onClick: () => setWishesOpen(true), badge: openWishes > 0 ? tx("{0} offen", openWishes) : null, tone: "alert" })}
        {hasApp && item({ icon: Inbox, label: tx("Anträge"), onClick: () => setReqOpen(true), badge: openReq || null, tone: "alert" })}
        {item({ icon: CheckCircle2, label: "Freigaben & Archiv", href: "/freigaben", badge: openJumps > 0 ? openJumps : null, tone: "warn", title: openJumps > 0 ? tx("{0} Einspringen offen", openJumps) : undefined })}
        {isLeader && (org.products || []).includes("touren") && item({ icon: MapPin, label: "Touren", href: "/touren" })}
        {isLeader && (org.products || []).includes("inventory") && item({ icon: Boxes, label: "Lagerverwaltung", href: "/lager" })}
        {["owner", "office"].includes(org.role) && (org.products || []).includes("gulf_accounting") && item({ icon: Receipt, label: "Gulf Accounting", href: "/buchhaltung" })}
      </div>
      <div className="dg-group">
        <div className="dg-group-label">{tx("Team")}</div>
        {item({ icon: Download, label: busy === "load" ? tx("Lädt …") : tx("Personen aus Datenbank laden"), onClick: load, disabled: !!busy })}
        {item({ icon: Upload, label: busy === "save" ? "Speichert …" : tx("Personen in Datenbank speichern"), onClick: save, disabled: !!busy })}
        {isLeader && hasTime && item({ icon: Clock, label: "Anwesenheit", onClick: () => setAttOpen(true), badge: openCorr + toReview || null, tone: "warn" })}
        {isLeader && hasApp && item({ icon: KeyRound, label: tx("Zugänge"), onClick: () => setZugOpen(true) })}
        {(staffList || []).some((s) => !UUID.test(String(s.id)) && !SAMPLE_NAME.test(String(s.name).trim())) && (
          <p className="dg-note">{tx("Neue Personen erst mit „Personen in Datenbank speichern“ sichern – nur sie bekommen den Plan.")}</p>
        )}
      </div>
      {hasTime && org.staffId && (
        <div className="dg-group">
          <div className="dg-group-label">{tx("Für mich")}</div>
          {item({ icon: Timer, label: tx("Stempeln"), onClick: () => setSelfStamp((org.features || []).includes("mobil_stempeln") ? "mobil" : "qr") })}
          {item({ icon: Clock, label: tx("Meine Zeiten"), onClick: () => setMyTimesOpen(true) })}
        </div>
      )}
      {/* "Zeitkonto zum Start", once per person (script 42) – outside the message block, so it does not vanish with a message */}
      {isLeader && hasTime && <StartSaldoDialog org={org} />}
      {(msg || autoMsg || (row && row.status === "pending") || (row && row.status === "draft" && row.review_note)) && (
        <div className="dg-group" role="status">
          {msg && <div className="dg-msg">{tx(msg)}</div>}
          {autoMsg && <div className="dg-msg dg-msg-ok">✓ {autoMsg}</div>}
          {row && row.status === "pending" && <div className="dg-msg dg-msg-warn">{monthName(monthIdx)} {year}{tx(" wartet auf Freigabe durch die Leitung.")}</div>}
          {row && row.status === "draft" && row.review_note && <div className="dg-msg dg-msg-alert">{monthName(monthIdx)} {year}{tx(" wurde zurückgewiesen: ")}{row.review_note}</div>}
        </div>
      )}
      <div className="dg-bottom">
        {item({ icon: GraduationCap, label: "Schulung", onClick: () => setSchulung(true) })}
        {item({ icon: LogOut, label: "Abmelden", onClick: () => org.supabase.auth.signOut() })}
      </div>
      {attOpen && <AttendanceDialog onClose={() => { setAttOpen(false); setReqBump((b) => b + 1); }} />}
      {selfStamp === "mobil" && <MobileStamp org={org} withLocation={(org.features || []).includes("mobil_standort")} onClose={() => setSelfStamp(null)} onOpenTimes={() => setMyTimesOpen(true)} onScanQr={() => setSelfStamp("qr")} />}
      {selfStamp === "qr" && <ScanStamp org={org} onClose={() => setSelfStamp(null)} onOpenTimes={() => setMyTimesOpen(true)} />}
      {schulung && (
        <Schulung role={org.role === "owner" ? "inhaber" : org.role === "supervisor" ? "leitung" : "mitarbeiter"} who={`${org.orgId}-${org.role}`}
          onShow={(k) => { if (k === "antraege") setReqOpen(true); if (k === "anwesenheit" && hasTime) setAttOpen(true); if (k === "zugaenge") setZugOpen(true); }}
          onClose={() => setSchulung(false)} />
      )}
      {myTimesOpen && (
        <div role="dialog" aria-modal="true" aria-label={tx("Meine Zeiten")} className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-900/40 p-3 sm:p-6" onClick={(e) => { if (e.target === e.currentTarget) setMyTimesOpen(false); }}>
          <div className="w-full max-w-lg rounded-2xl bg-white p-3 shadow-xl sm:p-4">
            <div className="mb-2 flex items-center justify-between">
              <h2 className="text-lg font-semibold text-slate-800">{tx("Meine Zeiten")}</h2>
              <button onClick={() => setMyTimesOpen(false)} className="rounded-lg border border-slate-200 px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-50">{tx("Schließen")}</button>
            </div>
            <p className="mb-2 text-xs text-slate-500">{tx("Eigene Korrekturen und vergessene Zeiten beantragen Sie hier. Bestätigen kann sie der Inhaber oder eine andere Leitung.")}</p>
            <EmployeeTimes org={org} />
          </div>
        </div>
      )}
      {reqOpen && <RequestsDialog year={year} monthIdx={monthIdx} onImport={onImportRequests} onChanged={() => setReqBump((b) => b + 1)} onClose={() => { setReqOpen(false); setReqBump((b) => b + 1); }} />}
      {zugOpen && <ZugaengeDialog onClose={() => setZugOpen(false)} />}
      {wishesOpen && <WishesDialog year={year} monthIdx={monthIdx} onImport={onImportWishes} onChanged={() => setWishBump((b) => b + 1)} onClose={() => { setWishesOpen(false); setWishBump((b) => b + 1); }} />}
      {editOpen && (
        <div role="dialog" aria-modal="true" aria-label={tx("Gespeicherten Plan zum Bearbeiten öffnen")} className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-900/40 p-3 sm:p-10" onClick={(e) => { if (e.target === e.currentTarget) setEditOpen(false); }}>
        <div className="w-full max-w-xl rounded-2xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900 shadow-xl">
          <div className="mb-3 flex items-center justify-between gap-2"><span className="text-sm font-semibold">{tx("Gespeicherten Plan zum Bearbeiten öffnen")}</span><button type="button" onClick={() => setEditOpen(false)} className="rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-sm text-amber-900 hover:bg-amber-100">{tx("Schließen")}</button></div>
          <div className="flex flex-wrap items-end gap-2">
            <label>{tx("Monat")}<select value={editMonth} onChange={(e) => setEditMonth(e.target.value)} className="ml-1 rounded-md border border-amber-300 bg-white px-2 py-1">
                {MONTHS.map((n, i) => <option key={n} value={i + 1}>{monthName(i)}</option>)}
              </select>
            </label>
            <label>{tx("Jahr")}<select value={editYear} onChange={(e) => setEditYear(e.target.value)} className="ml-1 rounded-md border border-amber-300 bg-white px-2 py-1">
                {yearOptions.map((y) => <option key={y} value={y}>{y}</option>)}
              </select>
            </label>
            {versions.length > 0 && (
              <label>{tx("Fassung")}<select value={versionId} onChange={(e) => setVersionId(e.target.value)} className="ml-1 max-w-[16rem] rounded-md border border-amber-300 bg-white px-2 py-1">
                  <option value="current">{tx("Aktueller Stand")}</option>
                  {versions.map((v) => <option key={v.id} value={v.id}>{new Date(v.created_at).toLocaleString(loc(), { dateStyle: "short", timeStyle: "short" })} · {v.actor_email || "?"}{v.note ? ` · ${v.note}` : ""}</option>)}
                </select>
              </label>
            )}
            <button onClick={loadPlan} disabled={!!busy} className="rounded-md bg-amber-600 px-3 py-1.5 font-semibold text-white hover:bg-amber-700 disabled:opacity-60">{busy === "plan" ? tx("Lädt …") : tx("Plan laden")}</button>
          </div>
          {versions.length > 0 && <div className="mt-2 text-amber-800">{tx("Einen Fehler rückgängig machen: unter „Fassung“ den Stand vor dem Fehler wählen, „Plan laden“, dann „Zur Freigabe einreichen“ (Grund z. B. „Korrektur“). Die falsche Änderung wird dabei automatisch storniert, wenn die Schicht noch nicht stattgefunden hat.")}</div>}
          {saved.length > 0 && (
            <div className="mt-2 text-amber-800">{tx("Gespeichert: ")}{saved.map((x) => `${monthName(x.month - 1).slice(0, 3)} ${x.year} (${tx(STATUS_TXT[x.status] || x.status)})`).join(" · ")}</div>
          )}
        </div>
        </div>
      )}
    </nav>
  );
}
