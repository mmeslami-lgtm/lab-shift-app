-- 67 – Lager / Inventory, Stufe 1 (28.11.2026)
-- Für alle Branchen (Krankenhaus, Praxis, Labor, Reinigung …). Orte als Baum (Gebäude › Raum › Schrank/Kühlschrank),
-- jeder Ort mit eigenem Code (QR-Etikett). Artikel: Verbrauch oder Gerät; Zählweise pro Artikel
-- (nur Packung / nur Inhalt / beides, Packungsgröße), Lot und Verfall, FEFO, 2–8 °C, Hauptlagerplatz mit Mindest-/Zielmenge.
-- Bestand je Artikel × Ort × Lot × Verfall (in der kleinsten Einheit). Jede Buchung über inv_book (Ein/Aus/Umlagern/Korrektur),
-- mit Lieferant und Lieferschein bei Eingang. Lesen: alle Mitglieder der Firma mit Produkt „inventory“.
-- Stammdaten ändern: Inhaber, Leitung, Büro. Buchen: alle Mitglieder (Scannen dürfen alle).

alter table org_products drop constraint if exists org_products_product_check;
alter table org_products add constraint org_products_product_check
  check (product = any (array['lab_planner', 'generic_planner', 'employee_app', 'time_tracking', 'touren', 'inventory']));

create or replace function is_inv_member(o uuid) returns boolean language sql stable security definer set search_path = public as $$
  select is_org_member(o) and org_has_product(o, 'inventory')
$$;
create or replace function is_inv_manager(o uuid) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from memberships m join organizations g on g.id = m.org_id and g.active
                 where m.user_id = auth.uid() and m.org_id = o and m.role in ('owner', 'supervisor', 'office'))
     and org_has_product(o, 'inventory')
$$;

-- ---------- Orte ----------
create table if not exists inv_locations (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(id) on delete cascade,
  parent_id uuid references inv_locations(id) on delete restrict,
  name text not null check (length(btrim(name)) between 1 and 80),
  kind text not null default 'other' check (kind in ('site', 'building', 'floor', 'room', 'cabinet', 'shelf', 'fridge', 'freezer', 'other')),
  code text not null check (length(code) between 1 and 40),
  sort int not null default 0,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (org_id, code)
);
create index if not exists inv_locations_org on inv_locations(org_id, parent_id);

-- ---------- Einstellungen ----------
create table if not exists inv_settings (
  org_id uuid primary key references organizations(id) on delete cascade,
  main_location_id uuid references inv_locations(id) on delete set null,
  expiry_warn_days int not null default 30 check (expiry_warn_days between 1 and 365),
  updated_at timestamptz not null default now()
);

-- ---------- Artikel ----------
create table if not exists inv_items (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(id) on delete cascade,
  name text not null check (length(btrim(name)) between 1 and 120),
  kind text not null default 'consumable' check (kind in ('consumable', 'device')),
  code text not null check (length(code) between 1 and 40),          -- eigener Code (QR-Etikett)
  unit_mode text not null default 'content' check (unit_mode in ('package', 'content', 'both')),
  pack_name text not null default 'Packung' check (length(pack_name) between 1 and 30),
  content_name text not null default 'Stück' check (length(content_name) between 1 and 30),
  pack_size int not null default 1 check (pack_size between 1 and 100000),
  track_lot boolean not null default false,
  track_expiry boolean not null default false,
  fefo boolean not null default true,
  cold boolean not null default false,                                -- 2–8 °C
  main_location_id uuid references inv_locations(id) on delete set null, -- leer = Hauptlager der Firma
  min_qty numeric not null default 0 check (min_qty >= 0),           -- kleinste Einheit, am Hauptlagerplatz
  target_qty numeric not null default 0 check (target_qty >= 0),
  multi_place boolean not null default false,
  notes text check (notes is null or length(notes) <= 1000),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (org_id, code)
);
create index if not exists inv_items_org on inv_items(org_id, name);

-- weitere Barcodes (EAN/GTIN verschiedener Lieferanten)
create table if not exists inv_codes (
  org_id uuid not null references organizations(id) on delete cascade,
  code text not null check (length(code) between 3 and 80),
  item_id uuid not null references inv_items(id) on delete cascade,
  primary key (org_id, code)
);
create index if not exists inv_codes_item on inv_codes(item_id);

-- weitere Plätze (bei „mehrere Orte“)
create table if not exists inv_item_places (
  item_id uuid not null references inv_items(id) on delete cascade,
  location_id uuid not null references inv_locations(id) on delete cascade,
  org_id uuid not null references organizations(id) on delete cascade,
  min_qty numeric not null default 0 check (min_qty >= 0),
  target_qty numeric not null default 0 check (target_qty >= 0),
  primary key (item_id, location_id)
);

-- ---------- Bestand ----------
create table if not exists inv_stock (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(id) on delete cascade,
  item_id uuid not null references inv_items(id) on delete cascade,
  location_id uuid not null references inv_locations(id) on delete restrict,
  lot text not null default '',
  expiry date,
  qty numeric not null check (qty >= 0),
  updated_at timestamptz not null default now()
);
create unique index if not exists inv_stock_key on inv_stock(org_id, item_id, location_id, lot, coalesce(expiry, date '1900-01-01'));
create index if not exists inv_stock_loc on inv_stock(location_id);

-- ---------- Buchungen ----------
create table if not exists inv_moves (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(id) on delete cascade,
  at timestamptz not null default now(),
  by_user uuid,
  kind text not null check (kind in ('in', 'out', 'move', 'adjust')),
  item_id uuid not null references inv_items(id) on delete cascade,
  lot text not null default '',
  expiry date,
  qty numeric not null check (qty > 0),
  delta numeric,                                   -- nur bei Korrektur: +/−
  from_location_id uuid references inv_locations(id) on delete set null,
  to_location_id uuid references inv_locations(id) on delete set null,
  supplier text check (supplier is null or length(supplier) <= 120),
  delivery_note text check (delivery_note is null or length(delivery_note) <= 80),
  note text check (note is null or length(note) <= 500)
);
create index if not exists inv_moves_org on inv_moves(org_id, at desc);
create index if not exists inv_moves_item on inv_moves(item_id, at desc);

-- ---------- Rechte ----------
alter table inv_locations enable row level security;
alter table inv_settings enable row level security;
alter table inv_items enable row level security;
alter table inv_codes enable row level security;
alter table inv_item_places enable row level security;
alter table inv_stock enable row level security;
alter table inv_moves enable row level security;

do $$ declare t text; begin
  foreach t in array array['inv_locations', 'inv_settings', 'inv_items', 'inv_codes', 'inv_item_places'] loop
    execute format('drop policy if exists %I on %I', t || '_read', t);
    execute format('create policy %I on %I for select using (is_inv_member(org_id) or is_platform_admin())', t || '_read', t);
    execute format('drop policy if exists %I on %I', t || '_write', t);
    execute format('create policy %I on %I for all using (is_inv_manager(org_id)) with check (is_inv_manager(org_id))', t || '_write', t);
  end loop;
  foreach t in array array['inv_stock', 'inv_moves'] loop
    execute format('drop policy if exists %I on %I', t || '_read', t);
    execute format('create policy %I on %I for select using (is_inv_member(org_id) or is_platform_admin())', t || '_read', t);
  end loop;
  foreach t in array array['inv_locations', 'inv_settings', 'inv_items', 'inv_codes', 'inv_item_places', 'inv_stock', 'inv_moves'] loop
    execute format('drop trigger if exists trg_trial_guard on %I', t);
    execute format('create trigger trg_trial_guard before insert or update or delete on %I for each row execute function trial_guard()', t);
  end loop;
end $$;

-- Ort und Elternort müssen zur selben Firma gehören; kein Kreis
create or replace function inv_locations_guard() returns trigger language plpgsql security definer set search_path = public as $$
declare p uuid; n int := 0;
begin
  new.name := btrim(new.name); new.code := upper(btrim(new.code));
  if new.parent_id is not null then
    if not exists (select 1 from inv_locations where id = new.parent_id and org_id = new.org_id) then raise exception 'inv_parent_org'; end if;
    p := new.parent_id;
    while p is not null loop
      if p = new.id then raise exception 'inv_parent_loop'; end if;
      n := n + 1; if n > 20 then raise exception 'inv_too_deep'; end if;
      select parent_id into p from inv_locations where id = p;
    end loop;
  end if;
  return new;
end $$;
drop trigger if exists trg_inv_locations_guard on inv_locations;
create trigger trg_inv_locations_guard before insert or update on inv_locations for each row execute function inv_locations_guard();

create or replace function inv_items_guard() returns trigger language plpgsql security definer set search_path = public as $$
begin
  new.name := btrim(new.name); new.code := upper(btrim(new.code));
  if new.unit_mode = 'package' then new.content_name := new.pack_name; new.pack_size := 1; end if;
  if new.unit_mode = 'content' then new.pack_size := 1; end if;
  if new.main_location_id is not null and not exists (select 1 from inv_locations where id = new.main_location_id and org_id = new.org_id) then raise exception 'inv_location_org'; end if;
  if not new.track_expiry then new.fefo := false; end if;
  return new;
end $$;
drop trigger if exists trg_inv_items_guard on inv_items;
create trigger trg_inv_items_guard before insert or update on inv_items for each row execute function inv_items_guard();

create or replace function inv_codes_guard() returns trigger language plpgsql security definer set search_path = public as $$
begin
  new.code := btrim(new.code);
  if not exists (select 1 from inv_items where id = new.item_id and org_id = new.org_id) then raise exception 'inv_item_org'; end if;
  if exists (select 1 from inv_items where org_id = new.org_id and code = upper(new.code)) or exists (select 1 from inv_locations where org_id = new.org_id and code = upper(new.code)) then
    raise exception 'inv_code_taken';
  end if;
  return new;
end $$;
drop trigger if exists trg_inv_codes_guard on inv_codes;
create trigger trg_inv_codes_guard before insert or update on inv_codes for each row execute function inv_codes_guard();

create or replace function inv_places_guard() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from inv_items where id = new.item_id and org_id = new.org_id)
     or not exists (select 1 from inv_locations where id = new.location_id and org_id = new.org_id) then raise exception 'inv_place_org'; end if;
  return new;
end $$;
drop trigger if exists trg_inv_places_guard on inv_item_places;
create trigger trg_inv_places_guard before insert or update on inv_item_places for each row execute function inv_places_guard();

-- nächster freier Code: L-00001 (Orte) / A-00001 (Artikel)
create or replace function inv_next_code(p_org uuid, p_prefix text) returns text language plpgsql stable security definer set search_path = public as $$
declare n int;
begin
  if not is_inv_member(p_org) then raise exception 'Keine Berechtigung'; end if;
  if p_prefix = 'L' then
    select coalesce(max(nullif(regexp_replace(code, '^L-0*', ''), '')::int), 0) + 1 into n from inv_locations where org_id = p_org and code ~ '^L-[0-9]+$';
  else
    select coalesce(max(nullif(regexp_replace(code, '^A-0*', ''), '')::int), 0) + 1 into n from inv_items where org_id = p_org and code ~ '^A-[0-9]+$';
  end if;
  return p_prefix || '-' || lpad(n::text, 5, '0');
end $$;

-- ---------- Buchen ----------
-- p_kind: in (nach p_to), out (aus p_from), move (p_from → p_to), adjust (p_from, p_delta +/−; p_qty = |delta|)
-- Mengen immer in der kleinsten Einheit. Rückgabe: neuer Bestand am Zielort (bzw. Quellort).
create or replace function inv_book(p_org uuid, p_kind text, p_item uuid, p_qty numeric, p_from uuid, p_to uuid,
  p_lot text, p_expiry date, p_supplier text default null, p_delivery text default null, p_note text default null, p_delta numeric default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare it inv_items; l text := upper(btrim(coalesce(p_lot, ''))); have numeric; res numeric; q numeric := p_qty;
begin
  if not is_inv_member(p_org) then raise exception 'Keine Berechtigung'; end if;
  select * into it from inv_items where id = p_item and org_id = p_org;
  if it.id is null then raise exception 'inv_item_org'; end if;
  if p_kind = 'adjust' then
    if p_delta is null or p_delta = 0 then raise exception 'inv_qty'; end if;
    q := abs(p_delta);
  end if;
  if q is null or q <= 0 or q > 100000000 then raise exception 'inv_qty'; end if;
  if it.track_lot and l = '' and p_kind = 'in' then raise exception 'inv_lot_required'; end if;
  if it.track_expiry and p_expiry is null and p_kind = 'in' then raise exception 'inv_expiry_required'; end if;
  if p_kind in ('out', 'move', 'adjust') and (p_from is null or not exists (select 1 from inv_locations where id = p_from and org_id = p_org)) then raise exception 'inv_location_org'; end if;
  if p_kind in ('in', 'move') and (p_to is null or not exists (select 1 from inv_locations where id = p_to and org_id = p_org)) then raise exception 'inv_location_org'; end if;
  if p_kind = 'move' and p_from = p_to then raise exception 'inv_same_place'; end if;

  -- abbuchen
  if p_kind = 'out' or p_kind = 'move' or (p_kind = 'adjust' and p_delta < 0) then
    select qty into have from inv_stock where org_id = p_org and item_id = p_item and location_id = p_from and lot = l
      and coalesce(expiry, date '1900-01-01') = coalesce(p_expiry, date '1900-01-01') for update;
    if have is null or have < q then raise exception 'inv_not_enough' using detail = coalesce(have, 0)::text; end if;
    update inv_stock set qty = qty - q, updated_at = now() where org_id = p_org and item_id = p_item and location_id = p_from and lot = l
      and coalesce(expiry, date '1900-01-01') = coalesce(p_expiry, date '1900-01-01') returning qty into res;
    delete from inv_stock where org_id = p_org and item_id = p_item and location_id = p_from and qty = 0;
  end if;
  -- zubuchen
  if p_kind = 'in' or p_kind = 'move' or (p_kind = 'adjust' and p_delta > 0) then
    insert into inv_stock(org_id, item_id, location_id, lot, expiry, qty)
      values (p_org, p_item, case when p_kind = 'adjust' then p_from else p_to end, l, p_expiry, q)
      on conflict (org_id, item_id, location_id, lot, (coalesce(expiry, date '1900-01-01'))) do update set qty = inv_stock.qty + excluded.qty, updated_at = now()
      returning qty into res;
  end if;
  insert into inv_moves(org_id, by_user, kind, item_id, lot, expiry, qty, delta, from_location_id, to_location_id, supplier, delivery_note, note)
    values (p_org, auth.uid(), p_kind, p_item, l, p_expiry, q, case when p_kind = 'adjust' then p_delta end,
            case when p_kind in ('out', 'move', 'adjust') then p_from end, case when p_kind in ('in', 'move') then p_to end,
            nullif(btrim(coalesce(p_supplier, '')), ''), nullif(btrim(coalesce(p_delivery, '')), ''), nullif(btrim(coalesce(p_note, '')), ''));
  return jsonb_build_object('qty', coalesce(res, 0));
end $$;
revoke all on function inv_book(uuid, text, uuid, numeric, uuid, uuid, text, date, text, text, text, numeric) from public, anon;
grant execute on function inv_book(uuid, text, uuid, numeric, uuid, uuid, text, date, text, text, text, numeric) to authenticated;
revoke all on function inv_next_code(uuid, text) from public, anon;
grant execute on function inv_next_code(uuid, text) to authenticated;
