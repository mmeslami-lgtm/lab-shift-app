"use client";

import dynamic from "next/dynamic";
import ProductGate from "../../../components/ProductGate";

// Lager scannen (Stufe 2, 28.11.2026): alle Mitglieder der Firma mit Produkt „inventory“.
// Eigene Handy-App (layout.js, manifest-scanner); Anmeldung auch mit Handynummer; Leitung wird nach dem Bereich gefragt.
const LagerScanPage = dynamic(() => import("../../../components/LagerScanPage"), { ssr: false });

export default function Page() {
  return (
    <ProductGate product="inventory" label="Lager scannen" phone askLeaders>
      <LagerScanPage />
    </ProductGate>
  );
}
