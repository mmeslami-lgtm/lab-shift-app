-- 70 – Lager: Untereinheiten der Firma (28.11.2026)
-- Wunsch: „In den Einstellungen ein Bereich für die Untereinheiten der Organisation (z. B. Biochemie, Hämatologie),
--          selbst festlegen; danach sortieren und bestellen.“ (Wort „Department“ NICHT verwenden.)
--  * inv_units: Untereinheiten je Firma (Name, Farbe, Reihenfolge, aktiv) – von Inhaber/Leitung/Büro frei anzulegen.
--  * inv_item_units: ein Artikel kann zu mehreren Untereinheiten gehören.
--  * inv_locations.unit_id: ein Ort kann (optional) zu einer Untereinheit gehören.
-- Lesen: alle Mitglieder mit Lager (alle sehen alles; Filter nur zur Übersicht). Schreiben: Inhaber, Leitung, Büro.

create table if not exists inv_units (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(id) on delete cascade,
  name text not null check (length(btrim(name)) between 1 and 60),
  color text not null default 'slate' check (color in ('slate', 'teal', 'sky', 'violet', 'rose', 'amber', 'emerald', 'orange')),
  sort int not null default 0,
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create unique index if not exists inv_units_name on inv_units(org_id, lower(btrim(name)));

create table if not exists inv_item_units (
  item_id uuid not null references inv_items(id) on delete cascade,
  unit_id uuid not null references inv_units(id) on delete cascade,
  org_id uuid not null references organizations(id) on delete cascade,
  primary key (item_id, unit_id)
);
create index if not exists inv_item_units_unit on inv_item_units(unit_id);

alter table inv_locations add column if not exists unit_id uuid references inv_units(id) on delete set null;

alter table inv_units enable row level security;
alter table inv_item_units enable row level security;
do $$
declare t text;
begin
  foreach t in array array['inv_units', 'inv_item_units'] loop
    execute format('drop policy if exists %I on %I', t || '_read', t);
    execute format('create policy %I on %I for select using (is_inv_member(org_id) or is_platform_admin())', t || '_read', t);
    execute format('drop policy if exists %I on %I', t || '_write', t);
    execute format('create policy %I on %I for all using (is_inv_manager(org_id)) with check (is_inv_manager(org_id))', t || '_write', t);
    execute format('drop trigger if exists trg_trial_guard on %I', t);
    execute format('create trigger trg_trial_guard before insert or update or delete on %I for each row execute function trial_guard()', t);
  end loop;
end $$;

create or replace function inv_units_guard() returns trigger language plpgsql security definer set search_path = public as $$
begin
  new.name := btrim(new.name);
  return new;
end $$;
drop trigger if exists trg_inv_units_guard on inv_units;
create trigger trg_inv_units_guard before insert or update on inv_units for each row execute function inv_units_guard();

create or replace function inv_item_units_guard() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from inv_items where id = new.item_id and org_id = new.org_id)
     or not exists (select 1 from inv_units where id = new.unit_id and org_id = new.org_id) then raise exception 'inv_unit_org'; end if;
  return new;
end $$;
drop trigger if exists trg_inv_item_units_guard on inv_item_units;
create trigger trg_inv_item_units_guard before insert or update on inv_item_units for each row execute function inv_item_units_guard();

-- Ort: Untereinheit muss zur selben Firma gehören (ergänzt den bestehenden Orts-Wächter)
create or replace function inv_locations_unit_guard() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.unit_id is not null and not exists (select 1 from inv_units where id = new.unit_id and org_id = new.org_id) then raise exception 'inv_unit_org'; end if;
  return new;
end $$;
drop trigger if exists trg_inv_locations_unit_guard on inv_locations;
create trigger trg_inv_locations_unit_guard before insert or update on inv_locations for each row execute function inv_locations_unit_guard();
