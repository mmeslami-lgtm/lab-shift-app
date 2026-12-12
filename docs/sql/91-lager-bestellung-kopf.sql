-- 91 · Lager: Bestellung als Beleg mit mehreren Positionen (Purchase Order) (12.12.2026)
-- Kopf inv_pos (Bestell-Nr. B-JJJJ-NNNN, Lieferant, Datum, Wunschtermin, Versand) – Positionen bleiben inv_orders (eine Zeile je Artikel).
-- Alle Positionen tragen die Bestell-Nr. des Kopfes (order_no), damit Wareneingang, Lieferschein-Abgleich usw. unverändert funktionieren.
-- Alte Bestellungen bekommen je einen Kopf mit ihrer bisherigen Nummer.

create table if not exists inv_pos (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(id) on delete cascade,
  po_no text check (po_no is null or length(po_no) <= 40),
  supplier_id uuid references inv_suppliers(id) on delete set null,
  supplier_name text check (supplier_name is null or length(supplier_name) <= 160),
  ordered_on date not null default current_date,
  wanted_by date,
  note text check (note is null or length(note) <= 1000),
  status text not null default 'open' check (status in ('open', 'cancelled')),
  rfq_id uuid references inv_rfqs(id) on delete set null,
  sent_at timestamptz, sent_to text, mail_subject text, mail_text text,
  created_at timestamptz not null default now(),
  by_user uuid, by_name text
);
create unique index if not exists inv_pos_no on inv_pos(org_id, po_no);
create index if not exists inv_pos_sup on inv_pos(supplier_id, ordered_on desc);
alter table inv_pos enable row level security;
drop policy if exists inv_pos_read on inv_pos;
create policy inv_pos_read on inv_pos for select using (is_inv_member(org_id) or is_platform_admin());
drop policy if exists inv_pos_write on inv_pos;
create policy inv_pos_write on inv_pos for all using (is_inv_manager(org_id)) with check (is_inv_manager(org_id));

alter table inv_orders add column if not exists po_id uuid references inv_pos(id) on delete set null;
create index if not exists inv_orders_po on inv_orders(po_id);

-- nächste freie Bestell-Nr. (weder als Kopf noch als alte Einzelbestellung vergeben)
create or replace function inv_next_po_no(p_org uuid) returns text language plpgsql security definer set search_path = public as $$
declare n int; y int := extract(year from now())::int; s text;
begin
  select count(*) + 1 into n from inv_pos where org_id = p_org and extract(year from created_at) = y;
  loop
    s := 'B-' || y || '-' || lpad(n::text, 4, '0');
    exit when not exists (select 1 from inv_pos where org_id = p_org and po_no = s)
          and not exists (select 1 from inv_orders where org_id = p_org and order_no = s);
    n := n + 1;
  end loop;
  return s;
end $$;

create or replace function inv_pos_guard() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.supplier_id is not null and not exists (select 1 from inv_suppliers where id = new.supplier_id and org_id = new.org_id) then raise exception 'inv_item_org'; end if;
  new.po_no := nullif(btrim(coalesce(new.po_no, '')), '');
  new.note := nullif(btrim(coalesce(new.note, '')), '');
  if new.supplier_id is not null then select name into new.supplier_name from inv_suppliers where id = new.supplier_id; end if;
  if tg_op = 'INSERT' then
    if new.po_no is null then new.po_no := inv_next_po_no(new.org_id); end if;
    if auth.uid() is not null then new.by_user := auth.uid(); new.by_name := inv_who(); new.created_at := now(); end if;
  else
    new.org_id := old.org_id; new.by_user := old.by_user; new.by_name := old.by_name; new.created_at := old.created_at;
    if new.po_no is null then new.po_no := old.po_no; end if;
  end if;
  return new;
end $$;
drop trigger if exists trg_inv_pos_guard on inv_pos;
create trigger trg_inv_pos_guard before insert or update on inv_pos for each row execute function inv_pos_guard();

-- Positionen übernehmen Nummer und Lieferant vom Kopf; Kopf-Änderungen gehen an die Positionen
create or replace function inv_orders_number() returns trigger language plpgsql security definer set search_path = public as $$
declare p inv_pos;
begin
  new.order_no := nullif(btrim(coalesce(new.order_no, '')), '');
  if new.po_id is not null then
    select * into p from inv_pos where id = new.po_id;
    if p.id is null or p.org_id <> new.org_id then raise exception 'inv_item_org'; end if;
    new.order_no := p.po_no;
    if p.supplier_id is not null then new.supplier_id := p.supplier_id; new.supplier := p.supplier_name; end if;
    if tg_op = 'INSERT' then new.ordered_on := p.ordered_on; end if;
  elsif new.order_no is null and tg_op = 'INSERT' then
    new.order_no := inv_next_po_no(new.org_id);
  end if;
  return new;
end $$;
drop trigger if exists trg_inv_orders_number on inv_orders;
create trigger trg_inv_orders_number before insert or update of po_id, order_no on inv_orders for each row execute function inv_orders_number();

create or replace function inv_pos_sync() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.po_no is distinct from old.po_no or new.supplier_id is distinct from old.supplier_id or new.ordered_on is distinct from old.ordered_on then
    update inv_orders set order_no = new.po_no,
      supplier_id = coalesce(new.supplier_id, supplier_id), supplier = coalesce(new.supplier_name, supplier), ordered_on = new.ordered_on
      where po_id = new.id and closed_at is null;
  end if;
  if new.status = 'cancelled' and old.status <> 'cancelled' then
    update inv_orders set closed_at = now(), closed_reason = 'cancelled' where po_id = new.id and closed_at is null and coalesce(received_qty, 0) = 0;
  end if;
  return new;
end $$;
drop trigger if exists trg_inv_pos_sync on inv_pos;
create trigger trg_inv_pos_sync after update on inv_pos for each row execute function inv_pos_sync();

-- Altbestand: jede Bestellung ohne Kopf bekommt einen Kopf mit ihrer bisherigen Nummer (vor trial_guard, ohne Login)
do $m$
declare o record; pid uuid;
begin
  for o in select * from inv_orders where po_id is null order by created_at loop
    insert into inv_pos (org_id, po_no, supplier_id, supplier_name, ordered_on, note, status, rfq_id, created_at, by_name)
    values (o.org_id, coalesce(o.order_no, inv_next_po_no(o.org_id)), o.supplier_id, o.supplier, o.ordered_on, null,
            case when o.closed_reason = 'cancelled' then 'cancelled' else 'open' end,
            (select id from inv_rfqs where id = o.rfq_id), o.created_at, o.created_by_name)
    on conflict (org_id, po_no) do nothing
    returning id into pid;
    if pid is null then select id into pid from inv_pos where org_id = o.org_id and po_no = o.order_no; end if;
    update inv_orders set po_id = pid where id = o.id;
  end loop;
end $m$;

drop trigger if exists trg_trial_guard on inv_pos;
create trigger trg_trial_guard before insert or update or delete on inv_pos for each row execute function trial_guard();

-- Lieferscheine verweisen künftig auf den Kopf
alter table inv_delivery_docs add column if not exists po_id uuid references inv_pos(id) on delete set null;
