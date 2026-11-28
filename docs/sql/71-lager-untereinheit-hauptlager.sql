-- 71 – Lager: Hauptlager je Untereinheit (28.11.2026)
-- Wunsch: „Jede Untereinheit kann ihr eigenes Hauptlager haben“ (optional).
-- Reihenfolge beim Wareneingang (in der App): 1. Hauptlagerplatz des Artikels, 2. Hauptlager seiner (ersten) Untereinheit,
-- 3. Hauptlager der Firma. Ohne Untereinheiten ändert sich nichts.

alter table inv_units add column if not exists main_location_id uuid references inv_locations(id) on delete set null;

create or replace function inv_units_guard() returns trigger language plpgsql security definer set search_path = public as $$
begin
  new.name := btrim(new.name);
  if new.main_location_id is not null and not exists (select 1 from inv_locations where id = new.main_location_id and org_id = new.org_id) then raise exception 'inv_location_org'; end if;
  return new;
end $$;
