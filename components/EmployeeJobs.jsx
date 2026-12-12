"use client";

// Mitarbeiter-App, Touren D3b („My jobs“): eigene Einsätze heute und morgen.
// Nur sichtbar, wenn die Firma das Produkt „touren“ hat. Daten kommen aus der Datenbank-Funktion my_jobs:
// keine Telefonnummer des Kunden; Hinweise und Zusatzfelder nur am Tag selbst (Datenschutz).
// 24.11.2026 neu gestaltet (Wunsch Nutzer: „zu leblos“): große Karte „Nächster Einsatz“ mit Countdown,
// Umschalter Heute/Morgen, farbige Karten, Team als Kreise, freundliche Anzeige an freien Tagen
// (mit dem nächsten Einsatz aus my_next_job – nur Datum/Uhrzeit).
import React, { useCallback, useEffect, useState } from "react";
import { MapPin, RefreshCw, Navigation } from "lucide-react";
// D3c-1 (24.11.2026): in der großen Karte „▶ Ich bin da“ → „✓ Fertig“ (job_checkin / job_finish);
// beim Fertig ein Fenster von unten: „Alles erledigt“ oder „Nicht fertig – morgen weiter“ (+ Restdauer);
// dauerte es >15 Min. länger: Grund per Tipp (optional). Gründe werden als deutscher Schlüssel gespeichert.
import { tx, wdLong, wdShort, dmy, dm } from "../lib/i18n";
import { mapsHref } from "../lib/maps";
import { buildTrips } from "../lib/tourenTrips";

const INK = "#1B2230", MUTED = "#6B7385", PRIMARY = "#243B6B";
const COLORS = ["#2F80ED", "#16A34A", "#D97706", "#9333EA", "#DB2777", "#0891B2", "#65A30D", "#DC2626"];
const pad = (n) => String(n).padStart(2, "0");
// 05.12.2026: gewählte Uhrzeit (HH:MM, heute) → ISO-Zeitpunkt für job_checkin / job_finish (p_at)
const atToday = (hhmm) => { const [h, m] = String(hhmm || "").split(":").map(Number); const d = new Date(); d.setHours(h || 0, m || 0, 0, 0); return d.toISOString(); };
// 05.12.2026: Uhrzeit an einem bestimmten Einsatztag (für „nicht bestätigt“ – auch gestern/vorgestern)
const atDay = (date, hhmm) => new Date(`${date}T${hhmm || "00:00"}:00`).toISOString();
const isoToday = (add = 0) => { const d = new Date(); d.setDate(d.getDate() + add); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const toMin = (t) => { const [h, m] = String(t || "0:0").split(":"); return (+h || 0) * 60 + (+m || 0); };
const endOf = (start, dur) => { const e = (toMin(start) + (dur || 0)) % 1440; return `${pad(Math.floor(e / 60))}:${pad(e % 60)}`; };
const colorOf = (s) => { let h = 0; for (const c of String(s || "")) h = (h * 31 + c.charCodeAt(0)) >>> 0; return COLORS[h % COLORS.length]; };
const initials = (n) => String(n || "?").trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join("").toUpperCase();

function Avatars({ names, light, compact }) {
  if (!names || !names.length) return null;
  return (
    <span style={{ display: compact ? "flex" : "inline-flex", alignItems: "center", minWidth: 0 }} title={names.join(", ")}>
      {names.slice(0, 4).map((n, i) => (
        <span key={i} aria-hidden="true" style={{ width: 26, height: 26, borderRadius: 999, marginLeft: i ? -7 : 0, display: "grid", placeItems: "center", fontSize: 10, fontWeight: 700, color: "#fff", background: colorOf(n), border: `2px solid ${light ? PRIMARY : "#fff"}` }}>{initials(n)}</span>
      ))}
      <span style={{ marginLeft: 6, fontSize: 13, color: light ? "rgba(255,255,255,.85)" : MUTED, ...(compact ? { whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", minWidth: 0 } : {}) }}>{tx("mit {0}", names.join(", "))}</span>
    </span>
  );
}

// 11.12.2026: „🚐 Abholung 06:20 · Sammelpunkt … · Fahrer ☎“ und „↩ Rückfahrt ab ca. …“ – nur wer abgeholt wird
function Ride({ ride, light }) {
  if (!ride) return null;
  const box = light ? { background: "rgba(255,255,255,.14)", color: "#fff" } : { background: "#EAF1FF", color: "#1E3A8A" };
  const tel = (d) => (d && d.phone ? <a href={`tel:${d.phone.replace(/\s+/g, "")}`} style={{ color: "inherit", fontWeight: 700, textDecoration: "underline" }}>☎ {d.phone}</a> : null);
  return (
    <div data-ride style={{ ...box, borderRadius: 12, padding: "8px 10px", marginTop: 8, fontSize: 13.5, lineHeight: 1.45 }}>
      {ride.pick && <div data-ride-pick>🚐 {tx("Abholung")} <b className="tn" style={{ fontSize: 15 }}>{ride.pick.time}</b> · {ride.pick.place}
        {ride.pick.driver && <div>{tx("Fahrer:in")}: {ride.pick.driver.name} {tel(ride.pick.driver)}</div>}</div>}
      {ride.after && <div data-ride-after style={{ marginTop: ride.pick ? 4 : 0, opacity: 0.9 }}>{ride.after.next
        ? <>🚐 {tx("Weiterfahrt ab ca. {0}", ride.after.time)} → {ride.after.place}</>
        : <>↩ {tx("Rückfahrt ab ca. {0}", ride.after.time)}{!ride.pick && ride.after.driver ? ` · ${ride.after.driver.name}` : ""}</>}</div>}
    </div>
  );
}

export default function EmployeeJobs({ org }) {
  const [rows, setRows] = useState(null);
  const [next, setNext] = useState(undefined);
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false); // Neu-laden-Knopf: dreht sich, danach kurz „aktualisiert ✓“
  const [fresh, setFresh] = useState(false);
  const [day, setDay] = useState(0); // 0 = heute, 1 = morgen
  const [now, setNow] = useState(() => new Date());
  const [act, setAct] = useState(false); // Knopf gedrückt (warten auf Server)
  const [conf, setConf] = useState(null); // 06.12.2026 (Wunsch): Sicherheitsfrage nach „Ich bin da“ und „Fertig“ – { title, sub, yes, go }
  const [sheet, setSheet] = useState(null); // { job, step: "choose" | "rest", reason, rest }
  const [thanks, setThanks] = useState("");
  const [arrEdit, setArrEdit] = useState(null); // 05.12.2026: „Schon früher angekommen?“ → { at: "HH:MM" }
  const [unconf, setUnconf] = useState(null); // 05.12.2026: Einsätze ohne „Ich bin da“/„Fertig“, Zeit vorbei (my_unconfirmed)
  const [rep, setRep] = useState(null); // { job, mode: "yes" | "no", from, to, outcome, rest, note }
  const [lock, setLock] = useState(false);
  const [pick, setPick] = useState(null); // 11.12.2026: Abholung / Rückfahrt (my_pickups, Skript 85) – nur wer abgeholt wird // 04.12.2026: kurz nach „Ich bin da“ ist „Fertig“ gesperrt (kein Doppeltipp)
  const load = useCallback(async (manual = false) => {
    setErr(null); setBusy(true); setFresh(false);
    const r = await org.supabase.rpc("my_jobs", { p_org: org.orgId });
    if (r.error) { setErr(tx("Einsätze konnten nicht geladen werden.")); setRows([]); setBusy(false); return; }
    setRows(r.data || []);
    // nächster Einsatz nach morgen – nur Datum/Uhrzeit; bei Fehler einfach nichts zeigen
    const n = await org.supabase.rpc("my_next_job", { p_org: org.orgId });
    setNext(!n.error ? n.data || null : null);
    const u = await org.supabase.rpc("my_unconfirmed", { p_org: org.orgId });
    setUnconf(!u.error ? u.data || [] : null);
    const pk = await org.supabase.rpc("my_pickups", { p_org: org.orgId });
    setPick(!pk.error && pk.data && pk.data.me ? pk.data : null);
    setBusy(false); if (manual === true) { setFresh(true); setTimeout(() => setFresh(false), 2500); }
  }, [org]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { const t = setInterval(() => setNow(new Date()), 60000); return () => clearInterval(t); }, []);

  const today = isoToday(0), tomorrow = isoToday(1);
  // Abholung zu diesem Einsatz + Rück-/Weiterfahrt danach – gleiche Rechnung wie das Transport-Blatt im Büro
  const trips = React.useMemo(() => (pick ? buildTrips(pick, { back: true, homeLabel: tx("Zuhause") }) : []), [pick]); // eslint-disable-line react-hooks/exhaustive-deps
  const rideOf = (j) => {
    if (!pick) return null;
    const me = pick.me; const t = trips.find((x) => x.day === j.work_date); if (!t) return null;
    const mine = (r) => r.who.some((w) => w.id === me);
    const drv = (r) => (pick.drivers || []).find((d) => d.id === r.driverId) || null;
    const p = t.rows.find((r) => r.kind === "pick" && r.to && (r.toKeys || [r.to.key]).includes("j:" + j.id) && mine(r));
    const ps = p && p.stops.find((x) => x.who.some((w) => w.id === me));
    const o = t.rows.find((r) => r.kind !== "pick" && r.from && (r.fromKeys || [r.from.key]).includes("j:" + j.id) && mine(r));
    const os = o && o.stops.find((x) => x.who.some((w) => w.id === me));
    if (!ps && !os) return null;
    return { pick: ps ? { time: ps.time, place: ps.place.label, driver: drv(p) } : null,
      after: os ? { time: o.time, next: !!os.deadline, place: os.place.label, driver: drv(o) } : null };
  };
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const all = rows || [];
  const listToday = all.filter((j) => j.work_date === today), listTomorrow = all.filter((j) => j.work_date === tomorrow);
  const tsMin = (ts) => { const d = new Date(ts); return d.getHours() * 60 + d.getMinutes(); };
  const tsHm = (ts) => { const d = new Date(ts); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
  const hm = (m) => { m = Math.max(0, Math.round(m)); return `${Math.floor(m / 60)}:${pad(m % 60)}`; };
  // erledigt = „Fertig“ gedrückt. 05.12.2026 (Wunsch): ohne „Ich bin da“ und Zeit vorbei ist der Einsatz NICHT erledigt,
  // sondern „nicht bestätigt“ – vielleicht war die Person gar nicht da. Mitarbeiter, Büro und Inhaber sehen einen Hinweis.
  const isDone = (j) => !!j.finished_at;
  const isUnconf = (j) => j.work_date === today && !j.arrived_at && !j.finished_at && toMin(j.start_time) + (j.duration_min || 0) <= nowMin;
  const unconfIds = new Set((unconf || []).map((u) => u.id));
  const isNow = (j) => j.work_date === today && !isDone(j) && !isUnconf(j) && (!!j.arrived_at || toMin(j.start_time) <= nowMin);
  const endMin = (j) => toMin(j.start_time) + (j.duration_min || 0);
  async function checkin(j, at) {
    setAct(true); setErr(null);
    const r = await org.supabase.rpc("job_checkin", at ? { p_job: j.id, p_at: atToday(at) } : { p_job: j.id });
    setArrEdit(null);
    setAct(false);
    if (r.error) { setErr(r.error.message); return; }
    setLock(true); setTimeout(() => setLock(false), 3000);
    await load();
  }
  async function finish(outcome) {
    const j = sheet.job; setAct(true); setErr(null);
    if (sheet.at) {
      const m = toMin(sheet.at);
      if (m > nowMin) { setAct(false); setErr(tx("Die Uhrzeit liegt in der Zukunft.")); return; }
      if (j.arrived_at && m < tsMin(j.arrived_at)) { setAct(false); setErr(tx("Fertig kann nicht vor der Ankunft sein.")); return; }
    }
    const args = { p_job: j.id, p_outcome: outcome, p_remaining_min: outcome === "partial" ? sheet.rest : null, p_reason: sheet.reason || null };
    if (sheet.at) args.p_at = atToday(sheet.at);
    const r = await org.supabase.rpc("job_finish", args);
    setAct(false);
    if (r.error) { setErr(r.error.message); return; }
    setSheet(null); setThanks(outcome === "partial" ? tx("Gespeichert – das Büro plant den Rest mit dem Kunden.") : tx("Danke! Einsatz erledigt ✓"));
    setTimeout(() => setThanks(""), 4000);
    await load();
  }
  async function report() {
    const j = rep.job; setAct(true); setErr(null);
    const args = { p_job: j.id, p_absent: rep.mode === "no", p_arrived: null, p_finished: null, p_outcome: "done", p_remaining_min: null, p_note: rep.note || null };
    if (rep.mode === "yes") {
      if (!rep.from || !rep.to) { setAct(false); setErr(tx("Bitte Ankunft und Ende angeben.")); return; }
      if (toMin(rep.to) <= toMin(rep.from)) { setAct(false); setErr(tx("Fertig kann nicht vor der Ankunft sein.")); return; }
      if (j.work_date === today && toMin(rep.to) > nowMin) { setAct(false); setErr(tx("Die Uhrzeit liegt in der Zukunft.")); return; }
      Object.assign(args, { p_arrived: atDay(j.work_date, rep.from), p_finished: atDay(j.work_date, rep.to), p_outcome: rep.outcome, p_remaining_min: rep.outcome === "partial" ? rep.rest : null });
    }
    const r = await org.supabase.rpc("job_report", args);
    setAct(false);
    if (r.error) { setErr(r.error.message); return; }
    setRep(null); setThanks(rep.mode === "no" ? tx("Gemeldet – das Büro kümmert sich darum.") : tx("Danke! Zeiten gespeichert ✓"));
    setTimeout(() => setThanks(""), 4000);
    await load();
  }
  const openRep = (u, mode) => {
    const nowHm = `${pad(Math.floor(nowMin / 60))}:${pad(nowMin % 60)}`; const end = endOf(u.start_time, u.duration_min);
    setErr(null); setRep({ job: u, mode, from: u.start_time, to: u.work_date === today && end > nowHm ? nowHm : end, outcome: "done", rest: 60, note: "" });
  };
  // Hero: laufender oder nächster Einsatz (heute, sonst morgen) – nicht bestätigte Einsätze stehen oben im gelben Hinweis
  const hero = listToday.find((j) => !isDone(j) && !isUnconf(j)) || listTomorrow[0] || null;
  const countdown = (j) => {
    if (j.arrived_at && j.work_date === today) {
      const left = endMin(j) - nowMin;
      return left >= 0 ? tx("Vor Ort seit {0} · noch {1} Std.", tsHm(j.arrived_at), hm(left)) : tx("Vor Ort seit {0} · läuft länger (+{1})", tsHm(j.arrived_at), hm(-left));
    }
    if (isNow(j)) return tx("Jetzt im Einsatz · bis {0}", endOf(j.start_time, j.duration_min));
    if (j.work_date !== today) return tx("Morgen");
    const m = toMin(j.start_time) - nowMin; const h = Math.floor(m / 60), mm = m % 60;
    return h ? tx("in {0} Std. {1} Min.", h, mm) : tx("in {0} Min.", mm);
  };
  const shown = day === 0 ? listToday : listTomorrow;
  const dShown = new Date((day === 0 ? today : tomorrow) + "T12:00:00");
  const routeOf = (j) => mapsHref({ lat: j.lat, lng: j.lng, maps_url: j.maps_url, address: j.address });

  return (
    <div>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", margin: "0 2px 12px" }}>
        <div style={{ fontSize: 20, fontWeight: 750, color: INK, letterSpacing: -0.3 }}>{tx("Meine Einsätze")}</div>
        <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>{fresh && <span role="status" style={{ fontSize: 13, fontWeight: 600, color: "#15803D" }}>✓ {tx("aktualisiert")}</span>}<button onClick={() => load(true)} disabled={busy} aria-label={tx("Neu laden")} style={{ border: 0, background: "#fff", borderRadius: 12, width: 40, height: 40, display: "grid", placeItems: "center", color: PRIMARY, cursor: "pointer", boxShadow: "0 1px 3px rgba(27,34,48,.08)" }}><RefreshCw size={18} className={busy ? "dg-spin" : undefined} /></button></span>
      <style>{`@keyframes dgspin{to{transform:rotate(360deg)}} .dg-spin{animation:dgspin .8s linear infinite}`}</style>
      </div>
      {err && <div role="alert" style={{ background: "#FDECEC", color: "#8F1B1B", borderRadius: 12, padding: "10px 12px", fontSize: 14, marginBottom: 10 }}>{err}</div>}
      {rows === null && <div style={{ fontSize: 14, color: MUTED }}>{tx("Lädt …")}</div>}

      {/* 05.12.2026: nicht bestätigte Einsätze (letzte 3 Tage) – „Warst du da?“ */}
      {unconf && unconf.length > 0 && (
        <div role="alert" data-unconfirmed style={{ background: "#FEF3C7", border: "1.5px solid #F59E0B", borderRadius: 18, padding: "12px 14px", marginBottom: 14, color: "#78350F" }}>
          <div style={{ fontSize: 16, fontWeight: 750 }}>⚠ {unconf.length > 1 ? tx("{0} Einsätze nicht bestätigt", unconf.length) : tx("Einsatz nicht bestätigt")}</div>
          <div style={{ fontSize: 13, marginTop: 2 }}>{tx("Du hast weder „Ich bin da“ noch „Fertig“ gedrückt. Warst du da? Das Büro sieht diesen Hinweis auch.")}</div>
          {unconf.map((u) => (
            <div key={u.id} style={{ background: "#fff", borderRadius: 14, padding: "10px 12px", marginTop: 10, color: INK }}>
              <div style={{ fontSize: 13, color: MUTED }}>{u.work_date === today ? tx("Heute") : `${wdShort(new Date(u.work_date + "T12:00:00").getDay())} ${dm(new Date(u.work_date + "T12:00:00"))}`} · <span className="tn">{u.start_time} – {endOf(u.start_time, u.duration_min)}</span></div>
              <div style={{ fontSize: 16, fontWeight: 700 }}>{u.customer}</div>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, marginTop: 8 }}>
                <button type="button" onClick={() => openRep(u, "yes")} style={{ border: 0, minHeight: 44, borderRadius: 12, background: "#22C55E", color: "#fff", fontSize: 14, fontWeight: 750, cursor: "pointer" }}>{tx("Ja – Zeiten eintragen")}</button>
                <button type="button" onClick={() => openRep(u, "no")} style={{ border: "1.5px solid #CBD5E1", minHeight: 44, borderRadius: 12, background: "#fff", color: INK, fontSize: 14, fontWeight: 650, cursor: "pointer" }}>{tx("Nein, war nicht da")}</button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Große Karte: nächster Einsatz – oder freie Tage */}
      {rows !== null && (hero ? (
        <div style={{ background: `linear-gradient(135deg, ${PRIMARY} 0%, #34539A 100%)`, color: "#fff", borderRadius: 18, padding: "10px 12px", marginBottom: 12, boxShadow: "0 6px 18px rgba(36,59,107,.25)" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, opacity: 0.9 }}>
            {(isNow(hero) || hero.arrived_at) && <span aria-hidden="true" style={{ width: 9, height: 9, borderRadius: 999, background: hero.arrived_at && endMin(hero) < nowMin ? "#FB923C" : "#4ADE80", boxShadow: "0 0 0 4px rgba(74,222,128,.25)" }} />}
            <span>{isNow(hero) || hero.arrived_at ? "" : tx("Dein nächster Einsatz") + " · "}{countdown(hero)}</span>
          </div>
          <div className="tn" style={{ fontSize: 22, fontWeight: 750, letterSpacing: -0.5, margin: "2px 0 0", lineHeight: 1.15 }}>{hero.start_time} – {endOf(hero.start_time, hero.duration_min)}</div>
          {/* 06.12.2026 (Wunsch): kompakter fürs Handy – Kunde und Adresse je eine Zeile, Team in einer Zeile */}
          <div style={{ fontSize: 16, fontWeight: 650, marginTop: 1, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{hero.customer}</div>
          <div style={{ fontSize: 13, opacity: 0.85, marginTop: 1, display: "flex", gap: 5, alignItems: "center", minWidth: 0 }}><MapPin size={14} style={{ flex: "0 0 auto" }} /><span style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{hero.address}</span></div>
          {hero.service && <span style={{ display: "inline-block", marginTop: 6, background: "rgba(255,255,255,.16)", borderRadius: 999, padding: "2px 9px", fontSize: 12, maxWidth: "100%", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", boxSizing: "border-box" }}>{hero.service}</span>}
          {hero.team && hero.team.length > 0 && <div style={{ marginTop: 6 }}><Avatars names={hero.team} light compact /></div>}
          {!hero.arrived_at && <Ride ride={rideOf(hero)} light />}
          {hero.work_date === today && hero.arrived_at ? (
            // 04.12.2026 (Wunsch): „Fertig“ nicht an derselben Stelle wie „Ich bin da“ – dort steht jetzt nur der Hinweis „Vor Ort“,
            // der Knopf liegt weiter unten und ist nach dem Ankommen 3 Sekunden gesperrt.
            <div>
              <div aria-live="polite" style={{ marginTop: 8, minHeight: 34, borderRadius: 12, background: "rgba(255,255,255,.14)", color: "#fff", fontSize: 14, fontWeight: 650, display: "flex", alignItems: "center", justifyContent: "center", gap: 8 }}>📍 {tx("Vor Ort seit {0}", tsHm(hero.arrived_at))}</div>
              <button type="button" onClick={() => setSheet({ job: hero, step: "choose", reason: "", rest: 60 })} disabled={act || lock}
                style={{ marginTop: 18, width: "100%", border: 0, minHeight: 40, borderRadius: 12, background: "#22C55E", color: "#fff", fontSize: 15, fontWeight: 750, cursor: act || lock ? "default" : "pointer", opacity: lock ? 0.55 : 1 }}>✓ {tx("Fertig")}</button>
            </div>
          ) : (
            <div style={{ display: "grid", gridTemplateColumns: hero.work_date === today && routeOf(hero) ? "1fr 1fr" : "1fr", gap: 8, marginTop: 8 }}>
              {routeOf(hero) && (
                <a href={routeOf(hero)} target="_blank" rel="noopener noreferrer" style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 6, minHeight: 36, borderRadius: 12, background: hero.work_date === today ? "rgba(255,255,255,.16)" : "#fff", color: hero.work_date === today ? "#fff" : PRIMARY, fontSize: 14, fontWeight: 700, textDecoration: "none" }}>
                  <Navigation size={15} />{hero.work_date === today ? tx("Route") : tx("Route starten")}
                </a>
              )}
              {hero.work_date === today && (
                <button type="button" onClick={() => setConf({ title: tx("Bist du wirklich bei {0} angekommen?", hero.customer), sub: tx("Ankunft: {0}", `${pad(Math.floor(nowMin / 60))}:${pad(nowMin % 60)}`), yes: tx("Ja, ich bin da"), go: () => checkin(hero) })} disabled={act} style={{ border: 0, minHeight: 36, borderRadius: 12, background: "#fff", color: PRIMARY, fontSize: 14, fontWeight: 750, cursor: "pointer" }}>▶ {tx("Ich bin da")}</button>
              )}
            </div>
          )}
          {hero.work_date === today && !hero.arrived_at && (
            // 05.12.2026 (Wunsch): „Ich bin da“ vergessen → Ankunftszeit nachtragen (das Büro sieht „korrigiert“)
            arrEdit ? (
              <div style={{ marginTop: 10, background: "rgba(255,255,255,.12)", borderRadius: 14, padding: "10px 12px" }} data-arrive-edit>
                <label style={{ fontSize: 14, display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>{tx("Angekommen um")}
                  <input type="time" value={arrEdit.at} max={`${pad(Math.floor(nowMin / 60))}:${pad(nowMin % 60)}`} onChange={(e) => setArrEdit({ at: e.target.value })} style={{ fontSize: 16, borderRadius: 10, border: 0, padding: "6px 8px", color: INK }} />
                </label>
                <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
                  <button type="button" disabled={act || !arrEdit.at || toMin(arrEdit.at) > nowMin} onClick={() => { const at = arrEdit.at; setConf({ title: tx("Bist du wirklich bei {0} angekommen?", hero.customer), sub: tx("Ankunft: {0}", at), yes: tx("Ja, ich bin da"), go: () => checkin(hero, at) }); }} style={{ flex: 1, border: 0, minHeight: 42, borderRadius: 12, background: "#fff", color: PRIMARY, fontSize: 15, fontWeight: 750, cursor: "pointer" }}>{tx("Ich bin seit {0} da", arrEdit.at || "–")}</button>
                  <button type="button" onClick={() => setArrEdit(null)} style={{ border: 0, minHeight: 42, borderRadius: 12, background: "transparent", color: "#fff", fontSize: 14, cursor: "pointer", padding: "0 10px" }}>{tx("Abbrechen")}</button>
                </div>
                {arrEdit.at && toMin(arrEdit.at) > nowMin && <div style={{ fontSize: 13, marginTop: 6, color: "#FECACA" }}>{tx("Die Uhrzeit liegt in der Zukunft.")}</div>}
              </div>
            ) : (
              <button type="button" onClick={() => setArrEdit({ at: hero.start_time.slice(0, 5) <= `${pad(Math.floor(nowMin / 60))}:${pad(nowMin % 60)}` ? hero.start_time.slice(0, 5) : `${pad(Math.floor(nowMin / 60))}:${pad(nowMin % 60)}` })}
                style={{ marginTop: 6, border: 0, background: "none", color: "rgba(255,255,255,.8)", fontSize: 12, textDecoration: "underline", cursor: "pointer", padding: 0 }} data-arrive-earlier>{tx("„Ich bin da“ vergessen? Uhrzeit nachtragen")}</button>
            )
          )}
        </div>
      ) : (
        <div style={{ background: "linear-gradient(135deg, #E6F4EA 0%, #F3FAF5 100%)", borderRadius: 22, padding: "20px 18px", marginBottom: 16, color: "#14532D", textAlign: "center" }}>
          <div aria-hidden="true" style={{ fontSize: 40, lineHeight: 1 }}>🌴</div>
          <div style={{ fontSize: 18, fontWeight: 700, marginTop: 8 }}>{listToday.length ? (listToday.some(isUnconf) ? tx("Heute keine weiteren Einsätze") : tx("Für heute alles erledigt – danke!")) : tx("Heute und morgen frei")}</div>
          <div style={{ fontSize: 14, marginTop: 4, opacity: 0.85 }}>
            {next ? tx("Nächster Einsatz: {0} · {1}", `${wdShort(new Date(next.work_date + "T12:00:00").getDay())} ${dm(new Date(next.work_date + "T12:00:00"))}`, next.start_time)
              : next === null ? tx("Noch nichts geplant – erhol dich gut!") : ""}
          </div>
        </div>
      ))}

      {/* Heute / Morgen */}
      {rows !== null && (
        <>
          <div role="tablist" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", background: "#fff", borderRadius: 14, padding: 4, marginBottom: 10, boxShadow: "0 1px 3px rgba(27,34,48,.06)" }}>
            {[[0, tx("Heute"), listToday.length], [1, tx("Morgen"), listTomorrow.length]].map(([k, label, n]) => (
              <button key={k} role="tab" aria-selected={day === k} onClick={() => setDay(k)} style={{ border: 0, borderRadius: 11, minHeight: 40, cursor: "pointer", fontSize: 15, fontWeight: day === k ? 700 : 550, background: day === k ? PRIMARY : "transparent", color: day === k ? "#fff" : INK }}>
                {label}{n ? <span style={{ marginLeft: 6, fontSize: 12, borderRadius: 999, padding: "1px 7px", background: day === k ? "rgba(255,255,255,.2)" : "#E9EEF8" }}>{n}</span> : null}
              </button>
            ))}
          </div>
          <div style={{ fontSize: 13, fontWeight: 650, color: MUTED, margin: "0 2px 8px" }}>{wdLong(dShown.getDay())}, {dmy(dShown)}</div>
          {shown.length === 0 && <div style={{ background: "#fff", borderRadius: 16, padding: "16px 14px", fontSize: 14, color: MUTED, textAlign: "center" }}>☕ {tx("Keine Einsätze an diesem Tag.")}</div>}
          {shown.map((j) => {
            const href = routeOf(j); const done = isDone(j); const col = colorOf(j.service || j.customer);
            return (
              <article key={j.id} style={{ position: "relative", background: "#fff", borderRadius: 18, padding: "14px 14px 14px 18px", marginBottom: 10, color: INK, overflow: "hidden", opacity: done ? 0.6 : 1, boxShadow: "0 1px 4px rgba(27,34,48,.07)" }}>
                <span aria-hidden="true" style={{ position: "absolute", left: 0, top: 0, bottom: 0, width: 6, background: col }} />
                <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                  <span className="tn" style={{ background: `${col}1A`, color: INK, borderRadius: 10, padding: "4px 10px", fontSize: 16, fontWeight: 750 }}>{j.start_time} – {endOf(j.start_time, j.duration_min)}</span>
                  {j.arrived_at && !j.finished_at && <span style={{ fontSize: 12, fontWeight: 700, color: "#1D4ED8", background: "#DBEAFE", borderRadius: 999, padding: "3px 9px" }}>● {tx("vor Ort")}</span>}
                  {!j.arrived_at && isNow(j) && <span style={{ fontSize: 12, fontWeight: 700, color: "#15803D", background: "#DCFCE7", borderRadius: 999, padding: "3px 9px" }}>● {tx("jetzt")}</span>}
                  {j.finished_at && j.outcome === "partial" && <span style={{ fontSize: 12, fontWeight: 700, color: "#6B21A8", background: "#F3E8FF", borderRadius: 999, padding: "3px 9px" }}>⏸ {tx("nicht fertig")}</span>}
                  {j.finished_at && j.outcome !== "partial" && <span style={{ fontSize: 12, fontWeight: 700, color: "#15803D" }}>✓ {tx("fertig {0}", tsHm(j.finished_at))}</span>}
                  {isUnconf(j) && (unconf && !unconfIds.has(j.id)
                    ? <span style={{ fontSize: 12, fontWeight: 700, color: "#9F1239", background: "#FFE4E6", borderRadius: 999, padding: "3px 9px" }}>✗ {tx("abwesend gemeldet")}</span>
                    : <span style={{ fontSize: 12, fontWeight: 700, color: "#92400E", background: "#FEF3C7", borderRadius: 999, padding: "3px 9px" }}>⚠ {tx("nicht bestätigt")}</span>)}
                  {hero && hero.id === j.id && !isNow(j) && <span style={{ fontSize: 12, fontWeight: 700, color: PRIMARY, background: "#E9EEF8", borderRadius: 999, padding: "3px 9px" }}>{tx("als Nächstes")}</span>}
                </div>
                <div style={{ fontSize: 17, fontWeight: 700, marginTop: 8 }}>{j.customer}</div>
                <div style={{ fontSize: 14, color: MUTED, marginTop: 2, display: "flex", gap: 5, alignItems: "flex-start" }}><MapPin size={15} style={{ flex: "0 0 auto", marginTop: 2 }} />{j.address}</div>
                {!done && !(hero && hero.id === j.id && !hero.arrived_at) && <Ride ride={rideOf(j)} />}
                <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 8 }}>
                  {j.service && <span style={{ fontSize: 13, borderRadius: 999, padding: "3px 10px", background: `${col}1A`, color: INK }}>📋 {j.service}</span>}
                  {j.material && <span style={{ fontSize: 13, borderRadius: 999, padding: "3px 10px", background: "#EEF2F7" }}>🧴 {j.material === "ours" ? tx("Material: von uns") : tx("Material: vom Kunden")}</span>}
                </div>
                {j.team && j.team.length > 0 && <div style={{ marginTop: 10 }}><Avatars names={j.team} /></div>}
                {j.notes && <div style={{ whiteSpace: "pre-wrap", background: "#FFF7E6", color: "#7A4B00", borderRadius: 12, padding: "9px 11px", fontSize: 14, marginTop: 10 }}>📝 {j.notes}</div>}
                {Array.isArray(j.fields) && j.fields.length > 0 && (
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 8 }}>
                    {j.fields.map((f, i) => <span key={i} style={{ fontSize: 13, borderRadius: 10, padding: "3px 9px", background: "#F1F5F9" }}><b>{f.name}:</b> {f.kind === "bool" ? (f.value ? tx("Ja") : tx("Nein")) : String(f.value)}</span>)}
                  </div>
                )}
                {/* nur EIN Route-Knopf je Einsatz: für den nächsten Einsatz steht er oben in der großen Karte */}
                {href && !done && !isUnconf(j) && !(hero && hero.id === j.id) && (
                  <a href={href} target="_blank" rel="noopener noreferrer" style={{ marginTop: 12, display: "flex", alignItems: "center", justifyContent: "center", gap: 6, minHeight: 44, borderRadius: 12, border: `1.5px solid ${PRIMARY}`, color: PRIMARY, fontSize: 15, fontWeight: 650, textDecoration: "none" }}>
                    <MapPin size={17} />{tx("Route")}
                  </a>
                )}
              </article>
            );
          })}
          <div style={{ fontSize: 12, color: MUTED, margin: "6px 2px 0" }}>{tx("Hinweise zum Einsatz sind nur am Tag selbst sichtbar.")}</div>
        </>
      )}
      {thanks && <div role="status" style={{ position: "fixed", left: 16, right: 16, bottom: 96, zIndex: 60, background: "#14532D", color: "#fff", borderRadius: 14, padding: "12px 14px", fontSize: 15, fontWeight: 650, textAlign: "center", boxShadow: "0 6px 20px rgba(0,0,0,.2)" }}>{thanks}</div>}
      {conf && (
        <div role="alertdialog" aria-modal="true" aria-label={conf.title} data-confirm style={{ position: "fixed", inset: 0, zIndex: 90, display: "grid", placeItems: "center", padding: 20 }}>
          <div onClick={() => setConf(null)} style={{ position: "absolute", inset: 0, background: "rgba(15,23,42,.5)" }} />
          <div style={{ position: "relative", background: "#fff", borderRadius: 20, padding: "18px 16px 14px", width: "100%", maxWidth: 360, color: INK, textAlign: "center", boxShadow: "0 12px 40px rgba(15,23,42,.3)" }}>
            <div style={{ fontSize: 17, fontWeight: 750 }}>{conf.title}</div>
            {conf.sub && <div className="tn" style={{ fontSize: 14, color: MUTED, marginTop: 4 }}>{conf.sub}</div>}
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, marginTop: 16 }}>
              <button type="button" onClick={() => setConf(null)} style={{ border: "1.5px solid #CBD5E1", minHeight: 46, borderRadius: 14, background: "#fff", color: INK, fontSize: 15, fontWeight: 650, cursor: "pointer" }}>{tx("Nein, zurück")}</button>
              <button type="button" onClick={() => { const go = conf.go; setConf(null); go(); }} style={{ border: 0, minHeight: 46, borderRadius: 14, background: "#22C55E", color: "#fff", fontSize: 15, fontWeight: 750, cursor: "pointer" }}>{conf.yes}</button>
            </div>
          </div>
        </div>
      )}
      {rep && (() => {
        const j = rep.job; const yes = rep.mode === "yes";
        const chip = (on) => ({ border: `1.5px solid ${on ? PRIMARY : "#CBD5E1"}`, background: on ? PRIMARY : "#fff", color: on ? "#fff" : INK, borderRadius: 999, padding: "8px 13px", fontSize: 14, margin: "6px 6px 0 0", cursor: "pointer" });
        const inp = { fontSize: 16, borderRadius: 10, border: "1.5px solid #CBD5E1", padding: "6px 8px", width: "100%", boxSizing: "border-box" };
        const RESTS = [[60, "1 Std."], [120, "2 Std."], [180, "3 Std."], [240, "4 Std."], [480, "ganzer Tag"]];
        const dayTxt = j.work_date === today ? tx("Heute") : `${wdShort(new Date(j.work_date + "T12:00:00").getDay())} ${dm(new Date(j.work_date + "T12:00:00"))}`;
        return (
          <div role="dialog" aria-modal="true" aria-label={tx("Einsatz nachtragen")} data-report-sheet style={{ position: "fixed", inset: 0, zIndex: 70 }}>
            <div onClick={() => !act && setRep(null)} style={{ position: "absolute", inset: 0, background: "rgba(15,23,42,.4)" }} />
            <div style={{ position: "absolute", left: 0, right: 0, bottom: 0, background: "#fff", borderRadius: "24px 24px 0 0", padding: "14px 18px 26px", maxWidth: 560, margin: "0 auto", color: INK }}>
              <div style={{ width: 40, height: 5, borderRadius: 5, background: "#CBD5E1", margin: "0 auto 12px" }} />
              <div style={{ fontSize: 18, fontWeight: 750 }}>{tx("Einsatz bei {0}", j.customer)}</div>
              <div className="tn" style={{ fontSize: 13, color: MUTED, marginTop: 2 }}>{dayTxt} · {tx("geplant {0} – {1}", j.start_time, endOf(j.start_time, j.duration_min))}</div>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, marginTop: 12 }}>
                <button type="button" onClick={() => setRep({ ...rep, mode: "yes" })} style={{ ...chip(yes), margin: 0, minHeight: 42 }}>{tx("Ich war da")}</button>
                <button type="button" onClick={() => setRep({ ...rep, mode: "no" })} style={{ ...chip(!yes), margin: 0, minHeight: 42 }}>{tx("Ich war nicht da")}</button>
              </div>
              {yes ? (
                <>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, marginTop: 14 }}>
                    <label style={{ fontSize: 14, fontWeight: 700 }}>{tx("Angekommen")}<input type="time" value={rep.from} onChange={(e) => setRep({ ...rep, from: e.target.value })} style={{ ...inp, marginTop: 4 }} /></label>
                    <label style={{ fontSize: 14, fontWeight: 700 }}>{tx("Fertig um")}<input type="time" value={rep.to} onChange={(e) => setRep({ ...rep, to: e.target.value })} style={{ ...inp, marginTop: 4 }} /></label>
                  </div>
                  <div style={{ marginTop: 12 }}>
                    <button type="button" onClick={() => setRep({ ...rep, outcome: "done" })} style={chip(rep.outcome === "done")}>✅ {tx("Alles erledigt")}</button>
                    <button type="button" onClick={() => setRep({ ...rep, outcome: "partial" })} style={chip(rep.outcome === "partial")}>⏸ {tx("Nicht fertig")}</button>
                  </div>
                  {rep.outcome === "partial" && (
                    <div style={{ marginTop: 8 }}>
                      <div style={{ fontSize: 14, fontWeight: 700 }}>{tx("Wie lange dauert es noch?")}</div>
                      <div>{RESTS.map(([m, l]) => <button key={m} type="button" onClick={() => setRep({ ...rep, rest: m })} style={chip(rep.rest === m)}>{tx(l)}</button>)}</div>
                    </div>
                  )}
                </>
              ) : (
                <label style={{ display: "block", marginTop: 14, fontSize: 14, fontWeight: 700 }}>{tx("Grund")} <span style={{ color: MUTED, fontWeight: 400 }}>{tx("(optional)")}</span>
                  <textarea value={rep.note} maxLength={300} rows={2} onChange={(e) => setRep({ ...rep, note: e.target.value })} placeholder={tx("z. B. krank, Kunde nicht da")} style={{ ...inp, marginTop: 4, resize: "vertical", fontFamily: "inherit" }} />
                </label>
              )}
              <button type="button" disabled={act} onClick={report} style={{ width: "100%", border: 0, minHeight: 52, borderRadius: 16, fontSize: 16, fontWeight: 750, cursor: "pointer", marginTop: 16, background: yes ? "#22C55E" : "#E11D48", color: "#fff" }}>{yes ? tx("Zeiten speichern") : tx("Abwesenheit melden")}</button>
              <div style={{ fontSize: 12, color: MUTED, marginTop: 8, textAlign: "center" }}>{yes ? tx("Das Büro sieht, dass die Zeiten nachgetragen wurden.") : tx("Das Büro wird informiert und klärt den Termin.")}</div>
              {err && <div role="alert" style={{ marginTop: 10, color: "#8F1B1B", fontSize: 14 }}>{err}</div>}
            </div>
          </div>
        );
      })()}
      {sheet && (() => {
        const j = sheet.job; const endM = sheet.at ? toMin(sheet.at) : nowMin; const arr = j.arrived_at ? tsMin(j.arrived_at) : endM; const actual = endM - arr; const longer = actual - (j.duration_min || 0) > 15;
        const nowHm = `${pad(Math.floor(nowMin / 60))}:${pad(nowMin % 60)}`;
        const planEnd = endOf(j.start_time, j.duration_min); // Vorschlag für „Früher …“: geplantes Ende, sonst jetzt
        const earlier = () => setSheet({ ...sheet, at: planEnd < nowHm && (!j.arrived_at || toMin(planEnd) >= tsMin(j.arrived_at)) ? planEnd : nowHm });
        const REASONS = ["Mehr Arbeit", "Kunde wollte mehr", "Später angefangen", "Anderes"];
        const RESTS = [[60, "1 Std."], [120, "2 Std."], [180, "3 Std."], [240, "4 Std."], [480, "ganzer Tag"]];
        const big = { width: "100%", border: 0, minHeight: 56, borderRadius: 16, fontSize: 16, fontWeight: 750, cursor: "pointer", marginTop: 10, display: "flex", alignItems: "center", gap: 10, padding: "0 16px" };
        const chip = (on) => ({ border: `1.5px solid ${on ? PRIMARY : "#CBD5E1"}`, background: on ? PRIMARY : "#fff", color: on ? "#fff" : INK, borderRadius: 999, padding: "8px 13px", fontSize: 14, margin: "6px 6px 0 0", cursor: "pointer" });
        return (
          <div role="dialog" aria-modal="true" aria-label={tx("Einsatz abschließen")} style={{ position: "fixed", inset: 0, zIndex: 70 }}>
            <div onClick={() => !act && setSheet(null)} style={{ position: "absolute", inset: 0, background: "rgba(15,23,42,.4)" }} />
            <div style={{ position: "absolute", left: 0, right: 0, bottom: 0, background: "#fff", borderRadius: "24px 24px 0 0", padding: "14px 18px 26px", maxWidth: 560, margin: "0 auto", color: INK }}>
              <div style={{ width: 40, height: 5, borderRadius: 5, background: "#CBD5E1", margin: "0 auto 12px" }} />
              <div style={{ fontSize: 18, fontWeight: 750 }}>{tx("Einsatz bei {0}", j.customer)}</div>
              <div className="tn" style={{ fontSize: 13, color: MUTED, marginTop: 2 }}>{tx("{0} – {1} · {2} Std. (geplant {3})", j.arrived_at ? tsHm(j.arrived_at) : "–", sheet.at || nowHm, hm(actual), hm(j.duration_min))}</div>
              {/* 05.12.2026 (Wunsch): „Fertig“ vergessen → richtige Uhrzeit wählen; das Büro sieht „korrigiert“ */}
              <div style={{ marginTop: 12 }} data-finish-time>
                <div style={{ fontSize: 14, fontWeight: 700 }}>{tx("Wann warst du fertig?")}</div>
                <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap" }}>
                  <button type="button" onClick={() => setSheet({ ...sheet, at: null })} style={chip(!sheet.at)}>{tx("Jetzt ({0})", nowHm)}</button>
                  <button type="button" onClick={earlier} style={chip(!!sheet.at)}>{tx("Früher …")}</button>
                  {sheet.at && <input type="time" value={sheet.at} max={nowHm} min={j.arrived_at ? tsHm(j.arrived_at) : undefined} onChange={(e) => setSheet({ ...sheet, at: e.target.value || null })} aria-label={tx("Fertig um")} style={{ fontSize: 16, borderRadius: 10, border: "1.5px solid #CBD5E1", padding: "6px 8px", marginTop: 6 }} />}
                </div>
              </div>
              {sheet.step === "choose" ? (
                <>
                  <button type="button" disabled={act} onClick={() => setConf({ title: tx("Ist der Einsatz wirklich fertig?"), sub: `${sheet.job.customer} · ${tx("Fertig um {0}", sheet.at || `${pad(Math.floor(nowMin / 60))}:${pad(nowMin % 60)}`)}`, yes: tx("Ja, fertig"), go: () => finish("done") })} style={{ ...big, background: "#22C55E", color: "#fff" }}>✅ {tx("Alles erledigt")}</button>
                  <button type="button" disabled={act} onClick={() => setSheet({ ...sheet, step: "rest" })} style={{ ...big, background: "#F3E8FF", color: "#6B21A8" }}>⏸ {tx("Nicht fertig – muss weitergehen")}</button>
                </>
              ) : (
                <>
                  <div style={{ marginTop: 14, fontSize: 15, fontWeight: 700 }}>{tx("Wie lange dauert es noch?")}</div>
                  <div>{RESTS.map(([m, l]) => <button key={m} type="button" onClick={() => setSheet({ ...sheet, rest: m })} style={chip(sheet.rest === m)}>{tx(l)}</button>)}</div>
                  <button type="button" disabled={act} onClick={() => setConf({ title: tx("Wirklich als „nicht fertig“ speichern?"), sub: `${sheet.job.customer} · ${tx("Fertig um {0}", sheet.at || `${pad(Math.floor(nowMin / 60))}:${pad(nowMin % 60)}`)}`, yes: tx("Ja, speichern"), go: () => finish("partial") })} style={{ ...big, background: "#7C3AED", color: "#fff", justifyContent: "center" }}>{tx("Speichern")}</button>
                  <button type="button" onClick={() => setSheet({ ...sheet, step: "choose" })} style={{ border: 0, background: "none", color: MUTED, fontSize: 14, marginTop: 8, cursor: "pointer", width: "100%" }}>{tx("Zurück")}</button>
                </>
              )}
              {longer && (
                <div style={{ marginTop: 14 }}>
                  <div style={{ fontSize: 14, fontWeight: 650 }}>{tx("Es hat länger gedauert – warum?")} <span style={{ color: MUTED, fontWeight: 400 }}>{tx("(optional)")}</span></div>
                  <div>{REASONS.map((r) => <button key={r} type="button" onClick={() => setSheet({ ...sheet, reason: sheet.reason === r ? "" : r })} style={chip(sheet.reason === r)}>{tx(r)}</button>)}</div>
                </div>
              )}
              {err && <div role="alert" style={{ marginTop: 10, color: "#8F1B1B", fontSize: 14 }}>{err}</div>}
            </div>
          </div>
        );
      })()}
    </div>
  );
}
