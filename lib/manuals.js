// Handbücher zum Herunterladen (01.12.2026): Dateien in public/handbuch, je Sprache eine PDF.
// Website: Menü „Downloads“ (SiteChrome), Abschnitt auf der Startseite und Knopf auf der Produktseite (Products).
export const MANUALS = [
  { slug: "dienstplan", pages: 40, de: { name: "Dienstplan – Handbuch", short: "Dienstplan", file: "Dienstigo-Dienstplan-Handbuch-DE.pdf", mb: "3,4" }, en: { name: "Shift planner – User guide", short: "Shift planner", file: "Dienstigo-Shift-Planner-Guide-EN.pdf", mb: "2.9", pages: 38 } },
  { slug: "touren", pages: 45, de: { name: "Touren – Handbuch", short: "Touren", file: "Dienstigo-Touren-Handbuch-DE.pdf", mb: "2,9" }, en: { name: "Dispatcher – User guide", short: "Dispatcher", file: "Dienstigo-Dispatcher-Guide-EN.pdf", mb: "2.9" } },
  { slug: "lagerverwaltung", pages: 39, de: { name: "Lagerverwaltung – Handbuch", short: "Lagerverwaltung", file: "Dienstigo-Lagerverwaltung-Handbuch-DE.pdf", mb: "2,7" }, en: { name: "Inventory – User guide", short: "Inventory", file: "Dienstigo-Inventory-Guide-EN.pdf", mb: "2.5" } },
];
export const manualHref = (m, lang) => `/handbuch/${m[lang].file}`;
