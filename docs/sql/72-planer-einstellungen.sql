-- 72 – Dienstplan Allgemein: Einstellungen je Firma (29.11.2026)
-- Wunsch: „In den Einstellungen des Dienstplaners: wie viele Personen je Schicht am Wochenende, Schichtwechsel wöchentlich,
--          später Bereitschaft.“ Bisher lagen diese Zahlen nur im Browser (nach dem Neuladen wieder Standard).
-- Eine Zeile je Firma mit JSON: { v, perShift: {F: 2, …}, weekend: {F: 1, …}, rotation: "mixed" | "weekly" }.
-- Lesen/Schreiben wie shift_definitions: Leitung/Planer mit Planer-Produkt.

create table if not exists planner_settings (
  org_id uuid primary key references organizations(id) on delete cascade,
  data jsonb not null default '{}'::jsonb check (jsonb_typeof(data) = 'object' and length(data::text) < 20000),
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid()
);

alter table planner_settings enable row level security;
drop policy if exists planner_settings_select on planner_settings;
create policy planner_settings_select on planner_settings for select to authenticated
  using (is_org_supervisor(org_id) or is_platform_admin());
drop policy if exists planner_settings_write on planner_settings;
create policy planner_settings_write on planner_settings for all to authenticated
  using (is_org_supervisor(org_id) and org_has_planner(org_id))
  with check (is_org_supervisor(org_id) and org_has_planner(org_id));

drop trigger if exists trg_trial_guard on planner_settings;
create trigger trg_trial_guard before insert or update or delete on planner_settings for each row execute function trial_guard();

create or replace function planner_settings_stamp() returns trigger language plpgsql as $$
begin new.updated_at := now(); new.updated_by := auth.uid(); return new; end $$;
drop trigger if exists trg_planner_settings_stamp on planner_settings;
create trigger trg_planner_settings_stamp before insert or update on planner_settings for each row execute function planner_settings_stamp();
