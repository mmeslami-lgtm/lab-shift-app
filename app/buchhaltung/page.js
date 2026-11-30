"use client";

import dynamic from "next/dynamic";
import ProductGate from "../../components/ProductGate";

// Gulf Accounting (30.11.2026): Buchhaltung für Firmen in den Golfstaaten – Inhaber und Büro.
const GulfAccounting = dynamic(() => import("../../components/GulfAccounting"), { ssr: false });

export default function Page() {
  return (
    <ProductGate product="gulf_accounting" roles={["owner", "office"]} label="Gulf Accounting">
      <GulfAccounting />
    </ProductGate>
  );
}
