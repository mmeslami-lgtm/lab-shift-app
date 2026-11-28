-- 69 – Lager: „Bestellt“ (28.11.2026)
-- Wunsch: „Vor jeder Packung (Warnung Mindestmenge) ein Knopf, der zeigt, dass wir bestellt haben und wann – dann gelb.“
--  * inv_orders: offene Bestellung je Artikel (höchstens eine offene je Artikel), mit Datum, Menge, Lieferant, Notiz, wer.
--  * Beim Wareneingang (inv_moves kind 'in') wird die offene Bestellung des Artikels automatisch geschlossen ('received').
--  * „Rückgängig“ in der App = schließen mit 'cancelled'.
--  * inv_settings.order_overdue_days: nach wie vielen Tagen „überfällig“ angezeigt wird (Standard 7).
-- Lesen: alle Mitglieder mit Lager; Schreiben: Inhaber, Leitung, Büro (wie die übrige Lagerverwaltung).

create table if not exists inv_orders (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(id) on delete cascade,
  item_id uuid not null references inv_items(id) on delete cascade,
  ordered_on date not null default current_date,
  qty numeric check (qty is null or qty > 0),
  supplier text check (supplier is null or length(supplier) <= 120),
  note text check (note is null or length(note) <= 300),
  created_by uuid default auth.uid(),
  created_by_name text,
  created_at timestamptz not null default now(),
  closed_at timestamptz,
  closed_reason text check (closed_reason is null or closed_reason in ('received', 'cancelled'))
);
create unique index if not exists inv_orders_one_open on inv_orders(item_id) where closed_at is null;
create index if not exists inv_orders_org on inv_orders(org_id, closed_at);

alter table inv_settings add column if not exists order_overdue_days int not null default 7 check (order_overdue_days between 1 and 90);

alter table inv_orders enable row level security;
drop policy if exists inv_orders_read on inv_orders;
create policy inv_orders_read on inv_orders for select using (is_inv_member(org_id) or is_platform_admin());
drop policy if exists inv_orders_write on inv_orders;
create policy inv_orders_write on inv_orders for all using (is_inv_manager(org_id)) with check (is_inv_manager(org_id));

drop trigger if exists trg_trial_guard on inv_orders;
create trigger trg_trial_guard before insert or update or delete on inv_orders for each row execute function trial_guard();

-- Artikel muss zur Firma gehören; Name der Person wird vom Server gesetzt (nicht aus der App)
create or replace function inv_orders_guard() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from inv_items where id = new.item_id and org_id = new.org_id) then raise exception 'inv_item_org'; end if;
  if tg_op = 'INSERT' then
    new.created_by := auth.uid();
    select coalesce(nullif(btrim(u.raw_user_meta_data->>'full_name'), ''), u.email) into new.created_by_name from auth.users u where u.id = auth.uid();
    new.closed_at := null; new.closed_reason := null;
  else
    new.created_by := old.created_by; new.created_by_name := old.created_by_name; new.created_at := old.created_at;
    new.org_id := old.org_id; new.item_id := old.item_id;
    if new.closed_at is not null and new.closed_reason is null then new.closed_reason := 'cancelled'; end if;
  end if;
  new.supplier := nullif(btrim(coalesce(new.supplier, '')), '');
  new.note := nullif(btrim(coalesce(new.note, '')), '');
  return new;
end $$;
drop trigger if exists trg_inv_orders_guard on inv_orders;
create trigger trg_inv_orders_guard before insert or update on inv_orders for each row execute function inv_orders_guard();

-- Wareneingang schließt die offene Bestellung des Artikels
create or replace function inv_orders_close_on_in() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.kind = 'in' then
    update inv_orders set closed_at = now(), closed_reason = 'received' where item_id = new.item_id and closed_at is null;
  end if;
  return new;
end $$;
drop trigger if exists trg_inv_orders_close on inv_moves;
create trigger trg_inv_orders_close after insert on inv_moves for each row execute function inv_orders_close_on_in();
