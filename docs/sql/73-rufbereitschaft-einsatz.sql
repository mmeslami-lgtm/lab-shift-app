-- 73 – Dienstplan Allgemein: Einsatz-Stunden während der Rufbereitschaft (29.11.2026)
-- Wunsch: „Bei Rufbereitschaft zu Hause ist der Preis eingestellt – aber wenn die Person zur Arbeit gerufen wird,
--          braucht es auch ein Feld, das berechnet werden kann.“
-- Eine Zeile je Firma, Person, Monat und Bereitschafts-Schicht: Stunden im Einsatz (von der Leitung eingetragen).
-- Lesen/Schreiben wie planner_settings: Leitung/Planer mit Planer-Produkt.

create table if not exists planner_oncall_hours (
  org_id uuid not null references organizations(id) on delete cascade,
  staff_id uuid not null references staff(id) on delete cascade,
  year int not null check (year between 2000 and 2100),
  month int not null check (month between 1 and 12),
  shift_key text not null check (length(shift_key) between 1 and 80),
  hours numeric(6,2) not null default 0 check (hours >= 0 and hours <= 400),
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid(),
  primary key (org_id, staff_id, year, month, shift_key)
);

alter table planner_oncall_hours enable row level security;
drop policy if exists planner_oncall_hours_select on planner_oncall_hours;
create policy planner_oncall_hours_select on planner_oncall_hours for select to authenticated
  using (is_org_supervisor(org_id) or is_platform_admin());
drop policy if exists planner_oncall_hours_write on planner_oncall_hours;
create policy planner_oncall_hours_write on planner_oncall_hours for all to authenticated
  using (is_org_supervisor(org_id) and org_has_planner(org_id))
  with check (is_org_supervisor(org_id) and org_has_planner(org_id)
    and exists (select 1 from staff s where s.id = staff_id and s.org_id = planner_oncall_hours.org_id));

drop trigger if exists trg_trial_guard on planner_oncall_hours;
create trigger trg_trial_guard before insert or update or delete on planner_oncall_hours for each row execute function trial_guard();
drop trigger if exists trg_planner_oncall_hours_stamp on planner_oncall_hours;
create trigger trg_planner_oncall_hours_stamp before insert or update on planner_oncall_hours for each row execute function planner_settings_stamp();
