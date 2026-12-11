"use client";

// Dienstigo-Assistent (11.12.2026): runder Knopf mit dem Roboter unten rechts – nur für Inhaber, Leitung, Planer und Büro.
// Fragen zur Bedienung und zu den eigenen Daten (nur lesen). Weiß er etwas nicht → „An den Support senden“.
// Antworten des Supports erscheinen hier im Chat (Roboter + „Antwort vom Support“) und per E-Mail; roter Punkt = neu.
import React, { useCallback, useEffect, useRef, useState } from "react";
import { tx, getLang } from "../lib/i18n";
import { useLang } from "../lib/useLang";

const NAVY = "#243B6B";
const KEY = (orgId) => `dg-assist-${orgId}`;
const hm = (iso) => { try { const d = new Date(iso); return `${String(d.getDate()).padStart(2, "0")}.${String(d.getMonth() + 1).padStart(2, "0")}. ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`; } catch (e) { return ""; } };

function Bot({ size = 44, still }) {
  const [reduce, setReduce] = useState(false);
  useEffect(() => { try { setReduce(window.matchMedia("(prefers-reduced-motion: reduce)").matches); } catch (e) { /* ignore */ } }, []);
  return <img src={still || reduce ? "/icons/dienstigo-bot-static.svg" : "/icons/dienstigo-bot.svg"} alt="" width={size} height={size} style={{ display: "block", flex: "0 0 auto" }} />;
}

export default function AssistantWidget({ org }) {
  useLang();
  const [open, setOpen] = useState(false);
  const [hint, setHint] = useState(true); // Hilfe-Blase nur ein paar Sekunden
  useEffect(() => { const t = setTimeout(() => setHint(false), 6000); return () => clearTimeout(t); }, []);
  const [msgs, setMsgs] = useState([]); // { role: "user"|"assistant"|"note", content, support?, at }
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [tickets, setTickets] = useState([]);
  const [sent, setSent] = useState({}); // Index der Nachricht → an Support gesendet
  const listRef = useRef(null);

  useEffect(() => { try { const s = sessionStorage.getItem(KEY(org.orgId)); if (s) setMsgs(JSON.parse(s)); } catch (e) { /* ignore */ } }, [org.orgId]);
  useEffect(() => { try { sessionStorage.setItem(KEY(org.orgId), JSON.stringify(msgs.slice(-30))); } catch (e) { /* ignore */ } }, [msgs, org.orgId]);

  const call = useCallback(async (method, body) => {
    const { data } = await org.supabase.auth.getSession();
    const token = data.session ? data.session.access_token : "";
    const res = await fetch(method === "GET" ? `/api/assistant?orgId=${org.orgId}` : "/api/assistant", {
      method, headers: { Authorization: `Bearer ${token}`, ...(body ? { "content-type": "application/json" } : {}) },
      body: body ? JSON.stringify({ orgId: org.orgId, lang: getLang(), area: typeof window !== "undefined" ? window.location.pathname : "", ...body }) : undefined,
    });
    let out = {}; try { out = await res.json(); } catch (e) { /* ignore */ }
    if (!res.ok) throw new Error(out.error || tx("Etwas ist schiefgelaufen."));
    return out;
  }, [org]);

  const loadTickets = useCallback(async () => { try { const r = await call("GET"); setTickets(r.tickets || []); } catch (e) { /* still */ } }, [call]);
  useEffect(() => { loadTickets(); const t = setInterval(loadTickets, 120000); return () => clearInterval(t); }, [loadTickets]);
  const unread = tickets.filter((t) => t.status === "answered" && !t.seen_at).length;
  useEffect(() => { if (open && unread) call("POST", { action: "seen" }).then(loadTickets).catch(() => {}); }, [open, unread, call, loadTickets]);
  useEffect(() => { if (open && listRef.current) listRef.current.scrollTop = listRef.current.scrollHeight; }, [open, msgs, tickets, busy]);

  async function ask(e) {
    if (e) e.preventDefault();
    const q = input.trim(); if (!q || busy) return;
    const next = [...msgs, { role: "user", content: q, at: new Date().toISOString() }];
    setMsgs(next); setInput(""); setBusy(true);
    try {
      const r = await call("POST", { action: "ask", messages: next.filter((m) => m.role !== "note").map((m) => ({ role: m.role, content: m.content })) });
      setMsgs((p) => [...p, { role: "assistant", content: r.text, support: !!r.support, at: new Date().toISOString() }]);
    } catch (err) {
      setMsgs((p) => [...p, { role: "assistant", content: err.message, support: true, at: new Date().toISOString() }]);
    }
    setBusy(false);
  }
  async function toSupport(i) {
    const q = [...msgs.slice(0, i)].reverse().find((m) => m.role === "user");
    if (!q) return;
    setSent((s) => ({ ...s, [i]: "busy" }));
    try {
      await call("POST", { action: "support", question: q.content, transcript: msgs.slice(0, i + 1).filter((m) => m.role !== "note").map((m) => ({ role: m.role, content: m.content })) });
      setSent((s) => ({ ...s, [i]: "ok" }));
      setMsgs((p) => [...p, { role: "note", content: tx("An den Support gesendet ✓ – die Antwort erscheint hier im Chat und kommt per E-Mail."), at: new Date().toISOString() }]);
      loadTickets();
    } catch (err) { setSent((s) => ({ ...s, [i]: err.message })); }
  }

  // Antworten des Supports zeitlich in den Verlauf einsortieren
  const answers = tickets.filter((t) => t.status !== "open" && t.answer).map((t) => ({ role: "support", content: t.answer, question: t.question, at: t.answered_at, id: t.id }));
  const all = [...msgs.map((m, i) => ({ ...m, i })), ...answers].sort((a, b) => String(a.at || "").localeCompare(String(b.at || "")));

  return (
    <>
      {!open && (unread > 0 || hint) && (
        <button type="button" onClick={() => { setHint(false); setOpen(true); }} data-assistant-bubble className="dg-noprint dgp-noprint" tabIndex={-1} aria-hidden="true"
          style={{ position: "fixed", right: 14, bottom: "calc(env(safe-area-inset-bottom, 0px) + 158px)", zIndex: 70, background: "#1B2433", color: "#fff", border: "2px solid #F5C518", borderRadius: 16, padding: "7px 13px", fontSize: 14, fontWeight: 600, boxShadow: "0 6px 18px rgba(15,23,42,.25)", cursor: "pointer", whiteSpace: "nowrap" }}>
          {unread ? tx("Neue Antwort vom Support!") : tx("Hilfe? Fragen Sie mich!")}
          <span aria-hidden="true" style={{ position: "absolute", right: 26, bottom: -8, width: 12, height: 12, background: "#1B2433", borderRight: "2px solid #F5C518", borderBottom: "2px solid #F5C518", transform: "rotate(45deg)" }} />
        </button>
      )}
      {!open && (
        <button type="button" onClick={() => setOpen(true)} aria-label={unread ? tx("Assistent – neue Antwort vom Support") : tx("Dienstigo-Assistent öffnen")} data-assistant-open className="dg-noprint dgp-noprint"
          style={{ position: "fixed", right: 14, bottom: "calc(env(safe-area-inset-bottom, 0px) + 84px)", zIndex: 70, width: 64, height: 64, borderRadius: 999, border: "2px solid #C9D2E3", background: "#fff", boxShadow: "0 8px 24px rgba(15,23,42,.22)", display: "grid", placeItems: "center", cursor: "pointer", padding: 0 }}>
          <Bot size={52} />
          {unread > 0 && <span data-assistant-unread style={{ position: "absolute", top: 2, right: 2, minWidth: 20, height: 20, borderRadius: 999, background: "#E11D48", color: "#fff", fontSize: 12, fontWeight: 800, display: "grid", placeItems: "center", border: "2px solid #fff" }}>{unread}</span>}
        </button>
      )}
      {open && (
        <div role="dialog" aria-label={tx("Dienstigo-Assistent")} data-assistant className="dg-noprint dgp-noprint"
          style={{ position: "fixed", right: 12, bottom: 12, zIndex: 90, width: "min(420px, calc(100vw - 24px))", height: "min(640px, calc(100vh - 24px))", background: "#fff", borderRadius: 20, boxShadow: "0 16px 48px rgba(15,23,42,.3)", display: "flex", flexDirection: "column", overflow: "hidden", color: "#1B2433", fontFamily: "system-ui, -apple-system, 'Segoe UI', sans-serif" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "10px 12px", borderBottom: "1px solid #E6EAF1", background: "#F5F7FC" }}>
            <Bot size={38} />
            <div style={{ flex: 1 }}><div style={{ fontWeight: 750, fontSize: 15 }}>{tx("Dienstigo-Assistent")}</div><div style={{ fontSize: 11.5, color: "#6B7588" }}>{tx("Liest nur – ändert nichts.")}</div></div>
            {msgs.length > 0 && <button type="button" onClick={() => { setMsgs([]); setSent({}); }} style={{ border: 0, background: "none", color: "#6B7588", fontSize: 12, cursor: "pointer", textDecoration: "underline" }}>{tx("Neu beginnen")}</button>}
            <button type="button" onClick={() => setOpen(false)} aria-label={tx("Schließen")} style={{ border: "1.5px solid #C9D2E3", background: "#fff", borderRadius: 10, width: 34, height: 34, cursor: "pointer", fontSize: 16 }}>✕</button>
          </div>
          <div ref={listRef} style={{ flex: 1, overflowY: "auto", padding: "10px 12px" }} aria-live="polite">
            {all.length === 0 && (
              <div style={{ fontSize: 14, color: "#46516A", background: "#F1F4F9", borderRadius: 14, padding: "10px 12px" }}>
                {tx("Hallo! Fragen Sie mich zur Bedienung von Dienstigo oder zu Ihren eigenen Daten – z. B.:")}
                <ul style={{ margin: "6px 0 0", paddingLeft: 18 }}>
                  {[tx("Wie lege ich einen Kunden an?"), tx("Welche Aufträge hat diese Woche niemand?"), tx("Welche Rechnungen sind überfällig?")].map((s) => (
                    <li key={s}><button type="button" onClick={() => setInput(s)} style={{ border: 0, background: "none", color: NAVY, padding: 0, cursor: "pointer", textAlign: "left", textDecoration: "underline", fontSize: 14 }}>{s}</button></li>))}
                </ul>
              </div>
            )}
            {all.map((m, k) => m.role === "support" ? (
              <div key={"s" + m.id} data-support-answer style={{ display: "flex", gap: 8, alignItems: "flex-end", margin: "10px 0" }}>
                <Bot size={58} />
                <div style={{ background: "#E8F6F1", border: "1.5px solid #9ED9C6", borderRadius: "16px 16px 16px 4px", padding: "8px 11px", fontSize: 14, whiteSpace: "pre-wrap", maxWidth: "80%" }}>
                  <div style={{ fontSize: 11.5, fontWeight: 750, color: "#1E8A73", marginBottom: 3 }}>💬 {tx("Antwort vom Support")} · {hm(m.at)}</div>
                  <div style={{ fontSize: 12, color: "#46516A", fontStyle: "italic", marginBottom: 4 }}>„{m.question.length > 120 ? m.question.slice(0, 120) + " …" : m.question}“</div>
                  {m.content}
                </div>
              </div>
            ) : m.role === "note" ? (
              <div key={k} style={{ fontSize: 12.5, color: "#1F6347", background: "#E7F6EE", borderRadius: 10, padding: "6px 10px", margin: "8px 0" }}>{m.content}</div>
            ) : (
              <div key={k} style={{ display: "flex", justifyContent: m.role === "user" ? "flex-end" : "flex-start", margin: "6px 0" }}>
                <div style={{ maxWidth: "86%", borderRadius: m.role === "user" ? "14px 14px 4px 14px" : "14px 14px 14px 4px", padding: "8px 11px", fontSize: 14, whiteSpace: "pre-wrap", lineHeight: 1.45, background: m.role === "user" ? NAVY : "#F1F4F9", color: m.role === "user" ? "#fff" : "#1B2433" }}>
                  {m.content}
                  {m.role === "assistant" && m.support && (
                    <div style={{ marginTop: 8 }}>
                      {sent[m.i] === "ok" ? <span style={{ fontSize: 12.5, color: "#1F6347", fontWeight: 650 }}>✓ {tx("Gesendet")}</span>
                        : <button type="button" disabled={sent[m.i] === "busy"} onClick={() => toSupport(m.i)} data-to-support style={{ border: 0, borderRadius: 10, background: "#1E8A73", color: "#fff", fontWeight: 700, fontSize: 13, padding: "6px 11px", cursor: "pointer" }}>{sent[m.i] === "busy" ? tx("Wird gesendet …") : `✉ ${tx("An den Support senden")}`}</button>}
                      {sent[m.i] && sent[m.i] !== "ok" && sent[m.i] !== "busy" && <div role="alert" style={{ fontSize: 12, color: "#B3263E", marginTop: 4 }}>{sent[m.i]}</div>}
                    </div>
                  )}
                </div>
              </div>
            ))}
            {busy && <div style={{ display: "flex", gap: 6, alignItems: "center", color: "#6B7588", fontSize: 13, margin: "6px 0" }}><Bot size={28} /> {tx("Denkt nach …")}</div>}
          </div>
          <form onSubmit={ask} style={{ display: "flex", gap: 8, padding: 10, borderTop: "1px solid #E6EAF1" }}>
            <textarea value={input} onChange={(e) => setInput(e.target.value)} rows={2} maxLength={2000} placeholder={tx("Frage eingeben …")} aria-label={tx("Frage eingeben …")}
              onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); ask(); } }}
              style={{ flex: 1, resize: "none", border: "1.5px solid #C9D2E3", borderRadius: 12, padding: "8px 10px", fontSize: 14, fontFamily: "inherit" }} />
            <button type="submit" disabled={busy || !input.trim()} style={{ border: 0, borderRadius: 12, background: NAVY, color: "#fff", fontWeight: 750, padding: "0 14px", cursor: "pointer", opacity: busy || !input.trim() ? 0.5 : 1 }}>{tx("Senden")}</button>
          </form>
        </div>
      )}
    </>
  );
}
