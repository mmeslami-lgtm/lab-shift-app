"use client";

import { FEATURES } from "../lib/features";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { supabase, supabaseConfigured } from "../lib/supabaseClient";
import LoginForm from "./LoginForm";
import { LEGAL_DOCS } from "../lib/legal";
import { COUNTRIES, LANGUAGES } from "../lib/country";
import { INDUSTRY_KEYS, industryLabel, plannerOf, tourenOf } from "../lib/industries";

const LEGAL_LABEL = { testphase: "Nutzungsbedingungen", avv: "AVV", fiktive_daten: "nur fiktive Daten" };
const LEGAL_HREF = Object.fromEntries(LEGAL_DOCS.filter((d) => d.href).map((d) => [d.key, d.href]));

const INK = "#1B2433", PRIMARY = "#243B6B", PAPER = "#E9EEF8", MUTED = "#6B7588", LINE = "#D9DEE7";
const GULF = ["AE", "SA", "OM", "BH", "QA", "KW"]; // Gulf Accounting (30.11.2026): erst Land der Firma auf einen Golfstaat stellen
const PRODUCT_LABEL = { lab_planner: "Dienstplaner Labor", generic_planner: "Dienstplaner allgemein", employee_app: "Mitarbeiter-App", time_tracking: "Zeiterfassung", touren: "Touren", inventory: "Lagerverwaltung", inv_purchasing: "Einkauf (Lieferanten, Bestellungen)", inv_docs_ai: "KI-Belege (Lieferschein, Spesen-Beleg)", ai_assistant: "KI-Assistent", spesen: "Spesen", rechnungen: "Rechnungen (E-Rechnung DE)", gulf_accounting: "Gulf Accounting" };
// Lager-Bereiche: in der Firmenliste aufklappbar mit Häkchen (KI-Assistent bleibt ein eigener Knopf)
const INV_GROUP = ["inventory", "inv_purchasing"]; // 20.12.2026: KI-Belege gilt auch für Spesen → eigener Knopf
const INV_LABEL = { inventory: "Lagerverwaltung (Scanner, Bestand, Zu bestellen)", inv_purchasing: "Einkauf (Lieferanten, Bestellungen)", inv_docs_ai: "Lieferschein-Scan (KI)" };
const ROLE_LABEL = { owner: "Inhaber", supervisor: "Leitung", planner: "Schichtplaner", employee: "Mitarbeitende", office: "Büro" };
const card = { background: "#fff", borderRadius: 18, padding: 16, marginBottom: 12 };
const btn = { border: 0, borderRadius: 12, background: PRIMARY, color: "#fff", fontSize: 15, fontWeight: 650, padding: "10px 14px", cursor: "pointer" };
const ghost = { border: "1.5px solid #9AAED0", borderRadius: 10, background: "#fff", color: INK, fontSize: 14, fontWeight: 600, padding: "7px 10px", cursor: "pointer" };
const fld = { display: "block", width: "100%", boxSizing: "border-box", marginTop: 4, border: `1px solid ${LINE}`, borderRadius: 10, padding: "9px 10px", fontSize: 15, background: "#fff", color: INK };
// dunkelblaue Wechsel-Knöpfe zwischen /admin und /admin/finanzen
const navBtn = { display: "inline-flex", alignItems: "center", gap: 8, borderRadius: 12, background: PRIMARY, color: "#fff", fontSize: 15, fontWeight: 650, padding: "9px 14px", textDecoration: "none", whiteSpace: "nowrap" };
// Abmelden: rot, damit er sich klar von den anderen Knöpfen unterscheidet
const logoutBtn = { border: 0, borderRadius: 12, background: "#C0262D", color: "#fff", fontSize: 15, fontWeight: 650, padding: "9px 14px", cursor: "pointer", whiteSpace: "nowrap" };
const errBox = { marginTop: 10, background: "#FCE5EA", color: "#8A2A3E", borderRadius: 10, padding: "8px 10px", fontSize: 14 };
const fmt = (iso) => { try { return new Date(iso).toLocaleString("de-DE", { dateStyle: "short", timeStyle: "short" }); } catch (e) { return ""; } };

// Every button gives feedback: it shrinks while pressed, shows "Moment …" while it works, and a short message
// (toast) confirms the result wherever the page is scrolled to.
const CSS = `
.adm button{transition:transform .08s ease,filter .15s ease,opacity .15s ease}
.adm button:not(:disabled):hover{filter:brightness(.95)}
.adm button:not(:disabled):active{transform:scale(.96);filter:brightness(.88)}
.adm button:disabled{opacity:.55;cursor:not-allowed}
.adm button:focus-visible,.adm input:focus-visible,.adm select:focus-visible{outline:2px solid ${PRIMARY};outline-offset:2px}
.adm .dg-row::-webkit-details-marker{display:none}
@keyframes admToast{from{opacity:0;transform:translate(-50%,12px)}to{opacity:1;transform:translate(-50%,0)}}
`;

// Platform administration for the operator: all companies, products, accounts. The page only shows what the
// server route allows (it checks platform_admins itself). Nothing secret lives here.
export default function AdminDashboard({ view = "admin" }) {
  const [session, setSession] = useState(undefined);
  const [state, setState] = useState({ status: "loading" });
  const [secret, setSecret] = useState(null);   // { title, email, password } shown once
  const [busyKey, setBusyKey] = useState("");   // which button is working right now ("" = none)
  const [err, setErr] = useState("");
  const [toast, setToast] = useState(null);     // { text, kind } short confirmation, visible wherever you are
  const [copied, setCopied] = useState("");     // "ok" | "fail" | ""
  const [nf, setNf] = useState({ name: "", ownerEmail: "", password: "", products: { generic_planner: true, employee_app: true } });
  const [open, setOpen] = useState(null);
  // 09.12.2026: viele Firmen – Liste + Detail einer Firma (?firma=<id> in der Adresse, „Zurück“ im Browser geht)
  const [openId, setOpenId] = useState(null);
  const [detail, setDetail] = useState(null);
  const openIdRef = useRef(openId); openIdRef.current = openId;
  const [fromFin, setFromFin] = useState(false);
  useEffect(() => { try { setFromFin(new URLSearchParams(window.location.search).get("von") === "finanzen"); } catch (e) { /* ignore */ } }, [openId]);
  const [showDone, setShowDone] = useState(false);
  const [tzPlan, setTzPlan] = useState({}); // Demo-Anfrage -> gewählte Art der Testfirma (Standard: allgemein)
  const [regSel, setRegSel] = useState({}); // Registrierung -> Auswahl vor „Annehmen“ (vorbelegt aus dem Formular)
  const [mf, setMf] = useState({ email: "", role: "supervisor", staffId: "", password: "" });
  const [mErr, setMErr] = useState("");
  const [nErr, setNErr] = useState("");
  const toastTimer = useRef(null);
  const copyTimer = useRef(null);
  const pwRef = useRef(null);
  const busy = busyKey !== "";

  const say = useCallback((text, kind = "ok") => {
    setToast({ text, kind });
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 4000);
  }, []);

  useEffect(() => {
    if (!supabaseConfigured) { setSession(null); return; }
    supabase.auth.getSession().then(({ data }) => setSession(data.session || null));
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => setSession(s || null));
    return () => sub.subscription.unsubscribe();
  }, []);

  const api = useCallback(async (method, body) => {
    const { data } = await supabase.auth.getSession();
    const token = data.session ? data.session.access_token : "";
    const res = await fetch("/api/admin", { method, headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: body ? JSON.stringify(body) : undefined });
    let out = {}; try { out = await res.json(); } catch (e) { /* ignore */ }
    return { status: res.status, ...out };
  }, []);

  const loadFirm = useCallback(async (id) => {
    if (!id) { setDetail(null); return; }
    const { data } = await supabase.auth.getSession();
    const token = data.session ? data.session.access_token : "";
    const res = await fetch(`/api/admin?firm=${encodeURIComponent(id)}`, { headers: { Authorization: `Bearer ${token}` } });
    let out = {}; try { out = await res.json(); } catch (e) { /* ignore */ }
    if (openIdRef.current !== id) return;
    if (res.ok && out.firm) setDetail(out.firm); else { setDetail(null); setErr(out.error || "Firma konnte nicht geladen werden."); }
  }, []);
  const openFirm = useCallback((id) => {
    setDetail(null); setOpenId(id); openIdRef.current = id;
    try { const u = new URL(window.location.href); if (id) u.searchParams.set("firma", id); else { u.searchParams.delete("firma"); u.searchParams.delete("von"); } window.history.pushState({ firma: id || null }, "", u); } catch (e) { /* ignore */ }
    if (id) { loadFirm(id); window.scrollTo({ top: 0 }); }
  }, [loadFirm]);
  useEffect(() => {
    const pop = () => { let id = null; try { id = new URLSearchParams(window.location.search).get("firma"); } catch (e) { /* ignore */ } setOpenId(id); openIdRef.current = id; setDetail(null); if (id) loadFirm(id); };
    window.addEventListener("popstate", pop); return () => window.removeEventListener("popstate", pop);
  }, [loadFirm]);
  useEffect(() => { // Adresse ?firma=<id> beim Öffnen der Seite
    if (!session) return;
    let id = null; try { id = new URLSearchParams(window.location.search).get("firma"); } catch (e) { /* ignore */ }
    if (id) { setOpenId(id); openIdRef.current = id; loadFirm(id); }
  }, [session, loadFirm]);

  const load = useCallback(async () => {
    const r = await api("GET");
    if (r.status === 200) setState({ status: "ok", me: r.me, firms: r.firms, demo: r.demoRequests || [], holidays: r.holidays, supportOpen: r.supportOpen || 0 });
    else if (r.status === 403) setState({ status: "forbidden" });
    else if (r.status === 401) setState({ status: "login" });
    else setState({ status: "error", message: r.error || "Fehler" });
  }, [api]);

  useEffect(() => {
    if (session === undefined) return;
    if (!session) { setState({ status: "login" }); return; }
    setState({ status: "loading" }); load();
  }, [session, load]);

  // key: which button is pressed (it shows "Moment …"); okText: confirmation shown as a toast;
  // onError: optional callback so a form can show its own message right below its button.
  async function act(body, { title, key, okText, onError } = {}) {
    setBusyKey(key || "x"); setErr(""); if (onError) onError("");
    const r = await api("POST", body);
    setBusyKey("");
    if (!r.ok) {
      const msg = r.error || "Aktion fehlgeschlagen.";
      if (onError) onError(msg); else { setErr(msg); window.scrollTo({ top: 0, behavior: "smooth" }); }
      say(msg, "error");
      return false;
    }
    if (r.password) { setSecret({ title: title || "Zugangsdaten", email: r.email, password: r.password }); setCopied(""); window.scrollTo({ top: 0, behavior: "smooth" }); }
    say(okText || "Erledigt.");
    await load(); if (openIdRef.current) await loadFirm(openIdRef.current);
    return true;
  }
  const label = (key, text) => (busyKey === key ? "Moment …" : text);

  async function copyPassword() {
    if (!secret) return;
    let ok = false;
    try { await navigator.clipboard.writeText(secret.password); ok = true; } catch (e) { ok = false; }
    if (!ok && pwRef.current) { // fallback: select the password so Ctrl+C works
      const sel = window.getSelection(); const range = document.createRange(); range.selectNodeContents(pwRef.current); sel.removeAllRanges(); sel.addRange(range);
    }
    setCopied(ok ? "ok" : "fail");
    say(ok ? "Passwort kopiert. Jetzt mit Strg+V einfügen." : "Kopieren nicht möglich. Das Passwort ist markiert, bitte Strg+C drücken.", ok ? "ok" : "error");
    if (copyTimer.current) clearTimeout(copyTimer.current);
    copyTimer.current = setTimeout(() => setCopied(""), 2500);
  }

  const shell = (children) => (
    <div dir="ltr" className="adm" style={{ background: PAPER, color: INK, minHeight: "100vh", fontFamily: "system-ui, -apple-system, 'Segoe UI', sans-serif", padding: "20px 16px 60px" }}>
      <style>{CSS}</style>
      <div style={{ maxWidth: 980, margin: "0 auto" }}>{children}</div>
      {toast && (
        <div role="status" aria-live="polite" style={{ position: "fixed", left: "50%", bottom: 24, transform: "translateX(-50%)", zIndex: 50, maxWidth: "92vw", animation: "admToast .2s ease", background: toast.kind === "error" ? "#8A2A3E" : "#1F6347", color: "#fff", padding: "11px 16px", borderRadius: 14, fontSize: 14, fontWeight: 600, boxShadow: "0 8px 24px rgba(0,0,0,.25)" }}>
          {toast.kind === "error" ? "✗ " : "✓ "}{toast.text}
        </div>
      )}
    </div>
  );

  if (!supabaseConfigured) return shell(<div style={{ ...card, background: "#FFF1D2" }}>Supabase ist nicht eingerichtet.</div>);
  if (state.status === "loading") return shell(<div style={{ color: MUTED }}>Lädt …</div>);
  if (state.status === "login") return shell(<><h1 style={{ fontSize: 24, fontWeight: 750, margin: "4px 0 14px" }}>Plattform-Verwaltung</h1><div style={{ maxWidth: 520 }}><LoginForm title="Anmelden" /></div></>);
  if (state.status === "forbidden") return shell(<><h1 style={{ fontSize: 22, fontWeight: 750 }}>Kein Zugriff</h1><div style={card}>Dieses Konto ist kein Plattform-Administrator.<div style={{ marginTop: 12 }}><button style={logoutBtn} onClick={() => supabase.auth.signOut()}>Abmelden</button></div></div></>);
  if (state.status === "error") return shell(<div style={{ ...card, background: "#FCE5EA", color: "#8A2A3E" }}>Fehler: {state.message}</div>);

  const { firms, me, demo = [], holidays = null, supportOpen = 0 } = state;
  const isClosed = (d) => d.status === "erledigt" || d.status === "abgelehnt";
  const demoOpen = demo.filter((d) => !isClosed(d)).length;
  const demoShown = showDone ? demo : demo.filter((d) => !isClosed(d));
  // Registrierung (script 59): Vorschlag aus den Antworten; der Admin kann alles ändern.
  const regDefault = (d) => {
    const x = d.details || {}, n = Array.isArray(x.needs) ? x.needs : [];
    return {
      planner: n.includes("shift") ? plannerOf(x.industry) : "",
      time: n.includes("time"), touren: n.includes("touren"), app: n.includes("app") || n.includes("touren") || n.includes("shift"),
      country: x.country === "AE" ? "AE" : "DE", language: d.lang === "en" ? "en" : "de",
      industry: tourenOf(x.industry),
    };
  };
  const regOf = (d) => regSel[d.id] || regDefault(d);
  const setReg = (d, patch) => setRegSel({ ...regSel, [d.id]: { ...regOf(d), ...patch } });
  const regProducts = (v) => [v.planner, v.time && "time_tracking", v.touren && "touren", v.app && "employee_app"].filter(Boolean);
  const REG_TXT = {
    country: { DE: "Deutschland", AE: "VAE", OTHER: "anderes Land" },
    industry: Object.fromEntries(INDUSTRY_KEYS.map((k) => [k, industryLabel(k, "de")])),
    needs: { shift: "Dienstplan", time: "Zeiterfassung", touren: "Touren", lager: "Lagerverwaltung", app: "Mitarbeiter-App" },
  };
  const toggleProducts = (key) => setNf((f) => ({ ...f, products: { ...f.products, [key]: !f.products[key] } }));

  // Finanzen = eigene Seite /admin/finanzen (gleiche Anmeldung, gleiche Daten, nur Abrechnung).
  // 11.12.2026: Support – Fragen aus dem KI-Assistenten beantworten (eigene Seite /admin/support)
  if (view === "support") {
    return shell(
      <>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap", marginBottom: 12 }}>
          <div><div style={{ fontSize: 13, color: MUTED }}>Angemeldet als {me}</div><h1 style={{ fontSize: 24, fontWeight: 750, letterSpacing: -0.4, margin: 0 }}>Support</h1></div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <a href="/admin" style={navBtn}>← Plattform-Verwaltung</a>
            <button style={logoutBtn} onClick={() => supabase.auth.signOut()}>Abmelden</button>
          </div>
        </div>
        <SupportView api={api} />
      </>
    );
  }

  if (view === "finanzen") {
    const sorted = [...firms].sort((a, b) => {
      const rank = (f) => { const k = (dueState(f.billing) || {}).kind; return k === "over" ? 0 : k === "soon" ? 1 : f.billing ? 2 : 3; };
      return rank(a) - rank(b) || a.name.localeCompare(b.name, "de");
    });
    return shell(
      <>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap", marginBottom: 12 }}>
          <div><div style={{ fontSize: 13, color: MUTED }}>Angemeldet als {me}</div><h1 style={{ fontSize: 24, fontWeight: 750, letterSpacing: -0.4, margin: 0 }}>Finanzen</h1></div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <a href="/admin" data-nav-admin style={navBtn}>← Plattform-Verwaltung</a>
            <button style={logoutBtn} onClick={() => supabase.auth.signOut()}>Abmelden</button>
          </div>
        </div>
        {err && <div role="alert" style={{ ...errBox, marginBottom: 12 }}>{err}</div>}
        <BillingSummary firms={firms} always />
        <div style={{ fontSize: 13, color: MUTED, margin: "2px 2px 8px" }}>Von Hand: Preis und Fälligkeit je Firma eintragen, eingegangene Zahlungen bestätigen. Überfällige stehen oben.</div>
        <FinanceList firms={sorted} onOpen={openFirm} />
        {openId && (
          <div role="dialog" aria-modal="true" aria-label="Abrechnung der Firma" data-fin-modal style={{ position: "fixed", inset: 0, zIndex: 60, background: "rgba(15,23,42,.45)", display: "flex", alignItems: "flex-start", justifyContent: "center", padding: "5vh 12px", overflowY: "auto" }} onClick={(e) => { if (e.target === e.currentTarget) openFirm(null); }}>
            <div style={{ ...card, width: "100%", maxWidth: 720, marginBottom: 0 }}>
              {!detail ? <div style={{ color: MUTED }}>Lädt …</div> : (
                <>
                  <div style={{ display: "flex", justifyContent: "space-between", gap: 8, alignItems: "flex-start" }}>
                    <div><b style={{ fontSize: 19 }}>{detail.name}</b>
                      <div style={{ fontSize: 13, color: MUTED }}>{countryName(detail.land.country)} · Kunde seit {dayDE((detail.created_at || "").slice(0, 10))}{!detail.active ? " · deaktiviert" : ""}</div>
                      <div style={{ marginTop: 4 }}><TrialInfo f={detail} compact /></div></div>
                    <button type="button" style={ghost} onClick={() => openFirm(null)} aria-label="Schließen">✕</button>
                  </div>
                  <div style={{ marginTop: 10 }}><BillingBox f={detail} act={act} busy={busy} label={label} full /></div>
                  <a href={`/admin?firma=${detail.id}&von=finanzen`} style={{ fontSize: 13, color: PRIMARY }}>Alle Einstellungen der Firma →</a>
                </>
              )}
            </div>
          </div>
        )}
      </>
    );
  }

  return shell(
    <>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap", marginBottom: 12 }}>
        <div><div style={{ fontSize: 13, color: MUTED }}>Angemeldet als {me}</div><h1 style={{ fontSize: 24, fontWeight: 750, letterSpacing: -0.4, margin: 0 }}>Plattform-Verwaltung</h1></div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <a href="/admin/support" data-support-link style={navBtn}>Support{supportOpen > 0 && <span style={{ fontSize: 12, fontWeight: 750, color: "#fff", background: "#1E8A73", borderRadius: 999, padding: "1px 8px" }}>{supportOpen} offen</span>}</a>
          <FinanzenLink firms={firms} />
          <button style={logoutBtn} onClick={() => supabase.auth.signOut()}>Abmelden</button>
        </div>
      </div>

      {err && <div role="alert" style={{ ...card, background: "#FCE5EA", color: "#8A2A3E", fontSize: 14 }}>{err}</div>}
      {secret && (
        <div style={{ ...card, background: "#FFF1D2", border: "1px solid #F5D78A" }}>
          <div style={{ fontWeight: 700, marginBottom: 6 }}>{secret.title}: nur jetzt sichtbar!</div>
          <div style={{ fontSize: 14 }}>E-Mail: <b>{secret.email}</b></div>
          <div style={{ fontSize: 14, margin: "4px 0 8px" }}>Passwort: <code ref={pwRef} title="Ein Klick markiert das ganze Passwort" style={{ background: "#fff", padding: "3px 8px", borderRadius: 8, fontSize: 15, userSelect: "all", cursor: "text" }}>{secret.password}</code></div>
          <div style={{ fontSize: 12, color: "#7A4E00", marginBottom: 10 }}>Das Passwort wird nirgends gespeichert und kann nicht erneut angezeigt werden. Schicke E-Mail und Passwort in zwei getrennten Nachrichten.</div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button style={{ ...ghost, background: copied === "ok" ? "#DDF2E8" : copied === "fail" ? "#FCE5EA" : "#fff", color: copied === "ok" ? "#1F6347" : copied === "fail" ? "#8A2A3E" : INK }} onClick={copyPassword}>
              {copied === "ok" ? "✓ Kopiert" : copied === "fail" ? "Markiert, bitte Strg+C" : "Passwort kopieren"}
            </button>
            <button style={ghost} onClick={() => { setSecret(null); say("Zugangsdaten geschlossen."); }}>Erledigt, schließen</button>
          </div>
        </div>
      )}

      {!openId && (<>
      <details style={card} data-demo-list open={demoOpen > 0 ? true : undefined}>
        <summary style={{ cursor: "pointer", fontSize: 16, fontWeight: 700 }}>
          <span style={{ color: demoOpen > 0 ? "#C0262D" : INK }}>Demo-Anfragen & Registrierungen</span>
          {demoOpen > 0 && <span data-demo-count style={{ marginLeft: 8, display: "inline-block", minWidth: 22, textAlign: "center", borderRadius: 999, background: "#C0262D", color: "#fff", fontSize: 13, fontWeight: 750, padding: "2px 7px" }}>{demoOpen}</span>}
          <span style={{ marginLeft: 8, fontSize: 13, fontWeight: 400, color: MUTED }}>{demo.length === 0 ? "noch keine" : `${demo.length} insgesamt`}</span>
        </summary>
        {demo.length > 0 && (
          <>
            {demo.length > demoOpen && (
              <label style={{ display: "inline-flex", gap: 6, alignItems: "center", fontSize: 13, color: MUTED, margin: "8px 0 0", cursor: "pointer" }}>
                <input type="checkbox" data-demo-showdone checked={showDone} onChange={() => setShowDone((v) => !v)} />
                Erledigte anzeigen ({demo.length - demoOpen})
              </label>
            )}
            <div data-demo-scroll style={{ marginTop: 8, maxHeight: 560, overflowY: "auto", border: `1px solid ${LINE}`, borderRadius: 12 }}>
              {demoShown.length === 0 && <div style={{ padding: "10px 12px", fontSize: 14, color: MUTED }}>Keine offenen Anfragen.</div>}
              {demoShown.map((d, i) => {
                const done = isClosed(d);
                const reg = d.kind === "registration";
                const x = d.details || {};
                const v = reg ? regOf(d) : null;
                return (
                  <details key={d.id} data-demo-row={d.id} style={{ borderTop: i ? `1px solid ${LINE}` : "none", background: done ? "#F7F8FB" : "#fff" }}>
                    <summary className="dg-row" style={{ cursor: "pointer", display: "flex", gap: 10, alignItems: "center", padding: "8px 12px", fontSize: 14, listStyle: "none" }}>
                      <span style={{ width: 8, height: 8, borderRadius: 999, background: done ? "#AEB8CB" : "#C0262D", flex: "0 0 auto" }} />
                      <span style={{ fontWeight: 650, flex: "1 1 auto", minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", color: done ? MUTED : INK }}>{d.company}</span>
                      {reg && <span data-reg-badge style={{ fontSize: 11, fontWeight: 700, borderRadius: 999, padding: "2px 8px", flex: "0 0 auto", background: "#E3ECFA", color: "#1E3F7A" }}>Registrierung{d.lang === "en" ? " · EN" : ""}</span>}
                      {reg && x.auto && <span data-reg-auto style={{ fontSize: 11, fontWeight: 700, borderRadius: 999, padding: "2px 8px", flex: "0 0 auto", background: x.auto === "created" ? "#DDF2E8" : "#F1F3F7", color: x.auto === "created" ? "#1F6347" : "#4B5568" }}>{x.auto === "created" ? "automatisch angelegt" : "hatte schon Zugang"}</span>}
                      <span style={{ fontSize: 12, color: MUTED, flex: "0 0 auto" }}>{fmt(d.created_at)}</span>
                      <span style={{ fontSize: 11, fontWeight: 650, borderRadius: 999, padding: "2px 8px", flex: "0 0 auto", background: done ? "#EEF0F4" : "#FCE5EA", color: done ? MUTED : "#8A2A3E" }}>{d.status === "abgelehnt" ? "abgelehnt" : done ? "erledigt" : "offen"}</span>
                    </summary>
                    <div style={{ padding: "0 12px 10px 30px" }}>
                      <div style={{ fontSize: 14 }}>
                        {(x.firstName || x.lastName) && <b style={{ marginRight: 8 }}>{`${x.firstName || ""} ${x.lastName || ""}`.trim()}</b>}
                        <a href={`mailto:${d.email}?subject=${encodeURIComponent(reg ? (d.lang === "en" ? "Your registration with Dienstigo" : "Ihre Registrierung bei Dienstigo") : "Ihre Demo-Anfrage bei Dienstigo")}`} style={{ color: PRIMARY, fontWeight: 600 }}>{d.email}</a>
                        {d.phone && <> · <a href={`tel:${d.phone.replace(/[^0-9+]/g, "")}`} style={{ color: PRIMARY }}>{d.phone}</a></>}
                      </div>
                      {(reg || x.industry) && (
                        <div data-reg-details style={{ display: "grid", gridTemplateColumns: "max-content 1fr", gap: "2px 12px", fontSize: 13, marginTop: 6 }}>
                          <span style={{ color: MUTED }}>Land</span><span>{REG_TXT.country[x.country] || x.country || "–"}</span>
                          <span style={{ color: MUTED }}>Branche</span><span>{REG_TXT.industry[x.industry] || x.industry || "–"}</span>
                          <span style={{ color: MUTED }}>Mitarbeitende</span><span>{x.size || "–"}</span>
                          <span style={{ color: MUTED }}>Bereiche</span><span>{(x.needs || []).map((k) => REG_TXT.needs[k] || k).join(", ") || "–"}</span>
                          <span style={{ color: MUTED }}>Sprache</span><span>{d.lang === "en" ? "English" : "Deutsch"}</span>
                          <span style={{ color: MUTED }}>Angefragt am</span><span>{fmt(d.created_at)}</span>
                          {(() => { const o = d.org_id && firms.find((f) => f.id === d.org_id); return o ? <><span style={{ color: MUTED }}>Testphase</span><span data-req-trial>ab {fmt(o.created_at)}{o.trialUntil ? ` · endet am ${fmt(o.trialUntil)}` : " · dauerhaft freigeschaltet"}</span></> : null; })()}
                          {x.source && <><span style={{ color: MUTED }}>Gehört über</span><span style={{ overflowWrap: "anywhere" }}>{x.source}</span></>}
                        </div>
                      )}
                      {d.message && <div style={{ fontSize: 14, marginTop: 6, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{d.message}</div>}
                      <div style={{ fontSize: 12, marginTop: 6, color: d.mail_sent ? "#1F6347" : "#8A2A3E" }}>{d.mail_sent ? "✉ E-Mail an info@ gesendet" : `✉ E-Mail nicht gesendet${d.mail_error ? ` (${d.mail_error})` : ""}`}</div>
                      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 8 }}>
                        {(!reg || (done && !d.org_id)) && (
                        <button style={{ ...ghost, background: done ? "#fff" : "#DDF2E8", color: done ? INK : "#1F6347", borderColor: done ? LINE : "#B7E1CB" }} disabled={busy}
                          onClick={() => act({ action: "demo_status", id: d.id, done: !done }, { key: "dm" + d.id, okText: done ? `„${d.company}“ wieder offen.` : `„${d.company}“ erledigt.` })}>
                          {label("dm" + d.id, done ? "Wieder öffnen" : "Erledigt ✓")}
                        </button>
                        )}
                        {reg && !d.org_id && d.status !== "abgelehnt" && (
                          <div data-reg-accept={d.id} style={{ flexBasis: "100%", border: `1px solid ${LINE}`, borderRadius: 12, padding: "10px 12px", background: "#F8FAFD" }}>
                            <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 6 }}>Zugang einrichten (vorbelegt aus der Registrierung, änderbar)</div>
                            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", fontSize: 13 }}>
                              <select aria-label="Dienstplan" value={v.planner} onChange={(e) => setReg(d, { planner: e.target.value })} style={{ ...fld, width: "auto", marginTop: 0, padding: "6px 8px" }}>
                                <option value="">kein Dienstplan</option>
                                <option value="generic_planner">Dienstplan allgemein</option>
                                <option value="lab_planner">Dienstplan Labor</option>
                              </select>
                              {[["time", "Zeiterfassung"], ["touren", "Touren"], ["app", "Mitarbeiter-App"]].map(([k, t]) => (
                                <label key={k} style={{ display: "inline-flex", gap: 5, alignItems: "center", cursor: "pointer" }}><input type="checkbox" checked={!!v[k]} onChange={(e) => setReg(d, { [k]: e.target.checked })} />{t}</label>
                              ))}
                            </div>
                            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginTop: 8 }}>
                              <select aria-label="Land" value={v.country} onChange={(e) => setReg(d, { country: e.target.value })} style={{ ...fld, width: "auto", marginTop: 0, padding: "6px 8px" }}>
                                <option value="DE">Deutschland</option><option value="AE">VAE</option>
                              </select>
                              <select aria-label="Sprache" value={v.language} onChange={(e) => setReg(d, { language: e.target.value })} style={{ ...fld, width: "auto", marginTop: 0, padding: "6px 8px" }}>
                                <option value="de">Deutsch</option><option value="en">English</option>
                              </select>
                              {v.touren && (
                                <select aria-label="Branche (Vorlage Touren)" value={v.industry} onChange={(e) => setReg(d, { industry: e.target.value })} style={{ ...fld, width: "auto", marginTop: 0, padding: "6px 8px" }}>
                                  <option value="cleaning">Vorlage Reinigung</option><option value="care">Vorlage Pflege</option><option value="facility">Vorlage Hausmeister</option><option value="general">Vorlage allgemein</option>
                                </select>
                              )}
                            </div>
                            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 10 }}>
                              <button style={{ ...ghost, background: PRIMARY, color: "#fff", borderColor: PRIMARY }} disabled={busy || regProducts(v).length === 0}
                                onClick={() => { if (window.confirm(`Zugang für „${d.company}“ anlegen (14 Tage kostenlos)?\n\nInhaber-Konto: ${d.email}\nEinladung mit vorläufigem Passwort auf ${v.language === "en" ? "Englisch" : "Deutsch"} an ${d.email}.`)) act({ action: "registration_accept", id: d.id, products: regProducts(v), country: v.country, language: v.language, industry: v.industry }, { key: "ra" + d.id, title: "Zugang angelegt – die E-Mail an den Kunden konnte NICHT gesendet werden. Bitte diese Zugangsdaten selbst weitergeben", okText: `Zugang für „${d.company}“ angelegt, Einladung gesendet.` }); }}>
                                {label("ra" + d.id, "Annehmen & Zugang senden")}
                              </button>
                              <button style={{ ...ghost, color: "#B3263E" }} disabled={busy}
                                onClick={() => { if (window.confirm(`Registrierung von „${d.company}“ ablehnen? Es wird keine E-Mail verschickt.`)) act({ action: "registration_reject", id: d.id }, { key: "rr" + d.id, okText: "Registrierung abgelehnt." }); }}>
                                {label("rr" + d.id, "Ablehnen")}
                              </button>
                            </div>
                          </div>
                        )}
                        {!reg && !d.org_id && (
                          <span data-tz={d.id} style={{ display: "inline-flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
                            <select aria-label="Art der Testfirma" value={tzPlan[d.id] || "generic_planner"} onChange={(e) => setTzPlan({ ...tzPlan, [d.id]: e.target.value })} style={{ ...fld, width: "auto", marginTop: 0, padding: "6px 8px" }}>
                              <option value="generic_planner">Dienstplaner allgemein</option>
                              <option value="lab_planner">Dienstplaner Labor</option>
                            </select>
                            <button style={{ ...ghost, background: PRIMARY, color: "#fff", borderColor: PRIMARY }} disabled={busy}
                              onClick={() => { if (window.confirm(`Testzugang (14 Tage) für „${d.company}“ anlegen?\n\nEs wird eine Testfirma mit Inhaber-Konto ${d.email} angelegt und eine E-Mail mit vorläufigem Passwort an ${d.email} geschickt.`)) act({ action: "testzugang", id: d.id, planner: tzPlan[d.id] || "generic_planner" }, { key: "tz" + d.id, title: "Testzugang angelegt – die E-Mail an den Kunden konnte NICHT gesendet werden. Bitte diese Zugangsdaten selbst weitergeben", okText: `Testzugang für „${d.company}“ angelegt.` }); }}>
                              {label("tz" + d.id, "Testzugang 14 Tage")}
                            </button>
                          </span>
                        )}
                        {d.org_id && <span data-tz-done={d.id} style={{ fontSize: 13, color: "#1F6347", fontWeight: 600, alignSelf: "center" }}>✓ {reg ? "Zugang angelegt" : "Testzugang angelegt"}{(() => { const f = firms.find((x) => x.id === d.org_id); return f ? ` („${f.name}“)` : ""; })()}</span>}
                        <button style={{ ...ghost, color: "#B3263E" }} disabled={busy}
                          onClick={() => { if (window.confirm(`Anfrage von „${d.company}“ endgültig löschen?`)) act({ action: "demo_delete", id: d.id }, { key: "dd" + d.id, okText: "Anfrage gelöscht." }); }}>
                          {label("dd" + d.id, "Löschen")}
                        </button>
                      </div>
                    </div>
                  </details>
                );
              })}
            </div>
          </>
        )}
      </details>

      <div style={card}>
        <div style={{ fontSize: 16, fontWeight: 700, marginBottom: 8 }}>Neue Firma</div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 10 }}>
          <label style={{ fontSize: 12, color: MUTED }}>Firmenname<input value={nf.name} onChange={(e) => setNf({ ...nf, name: e.target.value })} style={fld} placeholder="z. B. Labor Müller GmbH" /></label>
          <label style={{ fontSize: 12, color: MUTED }}>E-Mail des Inhabers<input type="email" value={nf.ownerEmail} onChange={(e) => setNf({ ...nf, ownerEmail: e.target.value })} style={fld} /></label>
          <label style={{ fontSize: 12, color: MUTED }}>Passwort (leer = wird erzeugt)<input type="text" autoComplete="off" value={nf.password} onChange={(e) => setNf({ ...nf, password: e.target.value })} style={fld} /></label>
        </div>
        <div style={{ display: "flex", gap: 14, flexWrap: "wrap", margin: "10px 0" }}>
          {Object.keys(PRODUCT_LABEL).filter((k) => k !== "gulf_accounting").map((k) => <label key={k} style={{ fontSize: 14, display: "flex", gap: 6, alignItems: "center" }}><input type="checkbox" checked={!!nf.products[k]} onChange={() => toggleProducts(k)} />{PRODUCT_LABEL[k]}</label>)}
        </div>
        <button style={btn} disabled={busy} onClick={async () => {
          const ok = await act({ action: "create_org", name: nf.name, ownerEmail: nf.ownerEmail, password: nf.password, products: Object.keys(nf.products).filter((k) => nf.products[k]) }, { title: "Zugang des Inhabers", key: "newfirm", okText: `Firma „${nf.name.trim()}“ angelegt.`, onError: setNErr });
          if (ok) setNf({ name: "", ownerEmail: "", password: "", products: nf.products });
        }}>{label("newfirm", "Firma anlegen")}</button>
        {nErr && <div role="alert" style={errBox}>{nErr}</div>}
      </div>

      <HolidaysUAE holidays={holidays} act={act} busy={busy} label={label} />
      </>)}

      {openId && (
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", margin: "4px 0 10px" }}>
          <button type="button" style={ghost} onClick={() => openFirm(null)} data-firm-back>← Alle Firmen</button>
          {/* 11.12.2026: aus „Finanzen“ gekommen → zurück zur selben Firma in Finanzen */}
          {fromFin && <a href={`/admin/finanzen?firma=${openId}`} style={{ ...ghost, textDecoration: "none" }} data-firm-back-fin>← Zurück zu Finanzen</a>}
        </div>
      )}
      {openId && !detail && <div style={{ ...card, color: MUTED }}>Firma wird geladen …</div>}
      {!openId && <FirmList firms={firms} onOpen={openFirm} />}
      {(detail ? [detail] : []).map((f) => (
        <div key={f.id} style={{ ...card, opacity: f.active ? 1 : 0.75 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <div>
              <span style={{ fontSize: 17, fontWeight: 700 }}>{f.name}</span>
              <button style={{ ...ghost, marginLeft: 8, padding: "3px 9px", fontSize: 12 }} disabled={busy} onClick={() => {
                const name = window.prompt(`Neuer Name für „${f.name}“:`, f.name);
                if (name === null || name.trim() === f.name) return;
                act({ action: "rename_org", orgId: f.id, name: name.trim() }, { key: "rn" + f.id, okText: `Firma heißt jetzt „${name.trim()}“.` });
              }}>{label("rn" + f.id, "Umbenennen")}</button>
              <span style={{ marginLeft: 8, fontSize: 11, fontWeight: 650, borderRadius: 999, padding: "2px 9px", background: f.active ? "#DDF2E8" : "#FCE5EA", color: f.active ? "#1F6347" : "#8A2A3E" }}>{f.active ? "aktiv" : "deaktiviert"}</span>
              <div style={{ fontSize: 12, color: MUTED }}>seit {fmt(f.created_at)} · {f.staff.length} Personen · {f.members.length} Konten</div>
              <TrialInfo f={f} />
            </div>
            <button style={ghost} disabled={busy} onClick={() => { if (f.active && !window.confirm(`„${f.name}“ deaktivieren? Niemand aus dieser Firma kann sich dann noch anmelden. Daten bleiben erhalten.`)) return; act({ action: "set_org_active", orgId: f.id, active: !f.active }, { key: "act" + f.id, okText: f.active ? `„${f.name}“ deaktiviert.` : `„${f.name}“ aktiviert.` }); }}>{label("act" + f.id, f.active ? "Deaktivieren" : "Aktivieren")}</button>
          </div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", margin: "10px 0" }}>
            {Object.keys(PRODUCT_LABEL).filter((k) => !INV_GROUP.includes(k) && (k !== "gulf_accounting" || GULF.includes(((f.land || {}).country || "").toUpperCase()) || f.products[k]) && (k !== "rechnungen" || !GULF.includes(((f.land || {}).country || "").toUpperCase()) || f.products[k])).map((k) => ( // Gulf Accounting: nur Golfstaaten
              <button key={k} disabled={busy} onClick={() => act({ action: "set_product", orgId: f.id, product: k, enabled: !f.products[k] }, { key: "p" + f.id + k, okText: `${PRODUCT_LABEL[k]} für „${f.name}“ ${f.products[k] ? "ausgeschaltet" : "eingeschaltet"}.` })}
                style={{ ...ghost, background: f.products[k] ? "#DDF2E8" : "#fff", color: f.products[k] ? "#1F6347" : MUTED, borderColor: f.products[k] ? "#B7E1CB" : LINE }}>
                {busyKey === "p" + f.id + k ? "Moment …" : (f.products[k] ? "✓ " : "+ ") + PRODUCT_LABEL[k]}
              </button>
            ))}
            {(() => { const n = INV_GROUP.filter((k) => f.products[k]).length; return ( // Lager-Bereiche (12.12.2026): aufklappbar mit Häkchen
              <details style={{ position: "relative" }} data-inv-group={f.id}>
                <summary style={{ ...ghost, listStyle: "none", display: "inline-flex", alignItems: "center", gap: 6, cursor: "pointer", background: n ? "#DDF2E8" : "#fff", color: n ? "#1F6347" : MUTED, borderColor: n ? "#B7E1CB" : LINE }}>
                  {n ? "✓ " : "+ "}Lagerverwaltung ({n}/{INV_GROUP.length}) ▾</summary>
                <div style={{ position: "absolute", zIndex: 5, marginTop: 4, background: "#fff", border: `1px solid ${LINE}`, borderRadius: 10, padding: "8px 12px", boxShadow: "0 8px 20px -12px rgba(0,0,0,.35)", minWidth: 300 }}>
                  {INV_GROUP.map((k) => (
                    <label key={k} style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 14, padding: "5px 0", cursor: busy ? "default" : "pointer" }}>
                      <input type="checkbox" disabled={busy} checked={!!f.products[k]} onChange={() => act({ action: "set_product", orgId: f.id, product: k, enabled: !f.products[k] }, { key: "p" + f.id + k, okText: `${PRODUCT_LABEL[k]} für „${f.name}“ ${f.products[k] ? "ausgeschaltet" : "eingeschaltet"}.` })} />
                      <span>{busyKey === "p" + f.id + k ? "Moment …" : INV_LABEL[k]}</span>
                    </label>))}
                  {!f.products.inventory && f.products.inv_purchasing && <div style={{ fontSize: 12, color: "#B45309", marginTop: 4 }}>Ohne „Lagerverwaltung“ ist der Einkauf nicht erreichbar.</div>}
                </div>
              </details>); })()}
          </div>
          <div data-trial-actions={f.id} style={{ display: "flex", gap: 8, flexWrap: "wrap", margin: "0 0 10px" }}>
            <button style={ghost} disabled={busy} onClick={() => act({ action: "set_trial", orgId: f.id, mode: "start" }, { key: "ts" + f.id, okText: `Testphase für „${f.name}“: 14 Tage ab heute.` })}>
              {label("ts" + f.id, f.trialUntil ? "Testphase erneuern: 14 Tage ab heute" : "Testphase 14 Tage starten")}
            </button>
            {f.trialUntil && (
              <button style={{ ...ghost, background: "#DDF2E8", color: "#1F6347", borderColor: "#B7E1CB" }} disabled={busy} onClick={() => { if (window.confirm(`„${f.name}“ dauerhaft freischalten (keine Testphase mehr)?`)) act({ action: "set_trial", orgId: f.id, mode: "off" }, { key: "to" + f.id, okText: `„${f.name}“ ist dauerhaft freigeschaltet.` }); }}>
                {label("to" + f.id, "Dauerhaft freischalten")}
              </button>
            )}
            {f.trialUntil && (
              <button data-trial-extend={f.id} style={ghost} disabled={busy} onClick={() => act({ action: "set_trial", orgId: f.id, mode: "extend" }, { key: "tx" + f.id, okText: `Testphase für „${f.name}“ um 14 Tage verlängert.` })}>
                {label("tx" + f.id, "+14 Tage verlängern")}
              </button>
            )}
            {f.trialUntil && (
              <button data-trial-delete={f.id} style={{ ...ghost, color: "#B3263E" }} disabled={busy} onClick={() => {
                const typed = window.prompt(`Testfirma „${f.name}“ mit ALLEN Daten und Konten endgültig löschen?\n\nZur Bestätigung bitte den Firmennamen genau eintippen:`);
                if (typed === null) return;
                if (typed.trim() !== f.name) { say("Name stimmt nicht – nichts gelöscht.", "error"); return; }
                act({ action: "trial_delete", orgId: f.id }, { key: "tdel" + f.id, okText: `Testfirma „${f.name}“ gelöscht.` });
              }}>
                {label("tdel" + f.id, "Testfirma löschen")}
              </button>
            )}
          </div>
          {Object.keys(FEATURES).length > 0 && (
            <details style={{ margin: "0 0 10px" }}>
              <summary style={{ cursor: "pointer", fontSize: 13, color: MUTED }}>Funktionen nur für diese Firma ({Object.keys(FEATURES).filter((k) => f.features && f.features[k]).length} an{f.land && f.land.country !== "DE" ? ` · ${COUNTRIES[f.land.country] ? COUNTRIES[f.land.country].label : f.land.country}` : ""}{f.land && f.land.language !== "de" ? ` · ${LANGUAGES[f.land.language] || f.land.language}` : ""})</summary>
              <div style={{ marginTop: 8 }}><LandBox f={f} act={act} busy={busy} label={label} /></div>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 8 }}>
                {Object.keys(FEATURES).map((k) => {
                  const on = !!(f.features && f.features[k]);
                  return (
                    <button key={k} disabled={busy} onClick={() => act({ action: "set_feature", orgId: f.id, feature: k, enabled: !on }, { key: "f" + f.id + k, okText: `„${FEATURES[k]}“ für „${f.name}“ ${on ? "ausgeschaltet" : "eingeschaltet"}.` })}
                      style={{ ...ghost, background: on ? "#DDF2E8" : "#fff", color: on ? "#1F6347" : MUTED, borderColor: on ? "#B7E1CB" : LINE }}>
                      {busyKey === "f" + f.id + k ? "Moment …" : (on ? "✓ " : "+ ") + FEATURES[k]}
                    </button>
                  );
                })}
              </div>
            </details>
          )}
          <div style={{ overflowX: "auto" }}>
            <table style={{ borderCollapse: "collapse", fontSize: 13, width: "100%", minWidth: 520 }}>
              <thead><tr style={{ textAlign: "left", color: MUTED }}><th style={{ padding: "4px 6px" }}>Konto</th><th style={{ padding: "4px 6px" }}>Rolle</th><th style={{ padding: "4px 6px" }}>Person</th><th style={{ padding: "4px 6px" }}>zuletzt angemeldet</th><th /></tr></thead>
              <tbody>
                {f.members.map((m) => (
                  <tr key={m.userId} style={{ borderTop: "1px solid #EEF0F4" }}>
                    <td style={{ padding: "6px", fontWeight: 600 }}>{m.email}</td>
                    <td style={{ padding: "6px" }}>{ROLE_LABEL[m.role] || m.role}</td>
                    <td style={{ padding: "6px", color: MUTED }}>
                      {m.role === "employee" ? (m.staffName || "–") : (
                        <select aria-label={`Person für ${m.email}`} value={m.staffId || ""} disabled={busy} style={{ ...fld, marginTop: 0, padding: "4px 6px", fontSize: 12, width: "auto" }}
                          onChange={(e) => act({ action: "link_staff", orgId: f.id, userId: m.userId, staffId: e.target.value || null }, { key: "ls" + m.userId, okText: e.target.value ? "Person verknüpft – dieses Konto kann jetzt stempeln und „Meine Zeiten“ sehen." : "Verknüpfung entfernt." })}>
                          <option value="">– arbeitet nicht im Plan –</option>
                          {f.staff.filter((s) => !s.hasLogin || s.id === m.staffId).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                        </select>
                      )}
                    </td>
                    <td style={{ padding: "6px", color: MUTED }}>{m.lastSignIn ? fmt(m.lastSignIn) : "noch nie"}</td>
                    <td style={{ padding: "6px", whiteSpace: "nowrap", textAlign: "right" }}>
                      <button style={{ ...ghost, marginRight: 6 }} disabled={busy} onClick={() => {
                        const email = window.prompt(`Neue E-Mail-Adresse für ${m.email}:\n\nDie Person meldet sich danach mit der neuen Adresse an. Das Passwort bleibt gleich.`, m.email);
                        if (email === null || email.trim().toLowerCase() === m.email.toLowerCase()) return;
                        act({ action: "change_email", userId: m.userId, email: email.trim() }, { key: "em" + m.userId, okText: `E-Mail geändert: ${email.trim().toLowerCase()}` });
                      }}>{label("em" + m.userId, "E-Mail ändern")}</button>
                      <button style={ghost} disabled={busy} onClick={() => { if (window.confirm(`Neues Passwort für ${m.email} erzeugen? Das alte Passwort gilt dann nicht mehr.`)) act({ action: "reset_password", email: m.email }, { title: "Neues Passwort", key: "pw" + m.userId, okText: `Neues Passwort für ${m.email} erzeugt. Es steht oben auf der Seite.` }); }}>{label("pw" + m.userId, "Neues Passwort")}</button>
                      {m.role !== "owner" && <button style={{ ...ghost, marginLeft: 6, color: "#B3263E" }} disabled={busy} onClick={() => { if (window.confirm(`${m.email} aus „${f.name}“ entfernen?`)) act({ action: "remove_member", orgId: f.id, userId: m.userId }, { key: "rm" + m.userId, okText: `${m.email} entfernt.` }); }}>{label("rm" + m.userId, "Entfernen")}</button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div style={{ marginTop: 10 }}>
            <button style={ghost} onClick={() => { setOpen(open === f.id ? null : f.id); setMErr(""); setMf({ email: "", role: "supervisor", staffId: "", password: "" }); }}>{open === f.id ? "Abbrechen" : "+ Konto hinzufügen"}</button>
          </div>
          {open === f.id && (
            <div style={{ marginTop: 10, background: PAPER, borderRadius: 14, padding: 12 }}>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 10 }}>
                <label style={{ fontSize: 12, color: MUTED }}>E-Mail<input type="email" value={mf.email} onChange={(e) => setMf({ ...mf, email: e.target.value })} style={fld} /></label>
                <label style={{ fontSize: 12, color: MUTED }}>Rolle
                  <select value={mf.role} onChange={(e) => setMf({ ...mf, role: e.target.value, staffId: "" })} style={fld}>
                    <option value="supervisor">Leitung</option><option value="employee">Mitarbeitende</option><option value="planner">Schichtplaner</option><option value="office">Büro (Touren)</option>
                  </select>
                </label>
                {(
                  <label style={{ fontSize: 12, color: MUTED }}>{mf.role === "employee" ? "Person" : "Person (optional, wenn im Plan)"}
                    <select value={mf.staffId} onChange={(e) => setMf({ ...mf, staffId: e.target.value })} style={fld}>
                      <option value="">{mf.role === "employee" ? "– wählen –" : "– arbeitet nicht im Plan –"}</option>
                      {f.staff.filter((s) => !s.hasLogin).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                    </select>
                  </label>
                )}
                <label style={{ fontSize: 12, color: MUTED }}>Passwort (leer = wird erzeugt)<input type="text" autoComplete="off" value={mf.password} onChange={(e) => setMf({ ...mf, password: e.target.value })} style={fld} /></label>
              </div>
              {mf.role === "employee" && f.staff.filter((s) => !s.hasLogin).length === 0 && <div style={{ fontSize: 12, color: "#7A4E00", marginTop: 8 }}>Alle Personen dieser Firma haben schon ein Konto. Neue Personen legt die Leitung im Dienstplaner an („Personen in Datenbank speichern“).</div>}
              <button style={{ ...btn, marginTop: 10 }} disabled={busy} onClick={async () => { const ok = await act({ action: "add_member", orgId: f.id, ...mf }, { title: "Zugang des neuen Kontos", key: "add" + f.id, okText: `Konto ${mf.email.trim()} angelegt.`, onError: setMErr }); if (ok) setOpen(null); }}>{label("add" + f.id, "Konto anlegen")}</button>
              {mErr && <div role="alert" style={errBox}>{mErr}</div>}
            </div>
          )}
        </div>
      ))}
    </>
  );
}

// Testphase und Zustimmungen einer Firma (Skript 34): Restlaufzeit + wer wann welche Fassung angenommen hat.
function TrialInfo({ f, compact = false }) {
  const acc = f.acceptances || [];
  const day = (iso) => { try { return new Date(iso).toLocaleDateString("de-DE"); } catch (e) { return ""; } };
  let badge = null;
  if (f.trialUntil) {
    const left = Math.ceil((new Date(f.trialUntil).getTime() - Date.now()) / 86400000);
    const over = left <= 0;
    badge = (
      <div data-trial={f.id} style={{ fontSize: 12, marginTop: 4 }}>
        <span style={{ fontWeight: 650, borderRadius: 999, padding: "2px 9px", background: over ? "#FCE5EA" : "#FFF1D2", color: over ? "#8A2A3E" : "#7A4E00" }}>
          {over ? `Testphase abgelaufen am ${day(f.trialUntil)}` : `Testphase bis ${day(f.trialUntil)} · noch ${left} ${left === 1 ? "Tag" : "Tage"}`}
        </span>
      </div>
    );
  }
  if (compact) return badge;
  if (!badge && acc.length === 0) return null;
  return (
    <>
      {badge}
      <div data-acceptances={f.id} style={{ fontSize: 12, color: MUTED, marginTop: 4 }}>
        {acc.length === 0 ? "Zustimmungen: noch keine" : <>Zustimmungen: {acc.map((a, i) => (
          <span key={i}>{i ? " · " : ""}{LEGAL_HREF[a.doc] ? <a href={LEGAL_HREF[a.doc]} target="_blank" rel="noopener" style={{ color: PRIMARY }}>{LEGAL_LABEL[a.doc]}</a> : (LEGAL_LABEL[a.doc] || a.doc)} {a.version} am {fmt(a.at)} von {a.email || "?"}</span>
        ))}</>}
      </div>
    </>
  );
}

// ---------- Abrechnung von Hand (Skript 35) ----------
const todayISO = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const eur = (n) => Number(n || 0).toLocaleString("de-DE", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " €";
const dayDE = (iso) => (iso ? iso.split("-").reverse().join(".") : "");
const daysUntil = (iso) => Math.round((Date.parse(iso + "T00:00:00Z") - Date.parse(todayISO() + "T00:00:00Z")) / 86400000);

function dueState(b) {
  if (!b || !b.next_due) return null;
  const n = daysUntil(b.next_due);
  if (n < 0) return { kind: "over", text: `überfällig seit ${-n} ${n === -1 ? "Tag" : "Tagen"} (fällig ${dayDE(b.next_due)})`, bg: "#FCE5EA", fg: "#8A2A3E" };
  if (n <= 7) return { kind: "soon", text: n === 0 ? "heute fällig" : `fällig am ${dayDE(b.next_due)} (in ${n} ${n === 1 ? "Tag" : "Tagen"})`, bg: "#FFF1D2", fg: "#7A4E00" };
  return { kind: "ok", text: `bezahlt · nächste Zahlung am ${dayDE(b.next_due)}`, bg: "#DDF2E8", fg: "#1F6347" };
}

function BillingSummary({ firms, always = false }) {
  const billed = firms.filter((f) => f.billing && Number(f.billing.amount) > 0);
  if (billed.length === 0) return always ? <div style={{ ...card, fontSize: 14, color: MUTED }}>Noch keine zahlende Firma eingerichtet.</div> : null;
  const monthly = billed.reduce((s, f) => s + (f.billing.cycle === "jaehrlich" ? Number(f.billing.amount) / 12 : Number(f.billing.amount)), 0);
  const over = billed.filter((f) => (dueState(f.billing) || {}).kind === "over");
  return (
    <div data-billing-summary style={{ ...card, display: "flex", gap: 16, flexWrap: "wrap", alignItems: "center", fontSize: 14 }}>
      <b>Abrechnung</b>
      <span>{billed.length} zahlende {billed.length === 1 ? "Firma" : "Firmen"}</span>
      <span>monatlich gesamt: <b>{eur(monthly)}</b> <span style={{ color: MUTED }}>netto, zzgl. MwSt.</span></span>
      <span style={{ fontWeight: 700, color: over.length ? "#C0262D" : "#1F6347" }}>{over.length ? `${over.length} überfällig: ${over.map((f) => f.name).join(", ")}` : "nichts überfällig ✓"}</span>
    </div>
  );
}

function BillingBox({ f, act, busy, label, full = false }) {
  const b = f.billing;
  const [mode, setMode] = useState(""); // "" | "edit" | "pay"
  const [ed, setEd] = useState({ amount: "", cycle: "monatlich", nextDue: "", note: "" });
  const [pay, setPay] = useState({ amount: "", paidOn: "" });
  const [err, setErr] = useState("");
  const st = dueState(b);
  const pays = f.payments || [];
  const small = { ...ghost, padding: "5px 9px", fontSize: 13, whiteSpace: "nowrap" };
  const inp = { ...fld, marginTop: 2, padding: "7px 9px", fontSize: 14 };

  const openEdit = () => { setEd({ amount: b ? String(b.amount).replace(".", ",") : "", cycle: b ? b.cycle : "monatlich", nextDue: b && b.next_due ? b.next_due : "", note: b && b.note ? b.note : "" }); setErr(""); setMode("edit"); };
  const openPay = () => { setPay({ amount: b ? String(b.amount).replace(".", ",") : "", paidOn: todayISO() }); setErr(""); setMode("pay"); };

  return (
    <div data-billing={f.id} style={{ border: `1px solid ${LINE}`, borderRadius: 12, padding: "8px 10px", margin: "0 0 10px", fontSize: 14 }}>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
        <b>Abrechnung:</b>
        {!b ? <span style={{ color: MUTED }}>noch nicht eingerichtet</span> : (
          <span>{eur(b.amount)} / {b.cycle === "jaehrlich" ? "Jahr" : "Monat"} <span style={{ color: MUTED }}>zzgl. MwSt.</span></span>
        )}
        {st && <span data-billing-state={st.kind} style={{ fontSize: 12, fontWeight: 650, borderRadius: 999, padding: "2px 9px", background: st.bg, color: st.fg }}>{st.text}</span>}
        {b && b.note && <span style={{ fontSize: 12, color: MUTED }}>· {b.note}</span>}
        <span style={{ flex: "1 1 auto" }} />
        {b && b.next_due && <button style={{ ...small, background: "#DDF2E8", color: "#1F6347", borderColor: "#B7E1CB" }} disabled={busy} onClick={openPay}>Zahlung erhalten</button>}
        <button style={small} disabled={busy} onClick={openEdit}>{b ? "Bearbeiten" : "Einrichten"}</button>
      </div>

      {mode === "edit" && (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 8, marginTop: 8 }}>
          <label style={{ fontSize: 12, color: MUTED }}>Vereinbarter Preis netto (€)<input inputMode="decimal" value={ed.amount} onChange={(e) => setEd({ ...ed, amount: e.target.value })} style={inp} placeholder="z. B. 49,00" /></label>
          <label style={{ fontSize: 12, color: MUTED }}>Zahlweise<select value={ed.cycle} onChange={(e) => setEd({ ...ed, cycle: e.target.value })} style={inp}><option value="monatlich">monatlich</option><option value="jaehrlich">jährlich</option></select></label>
          <label style={{ fontSize: 12, color: MUTED }}>Nächste Zahlung fällig am<input type="date" value={ed.nextDue} onChange={(e) => setEd({ ...ed, nextDue: e.target.value })} style={inp} /></label>
          <label style={{ fontSize: 12, color: MUTED }}>Notiz (z. B. Rechnung per E-Mail)<input value={ed.note} maxLength={300} onChange={(e) => setEd({ ...ed, note: e.target.value })} style={inp} /></label>
          <div style={{ display: "flex", gap: 8, alignItems: "end", flexWrap: "wrap", gridColumn: "1 / -1" }}>
            <button style={{ ...small, background: PRIMARY, color: "#fff", borderColor: PRIMARY, padding: "8px 16px", fontSize: 14 }} disabled={busy} onClick={async () => {
              const ok = await act({ action: "billing_save", orgId: f.id, amount: ed.amount, cycle: ed.cycle, nextDue: ed.nextDue || null, note: ed.note }, { key: "bs" + f.id, okText: `Abrechnung für „${f.name}“ gespeichert.`, onError: setErr });
              if (ok) setMode("");
            }}>{label("bs" + f.id, "Speichern")}</button>
            <button style={small} onClick={() => setMode("")}>Abbrechen</button>
          </div>
        </div>
      )}

      {mode === "pay" && (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 8, marginTop: 8 }}>
          <label style={{ fontSize: 12, color: MUTED }}>Tatsächlich erhalten (€)<input inputMode="decimal" value={pay.amount} onChange={(e) => setPay({ ...pay, amount: e.target.value })} style={inp} /></label>
          <label style={{ fontSize: 12, color: MUTED }}>Eingegangen am<input type="date" value={pay.paidOn} onChange={(e) => setPay({ ...pay, paidOn: e.target.value })} style={inp} /></label>
          <div style={{ display: "flex", gap: 8, alignItems: "end", flexWrap: "wrap", gridColumn: "1 / -1" }}>
            <button style={{ ...small, background: "#1F6347", color: "#fff", borderColor: "#1F6347", padding: "8px 16px", fontSize: 14 }} disabled={busy} onClick={async () => {
              const ok = await act({ action: "billing_paid", orgId: f.id, amount: pay.amount, paidOn: pay.paidOn }, { key: "bp" + f.id, okText: `Zahlung von „${f.name}“ erfasst.`, onError: setErr });
              if (ok) setMode("");
            }}>{label("bp" + f.id, "Als bezahlt speichern")}</button>
            <button style={small} onClick={() => setMode("")}>Abbrechen</button>
          </div>
          <div style={{ gridColumn: "1 / -1", fontSize: 12, color: MUTED }}>Bezahlt wird die Fälligkeit vom {dayDE(b.next_due)}; danach rückt die nächste Fälligkeit um einen {b.cycle === "jaehrlich" ? "Jahr" : "Monat"} weiter.</div>
        </div>
      )}

      {err && <div role="alert" style={{ ...errBox, marginTop: 8 }}>{err}</div>}

      {full && (
        <div data-payments-all style={{ marginTop: 10 }}>
          <div style={{ display: "flex", gap: 16, flexWrap: "wrap", fontSize: 13, marginBottom: 6 }}>
            <span><span style={{ color: MUTED }}>Zahlungen:</span> <b>{pays.length}</b></span>
            <span><span style={{ color: MUTED }}>Bezahlt gesamt:</span> <b>{eur(pays.reduce((a, p) => a + Number(p.amount || 0), 0))}</b></span>
            {b && b.next_due && <span><span style={{ color: MUTED }}>Nächste Fälligkeit:</span> <b>{dayDE(b.next_due)}</b></span>}
          </div>
          {pays.length === 0 ? <div style={{ fontSize: 13, color: MUTED }}>Noch keine Zahlungen erfasst. Jede Zahlung, die Sie hier mit „Zahlung erhalten“ bestätigen, bleibt dauerhaft in dieser Liste – nach Jahren gruppiert.</div> : (
            <div style={{ overflowX: "auto" }}>
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
                <thead><tr style={{ textAlign: "left", color: MUTED }}><th style={{ padding: "4px 6px" }}>Eingegangen am</th><th style={{ padding: "4px 6px", textAlign: "right" }}>Betrag</th><th style={{ padding: "4px 6px" }}>für Fälligkeit</th><th style={{ padding: "4px 6px" }}>erfasst am</th><th /></tr></thead>
                <tbody>{pays.map((p, i) => (<React.Fragment key={p.id}>
                  {(i === 0 || String(pays[i - 1].paid_on).slice(0, 4) !== String(p.paid_on).slice(0, 4)) && (
                    <tr data-pay-year={String(p.paid_on).slice(0, 4)}><td colSpan={5} style={{ padding: "8px 6px 3px", fontWeight: 750, fontSize: 13 }}>
                      {String(p.paid_on).slice(0, 4)} <span style={{ color: MUTED, fontWeight: 500 }}>· {eur(pays.filter((x) => String(x.paid_on).slice(0, 4) === String(p.paid_on).slice(0, 4)).reduce((a, x) => a + Number(x.amount || 0), 0))}</span></td></tr>)}
                  <tr data-payment={p.id} style={{ borderTop: `1px solid ${LINE}` }}>
                    <td style={{ padding: "5px 6px" }}>{dayDE(p.paid_on)}</td>
                    <td style={{ padding: "5px 6px", textAlign: "right", fontWeight: 650 }}>{eur(p.amount)}</td>
                    <td style={{ padding: "5px 6px" }}>{p.for_due ? dayDE(p.for_due) : "–"}</td>
                    <td style={{ padding: "5px 6px", color: MUTED }}>{p.created_at ? fmt(p.created_at) : "–"}</td>
                    <td style={{ padding: "5px 6px", textAlign: "right" }}>{i === 0 && <button style={{ ...small, padding: "2px 8px", fontSize: 12, color: "#B3263E" }} disabled={busy} onClick={() => { if (window.confirm(`Zahlung vom ${dayDE(p.paid_on)} über ${eur(p.amount)} löschen? Die Fälligkeit wird wieder offen.`)) act({ action: "billing_payment_delete", id: p.id }, { key: "pd" + p.id, okText: "Zahlung gelöscht." }); }}>{label("pd" + p.id, "Rückgängig")}</button>}</td>
                  </tr></React.Fragment>))}</tbody>
              </table>
            </div>
          )}
        </div>
      )}
      {!full && pays.length > 0 && (
        <details style={{ marginTop: 6 }}>
          <summary style={{ cursor: "pointer", fontSize: 12, color: MUTED }}>Letzte Zahlungen ({pays.length})</summary>
          {pays.map((p, i) => (
            <div key={p.id} data-payment={p.id} style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 13, padding: "3px 0" }}>
              <span>{dayDE(p.paid_on)} · <b>{eur(p.amount)}</b>{p.for_due ? <span style={{ color: MUTED }}> · für Fälligkeit {dayDE(p.for_due)}</span> : null}</span>
              {i === 0 && <button style={{ ...small, padding: "2px 8px", fontSize: 12, color: "#B3263E" }} disabled={busy} onClick={() => { if (window.confirm(`Zahlung vom ${dayDE(p.paid_on)} über ${eur(p.amount)} löschen? Die Fälligkeit wird wieder offen.`)) act({ action: "billing_payment_delete", id: p.id }, { key: "pd" + p.id, okText: "Zahlung gelöscht." }); }}>{label("pd" + p.id, "Rückgängig")}</button>}
            </div>
          ))}
        </details>
      )}
    </div>
  );
}

// Dunkelblauer Knopf in /admin: Weg zur Seite Finanzen + rote Zahl bei überfälligen Zahlungen.
function FinanzenLink({ firms }) {
  const over = firms.filter((f) => (dueState(f.billing) || {}).kind === "over");
  return (
    <a href="/admin/finanzen" data-finanzen-link style={navBtn}>
      Finanzen →
      {over.length > 0 && <span style={{ fontSize: 12, fontWeight: 750, color: "#fff", background: "#C0262D", borderRadius: 999, padding: "1px 8px" }}>{over.length} überfällig</span>}
    </a>
  );
}

// Paket D1: Land + Sprache einer Firma (Zeitzone und Währung folgen dem Land)
const INDUSTRY_LABEL = { general: "Allgemein", cleaning: "Reinigung", care: "Pflege & Betreuung", facility: "Hausmeister & Technik" };
function LandBox({ f, act, busy, label }) {
  const land = f.land || { country: "DE", language: "de", timezone: "Europe/Berlin", currency: "EUR" };
  const save = (country, language) => {
    if (country !== land.country && !window.confirm(`„${f.name}“ auf ${COUNTRIES[country].label} umstellen?\n\nZeitzone ${COUNTRIES[country].timezone}, Währung ${COUNTRIES[country].currency}` + (COUNTRIES[country].surcharges ? "" : ", deutsche Zuschläge aus") + ".")) return;
    act({ action: "set_land", orgId: f.id, country, language }, { key: "land" + f.id, okText: `„${f.name}“: ${COUNTRIES[country].label} · ${LANGUAGES[language]}.` });
  };
  const sel = { border: `1px solid ${LINE}`, borderRadius: 10, padding: "6px 8px", fontSize: 14, background: "#fff", color: INK };
  return (
    <div data-land={f.id} style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center", margin: "0 0 10px", fontSize: 13, color: MUTED }}>
      <label style={{ display: "flex", gap: 6, alignItems: "center" }}>Land
        <select aria-label={`Land ${f.name}`} value={land.country} disabled={busy} onChange={(e) => save(e.target.value, land.language)} style={sel}>
          {Object.keys(COUNTRIES).map((k) => <option key={k} value={k}>{COUNTRIES[k].label}</option>)}
        </select>
      </label>
      <label style={{ display: "flex", gap: 6, alignItems: "center" }}>Sprache
        <select aria-label={`Sprache ${f.name}`} value={land.language} disabled={busy} onChange={(e) => save(land.country, e.target.value)} style={sel}>
          {Object.keys(LANGUAGES).map((k) => <option key={k} value={k}>{LANGUAGES[k]}</option>)}
        </select>
      </label>
      <span>{label("land" + f.id, `${land.timezone} · ${land.currency}`)}</span>
      {f.industry !== null && f.industry !== undefined && (
        <label style={{ display: "flex", gap: 6, alignItems: "center" }} title="Touren: Wörter, Vorschläge, Beispiel-Leistungen und -Fähigkeiten (nur wenn noch keine da sind)">Branche (Touren)
          <select aria-label={`Branche ${f.name}`} value={f.industry} disabled={busy} onChange={(e) => {
            const v = e.target.value;
            if (!window.confirm(`„${f.name}“: Branche „${INDUSTRY_LABEL[v]}“?\n\nWörter und Vorschläge in Touren passen sich an. Beispiel-Leistungen und -Fähigkeiten werden nur angelegt, wenn die Firma noch keine hat – Vorhandenes bleibt.`)) return;
            act({ action: "set_industry", orgId: f.id, industry: v }, { key: "ind" + f.id, okText: `„${f.name}“: ${INDUSTRY_LABEL[v]}.` });
          }} style={sel}>
            {Object.keys(INDUSTRY_LABEL).map((k) => <option key={k} value={k}>{INDUSTRY_LABEL[k]}</option>)}
          </select>
          <span>{label("ind" + f.id, "")}</span>
        </label>
      )}
    </div>
  );
}

// Paket D1: Feiertage der UAE (gelten für alle Firmen mit Land UAE). Deutschland wird automatisch berechnet.
function HolidaysUAE({ holidays, act, busy, label }) {
  const [day, setDay] = useState("");
  const [name, setName] = useState("");
  const [err, setErr] = useState("");
  const list = holidays || [];
  const years = Array.from(new Set(list.map((h) => String(h.day).slice(0, 4))));
  const dmy = (iso) => { const [y, m, d] = String(iso).slice(0, 10).split("-"); return `${d}.${m}.${y}`; };
  const wd = (iso) => ["So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"][new Date(String(iso).slice(0, 10) + "T12:00:00").getDay()];
  return (
    <details data-holidays-vae style={{ ...card }}>
      <summary style={{ cursor: "pointer", fontSize: 16, fontWeight: 700 }}>Feiertage UAE <span style={{ fontSize: 13, fontWeight: 400, color: MUTED }}>({holidays === null ? "Skript 45 fehlt" : `${list.length} eingetragen`})</span></summary>
      <div style={{ fontSize: 13, color: MUTED, margin: "8px 0" }}>Gelten für alle Firmen mit Land „UAE“. Islamische Feiertage bitte jedes Jahr nach der offiziellen Bekanntgabe eintragen. Gleiches Datum noch einmal = Name wird ersetzt.</div>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "flex-end" }}>
        <label style={{ fontSize: 12, color: MUTED }}>Datum<input type="date" value={day} onChange={(e) => setDay(e.target.value)} style={{ ...fld, width: 170 }} /></label>
        <label style={{ fontSize: 12, color: MUTED, flex: "1 1 220px" }}>Name<input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} placeholder="z. B. Eid al-Fitr" style={fld} /></label>
        <button style={btn} disabled={busy || holidays === null} onClick={async () => {
          if (!day || !name.trim()) { setErr("Bitte Datum und Name eingeben."); return; }
          const ok = await act({ action: "holiday_add", country: "AE", day, name: name.trim() }, { key: "hadd", okText: `Feiertag ${dmy(day)} „${name.trim()}“ gespeichert.`, onError: setErr });
          if (ok) { setDay(""); setName(""); }
        }}>{label("hadd", "Hinzufügen")}</button>
      </div>
      {err && <div role="alert" style={errBox}>{err}</div>}
      {years.map((y) => (
        <div key={y} style={{ marginTop: 12 }}>
          <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 4 }}>{y}</div>
          {list.filter((h) => String(h.day).startsWith(y)).map((h) => (
            <div key={h.day} style={{ display: "flex", gap: 10, alignItems: "center", borderTop: "1px solid #EEF0F4", padding: "5px 0", fontSize: 14 }}>
              <span style={{ width: 120 }}>{wd(h.day)} {dmy(h.day)}</span>
              <span style={{ flex: 1 }}>{h.name}</span>
              <button style={{ ...ghost, padding: "3px 9px", fontSize: 12, color: "#B3263E" }} disabled={busy} onClick={() => { if (window.confirm(`Feiertag ${dmy(h.day)} „${h.name}“ löschen?`)) act({ action: "holiday_delete", country: "AE", day: String(h.day).slice(0, 10) }, { key: "hdel" + h.day, okText: "Feiertag gelöscht." }); }}>{label("hdel" + h.day, "Löschen")}</button>
            </div>
          ))}
        </div>
      ))}
    </details>
  );
}


// ---------- 09.12.2026: Liste für viele Firmen (Suche, Filter, Seiten) ----------
const countryName = (c) => (c === "DE" ? "Deutschland" : c === "AE" ? "VAE" : c || "–");
const FLAG = { DE: "🇩🇪", AE: "🇦🇪" };
// Status für Farbe und Filter: aktiv (grün) · Testphase (gelb) · endet bald (≤ 3 Tage, orange) · abgelaufen / deaktiviert (rot)
function firmState(f) {
  if (!f.active) return { key: "off", dot: "#C0262D", text: "deaktiviert" };
  if (f.trialUntil) {
    const left = (new Date(f.trialUntil) - Date.now()) / 864e5;
    if (left < 0) return { key: "off", dot: "#C0262D", text: "Testphase abgelaufen" };
    if (left <= 3) return { key: "soon", dot: "#E07B00", text: `Testphase endet in ${Math.max(0, Math.ceil(left))} T.` };
    return { key: "trial", dot: "#E5A100", text: "Testphase" };
  }
  return { key: "active", dot: "#1F9D63", text: "aktiv" };
}
const PAGE = 50;
function useListControls(firms, extraFilter) {
  const [q, setQ] = useState("");
  const [page, setPage] = useState(0);
  const norm = (x) => String(x || "").toLocaleLowerCase("de").normalize("NFKD").replace(/[\u0300-\u036f]/g, "");
  const nq = norm(q.trim());
  const list = firms.filter((f) => (!nq || norm(f.name).includes(nq)) && extraFilter(f));
  const pages = Math.max(1, Math.ceil(list.length / PAGE));
  const pg = Math.min(page, pages - 1);
  return { q, setQ: (v) => { setQ(v); setPage(0); }, list, pages, pg, setPage, slice: list.slice(pg * PAGE, pg * PAGE + PAGE) };
}
function Pager({ pg, pages, total, setPage }) {
  if (total <= PAGE) return <div style={{ fontSize: 12, color: MUTED, marginTop: 8 }}>{total} {total === 1 ? "Firma" : "Firmen"}</div>;
  return (
    <div style={{ display: "flex", gap: 10, alignItems: "center", justifyContent: "space-between", marginTop: 10, flexWrap: "wrap", fontSize: 13 }}>
      <span style={{ color: MUTED }}>{pg * PAGE + 1}–{Math.min(total, pg * PAGE + PAGE)} von {total}</span>
      <span style={{ display: "flex", gap: 6, alignItems: "center" }}>
        <button type="button" style={{ ...ghost, padding: "4px 10px" }} disabled={pg === 0} onClick={() => setPage(pg - 1)} aria-label="Vorherige Seite">‹</button>
        Seite {pg + 1} / {pages}
        <button type="button" style={{ ...ghost, padding: "4px 10px" }} disabled={pg >= pages - 1} onClick={() => setPage(pg + 1)} aria-label="Nächste Seite">›</button>
      </span>
    </div>
  );
}
const chipBtn = (on) => ({ border: `1.5px solid ${on ? PRIMARY : LINE}`, background: on ? PRIMARY : "#fff", color: on ? "#fff" : INK, borderRadius: 999, padding: "4px 11px", fontSize: 13, fontWeight: 600, cursor: "pointer", display: "inline-flex", gap: 6, alignItems: "center" });
const rowBtn = { display: "flex", width: "100%", gap: 10, alignItems: "center", padding: "9px 10px", border: 0, borderTop: `1px solid ${LINE}`, background: "#fff", cursor: "pointer", textAlign: "left", fontSize: 14, color: INK };

function FirmList({ firms, onOpen }) {
  const [state, setState] = useState("all");
  const [country, setCountry] = useState("");
  const [product, setProduct] = useState("");
  const [sort, setSort] = useState("new");
  const C = useListControls(firms, (f) => (state === "all" || firmState(f).key === state) && (!country || f.land.country === country) && (!product || (f.products && f.products[product])));
  const count = (k) => firms.filter((f) => firmState(f).key === k).length;
  const sorted = [...C.list].sort((a, b) => sort === "name" ? a.name.localeCompare(b.name, "de")
    : sort === "trial" ? (a.trialUntil ? new Date(a.trialUntil) : 8.64e15) - (b.trialUntil ? new Date(b.trialUntil) : 8.64e15)
    : String(b.created_at).localeCompare(String(a.created_at)));
  const shown = sorted.slice(C.pg * PAGE, C.pg * PAGE + PAGE);
  const csv = () => {
    const esc = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const rows = [["Firma", "Land", "Status", "Testphase bis", "Seit", "Produkte", "Konten", "Personen"], ...sorted.map((f) => [f.name, f.land.country, firmState(f).text, f.trialUntil ? f.trialUntil.slice(0, 10) : "", String(f.created_at || "").slice(0, 10), Object.keys(f.products || {}).filter((k) => f.products[k]).map((k) => PRODUCT_LABEL[k] || k).join(", "), (f.counts || {}).m || 0, (f.counts || {}).s || 0])];
    const blob = new Blob(["\ufeff" + rows.map((r) => r.map(esc).join(";")).join("\r\n")], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = `dienstigo-firmen-${new Date().toISOString().slice(0, 10)}.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };
  const sel = { ...fld, width: "auto", marginTop: 0, padding: "7px 9px", fontSize: 14 };
  return (
    <div style={card} data-firm-list>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 8, flexWrap: "wrap" }}>
        <div style={{ fontSize: 18, fontWeight: 750 }}>Firmen <span style={{ fontSize: 14, color: MUTED, fontWeight: 500 }}>· {firms.length}</span></div>
        <button type="button" style={{ ...ghost, padding: "5px 10px", fontSize: 13 }} onClick={csv} data-firm-csv>⬇ CSV ({sorted.length})</button>
      </div>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 8 }}>
        <input type="search" value={C.q} onChange={(e) => C.setQ(e.target.value)} placeholder="🔍 Firmenname suchen …" aria-label="Firmenname suchen" style={{ ...fld, marginTop: 0, flex: "1 1 220px", width: "auto" }} data-firm-search />
        <select aria-label="Land" value={country} onChange={(e) => { setCountry(e.target.value); C.setPage(0); }} style={sel}><option value="">Land: alle</option>{Object.keys(COUNTRIES).map((k) => <option key={k} value={k}>{countryName(k)}</option>)}</select>
        <select aria-label="Produkt" value={product} onChange={(e) => { setProduct(e.target.value); C.setPage(0); }} style={sel}><option value="">Produkt: alle</option>{Object.keys(PRODUCT_LABEL).map((k) => <option key={k} value={k}>{PRODUCT_LABEL[k]}</option>)}</select>
        <select aria-label="Sortieren" value={sort} onChange={(e) => setSort(e.target.value)} style={sel}><option value="new">neueste zuerst</option><option value="name">A–Z</option><option value="trial">Testphase endet zuerst</option></select>
      </div>
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 8 }}>
        {[["all", "Alle", firms.length, null], ["active", "Aktiv", count("active"), "#1F9D63"], ["trial", "Testphase", count("trial"), "#E5A100"], ["soon", "endet ≤ 3 Tage", count("soon"), "#E07B00"], ["off", "abgelaufen / deaktiviert", count("off"), "#C0262D"]].map(([k, t, n, c]) => (
          <button key={k} type="button" style={chipBtn(state === k)} onClick={() => { setState(k); C.setPage(0); }} data-firm-filter={k}>{c && <span style={{ width: 8, height: 8, borderRadius: 999, background: c }} />}{t} {n}</button>
        ))}
      </div>
      <div style={{ marginTop: 10, borderBottom: `1px solid ${LINE}` }}>
        {shown.length === 0 && <div style={{ padding: 12, color: MUTED, fontSize: 14 }}>Keine Firma gefunden.</div>}
        {shown.map((f) => { const st = firmState(f); return (
          <button key={f.id} type="button" className="dg-row" style={rowBtn} onClick={() => onOpen(f.id)} data-firm-row={f.id} title={st.text}>
            <span style={{ width: 9, height: 9, borderRadius: 999, background: st.dot, flex: "0 0 auto" }} />
            <span style={{ fontWeight: 650, flex: "1 1 auto", minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{f.name}</span>
            <span style={{ flex: "0 0 auto", color: MUTED, fontSize: 13 }}>{FLAG[f.land.country] || ""} {countryName(f.land.country)}</span>
            <span style={{ flex: "0 0 7.5rem", textAlign: "right", color: st.key === "soon" ? "#A35400" : MUTED, fontSize: 12 }}>{f.trialUntil ? `bis ${dayDE(f.trialUntil.slice(0, 10))}` : ""}</span>
          </button>); })}
      </div>
      <Pager pg={C.pg} pages={C.pages} total={sorted.length} setPage={C.setPage} />
    </div>
  );
}

// 11.12.2026 (Wunsch): farbige Punkte wie in der Firmenliste – rot überfällig, orange bald fällig, grün bezahlt, grau ohne Abrechnung
const finShort = (b) => { const n = daysUntil(b.next_due); return n < 0 ? `überfällig · ${-n} ${n === -1 ? "Tag" : "Tage"}` : n === 0 ? "heute fällig" : n <= 7 ? `fällig in ${n} ${n === 1 ? "Tag" : "Tagen"}` : `fällig am ${dayDE(b.next_due)}`; };
const FIN_DOT = { over: "#C0262D", soon: "#E07B00", ok: "#1F9D63", none: "#A7B0C0" };
function FinanceList({ firms, onOpen }) {
  const [state, setState] = useState("all");
  const [country, setCountry] = useState("");
  const [product, setProduct] = useState("");
  const [cycle, setCycle] = useState("");
  const [active, setActive] = useState("");
  const C = useListControls(firms, (f) => { const k = (dueState(f.billing) || {}).kind;
    return (state === "all" || (state === "none" ? !f.billing : k === state)) && (!country || f.land.country === country) && (!product || (f.products && f.products[product]))
      && (!cycle || (f.billing && f.billing.cycle === cycle)) && (!active || (active === "on" ? f.active : !f.active)); });
  const sel = { ...fld, width: "auto", marginTop: 0, padding: "7px 9px", fontSize: 14 };
  const n = (k) => firms.filter((f) => (k === "none" ? !f.billing : (dueState(f.billing) || {}).kind === k)).length;
  return (
    <div style={card} data-fin-list>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <input type="search" value={C.q} onChange={(e) => C.setQ(e.target.value)} placeholder="🔍 Firma suchen …" aria-label="Firma suchen" style={{ ...fld, marginTop: 0, flex: "1 1 220px", width: "auto" }} />
        <select aria-label="Land" value={country} onChange={(e) => { setCountry(e.target.value); C.setPage(0); }} style={sel} data-fin-country><option value="">Land: alle</option>{Object.keys(COUNTRIES).map((k) => <option key={k} value={k}>{countryName(k)}</option>)}</select>
        <select aria-label="Produkt" value={product} onChange={(e) => { setProduct(e.target.value); C.setPage(0); }} style={sel}><option value="">Produkt: alle</option>{Object.keys(PRODUCT_LABEL).map((k) => <option key={k} value={k}>{PRODUCT_LABEL[k]}</option>)}</select>
        <select aria-label="Zahlweise" value={cycle} onChange={(e) => { setCycle(e.target.value); C.setPage(0); }} style={sel}><option value="">Zahlweise: alle</option><option value="monatlich">monatlich</option><option value="jaehrlich">jährlich</option></select>
        <select aria-label="Firma aktiv" value={active} onChange={(e) => { setActive(e.target.value); C.setPage(0); }} style={sel}><option value="">aktiv + deaktiviert</option><option value="on">nur aktive</option><option value="off">nur deaktivierte</option></select>
      </div>
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 8 }}>
        {[["all", "Alle", firms.length], ["over", "überfällig", n("over")], ["soon", "bald fällig", n("soon")], ["ok", "bezahlt", n("ok")], ["none", "ohne Abrechnung", n("none")]].map(([k, t, c]) => (
          <button key={k} type="button" style={chipBtn(state === k)} onClick={() => { setState(k); C.setPage(0); }} data-fin-filter={k}>{FIN_DOT[k] && <span style={{ width: 8, height: 8, borderRadius: 999, background: FIN_DOT[k] }} />}{t} {c}</button>
        ))}
      </div>
      <div style={{ marginTop: 10, borderBottom: `1px solid ${LINE}` }}>
        {C.slice.length === 0 && <div style={{ padding: 12, color: MUTED, fontSize: 14 }}>Keine Firma gefunden.</div>}
        {C.slice.map((f) => { const st = dueState(f.billing); const b = f.billing; return (
          <button key={f.id} type="button" className="dg-row" style={rowBtn} onClick={() => onOpen(f.id)} data-fin-firm={f.id} title={st ? st.text : "ohne Abrechnung"}>
            <span data-fin-dot={st ? st.kind : "none"} style={{ width: 9, height: 9, borderRadius: 999, background: FIN_DOT[st ? st.kind : "none"], flex: "0 0 auto" }} />
            <span style={{ fontWeight: 650, flex: "1 1 auto", minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{f.name}{!f.active ? <span style={{ fontSize: 12, color: "#8A2A3E", fontWeight: 500 }}> · deaktiviert</span> : null}</span>
            <span style={{ flex: "0 0 auto", color: MUTED, fontSize: 13 }}>{FLAG[f.land.country] || ""} {countryName(f.land.country)}</span>
            <span style={{ flex: "0 0 7rem", textAlign: "right", fontSize: 13 }}>{b ? `${eur(b.amount)} / ${b.cycle === "jaehrlich" ? "J." : "M."}` : <span style={{ color: MUTED }}>–</span>}</span>
            <span style={{ flex: "0 0 10rem", textAlign: "right" }}>{st ? <span style={{ fontSize: 12, fontWeight: 650, borderRadius: 999, padding: "2px 9px", background: st.bg, color: st.fg, whiteSpace: "nowrap" }}>{finShort(b)}</span> : null}</span>
          </button>); })}
      </div>
      <Pager pg={C.pg} pages={C.pages} total={C.list.length} setPage={C.setPage} />
    </div>
  );
}


// ---------- 11.12.2026: Support ----------
function SupportView({ api }) {
  const [list, setList] = useState(null);
  const [claudeOk, setClaudeOk] = useState(true);
  const [filter, setFilter] = useState("open");
  const [openT, setOpenT] = useState(null);
  const [err, setErr] = useState("");
  const load = useCallback(async () => {
    const { data } = await supabase.auth.getSession();
    const res = await fetch("/api/admin?support=1", { headers: { Authorization: `Bearer ${data.session ? data.session.access_token : ""}` } });
    let out = {}; try { out = await res.json(); } catch (e) { /* ignore */ }
    if (!res.ok) { setErr(out.error || "Konnte nicht geladen werden."); setList([]); return; }
    setList(out.tickets || []); setClaudeOk(!!out.claude);
  }, []);
  useEffect(() => { load(); }, [load]);
  if (!list) return <div style={{ ...card, color: MUTED }}>Lädt …</div>;
  const shown = list.filter((t) => filter === "all" || t.status === filter);
  const n = (k) => list.filter((t) => t.status === k).length;
  return (
    <>
      {err && <div role="alert" style={{ ...errBox, marginBottom: 12 }}>{err}</div>}
      {!claudeOk && <div style={{ ...card, background: "#FFF4DB", fontSize: 14 }}>Claude ist noch nicht verbunden: in Vercel unter Settings → Environment Variables den Schlüssel <code>ANTHROPIC_API_KEY</code> eintragen und neu bereitstellen. Bis dahin beantwortet der Assistent keine Fragen und schickt sie direkt hierher.</div>}
      <div style={card}>
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 8 }}>
          {[["open", "Offen", n("open")], ["answered", "Beantwortet", n("answered")], ["closed", "Erledigt", n("closed")], ["all", "Alle", list.length]].map(([k, t, c]) => (
            <button key={k} type="button" style={chipBtn(filter === k)} onClick={() => setFilter(k)} data-support-filter={k}>{t} {c}</button>))}
        </div>
        {shown.length === 0 && <div style={{ padding: 12, color: MUTED, fontSize: 14 }}>Keine Fragen.</div>}
        {shown.map((t) => (
          <div key={t.id} style={{ borderTop: `1px solid ${LINE}` }}>
            <button type="button" className="dg-row" style={{ ...rowBtn, borderTop: 0 }} onClick={() => setOpenT(openT === t.id ? null : t.id)} data-ticket={t.id}>
              <span style={{ width: 9, height: 9, borderRadius: 999, background: t.status === "open" ? "#E07B00" : t.status === "answered" ? "#1F9D63" : "#A7B0C0", flex: "0 0 auto" }} />
              <span style={{ flex: "0 0 7.5rem", color: MUTED, fontSize: 12.5 }}>{fmt(t.created_at)}</span>
              <span style={{ flex: "0 0 13rem", minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}><b>{t.org_name}</b> · {t.user_name || t.user_email}</span>
              <span style={{ flex: "1 1 auto", minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", color: "#46516A" }}>{t.question}</span>
            </button>
            {openT === t.id && <Ticket t={t} api={api} reload={load} claudeOk={claudeOk} />}
          </div>
        ))}
      </div>
    </>
  );
}

function Ticket({ t, api, reload, claudeOk }) {
  const [prompt, setPrompt] = useState(`Kundenfrage (Firma „${t.org_name}“, Bereich ${t.area || "–"}):\n${t.question}`);
  const [draft, setDraft] = useState("");
  const [answer, setAnswer] = useState(t.answer || "");
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState("");
  const copy = async (text) => { try { await navigator.clipboard.writeText(text); setMsg("Kopiert ✓"); } catch (e) { setMsg("Kopieren ging nicht – bitte markieren und Strg+C."); } };
  const run = async (key, body, ok) => { setBusy(key); setMsg(""); const r = await api("POST", body); setBusy(""); if (r.status !== 200) { setMsg(r.error || "Fehler."); return null; } if (ok) setMsg(ok); return r; };
  const box = { width: "100%", boxSizing: "border-box", border: `1.5px solid ${LINE}`, borderRadius: 10, padding: "8px 10px", fontSize: 14, fontFamily: "inherit" };
  const lbl = { fontSize: 12, fontWeight: 650, color: MUTED, margin: "10px 0 4px", display: "flex", justifyContent: "space-between", gap: 8, alignItems: "center" };
  const small = { ...ghost, padding: "3px 9px", fontSize: 12 };
  return (
    <div data-ticket-open={t.id} style={{ background: "#F7F9FC", borderRadius: 12, padding: "10px 12px", margin: "0 0 10px" }}>
      <div style={{ fontSize: 12.5, color: MUTED }}>{t.user_name ? `${t.user_name} · ` : ""}{t.user_email} · {t.area || "–"} · Status: {t.status === "open" ? "offen" : t.status === "answered" ? `beantwortet ${fmt(t.answered_at)}${t.mail_sent ? " · E-Mail ✓" : ""}${t.seen_at ? " · gelesen ✓" : ""}` : "erledigt"}</div>
      <div style={lbl}>Frage des Kunden <button type="button" style={small} onClick={() => copy(t.question)}>⧉ Kopieren</button></div>
      <div style={{ ...box, background: "#fff", whiteSpace: "pre-wrap" }}>{t.question}</div>
      {Array.isArray(t.transcript) && t.transcript.length > 1 && (
        <details style={{ marginTop: 6 }}><summary style={{ cursor: "pointer", fontSize: 12.5, color: MUTED }}>Verlauf mit dem Assistenten ({t.transcript.length})</summary>
          {t.transcript.map((m, i) => <div key={i} style={{ fontSize: 13, margin: "4px 0", whiteSpace: "pre-wrap" }}><b>{m.role === "user" ? "Kunde" : "Assistent"}:</b> {m.content}</div>)}</details>)}
      <div style={lbl}>Claude (direkt verbunden) {!claudeOk && <span style={{ color: "#A35400" }}>noch nicht eingerichtet</span>}</div>
      <textarea rows={4} value={prompt} onChange={(e) => setPrompt(e.target.value)} style={box} data-claude-prompt />
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 6 }}>
        <button type="button" style={{ ...ghost, background: PRIMARY, color: "#fff", borderColor: PRIMARY }} disabled={!!busy || !claudeOk} onClick={async () => { const r = await run("c", { action: "claude_ask", prompt }); if (r) setDraft(r.text || ""); }} data-claude-ask>{busy === "c" ? "Claude denkt …" : "Claude fragen ➜"}</button>
      </div>
      {draft && (
        <>
          <div style={lbl}>Antwort von Claude <span style={{ display: "flex", gap: 6 }}><button type="button" style={small} onClick={() => copy(draft)}>⧉ Kopieren</button><button type="button" style={small} onClick={() => setAnswer(draft)} data-claude-take>→ In die Antwort übernehmen</button></span></div>
          <div style={{ ...box, background: "#fff", whiteSpace: "pre-wrap" }} data-claude-draft>{draft}</div>
        </>
      )}
      <div style={lbl}>Antwort an den Kunden (erscheint nur im Assistenten / Roboter)</div>
      <textarea rows={6} value={answer} onChange={(e) => setAnswer(e.target.value)} style={box} placeholder="Antwort hier einfügen oder schreiben …" data-support-answer-input />
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 6, alignItems: "center" }}>
        <button type="button" style={{ ...ghost, background: "#1F6347", color: "#fff", borderColor: "#1F6347" }} disabled={!!busy || !answer.trim()} onClick={async () => { const r = await run("a", { action: "support_answer", id: t.id, answer }); if (r) { setMsg("Gesendet ✓ (im Assistenten)"); reload(); } }} data-support-send>{busy === "a" ? "Sendet …" : t.status === "answered" ? "Antwort ändern und erneut senden" : "Antwort senden"}</button>
        {t.status !== "closed" ? <button type="button" style={ghost} disabled={!!busy} onClick={async () => { if (await run("x", { action: "support_status", id: t.id, status: "closed" }, "Als erledigt markiert.")) reload(); }}>Als erledigt markieren</button>
          : <button type="button" style={ghost} disabled={!!busy} onClick={async () => { if (await run("x", { action: "support_status", id: t.id, status: "open" }, "Wieder offen.")) reload(); }}>Wieder öffnen</button>}
        {msg && <span role="status" style={{ fontSize: 13, color: /Fehler|ging nicht|nicht/.test(msg) && !/✓/.test(msg) ? "#B3263E" : "#1F6347" }}>{msg}</span>}
      </div>
    </div>
  );
}
