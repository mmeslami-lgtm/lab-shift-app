-- 98 – Spesen: Mitarbeitende reichen Belege selbst ein (21.12.2026)
-- Freischaltung in zwei Stufen:
--   1) Plattform-Admin: Funktion „spesen_mitarbeiter“ für die Firma (org_features)
--   2) Inhaber/Leitung: Spesen → Einstellungen → „Wer darf Belege einreichen?“ (expense_settings.submitters)
-- Eingereichte Ausgaben haben status = 'submitted'; erst „Freigeben“ (status = 'approved') zählt im Monatsabschluss.
-- Von der Leitung erfasste Ausgaben sind wie bisher sofort 'approved'.
-- Belege der Mitarbeitenden liegen unter <org>/m/<staff_id>/… im privaten Bucket „spesen“.

-- ---------- Spalten ----------
alter table public.expenses add column if not exists status text not null default 'approved';
alter table public.expenses drop constraint if exists expenses_status_ok;
alter table public.expenses add constraint expenses_status_ok check (status in ('submitted', 'approved', 'rejected'));
alter table public.expenses add column if not exists reject_reason text;
alter table public.expenses drop constraint if exists expenses_reject_reason_len;
alter table public.expenses add constraint expenses_reject_reason_len check (reject_reason is null or length(reject_reason) <= 300);
alter table public.expenses add column if not exists decided_by_name text;
alter table public.expenses add column if not exists decided_at timestamptz;
create index if not exists expenses_org_status on public.expenses(org_id, status);

alter table public.expense_settings add column if not exists submitters uuid[] not null default '{}';

-- ---------- Wer darf einreichen? ----------
create or replace function public.is_spesen_submitter(o uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select org_has_product(o, 'spesen')
     and exists (select 1 from org_features f where f.org_id = o and f.feature = 'spesen_mitarbeiter' and f.enabled)
     and exists (select 1 from organizations g where g.id = o and g.active)
     and my_staff_id(o) is not null
     and exists (select 1 from expense_settings s where s.org_id = o and my_staff_id(o) = any (s.submitters))
$$;
revoke execute on function public.is_spesen_submitter(uuid) from public, anon;
grant execute on function public.is_spesen_submitter(uuid) to authenticated;

-- Einstellungen (Arten, km-Satz) lesen dürfen auch Einreichende
drop policy if exists expense_settings_read_submitter on public.expense_settings;
create policy expense_settings_read_submitter on public.expense_settings for select using (public.is_spesen_submitter(org_id));

-- ---------- Eigene Ausgaben ----------
drop policy if exists expenses_read_own on public.expenses;
create policy expenses_read_own on public.expenses for select
  using (staff_id = public.my_staff_id(org_id) and public.org_has_product(org_id, 'spesen'));
drop policy if exists expenses_ins_own on public.expenses;
create policy expenses_ins_own on public.expenses for insert
  with check (public.is_spesen_submitter(org_id) and staff_id = public.my_staff_id(org_id) and status = 'submitted');
drop policy if exists expenses_upd_own on public.expenses;
create policy expenses_upd_own on public.expenses for update
  using (staff_id = public.my_staff_id(org_id) and status in ('submitted', 'rejected') and public.is_spesen_submitter(org_id))
  with check (staff_id = public.my_staff_id(org_id) and status = 'submitted');
drop policy if exists expenses_del_own on public.expenses;
create policy expenses_del_own on public.expenses for delete
  using (staff_id = public.my_staff_id(org_id) and status in ('submitted', 'rejected'));

-- ---------- Wächter: Status nur durch die Leitung ----------
create or replace function public.expenses_guard() returns trigger language plpgsql security definer set search_path = public as $$
declare mgr boolean := is_spesen_manager(new.org_id) or coalesce(auth.role(), '') = 'service_role';
begin
  if not exists (select 1 from staff where id = new.staff_id and org_id = new.org_id) then raise exception 'expense_staff_org'; end if;
  if expense_month_closed(new.org_id, new.day) then raise exception 'expense_month_closed'; end if;
  if tg_op = 'UPDATE' and expense_month_closed(old.org_id, old.day) then raise exception 'expense_month_closed'; end if;
  new.merchant := nullif(btrim(coalesce(new.merchant, '')), '');
  new.note := nullif(btrim(coalesce(new.note, '')), '');
  new.reject_reason := nullif(btrim(coalesce(new.reject_reason, '')), '');
  if not mgr then
    -- Mitarbeitende: immer „eingereicht“, ohne Entscheidung
    new.status := 'submitted'; new.reject_reason := null; new.decided_by_name := null; new.decided_at := null;
  elsif tg_op = 'INSERT' or new.status is distinct from old.status then
    if new.status in ('approved', 'rejected') and (tg_op = 'UPDATE') then
      new.decided_by_name := inv_who(); new.decided_at := now();
    end if;
    if new.status <> 'rejected' then new.reject_reason := null; end if;
  end if;
  if tg_op = 'INSERT' then
    new.by_user := auth.uid(); new.by_name := inv_who(); new.created_at := now(); new.updated_at := null;
  else
    new.org_id := old.org_id; new.staff_id := case when mgr then new.staff_id else old.staff_id end;
    new.by_user := old.by_user; new.by_name := old.by_name; new.created_at := old.created_at; new.updated_at := now();
  end if;
  return new;
end $$;

-- ---------- Belege der Mitarbeitenden (Ordner <org>/m/<staff_id>/) ----------
drop policy if exists spesen_read_own on storage.objects;
create policy spesen_read_own on storage.objects for select to authenticated
  using (bucket_id = 'spesen' and split_part(name, '/', 2) = 'm'
    and split_part(name, '/', 3) = coalesce(public.my_staff_id(public.inv_path_org(name))::text, '-'));
drop policy if exists spesen_insert_own on storage.objects;
create policy spesen_insert_own on storage.objects for insert to authenticated
  with check (bucket_id = 'spesen' and split_part(name, '/', 2) = 'm'
    and split_part(name, '/', 3) = coalesce(public.my_staff_id(public.inv_path_org(name))::text, '-')
    and public.is_spesen_submitter(public.inv_path_org(name)));
drop policy if exists spesen_delete_own on storage.objects;
create policy spesen_delete_own on storage.objects for delete to authenticated
  using (bucket_id = 'spesen' and split_part(name, '/', 2) = 'm'
    and split_part(name, '/', 3) = coalesce(public.my_staff_id(public.inv_path_org(name))::text, '-')
    and not exists (select 1 from public.expenses x where x.org_id = public.inv_path_org(name) and name = any (x.files) and x.status = 'approved'));
