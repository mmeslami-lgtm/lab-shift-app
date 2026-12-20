"use client";

import dynamic from "next/dynamic";
import ProductGate from "../../components/ProductGate";

// Spesen (20.12.2026, Skript 95): Ausgaben der Mitarbeitenden – Inhaber, Leitung und Büro erfassen.
const SpesenView = dynamic(() => import("../../components/SpesenView"), { ssr: false });

export default function Page() {
  return (
    <ProductGate product="spesen" roles={["owner", "supervisor", "office"]} label="Spesen">
      <SpesenView />
    </ProductGate>
  );
}
