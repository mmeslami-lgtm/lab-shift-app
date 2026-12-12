-- 87 · Lager: Lieferanten, Bestellungen mit Lieferant/Preis/Lieferung, Reklamationen (12.12.2026)
-- Lieferanten werden nie gelöscht, sondern archiviert – ihr Verlauf (Bestellungen, Lieferungen, Reklamationen) bleibt.

create table if not exists inv_suppliers (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(id) on delete cascade,
  name text not null check (length(btrim(name)) between 1 and 120),
  customer_no text check (customer_no is null or length(customer_no) <= 60),   -- unsere Kundennummer beim Lieferanten
  supplier_no text check (supplier_no is null or length(supplier_no) <= 60),   -- unsere Lieferanten-Nr.
  email text check (email is null or length(email) <= 200),
  phone text check (phone is null or length(phone) <= 60),
  contact text check (contact is null or length(contact) <= 120),
  lang text not null default 'de' check (lang in ('de', 'en')),
  notes text check (notes is null or length(notes) <= 1000),
  archived_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index if not exists inv_suppliers_name on inv_suppliers(org_id, lower(btrim(name))) where archived_at is null;
alter table inv_suppliers enable row level security;
drop policy if exists inv_suppliers_read on inv_suppliers;
create policy inv_suppliers_read on inv_suppliers for select using (is_inv_member(org_id) or is_platform_admin());
drop policy if exists inv_suppliers_write on inv_suppliers;
create policy inv_suppliers_write on inv_suppliers for all using (is_inv_manager(org_id)) with check (is_inv_manager(org_id));

-- Artikel ↔ Lieferant (mehrere möglich, einer bevorzugt)
create table if not exists inv_item_suppliers (
  item_id uuid not null references inv_items(id) on delete cascade,
  supplier_id uuid not null references inv_suppliers(id) on delete cascade,
  org_id uuid not null references organizations(id) on delete cascade,
  order_no text check (order_no is null or length(order_no) <= 80),   -- Artikelnummer beim Lieferanten
  price numeric check (price is null or (price >= 0 and price < 10000000)),
  preferred boolean not null default false,
  primary key (item_id, supplier_id)
);
create unique index if not exists inv_item_suppliers_pref on inv_item_suppliers(item_id) where preferred;
alter table inv_item_suppliers enable row level security;
drop policy if exists inv_item_suppliers_read on inv_item_suppliers;
create policy inv_item_suppliers_read on inv_item_suppliers for select using (is_inv_member(org_id) or is_platform_admin());
drop policy if exists inv_item_suppliers_write on inv_item_suppliers;
create policy inv_item_suppliers_write on inv_item_suppliers for all using (is_inv_manager(org_id)) with check (is_inv_manager(org_id));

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
    if tg_op = 'UPDATE' then new.org_id := old.org_id; new.created_at := old.created_at; end if;
  end if;
  return new;
end $$;
drop trigger if exists trg_inv_suppliers_guard on inv_suppliers;
create trigger trg_inv_suppliers_guard before insert or update on inv_suppliers for each row execute function inv_supplier_guard();
drop trigger if exists trg_inv_item_suppliers_guard on inv_item_suppliers;
create trigger trg_inv_item_suppliers_guard before insert or update on inv_item_suppliers for each row execute function inv_supplier_guard();
drop trigger if exists trg_trial_guard on inv_suppliers;
create trigger trg_trial_guard before insert or update or delete on inv_suppliers for each row execute function trial_guard();
drop trigger if exists trg_trial_guard on inv_item_suppliers;
create trigger trg_trial_guard before insert or update or delete on inv_item_suppliers for each row execute function trial_guard();

-- Bestellung: Lieferant, Preis, und was wann geliefert wurde
alter table inv_orders add column if not exists supplier_id uuid references inv_suppliers(id) on delete set null;
alter table inv_orders add column if not exists price numeric check (price is null or (price >= 0 and price < 100000000));
alter table inv_orders add column if not exists received_at timestamptz;
alter table inv_orders add column if not exists received_qty numeric;
alter table inv_orders add column if not exists received_move uuid;
-- Wareneingang: welcher Lieferant (aus dem Namen erkannt)
alter table inv_moves add column if not exists supplier_id uuid references inv_suppliers(id) on delete set null;

create or replace function inv_moves_supplier() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.kind = 'in' and new.supplier_id is null and new.supplier is not null then
    select id into new.supplier_id from inv_suppliers where org_id = new.org_id and lower(btrim(name)) = lower(btrim(new.supplier))
      order by (archived_at is null) desc, created_at desc limit 1;
  end if;
  return new;
end $$;
drop trigger if exists trg_inv_moves_supplier on inv_moves;
create trigger trg_inv_moves_supplier before insert on inv_moves for each row execute function inv_moves_supplier();

-- Wareneingang schließt offene Bestellungen des Artikels – jetzt mit Datum, Menge und Lieferant
create or replace function inv_orders_close_on_in() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.kind = 'in' then
    update inv_orders set closed_at = now(), closed_reason = 'received', received_at = new.at, received_qty = new.qty, received_move = new.id,
      supplier_id = coalesce(supplier_id, new.supplier_id), supplier = coalesce(supplier, new.supplier)
      where item_id = new.item_id and closed_at is null;
  end if;
  return new;
end $$;

-- Reklamationen / Rückmeldungen an Lieferanten
create table if not exists inv_complaints (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(id) on delete cascade,
  supplier_id uuid not null references inv_suppliers(id) on delete cascade,
  ref_no text,
  created_at timestamptz not null default now(),
  by_user uuid, by_name text,
  move_id uuid references inv_moves(id) on delete set null,
  item_id uuid references inv_items(id) on delete set null,
  item_name text,
  kind text not null check (kind in ('damage', 'quantity', 'wrong', 'late', 'expiry', 'quality', 'suggestion', 'other')),
  remedy text not null default 'info' check (remedy in ('replace', 'credit', 'deliver', 'statement', 'info')),
  affected text check (affected is null or length(affected) <= 60),
  due_on date,
  description text check (description is null or length(description) <= 3000),
  mail_subject text, mail_text text,
  sent_at timestamptz, sent_to text,
  status text not null default 'open' check (status in ('open', 'better', 'not_better')),
  checked_at timestamptz, checked_by_name text, check_note text check (check_note is null or length(check_note) <= 500)
);
create index if not exists inv_complaints_sup on inv_complaints(supplier_id, created_at desc);
alter table inv_complaints enable row level security;
drop policy if exists inv_complaints_read on inv_complaints;
create policy inv_complaints_read on inv_complaints for select using (is_inv_member(org_id) or is_platform_admin());
drop policy if exists inv_complaints_write on inv_complaints;
create policy inv_complaints_write on inv_complaints for all using (is_inv_manager(org_id)) with check (is_inv_manager(org_id));

create or replace function inv_complaints_guard() returns trigger language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if not exists (select 1 from inv_suppliers where id = new.supplier_id and org_id = new.org_id) then raise exception 'inv_item_org'; end if;
  if tg_op = 'INSERT' then
    new.by_user := auth.uid(); new.by_name := inv_who(); new.created_at := now();
    select count(*) + 1 into n from inv_complaints where org_id = new.org_id and extract(year from created_at) = extract(year from now());
    new.ref_no := 'RK-' || extract(year from now())::int || '-' || lpad(n::text, 4, '0');
    new.status := 'open'; new.checked_at := null; new.checked_by_name := null;
  else
    new.org_id := old.org_id; new.ref_no := old.ref_no; new.by_user := old.by_user; new.by_name := old.by_name; new.created_at := old.created_at;
    if new.status is distinct from old.status then
      if new.status = 'open' then new.checked_at := null; new.checked_by_name := null;
      else new.checked_at := now(); new.checked_by_name := inv_who(); end if;
    end if;
  end if;
  return new;
end $$;
drop trigger if exists trg_inv_complaints_guard on inv_complaints;
create trigger trg_inv_complaints_guard before insert or update on inv_complaints for each row execute function inv_complaints_guard();
drop trigger if exists trg_trial_guard on inv_complaints;
create trigger trg_trial_guard before insert or update or delete on inv_complaints for each row execute function trial_guard();
