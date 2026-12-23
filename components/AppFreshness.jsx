"use client";

import { useEffect, useRef, useState } from "react";
import { tx } from "../lib/i18n";

// 21.12.2026 (Wunsch Inhaber): Seiten bleiben in der installierten App oft tagelang offen.
// 1. Neue Version hochgeladen → oben ein Band „Neue Version – Aktualisieren“ (auf allen Seiten).
// 2. Mitarbeiter-App (/mitarbeiter): kommt sie nach mind. 1 Minute im Hintergrund wieder nach vorn, lädt sie
//    sich selbst neu (neue Schichten, Freigaben, Einstellungen der Leitung) – aber nie mitten in einer Eingabe
//    oder bei offenem Fenster/Dialog.
const BUILD = process.env.NEXT_PUBLIC_BUILD_ID || "";
const AWAY_MS = 60 * 1000;
const CHECK_MS = 5 * 60 * 1000;

// Tippt die Person gerade etwas oder ist ein Fenster (Dialog, Kamera …) offen? Dann nicht neu laden.
function busy() {
  try {
    const a = document.activeElement;
    if (a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) return true;
    if (document.querySelector('[role="dialog"],[aria-modal="true"],video')) return true;
    const vw = window.innerWidth, vh = window.innerHeight;
    for (const el of document.querySelectorAll('[class*="fixed"],[style*="fixed"]')) {
      if (el.id === "dg-fresh") continue;
      const r = el.getBoundingClientRect();
      if (r.width * r.height > vw * vh * 0.5 && getComputedStyle(el).position === "fixed") return true;
    }
  } catch (e) { /* im Zweifel nicht neu laden */ return true; }
  return false;
}

export default function AppFreshness() {
  const [stale, setStale] = useState(false);
  const hiddenAt = useRef(0);
  const bar = useRef(null);
  // Band schiebt die Seite nach unten (verdeckt keine Knöpfe oben)
  useEffect(() => {
    if (!stale || !bar.current) return undefined;
    const set = () => { document.body.style.paddingTop = `${bar.current ? bar.current.offsetHeight : 0}px`; };
    set(); window.addEventListener("resize", set);
    return () => { window.removeEventListener("resize", set); document.body.style.paddingTop = ""; };
  }, [stale]);

  useEffect(() => {
    let alive = true;
    const check = async () => {
      if (!BUILD) return false;
      try {
        const r = await fetch("/api/version", { cache: "no-store" });
        const j = await r.json();
        const s = !!(j && j.v && j.v !== BUILD);
        if (alive && s) setStale(true);
        return s;
      } catch (e) { return false; }
    };
    const emp = () => (window.location.pathname || "").startsWith("/mitarbeiter");
    const onVis = async () => {
      if (document.visibilityState === "hidden") { hiddenAt.current = Date.now(); return; }
      const away = hiddenAt.current && Date.now() - hiddenAt.current >= AWAY_MS;
      hiddenAt.current = 0;
      const newer = await check();
      if (emp() && (away || newer) && !busy()) window.location.reload();
    };
    check();
    const t = setInterval(check, CHECK_MS);
    document.addEventListener("visibilitychange", onVis);
    return () => { alive = false; clearInterval(t); document.removeEventListener("visibilitychange", onVis); };
  }, []);

  if (!stale) return null;
  // 21.12.2026 (Wunsch Inhaber): nur das Zeichen ↻ oben rechts in der Ecke, ohne Band und ohne Rahmen; Tippen = neue Version laden
  return (
    <div id="dg-fresh" ref={bar} data-new-version
      style={{ position: "fixed", top: 0, left: 0, right: 0, zIndex: 2147483000, display: "flex", justifyContent: "flex-end", paddingTop: "env(safe-area-inset-top)", paddingRight: "max(8px, env(safe-area-inset-right))", pointerEvents: "none" }}>
      <button type="button" onClick={() => window.location.reload()} data-new-version-reload aria-label={tx("Neue Version – jetzt aktualisieren")} title={tx("Neue Version – jetzt aktualisieren")}
        style={{ pointerEvents: "auto", border: 0, background: "transparent", color: "#243B6B", font: "700 22px system-ui, Arial, sans-serif", lineHeight: 1, padding: "4px 10px", cursor: "pointer" }}>
        ↻
      </button>
    </div>
  );
}
