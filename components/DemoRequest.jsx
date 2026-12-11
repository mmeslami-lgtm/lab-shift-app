"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useLang } from "../lib/useLang";
import { industryOptions } from "../lib/industries";

// Texte Deutsch / Englisch (25.11.2026, Startseite zweisprachig)
const DT = {
  de: { consentErr: "Bitte der Datenschutzerklärung zustimmen.", fail: "Das hat leider nicht geklappt. Bitte erneut versuchen oder an info@dienstigo.de schreiben.", offline: "Keine Verbindung. Bitte erneut versuchen oder an info@dienstigo.de schreiben.",
    thanks: "Vielen Dank!", thanksP: "Ihre Anfrage ist bei uns angekommen. Wir melden uns so bald wie möglich bei Ihnen.", close: "Schließen", home: "Zur Startseite",
    company: "Firmenname", email: "E-Mail", phone: "Telefon / WhatsApp", message: "Nachricht", optional: "(optional)", ph: "z. B. Wunschtermin für die Vorführung, Fragen",
    first: "Vorname", last: "Nachname", country: "Land", industry: "Branche", size: "Anzahl Mitarbeitende", needs: "Was möchten Sie sehen?", needsHint: "Mehrere möglich", choose: "– bitte wählen –",
    countries: [["DE", "Deutschland"], ["AE", "Vereinigte Arabische Emirate"], ["OTHER", "Anderes Land"]],
    sizes: [["1-10", "1–10"], ["11-30", "11–30"], ["31-100", "31–100"], ["100+", "mehr als 100"]],
    needList: [["shift", "Dienstplan"], ["time", "Zeiterfassung"], ["touren", "Touren"], ["lager", "Lagerverwaltung"], ["app", "Mitarbeiter-App"]],
    errName: "Bitte Vor- und Nachnamen angeben.", errCompany: "Bitte den Firmennamen angeben.", errEmail: "Bitte eine gültige E-Mail-Adresse angeben.", errChoose: "Bitte Land, Branche und Größe auswählen.", errNeeds: "Bitte mindestens einen Bereich auswählen.",
    consent1: "Ich bin einverstanden, dass meine Angaben zur Bearbeitung der Demo-Anfrage gespeichert werden. Details in der ", consent2: "Datenschutzerklärung", sending: "Wird gesendet …", send: "Senden",
    title: "Demo anfragen", intro: "Hinterlassen Sie Ihre Kontaktdaten. Wir melden uns und zeigen Ihnen Dienstigo." },
  en: { consentErr: "Please accept the privacy policy.", fail: "Sorry, that did not work. Please try again or write to info@dienstigo.de.", offline: "No connection. Please try again or write to info@dienstigo.de.",
    thanks: "Thank you!", thanksP: "We have received your request and will get back to you as soon as possible.", close: "Close", home: "Back to the home page",
    company: "Company name", email: "Email", phone: "Phone / WhatsApp", message: "Message", optional: "(optional)", ph: "e.g. preferred date for the demo, questions",
    first: "First name", last: "Last name", country: "Country", industry: "Industry", size: "Number of employees", needs: "What would you like to see?", needsHint: "Select all that apply", choose: "– please select –",
    countries: [["DE", "Germany"], ["AE", "United Arab Emirates"], ["OTHER", "Other country"]],
    sizes: [["1-10", "1–10"], ["11-30", "11–30"], ["31-100", "31–100"], ["100+", "more than 100"]],
    needList: [["shift", "Shift planning"], ["time", "Time tracking"], ["touren", "Dispatcher"], ["lager", "Inventory"], ["app", "Staff app"]],
    errName: "Please enter your first and last name.", errCompany: "Please enter your company name.", errEmail: "Please enter a valid email address.", errChoose: "Please select your country, industry, and company size.", errNeeds: "Please select at least one area.",
    consent1: "I agree that my details may be stored in order to process this demo request. Details can be found in the ", consent2: "privacy policy", sending: "Sending …", send: "Send",
    title: "Request a demo", intro: "Leave your contact details. We will get in touch and show you Dienstigo." },
};

// „Demo anfragen“: a window with Firmenname, E-Mail, Telefon, Nachricht and the Datenschutz tick.
// Sent to /api/demo-anfrage (the server checks, saves and e-mails info@dienstigo.de).
// Spam protection: a hidden field people never see, and the time since the window was opened (bots are instant).
// <DemoButton> is a normal link to /demo-anfrage (works without JavaScript) that opens the window instead.
// The window is placed directly in <body> (portal), so it also works inside a sentence (<p>) like on /login.

const NAVY = "#243B6B", INK = "#18233A", MUTED = "#5B6578", LINE = "#D5DBE6";
const lbl = { display: "block", fontWeight: 650, fontSize: 15, margin: "0 0 5px", color: INK };
const inp = { display: "block", width: "100%", boxSizing: "border-box", padding: "11px 13px", fontSize: 16, border: `1.5px solid ${LINE}`, borderRadius: 12, margin: "0 0 14px", fontFamily: "inherit", background: "#fff", color: INK };
const opt = { color: MUTED, fontWeight: 400 };

export function DemoForm({ onClose, intro, autoFocus = true }) {
  const lang = useLang() === "en" ? "en" : "de";
  const D = DT[lang];
  // 09.12.2026 (Wunsch): dieselben Angaben wie bei der Registrierung
  const [f, setF] = useState({ firstName: "", lastName: "", company: "", country: "", industry: "", size: "", needs: [], email: "", phone: "", message: "", consent: false, website: "" });
  const toggle = (k) => setF((p) => ({ ...p, needs: p.needs.includes(k) ? p.needs.filter((x) => x !== k) : [...p.needs, k] }));
  const select = (id, k, list) => (
    <select id={id} value={f[k]} onChange={set(k)} style={inp} required>
      <option value="">{D.choose}</option>
      {list.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
    </select>
  );
  const [state, setState] = useState("idle"); // idle | sending | done
  const [error, setError] = useState("");
  const opened = useRef(Date.now());
  const first = useRef(null);
  useEffect(() => { if (autoFocus && first.current) first.current.focus(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const set = (k) => (e) => { setF({ ...f, [k]: e.target.type === "checkbox" ? e.target.checked : e.target.value }); if (k === "consent" && e.target.checked) setError(""); };

  async function send(e) {
    e.preventDefault();
    setError("");
    if (!f.firstName.trim() || !f.lastName.trim()) { setError(D.errName); return; }
    if (f.company.trim().length < 2) { setError(D.errCompany); return; }
    if (!f.country || !f.industry || !f.size) { setError(D.errChoose); return; }
    if (!f.needs.length) { setError(D.errNeeds); return; }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(f.email.trim())) { setError(D.errEmail); return; }
    if (!f.consent) { setError(D.consentErr); return; }
    setState("sending");
    try {
      const res = await fetch("/api/demo-anfrage", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...f, lang, t: Date.now() - opened.current }) });
      let out = {}; try { out = await res.json(); } catch (x) { /* ignore */ }
      if (res.ok && out.ok) { setState("done"); return; }
      setError(out.error || D.fail);
    } catch (x) {
      setError(D.offline);
    }
    setState("idle");
  }

  if (state === "done") {
    return (
      <div data-demo="done">
        <h2 id="dr-title" style={{ fontSize: 24, margin: "0 40px 8px 0", color: NAVY }}>{D.thanks}</h2>
        <p style={{ margin: "0 0 20px", lineHeight: 1.6, color: INK }}>{D.thanksP}</p>
        {onClose
          ? <button type="button" onClick={onClose} style={{ border: 0, borderRadius: 12, background: NAVY, color: "#fff", fontWeight: 700, fontSize: 16, padding: "12px 20px", cursor: "pointer" }}>{D.close}</button>
          : <a href="/" style={{ display: "inline-block", borderRadius: 12, background: NAVY, color: "#fff", fontWeight: 700, padding: "12px 20px", textDecoration: "none" }}>{D.home}</a>}
      </div>
    );
  }

  return (
    <form onSubmit={send} noValidate>
      {intro}
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0 12px" }}>
        <div><label style={lbl} htmlFor="dr-first">{D.first} *</label><input id="dr-first" ref={first} required maxLength={80} autoComplete="given-name" value={f.firstName} onChange={set("firstName")} style={inp} /></div>
        <div><label style={lbl} htmlFor="dr-last">{D.last} *</label><input id="dr-last" required maxLength={80} autoComplete="family-name" value={f.lastName} onChange={set("lastName")} style={inp} /></div>
      </div>
      <label style={lbl} htmlFor="dr-company">{D.company} *</label>
      <input id="dr-company" required maxLength={200} autoComplete="organization" value={f.company} onChange={set("company")} style={inp} />
      <label style={lbl} htmlFor="dr-country">{D.country} *</label>
      {select("dr-country", "country", D.countries)}
      <label style={lbl} htmlFor="dr-industry">{D.industry} *</label>
      {select("dr-industry", "industry", industryOptions(lang))}
      <label style={lbl} htmlFor="dr-size">{D.size} *</label>
      {select("dr-size", "size", D.sizes)}
      <fieldset style={{ border: 0, padding: 0, margin: "0 0 14px" }}>
        <legend style={{ ...lbl, padding: 0 }}>{D.needs} * <span style={opt}>{D.needsHint}</span></legend>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
          {D.needList.map(([k, t]) => { const on = f.needs.includes(k); return (
            <label key={k} style={{ display: "flex", gap: 8, alignItems: "center", border: `1.5px solid ${on ? NAVY : LINE}`, background: on ? "#EEF2F8" : "#fff", borderRadius: 999, padding: "8px 12px", cursor: "pointer", fontSize: 15 }}>
              <input type="checkbox" checked={on} onChange={() => toggle(k)} style={{ width: 17, height: 17 }} />{t}
            </label>
          ); })}
        </div>
      </fieldset>
      <label style={lbl} htmlFor="dr-email">{D.email} *</label>
      <input id="dr-email" type="email" required maxLength={254} autoComplete="email" value={f.email} onChange={set("email")} style={inp} />
      <label style={lbl} htmlFor="dr-phone">{D.phone} <span style={opt}>{D.optional}</span></label>
      <input id="dr-phone" type="tel" maxLength={40} autoComplete="tel" value={f.phone} onChange={set("phone")} style={inp} />
      <label style={lbl} htmlFor="dr-message">{D.message} <span style={opt}>{D.optional}</span></label>
      <textarea id="dr-message" rows={4} maxLength={2000} value={f.message} onChange={set("message")} placeholder={D.ph}
        style={{ ...inp, resize: "vertical", minHeight: 96 }} />
      {/* Spam-Schutz: Menschen sehen dieses Feld nicht */}
      <div aria-hidden="true" style={{ position: "absolute", left: -9999, top: "auto", width: 1, height: 1, overflow: "hidden" }}>
        <label htmlFor="dr-website">Website</label>
        <input id="dr-website" name="website" type="text" tabIndex={-1} autoComplete="off" value={f.website} onChange={set("website")} />
      </div>
      <label style={{ display: "flex", gap: 10, alignItems: "flex-start", margin: "2px 0 16px", lineHeight: 1.5, fontSize: 14, color: INK }}>
        <input type="checkbox" checked={f.consent} onChange={set("consent")} style={{ marginTop: 3, width: 18, height: 18, flex: "0 0 auto" }} />
        <span>{D.consent1}<a href="/datenschutz" target="_blank" rel="noopener" style={{ color: NAVY, fontWeight: 650 }}>{D.consent2}</a>. *</span>
      </label>
      {error && <p role="alert" style={{ background: "#FDECEC", color: "#8A1C1C", padding: "10px 13px", borderRadius: 10, margin: "0 0 14px", fontSize: 14 }}>{error}</p>}
      <button type="submit" disabled={state === "sending"}
        style={{ width: "100%", padding: 14, fontSize: 16, fontWeight: 700, color: "#fff", background: NAVY, border: 0, borderRadius: 12, cursor: "pointer", opacity: state === "sending" ? 0.6 : 1 }}>
        {state === "sending" ? D.sending : D.send}
      </button>
    </form>
  );
}

export function DemoDialog({ onClose }) {
  const D = DT[useLang() === "en" ? "en" : "de"];
  useEffect(() => {
    const key = (e) => { if (e.key === "Escape") onClose(); };
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", key);
    return () => { window.removeEventListener("keydown", key); document.body.style.overflow = prev; };
  }, [onClose]);
  return (
    <div onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}
      style={{ position: "fixed", inset: 0, zIndex: 1000, background: "rgba(16,24,40,.55)", display: "flex", alignItems: "flex-start", justifyContent: "center", overflowY: "auto", padding: "max(16px, env(safe-area-inset-top)) 12px 24px" }}>
      <div role="dialog" aria-modal="true" aria-labelledby="dr-title"
        style={{ position: "relative", width: "100%", maxWidth: 520, margin: "4vh 0", background: "#fff", borderRadius: 20, padding: "26px 22px 22px", boxShadow: "0 24px 60px -12px rgba(16,24,40,.45)", fontFamily: "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif", textAlign: "left" }}>
        <button type="button" aria-label={D.close} onClick={onClose}
          style={{ position: "absolute", top: 10, right: 10, width: 40, height: 40, border: 0, borderRadius: 12, background: "#EEF1F6", color: INK, fontSize: 22, lineHeight: 1, cursor: "pointer" }}>×</button>
        {/* Title + intro live inside the form, so after sending only „Vielen Dank!“ is shown. */}
        <DemoForm onClose={onClose} intro={<>
          <h2 id="dr-title" style={{ fontSize: 24, margin: "0 40px 6px 0", color: NAVY }}>{D.title}</h2>
          <p style={{ margin: "0 0 18px", color: MUTED, lineHeight: 1.5, fontSize: 15 }}>{D.intro}</p>
        </>} />
      </div>
    </div>
  );
}

export default function DemoButton({ className, style, children }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <a href="/demo-anfrage" className={className} style={style} onClick={(e) => { e.preventDefault(); setOpen(true); }}>{children}</a>
      {open && createPortal(<DemoDialog onClose={() => setOpen(false)} />, document.body)}
    </>
  );
}
