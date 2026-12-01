import { ProductsPage } from "../../components/Products";

// /produkte – Übersicht der sechs Produkte (Lagerverwaltung 01.12.2026) (25.11.2026), Deutsch / Englisch.
export const metadata = {
  title: "Produkte",
  description: "Dienstplan Labor, Dienstplan, Zeiterfassung, Touren, Lagerverwaltung und Mitarbeiter-App – einzeln oder zusammen, 14 Tage kostenlos testen.",
  alternates: { canonical: "/produkte" },
};

export default function Page() {
  return <ProductsPage />;
}
