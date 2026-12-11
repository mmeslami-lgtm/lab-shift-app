"use client";

import React, { useEffect, useState } from "react";
import { supabase, supabaseConfigured } from "../../lib/supabaseClient";
import { myAreas, rememberArea } from "../../lib/homeRoute";
import AreaChoice from "../../components/AreaChoice";
import LoginForm from "../../components/LoginForm";
import DemoButton from "../../components/DemoRequest";
import { tx, setLang } from "../../lib/i18n";
import { useLang } from "../../lib/useLang";

// /login – eine Anmeldung für alle (25.11.2026): E-Mail bzw. Handynummer + Passwort, danach geht es automatisch
// in den richtigen Bereich (lib/homeRoute). Hat ein Konto mehrere Bereiche (z. B. Dienstplan, Touren, Mitarbeiter-App)
// und wurde auf diesem Gerät noch keiner benutzt, erscheint einmal eine Auswahl; danach gilt der zuletzt benutzte Bereich.
// Alte Links mit ?als=mitarbeiter führen weiterhin in die Mitarbeiter-App.

export default function LoginPage() {
  const [state, setState] = useState("checking"); // checking | form | choose | forwarding
  const [areas, setAreas] = useState([]);
  const lang = useLang(); // neu zeichnen, wenn DE/EN gewechselt wird

  useEffect(() => {
    if (!supabaseConfigured) { setState("form"); return; }
    let done = false;
    const go = async (session) => {
      if (!session || done) return;
      done = true; setState("forwarding");
      let prefer = null;
      try { prefer = new URLSearchParams(window.location.search).get("als"); } catch (e) { /* ignore */ }
      const list = await myAreas(supabase, session.user.id);
      // 25.11.2026 (Wunsch): wer mehrere Bereiche hat, wird JEDES Mal gefragt; wer nur einen hat
      // (z. B. Mitarbeitende → Mitarbeiter-App), kommt immer direkt hinein.
      let to = null;
      if (prefer === "mitarbeiter" && list.includes("/mitarbeiter")) to = "/mitarbeiter";
      else if (list.length <= 1) to = list[0] || "/profil";
      if (to) { window.location.replace(to); return; }
      setAreas(list); setState("choose");
    };
    supabase.auth.getSession().then(({ data }) => { if (data.session) go(data.session); else setState("form"); });
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => go(s));
    return () => sub.subscription.unsubscribe();
  }, []);

  const open = (href) => { rememberArea(href); setState("forwarding"); window.location.replace(href); };

  return (
    <div style={{ background: "#F3F5F9", color: "#18233A", minHeight: "100vh", fontFamily: "system-ui, -apple-system, 'Segoe UI', sans-serif", padding: "28px 16px 40px" }}>
      <div style={{ maxWidth: 440, margin: "0 auto" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 20 }}>
          <a href="/?web=1" style={{ display: "inline-block", fontSize: 14, fontWeight: 600, color: "#56617A", textDecoration: "none", paddingTop: 6 }}>← www.dienstigo.de</a>
          <div role="group" aria-label="Sprache / Language" data-lang-switch style={{ display: "flex", background: "#E3E8F1", borderRadius: 10, padding: 3, gap: 2 }}>
            {[["de", "DE"], ["en", "EN"]].map(([k, l]) => (
              <button key={k} type="button" aria-pressed={lang === k} onClick={() => setLang(k, true)}
                style={{ border: 0, borderRadius: 8, padding: "5px 10px", fontSize: 13, fontWeight: 700, cursor: "pointer", background: lang === k ? "#fff" : "transparent", color: lang === k ? "#243B6B" : "#56617A" }}>{l}</button>
            ))}
          </div>
        </div>
        {state === "form" ? (
          <LoginForm title={tx("Anmelden")} phone />
        ) : state === "choose" ? (
          <AreaChoice areas={areas} onPick={open} />
        ) : (
          <div style={{ color: "#56617A", fontSize: 15 }}>{state === "forwarding" ? tx("Angemeldet, einen Moment …") : tx("Lädt …")}</div>
        )}
        <p style={{ marginTop: 22, fontSize: 14, color: "#5B6578" }}>
          {tx("Noch kein Zugang? Die Leitung Ihrer Firma richtet ihn ein. Neu bei Dienstigo?")} <DemoButton style={{ color: "#243B6B", fontWeight: 600 }}>{tx("Demo anfragen")}</DemoButton>
        </p>
      </div>
    </div>
  );
}
