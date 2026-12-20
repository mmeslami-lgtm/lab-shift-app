-- 97 – Arbeitstage pro Person (20.12.2026)
-- staff.work_days = JS-Wochentage (0 = So, 1 = Mo … 6 = Sa). NULL = Mo–Fr (wie bisher).
-- Soll im Modus „Vertrag“ = Wochenstunden ÷ Zahl der Arbeitstage, nur an diesen Tagen.
-- Muss VOR dem Code-Paket laufen (die Seiten lesen die Spalte).
alter table public.staff add column if not exists work_days smallint[];
alter table public.staff drop constraint if exists staff_work_days_ok;
alter table public.staff add constraint staff_work_days_ok check (
  work_days is null
  or (cardinality(work_days) between 1 and 7 and work_days <@ array[0,1,2,3,4,5,6]::smallint[])
);
comment on column public.staff.work_days is 'Arbeitstage (0=So..6=Sa) für das Soll im Modus Vertrag; NULL = Mo–Fr';
