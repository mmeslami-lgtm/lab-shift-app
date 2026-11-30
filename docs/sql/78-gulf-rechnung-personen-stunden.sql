-- 78 – Gulf Accounting: Rechnungsposition mit Personen × Stunden (30.11.2026)
-- Wunsch: „In der Rechnung Anzahl der Arbeiter und Arbeitsstunden – Betrag = Arbeiter × Stunden × Stundenpreis; und auch ohne das (pauschal).“
-- Optional je Position: workers und hours. Sind beide gesetzt, ist qty = workers × hours (Stunden gesamt); sonst wie bisher.
alter table acc_doc_lines add column if not exists workers numeric(8,2) check (workers is null or workers > 0);
alter table acc_doc_lines add column if not exists hours numeric(10,2) check (hours is null or hours > 0);
