-- 84 · Lager: Buchung korrigieren / stornieren, Artikel endgültig löschen (11.12.2026)
-- Nur Inhaber:in und Leitung (owner, supervisor). Jede Änderung wird im Protokoll inv_audit festgehalten.
-- Stornierte Buchungen bleiben im Verlauf (durchgestrichen), der Bestand wird automatisch zurückgerechnet.

alter table inv_moves add column if not exists voided_at timestamptz;
alter table inv_moves add column if not exists voided_by uuid;
alter table inv_moves add column if not exists void_reason text check (void_reason is null or length(void_reason) <= 300);
alter table inv_moves add column if not exists edited_at timestamptz;
alter table inv_moves add column if not exists edited_by uuid;
alter table inv_moves add column if not exists edit_reason text check (edit_reason is null or length(edit_reason) <= 300);

create table if not exists inv_audit (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(id) on delete cascade,
  at timestamptz not null default now(),
  by_user uuid,
  by_name text,
  action text not null check (action in ('move_fix', 'move_void', 'item_purge')),
  item_id uuid,
  item_name text,
  move_id uuid,
  before jsonb,
  after jsonb,
  reason text
);
create index if not exists inv_audit_org on inv_audit(org_id, at desc);
alter table inv_audit enable row level security;
drop policy if exists inv_audit_read on inv_audit;
create policy inv_audit_read on inv_audit for select using (is_inv_member(org_id) or is_platform_admin());

create or replace function is_inv_lead(o uuid) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from memberships m join organizations g on g.id = m.org_id and g.active
                 where m.user_id = auth.uid() and m.org_id = o and m.role in ('owner', 'supervisor'))
     and org_has_product(o, 'inventory')
$$;

-- Bestand an einem Ort ändern (+/−). Nie unter 0.
create or replace function inv_stock_add(p_org uuid, p_item uuid, p_loc uuid, p_lot text, p_expiry date, p_amount numeric)
returns void language plpgsql security definer set search_path = public as $$
declare have numeric;
begin
  if p_amount = 0 or p_loc is null then return; end if;
  if p_amount < 0 then
    select qty into have from inv_stock where org_id = p_org and item_id = p_item and location_id = p_loc and lot = p_lot
      and coalesce(expiry, date '1900-01-01') = coalesce(p_expiry, date '1900-01-01') for update;
    if have is null or have < -p_amount then raise exception 'inv_not_enough' using detail = coalesce(have, 0)::text; end if;
    update inv_stock set qty = qty + p_amount, updated_at = now() where org_id = p_org and item_id = p_item and location_id = p_loc and lot = p_lot
      and coalesce(expiry, date '1900-01-01') = coalesce(p_expiry, date '1900-01-01');
    delete from inv_stock where org_id = p_org and item_id = p_item and location_id = p_loc and qty = 0;
  else
    insert into inv_stock(org_id, item_id, location_id, lot, expiry, qty) values (p_org, p_item, p_loc, p_lot, p_expiry, p_amount)
      on conflict (org_id, item_id, location_id, lot, (coalesce(expiry, date '1900-01-01'))) do update set qty = inv_stock.qty + excluded.qty, updated_at = now();
  end if;
end $$;
revoke all on function inv_stock_add(uuid, uuid, uuid, text, date, numeric) from public, anon, authenticated;

-- Wirkung einer Buchung auf den Bestand anwenden (sign = 1) oder zurücknehmen (sign = −1)
create or replace function inv_move_effect(m inv_moves, sign int) returns void language plpgsql security definer set search_path = public as $$
begin
  if m.kind = 'in' then perform inv_stock_add(m.org_id, m.item_id, m.to_location_id, m.lot, m.expiry, sign * m.qty);
  elsif m.kind = 'out' then perform inv_stock_add(m.org_id, m.item_id, m.from_location_id, m.lot, m.expiry, -sign * m.qty);
  elsif m.kind = 'move' then
    if sign > 0 then
      perform inv_stock_add(m.org_id, m.item_id, m.from_location_id, m.lot, m.expiry, -m.qty);
      perform inv_stock_add(m.org_id, m.item_id, m.to_location_id, m.lot, m.expiry, m.qty);
    else
      perform inv_stock_add(m.org_id, m.item_id, m.to_location_id, m.lot, m.expiry, -m.qty);
      perform inv_stock_add(m.org_id, m.item_id, m.from_location_id, m.lot, m.expiry, m.qty);
    end if;
  elsif m.kind = 'adjust' then perform inv_stock_add(m.org_id, m.item_id, m.from_location_id, m.lot, m.expiry, sign * m.delta);
  end if;
end $$;
revoke all on function inv_move_effect(inv_moves, int) from public, anon, authenticated;

create or replace function inv_who() returns text language sql stable security definer set search_path = public as $$
  select coalesce(nullif(btrim(coalesce(u.raw_user_meta_data->>'full_name', u.raw_user_meta_data->>'name', '')), ''), u.email) from auth.users u where u.id = auth.uid()
$$;
revoke all on function inv_who() from public, anon, authenticated;

-- Buchung stornieren
create or replace function inv_move_void(p_move uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare m inv_moves; r text := nullif(btrim(coalesce(p_reason, '')), '');
begin
  select * into m from inv_moves where id = p_move for update;
  if m.id is null or not is_inv_lead(m.org_id) then raise exception 'Keine Berechtigung'; end if;
  if m.voided_at is not null then raise exception 'inv_already_voided'; end if;
  if r is null then raise exception 'inv_reason_required'; end if;
  perform inv_move_effect(m, -1);
  update inv_moves set voided_at = now(), voided_by = auth.uid(), void_reason = left(r, 300) where id = m.id;
  insert into inv_audit(org_id, by_user, by_name, action, item_id, item_name, move_id, before, reason)
    values (m.org_id, auth.uid(), inv_who(), 'move_void', m.item_id, (select name from inv_items where id = m.item_id), m.id, to_jsonb(m), left(r, 300));
  return jsonb_build_object('ok', true);
end $$;

-- Buchung korrigieren: gleiche Art, neue Menge / Lot / Verfall / Orte. Bei Korrektur (adjust) ist p_qty das Vorzeichen-Delta.
create or replace function inv_move_fix(p_move uuid, p_qty numeric, p_lot text, p_expiry date, p_from uuid, p_to uuid, p_reason text, p_note text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare m inv_moves; n inv_moves; it inv_items; r text := nullif(btrim(coalesce(p_reason, '')), ''); l text := upper(btrim(coalesce(p_lot, '')));
begin
  select * into m from inv_moves where id = p_move for update;
  if m.id is null or not is_inv_lead(m.org_id) then raise exception 'Keine Berechtigung'; end if;
  if m.voided_at is not null then raise exception 'inv_already_voided'; end if;
  if r is null then raise exception 'inv_reason_required'; end if;
  select * into it from inv_items where id = m.item_id;
  if p_qty is null or p_qty = 0 or abs(p_qty) > 100000000 or (m.kind <> 'adjust' and p_qty < 0) then raise exception 'inv_qty'; end if;
  if it.track_lot and l = '' and m.kind = 'in' then raise exception 'inv_lot_required'; end if;
  if it.track_expiry and p_expiry is null and m.kind = 'in' then raise exception 'inv_expiry_required'; end if;
  n := m;
  n.lot := l; n.expiry := p_expiry;
  if m.kind = 'adjust' then n.delta := p_qty; n.qty := abs(p_qty); else n.qty := p_qty; end if;
  n.from_location_id := case when m.kind in ('out', 'move', 'adjust') then p_from end;
  n.to_location_id := case when m.kind in ('in', 'move') then p_to end;
  if m.kind in ('out', 'move', 'adjust') and (n.from_location_id is null or not exists (select 1 from inv_locations where id = n.from_location_id and org_id = m.org_id)) then raise exception 'inv_location_org'; end if;
  if m.kind in ('in', 'move') and (n.to_location_id is null or not exists (select 1 from inv_locations where id = n.to_location_id and org_id = m.org_id)) then raise exception 'inv_location_org'; end if;
  if m.kind = 'move' and n.from_location_id = n.to_location_id then raise exception 'inv_same_place'; end if;
  perform inv_move_effect(m, -1);
  perform inv_move_effect(n, 1);
  update inv_moves set qty = n.qty, delta = n.delta, lot = n.lot, expiry = n.expiry, from_location_id = n.from_location_id, to_location_id = n.to_location_id,
    note = case when p_note is null then note else nullif(btrim(p_note), '') end,
    edited_at = now(), edited_by = auth.uid(), edit_reason = left(r, 300) where id = m.id;
  insert into inv_audit(org_id, by_user, by_name, action, item_id, item_name, move_id, before, after, reason)
    values (m.org_id, auth.uid(), inv_who(), 'move_fix', m.item_id, it.name, m.id, to_jsonb(m), (select to_jsonb(x) from inv_moves x where x.id = m.id), left(r, 300));
  return jsonb_build_object('ok', true);
end $$;

-- Artikel endgültig löschen (mit Bestand, Verlauf, Barcodes, Bestellungen). Name muss zur Bestätigung eingetippt werden.
create or replace function inv_item_purge(p_item uuid, p_confirm text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare it inv_items; s numeric; nm int; nc int; nst int;
begin
  select * into it from inv_items where id = p_item for update;
  if it.id is null or not is_inv_lead(it.org_id) then raise exception 'Keine Berechtigung'; end if;
  if lower(btrim(coalesce(p_confirm, ''))) <> lower(btrim(it.name)) then raise exception 'inv_confirm_name'; end if;
  select coalesce(sum(qty), 0), count(*) into s, nst from inv_stock where item_id = it.id;
  select count(*) into nm from inv_moves where item_id = it.id;
  select count(*) into nc from inv_codes where item_id = it.id;
  insert into inv_audit(org_id, by_user, by_name, action, item_id, item_name, before)
    values (it.org_id, auth.uid(), inv_who(), 'item_purge', it.id, it.name,
            jsonb_build_object('item', to_jsonb(it), 'stock_qty', s, 'stock_rows', nst, 'moves', nm, 'codes', nc));
  delete from inv_items where id = it.id;
  return jsonb_build_object('ok', true, 'moves', nm, 'stock', s);
end $$;

revoke all on function inv_move_void(uuid, text) from public, anon;
revoke all on function inv_move_fix(uuid, numeric, text, date, uuid, uuid, text, text) from public, anon;
revoke all on function inv_item_purge(uuid, text) from public, anon;
revoke all on function is_inv_lead(uuid) from public, anon;
grant execute on function inv_move_void(uuid, text) to authenticated;
grant execute on function inv_move_fix(uuid, numeric, text, date, uuid, uuid, text, text) to authenticated;
grant execute on function inv_item_purge(uuid, text) to authenticated;
grant execute on function is_inv_lead(uuid) to authenticated;
