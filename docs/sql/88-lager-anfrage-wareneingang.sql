-- 88 · Lager: Lieferant mit Adresse/Ansprechpartner, Bestell-Nr., Wareneingang zur Bestellung (Teillieferung), Preisanfragen (12.12.2026)

-- Lieferant: Firma, Adresse, Ansprechpartner
alter table inv_suppliers add column if not exists vat_id text check (vat_id is null or length(vat_id) <= 40);
alter table inv_suppliers add column if not exists website text check (website is null or length(website) <= 200);
alter table inv_suppliers add column if not exists street text check (street is null or length(street) <= 160);
alter table inv_suppliers add column if not exists zip_city text check (zip_city is null or length(zip_city) <= 120);
alter table inv_suppliers add column if not exists country text check (country is null or length(country) <= 80);
alter table inv_suppliers add column if not exists contact_role text check (contact_role is null or length(contact_role) <= 80);
alter table inv_suppliers add column if not exists contact_email text check (contact_email is null or length(contact_email) <= 200);
alter table inv_suppliers add column if not exists contact_phone text check (contact_phone is null or length(contact_phone) <= 60);

create or replace function inv_supplier_guard() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_table_name = 'inv_item_suppliers' then
    if not exists (select 1 from inv_items where id = new.item_id and org_id = new.org_id)
       or not exists (select 1 from inv_suppliers where id = new.supplier_id and org_id = new.org_id) then raise exception 'inv_item_org'; end if;
    new.order_no := nullif(btrim(coalesce(new.order_no, '')), '');
  else
    new.name := btrim(new.name);
    new.customer_no := nullif(btrim(coalesce(new.customer_no, '')), ''); new.supplier_no := nullif(btrim(coalesce(new.supplier_no, '')), '');
    new.email := nullif(btrim(coalesce(new.email, '')), ''); new.phone := nullif(btrim(coalesce(new.phone, '')), '');
    new.contact := nullif(btrim(coalesce(new.contact, '')), ''); new.notes := nullif(btrim(coalesce(new.notes, '')), '');
    new.vat_id := nullif(btrim(coalesce(new.vat_id, '')), ''); new.website := nullif(btrim(coalesce(new.website, '')), '');
    new.street := nullif(btrim(coalesce(new.street, '')), ''); new.zip_city := nullif(btrim(coalesce(new.zip_city, '')), '');
    new.country := nullif(btrim(coalesce(new.country, '')), ''); new.contact_role := nullif(btrim(coalesce(new.contact_role, '')), '');
    new.contact_email := nullif(btrim(coalesce(new.contact_email, '')), ''); new.contact_phone := nullif(btrim(coalesce(new.contact_phone, '')), '');
    if tg_op = 'UPDATE' then new.org_id := old.org_id; new.created_at := old.created_at; end if;
  end if;
  return new;
end $$;

-- Bestellung: Bestell-Nr. (automatisch B-JJJJ-NNNN), letzter Lieferschein; Wareneingang verweist auf die Bestellung
alter table inv_orders add column if not exists order_no text check (order_no is null or length(order_no) <= 40);
alter table inv_orders add column if not exists delivery_note text check (delivery_note is null or length(delivery_note) <= 120);
alter table inv_orders add column if not exists rfq_id uuid;
alter table inv_moves add column if not exists order_id uuid references inv_orders(id) on delete set null;

create or replace function inv_orders_number() returns trigger language plpgsql security definer set search_path = public as $$
declare n int;
begin
  new.order_no := nullif(btrim(coalesce(new.order_no, '')), '');
  if new.order_no is null then
    select count(*) + 1 into n from inv_orders where org_id = new.org_id and extract(year from created_at) = extract(year from now());
    new.order_no := 'B-' || extract(year from now())::int || '-' || lpad(n::text, 4, '0');
    while exists (select 1 from inv_orders where org_id = new.org_id and order_no = new.order_no) loop
      n := n + 1; new.order_no := 'B-' || extract(year from now())::int || '-' || lpad(n::text, 4, '0');
    end loop;
  end if;
  return new;
end $$;
drop trigger if exists trg_inv_orders_number on inv_orders;
create trigger trg_inv_orders_number before insert on inv_orders for each row execute function inv_orders_number();

-- Wareneingang merkt sich die Bestellung (wird von inv_receive gesetzt)
create or replace function inv_moves_supplier() returns trigger language plpgsql security definer set search_path = public as $$
declare o text := nullif(current_setting('inv.order_id', true), '');
begin
  if new.kind = 'in' and o is not null then new.order_id := o::uuid; end if;
  if new.kind = 'in' and new.supplier_id is null and new.supplier is not null then
    select id into new.supplier_id from inv_suppliers where org_id = new.org_id and lower(btrim(name)) = lower(btrim(new.supplier))
      order by (archived_at is null) desc, created_at desc limit 1;
  end if;
  return new;
end $$;

-- Freier Wareneingang (ohne Bestellung) schließt wie bisher offene Bestellungen des Artikels – Menge jetzt in Bestell-Einheit
create or replace function inv_orders_close_on_in() returns trigger language plpgsql security definer set search_path = public as $$
declare f numeric;
begin
  if new.kind = 'in' and new.order_id is null then
    select case when unit_mode = 'both' and coalesce(pack_size, 0) > 0 then pack_size else 1 end into f from inv_items where id = new.item_id;
    update inv_orders set closed_at = now(), closed_reason = 'received', received_at = new.at, received_qty = coalesce(received_qty, 0) + round(new.qty / coalesce(f, 1), 3),
      received_move = new.id, delivery_note = coalesce(new.delivery_note, delivery_note),
      supplier_id = coalesce(supplier_id, new.supplier_id), supplier = coalesce(supplier, new.supplier)
      where item_id = new.item_id and closed_at is null;
  end if;
  return new;
end $$;

-- Wareneingang zu einer Bestellung (auch Teillieferung). p_qty in Bestell-Einheit (Packung bzw. Inhalt).
create or replace function inv_receive(p_order uuid, p_qty numeric, p_to uuid, p_lot text, p_expiry date, p_delivery text, p_close boolean default false, p_note text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare o inv_orders; it inv_items; f numeric; r jsonb; mv uuid; got numeric; d text := nullif(btrim(coalesce(p_delivery, '')), '');
begin
  select * into o from inv_orders where id = p_order for update;
  if o.id is null or not is_inv_manager(o.org_id) then raise exception 'Keine Berechtigung'; end if;
  if o.closed_at is not null then raise exception 'inv_order_closed'; end if;
  -- Lieferschein-Nr. ist freiwillig: Ware kommt oft vor dem Lieferschein und muss sofort eingelagert werden (später nachtragen)
  if p_qty is null or p_qty <= 0 or p_qty > 100000000 then raise exception 'inv_qty'; end if;
  select * into it from inv_items where id = o.item_id;
  f := case when it.unit_mode = 'both' and coalesce(it.pack_size, 0) > 0 then it.pack_size else 1 end;
  perform set_config('inv.order_id', o.id::text, true);
  r := inv_book(o.org_id, 'in', o.item_id, p_qty * f, null, p_to, p_lot, p_expiry,
                coalesce((select name from inv_suppliers where id = o.supplier_id), o.supplier), d, p_note);
  perform set_config('inv.order_id', '', true);
  select id into mv from inv_moves where order_id = o.id order by at desc, id desc limit 1;
  got := coalesce(o.received_qty, 0) + p_qty;
  update inv_orders set received_qty = got, received_at = now(), received_move = mv, delivery_note = coalesce(d, delivery_note),
    closed_at = case when p_close or (qty is not null and got >= qty) then now() end,
    closed_reason = case when p_close or (qty is not null and got >= qty) then 'received' end
    where id = o.id;
  return jsonb_build_object('ok', true, 'received', got, 'closed', p_close or (o.qty is not null and got >= o.qty));
end $$;
revoke all on function inv_receive(uuid, numeric, uuid, text, date, text, boolean, text) from public, anon;
grant execute on function inv_receive(uuid, numeric, uuid, text, date, text, boolean, text) to authenticated;

-- Preisanfragen: eine Anfrage (Artikel + Menge) an mehrere Lieferanten, je Lieferant ein Angebot
create table if not exists inv_rfqs (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(id) on delete cascade,
  ref_no text,
  item_id uuid references inv_items(id) on delete set null,
  item_name text,
  qty numeric check (qty is null or (qty > 0 and qty < 100000000)),
  reply_by date,
  note text check (note is null or length(note) <= 1000),
  status text not null default 'open' check (status in ('open', 'ordered', 'closed')),
  order_id uuid references inv_orders(id) on delete set null,
  created_at timestamptz not null default now(),
  by_user uuid, by_name text
);
create table if not exists inv_rfq_offers (
  id uuid primary key default gen_random_uuid(),
  rfq_id uuid not null references inv_rfqs(id) on delete cascade,
  org_id uuid not null references organizations(id) on delete cascade,
  supplier_id uuid not null references inv_suppliers(id) on delete cascade,
  status text not null default 'asked' check (status in ('asked', 'offered', 'declined', 'won', 'lost')),
  price numeric check (price is null or (price >= 0 and price < 100000000)),
  lead_days int check (lead_days is null or (lead_days >= 0 and lead_days < 1000)),
  valid_until date,
  note text check (note is null or length(note) <= 1000),
  sent_at timestamptz, sent_to text, mail_subject text, mail_text text,
  offered_at timestamptz,
  unique (rfq_id, supplier_id)
);
alter table inv_rfqs enable row level security;
alter table inv_rfq_offers enable row level security;
drop policy if exists inv_rfqs_read on inv_rfqs;
create policy inv_rfqs_read on inv_rfqs for select using (is_inv_member(org_id) or is_platform_admin());
drop policy if exists inv_rfqs_write on inv_rfqs;
create policy inv_rfqs_write on inv_rfqs for all using (is_inv_manager(org_id)) with check (is_inv_manager(org_id));
drop policy if exists inv_rfq_offers_read on inv_rfq_offers;
create policy inv_rfq_offers_read on inv_rfq_offers for select using (is_inv_member(org_id) or is_platform_admin());
drop policy if exists inv_rfq_offers_write on inv_rfq_offers;
create policy inv_rfq_offers_write on inv_rfq_offers for all using (is_inv_manager(org_id)) with check (is_inv_manager(org_id));

create or replace function inv_rfq_guard() returns trigger language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if tg_table_name = 'inv_rfqs' then
    if new.item_id is not null and not exists (select 1 from inv_items where id = new.item_id and org_id = new.org_id) then raise exception 'inv_item_org'; end if;
    if tg_op = 'INSERT' then
      new.by_user := auth.uid(); new.by_name := inv_who(); new.created_at := now(); new.status := 'open';
      select count(*) + 1 into n from inv_rfqs where org_id = new.org_id and extract(year from created_at) = extract(year from now());
      new.ref_no := 'AN-' || extract(year from now())::int || '-' || lpad(n::text, 4, '0');
    else
      new.org_id := old.org_id; new.ref_no := old.ref_no; new.by_user := old.by_user; new.by_name := old.by_name; new.created_at := old.created_at;
    end if;
  else
    if not exists (select 1 from inv_rfqs where id = new.rfq_id and org_id = new.org_id)
       or not exists (select 1 from inv_suppliers where id = new.supplier_id and org_id = new.org_id) then raise exception 'inv_item_org'; end if;
    if tg_op = 'UPDATE' then new.org_id := old.org_id; new.rfq_id := old.rfq_id; new.supplier_id := old.supplier_id;
      if new.status = 'offered' and old.status is distinct from 'offered' then new.offered_at := now(); end if; end if;
  end if;
  return new;
end $$;
drop trigger if exists trg_inv_rfqs_guard on inv_rfqs;
create trigger trg_inv_rfqs_guard before insert or update on inv_rfqs for each row execute function inv_rfq_guard();
drop trigger if exists trg_inv_rfq_offers_guard on inv_rfq_offers;
create trigger trg_inv_rfq_offers_guard before insert or update on inv_rfq_offers for each row execute function inv_rfq_guard();
drop trigger if exists trg_trial_guard on inv_rfqs;
create trigger trg_trial_guard before insert or update or delete on inv_rfqs for each row execute function trial_guard();
drop trigger if exists trg_trial_guard on inv_rfq_offers;
create trigger trg_trial_guard before insert or update or delete on inv_rfq_offers for each row execute function trial_guard();

-- alte Bestellungen bekommen nachträglich eine Bestell-Nr.
update inv_orders o set order_no = 'B-' || x.y || '-' || lpad(x.rn::text, 4, '0')
  from (select id, extract(year from created_at)::int y, row_number() over (partition by org_id, extract(year from created_at) order by created_at, id) rn from inv_orders where order_no is null) x
  where o.id = x.id;

-- Lieferschein-Nr. nachträglich eintragen (Wareneingang und zugehörige Bestellung)
create or replace function inv_set_delivery_note(p_move uuid, p_delivery text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare m inv_moves; d text := nullif(btrim(coalesce(p_delivery, '')), '');
begin
  select * into m from inv_moves where id = p_move for update;
  if m.id is null or m.kind <> 'in' or not is_inv_manager(m.org_id) then raise exception 'Keine Berechtigung'; end if;
  if d is not null and length(d) > 120 then raise exception 'inv_qty'; end if;
  update inv_moves set delivery_note = d where id = m.id;
  if m.order_id is not null then update inv_orders set delivery_note = d where id = m.order_id and (received_move = m.id or delivery_note is null); end if;
  return jsonb_build_object('ok', true);
end $$;
revoke all on function inv_set_delivery_note(uuid, text) from public, anon;
grant execute on function inv_set_delivery_note(uuid, text) to authenticated;
