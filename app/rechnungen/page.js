"use client";

import dynamic from "next/dynamic";
import ProductGate from "../../components/ProductGate";

// Rechnungen mit E-Rechnung (21.12.2026, Skript 100) – eigene Seite für Firmen ohne Touren; mit Touren auch im Touren-Menü.
const RechnungenView = dynamic(() => import("../../components/RechnungenView"), { ssr: false });

export default function Page() {
  return (
    <ProductGate product="rechnungen" roles={["owner", "supervisor", "office"]} label="Rechnungen">
      <RechnungenView />
    </ProductGate>
  );
}
