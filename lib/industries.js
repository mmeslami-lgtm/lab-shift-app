// Branchen für Registrierung und Demo-Anfrage (09.12.2026, Wunsch: umfassender).
// key → Beschriftung DE/EN; plannerOf: welcher Dienstplaner; tourenOf: welche Touren-Vorlage (script 48).
export const INDUSTRIES = [
  ["lab", "Labor", "Laboratory"],
  ["health", "Arztpraxis & Gesundheitswesen", "Medical practice & healthcare"],
  ["care", "Pflege & Betreuung", "Care & support"],
  ["cleaning", "Gebäudereinigung", "Building cleaning"],
  ["home", "Haushalts- & Firmenservice", "Home & business services"],
  ["facility", "Hausmeister & Technik", "Facility & technical services"],
  ["security", "Sicherheitsdienst", "Security"],
  ["hospitality", "Gastronomie & Hotel", "Hospitality & catering"],
  ["logistics", "Logistik & Transport", "Logistics & transport"],
  ["other", "Andere", "Other"],
];
// ältere Anfragen (vor dem 09.12.2026) haben noch „practice“
export const INDUSTRY_KEYS = [...INDUSTRIES.map((i) => i[0]), "practice"];
export const industryLabel = (key, lang = "de") => {
  if (key === "practice") return lang === "en" ? "Practice or laboratory" : "Praxis oder Labor";
  const i = INDUSTRIES.find((x) => x[0] === key); return i ? (lang === "en" ? i[2] : i[1]) : key || "–";
};
export const industryOptions = (lang = "de") => INDUSTRIES.map((i) => [i[0], lang === "en" ? i[2] : i[1]]);
export const plannerOf = (key) => (key === "lab" || key === "practice" ? "lab_planner" : "generic_planner");
export const tourenOf = (key) => (key === "cleaning" || key === "home" ? "cleaning" : key === "care" ? "care" : key === "facility" ? "facility" : "general");
