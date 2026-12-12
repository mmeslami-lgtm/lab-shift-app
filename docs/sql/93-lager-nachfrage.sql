-- 93 · Lager: Nachfrage beim Lieferanten (12.12.2026)
-- Überfällige Bestellungen anhaken → je Lieferant eine E-Mail „Nachfrage zu unseren Bestellungen“.
-- Gemerkt wird, wann und wie oft nachgefragt wurde (die E-Mail geht über /api/lager/reklamation, type "followup").
alter table inv_pos add column if not exists followup_at timestamptz;
alter table inv_pos add column if not exists followup_count int not null default 0;
