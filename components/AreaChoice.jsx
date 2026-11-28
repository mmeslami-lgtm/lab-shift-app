"use client";
// „Wohin möchten Sie?“ – Auswahl der Bereiche eines Kontos. Benutzt auf /login und (28.11.2026) in den
// Handy-Apps (Mitarbeiter-App, Scanner-App) für Leitung, Inhaber, Büro und Planer mit mehreren Bereichen.
import React from "react";
import { AREAS } from "../lib/homeRoute";
import { tx } from "../lib/i18n";

export default function AreaChoice({ areas, onPick, note, current }) {
  return (
    <div data-area-choice>
      <h1 style={{ fontSize: 22, fontWeight: 750, margin: "0 0 6px", color: "#18233A" }}>{tx("Wohin möchten Sie?")}</h1>
      <p style={{ margin: "0 0 16px", fontSize: 14, color: "#56617A" }}>{tx("Ihr Konto hat mehrere Bereiche.")}</p>
      <div style={{ display: "grid", gap: 10 }}>
        {AREAS.filter((a) => areas.includes(a.href)).map((a) => (
          <button key={a.href} type="button" onClick={() => onPick(a.href)}
            style={{ display: "flex", alignItems: "center", gap: 14, width: "100%", textAlign: "left", border: a.href === current ? "2px solid #243B6B" : "1px solid #D5DCE8", borderRadius: 16, background: "#fff", padding: "16px 18px", cursor: "pointer", boxShadow: "0 2px 10px -6px rgba(24,35,58,.35)" }}>
            <span aria-hidden="true" style={{ fontSize: 28, width: 46, height: 46, display: "flex", alignItems: "center", justifyContent: "center", background: "#EEF2F8", borderRadius: 12 }}>{a.icon}</span>
            <span style={{ flex: 1 }}>
              <span style={{ display: "block", fontSize: 17, fontWeight: 750, color: "#18233A" }}>{tx(a.label)}</span>
              <span style={{ display: "block", fontSize: 13, color: "#56617A" }}>{tx(a.sub)}</span>
            </span>
            <span aria-hidden="true" style={{ fontSize: 20, color: "#243B6B" }}>›</span>
          </button>
        ))}
      </div>
      <p style={{ margin: "14px 0 0", fontSize: 13, color: "#56617A" }}>{note || tx("Wechseln können Sie jederzeit über das Menü.")}</p>
    </div>
  );
}
