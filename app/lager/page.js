"use client";

import dynamic from "next/dynamic";
import ProductGate from "../../components/ProductGate";

// Lager / Inventory (Stufe 1, 28.11.2026): Orte, Artikel, Bestand, Buchen – Inhaber, Leitung und Büro.
// Scannen für alle Mitarbeitenden folgt in Stufe 2 (eigene Seite).
const LagerView = dynamic(() => import("../../components/LagerView"), { ssr: false });

export default function Page() {
  return (
    <ProductGate product="inventory" roles={["owner", "supervisor", "office"]} label="Lagerverwaltung">
      <LagerView />
    </ProductGate>
  );
}
