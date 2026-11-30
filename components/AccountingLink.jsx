// Gulf Accounting (30.11.2026): eigener Knopf „Gulf Accounting“ in den Seitenleisten (Dienstplan, Touren, Lager) –
// nur wenn die Firma das Produkt hat und die Person Inhaber oder Büro ist.
import React from "react";
import { Receipt } from "lucide-react";
import { tx } from "../lib/i18n";

export const hasAccounting = (org) => !!org && ["owner", "office"].includes(org.role) && (org.products || []).includes("gulf_accounting");

export default function AccountingLink({ org }) {
  if (!hasAccounting(org)) return null;
  return (
    <div className="dg-group">
      <div className="dg-group-label">{tx("Buchhaltung")}</div>
      <a href="/buchhaltung" className="dg-item" data-acc-link><Receipt size={18} strokeWidth={1.9} aria-hidden="true" /><span className="dg-item-label">Gulf Accounting</span></a>
    </div>
  );
}
