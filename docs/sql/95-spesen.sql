-- 95 · Spesen (Ausgaben der Mitarbeitenden), 20.12.2026 – eigenes Produkt „spesen“ (in der Plattform-Verwaltung schaltbar)
-- Erfasst werden die Spesen NUR von Inhaber, Leitung und Büro (Entscheidung Nutzer: die Mitarbeiter-App ändert sich nicht).
--   expenses          eine Ausgabe: Mitarbeiter:in, Tag, Art, Betrag (bei Kilometern: km × Satz), Händler, Bemerkung, Beleg
--                     (Beleg mit Positionen verschiedener Arten → je Art eine Ausgabe, gleiche Dateien, ai.split = erste Ausgabe)
--   expense_settings  je Firma: Kilometersatz, Arten, „Beleg nötig ab“
--   expense_months    abgeschlossene Monate – danach keine Änderung mehr (Monatsabschluss)
-- Belege liegen im privaten Storage-Bucket "spesen" unter <org_id>/<expense_id>/<datei>.
-- Beleg mit KI lesen: API /api/spesen/beleg, nur mit dem Produkt „inv_docs_ai“ (KI-Belege, gilt für alle Bereiche).

alter table org_products drop constraint if exists org_products_product_check;
alter table org_products add constraint org_products_product_check
  check (product = any (array['lab_planner', 'generic_planner', 'employee_app', 'time_tracking', 'touren', 'inventory', 'gulf_accounting',
                              'inv_purchasing', 'inv_docs_ai', 'ai_assistant', 'spesen']));

create or replace function is_spesen_manager(o uuid) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from memberships m join organizations g on g.id = m.org_id and g.active
                 where m.user_id = auth.uid() and m.org_id = o and m.role in ('owner', 'supervisor', 'office'))
     and org_has_product(o, 'spesen')
$$;
revoke all on function is_spesen_manager(uuid) from public, anon;
grant execute on function is_spesen_manager(uuid) to authenticated;

-- ---------- Einstellungen ----------
create table if not exists expense_settings (
  org_id uuid primary key references organizations(id) on delete cascade,
  km_rate numeric(6, 2) not null default 0.30 check (km_rate >= 0 and km_rate <= 10),
  receipt_from numeric(10, 2) not null default 10 check (receipt_from >= 0),
  kinds jsonb not null default '["km", "material", "food", "parking", "fuel", "travel", "other"]'::jsonb,
  updated_at timestamptz not null default now()
);
alter table expense_settings enable row level security;
drop policy if exists expense_settings_rw on expense_settings;
create policy expense_settings_rw on expense_settings for all using (is_spesen_manager(org_id) or is_platform_admin()) with check (is_spesen_manager(org_id));

-- ---------- abgeschlossene Monate ----------
create table if not exists expense_months (
  org_id uuid not null references organizations(id) on delete cascade,
  month date not null check (extract(day from month) = 1),
  closed_at timestamptz not null default now(),
  closed_by uuid, closed_by_name text,
  primary key (org_id, month)
);
alter table expense_months enable row level security;
drop policy if exists expense_months_read on expense_months;
create policy expense_months_read on expense_months for select using (is_spesen_manager(org_id) or is_platform_admin());
drop policy if exists expense_months_ins on expense_months;
create policy expense_months_ins on expense_months for insert with check (is_spesen_manager(org_id));
-- Wieder öffnen nur durch den Inhaber
drop policy if exists expense_months_del on expense_months;
create policy expense_months_del on expense_months for delete using (
  exists (select 1 from memberships m where m.user_id = auth.uid() and m.org_id = expense_months.org_id and m.role = 'owner'));

create or replace function expense_months_guard() returns trigger language plpgsql security definer set search_path = public as $$
begin
  new.closed_at := now(); new.closed_by := auth.uid(); new.closed_by_name := inv_who();
  return new;
end $$;
drop trigger if exists trg_expense_months_guard on expense_months;
create trigger trg_expense_months_guard before insert on expense_months for each row execute function expense_months_guard();

create or replace function expense_month_closed(o uuid, d date) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from expense_months where org_id = o and month = date_trunc('month', d)::date)
$$;

-- ---------- Ausgaben ----------
create table if not exists expenses (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(id) on delete cascade,
  staff_id uuid not null references staff(id) on delete cascade,
  day date not null,
  kind text not null check (length(kind) between 1 and 40),
  amount numeric(12, 2) not null check (amount >= 0 and amount < 1000000),
  km numeric(10, 1) check (km is null or (km >= 0 and km < 100000)),
  merchant text check (merchant is null or length(merchant) <= 160),
  note text check (note is null or length(note) <= 500),
  files text[] not null default '{}',
  ai jsonb,
  created_at timestamptz not null default now(),
  by_user uuid, by_name text,
  updated_at timestamptz
);
create index if not exists expenses_org_day on expenses(org_id, day);
create index if not exists expenses_staff_day on expenses(staff_id, day);
alter table expenses enable row level security;
drop policy if exists expenses_read on expenses;
create policy expenses_read on expenses for select using (is_spesen_manager(org_id) or is_platform_admin());
drop policy if exists expenses_ins on expenses;
create policy expenses_ins on expenses for insert with check (is_spesen_manager(org_id));
drop policy if exists expenses_upd on expenses;
create policy expenses_upd on expenses for update using (is_spesen_manager(org_id)) with check (is_spesen_manager(org_id));
drop policy if exists expenses_del on expenses;
create policy expenses_del on expenses for delete using (is_spesen_manager(org_id) and not expense_month_closed(org_id, day));

create or replace function expenses_guard() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from staff where id = new.staff_id and org_id = new.org_id) then raise exception 'expense_staff_org'; end if;
  if expense_month_closed(new.org_id, new.day) then raise exception 'expense_month_closed'; end if;
  if tg_op = 'UPDATE' and expense_month_closed(old.org_id, old.day) then raise exception 'expense_month_closed'; end if;
  new.merchant := nullif(btrim(coalesce(new.merchant, '')), '');
  new.note := nullif(btrim(coalesce(new.note, '')), '');
  if tg_op = 'INSERT' then
    new.by_user := auth.uid(); new.by_name := inv_who(); new.created_at := now(); new.updated_at := null;
  else
    new.org_id := old.org_id; new.by_user := old.by_user; new.by_name := old.by_name; new.created_at := old.created_at; new.updated_at := now();
  end if;
  return new;
end $$;
drop trigger if exists trg_expenses_guard on expenses;
create trigger trg_expenses_guard before insert or update on expenses for each row execute function expenses_guard();
drop trigger if exists trg_trial_guard on expenses;
create trigger trg_trial_guard before insert or update or delete on expenses for each row execute function trial_guard();

-- ---------- Belege: privater Bucket ----------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('spesen', 'spesen', false, 20971520, array['application/pdf', 'image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists spesen_read on storage.objects;
create policy spesen_read on storage.objects for select to authenticated
  using (bucket_id = 'spesen' and is_spesen_manager(public.inv_path_org(name)));
drop policy if exists spesen_insert on storage.objects;
create policy spesen_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'spesen' and is_spesen_manager(public.inv_path_org(name)));
drop policy if exists spesen_delete on storage.objects;
-- ein aufgeteilter Beleg hängt an mehreren Ausgaben: löschen erlaubt, solange keine Ausgabe eines abgeschlossenen Monats ihn benutzt
create policy spesen_delete on storage.objects for delete to authenticated
  using (bucket_id = 'spesen' and is_spesen_manager(public.inv_path_org(name))
    and not exists (select 1 from public.expenses x where x.org_id = public.inv_path_org(name) and name = any(x.files) and public.expense_month_closed(x.org_id, x.day)));

-- KI-Beleglesen: Zähler je Firma und Tag (wie inv_label_usage)
create table if not exists expense_ai_usage (
  org_id uuid not null references organizations(id) on delete cascade,
  day date not null,
  n int not null default 0,
  primary key (org_id, day)
);
alter table expense_ai_usage enable row level security;
create or replace function expense_ai_count(p_org uuid, p_limit int) returns int language plpgsql security definer set search_path = public as $$
declare v int;
begin
  insert into expense_ai_usage (org_id, day, n) values (p_org, current_date, 1)
  on conflict (org_id, day) do update set n = expense_ai_usage.n + 1 returning n into v;
  if v > p_limit then update expense_ai_usage set n = p_limit where org_id = p_org and day = current_date; return -1; end if;
  return p_limit - v;
end $$;
revoke all on function expense_ai_count(uuid, int) from public, anon, authenticated;
