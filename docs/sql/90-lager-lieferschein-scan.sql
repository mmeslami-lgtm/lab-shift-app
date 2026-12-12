-- 90 · Lager: Lieferscheine scannen, von der KI lesen lassen, bestätigen und geordnet ablegen (12.12.2026)
-- Dateien liegen im privaten Storage-Bucket "lieferscheine" unter <org_id>/<doc_id>/<datei>.
-- Lesen: Lager-Mitglieder der Firma · Hochladen/Ändern: Inhaber, Leitung, Büro (is_inv_manager).
-- Gelöscht wird nichts automatisch (Aufbewahrung entscheidet die Firma).

create table if not exists inv_delivery_docs (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(id) on delete cascade,
  supplier_id uuid references inv_suppliers(id) on delete set null,
  supplier_name text check (supplier_name is null or length(supplier_name) <= 160),
  ls_no text check (ls_no is null or length(ls_no) <= 120),
  ls_date date,
  order_id uuid references inv_orders(id) on delete set null,
  files text[] not null default '{}',
  ai jsonb,
  ai_at timestamptz,
  status text not null default 'draft' check (status in ('draft', 'confirmed')),
  note text check (note is null or length(note) <= 1000),
  created_at timestamptz not null default now(),
  by_user uuid, by_name text,
  confirmed_at timestamptz, confirmed_by_name text
);
create index if not exists inv_delivery_docs_org on inv_delivery_docs(org_id, created_at desc);
create index if not exists inv_delivery_docs_sup on inv_delivery_docs(supplier_id, ls_date desc);
alter table inv_delivery_docs enable row level security;
drop policy if exists inv_delivery_docs_read on inv_delivery_docs;
create policy inv_delivery_docs_read on inv_delivery_docs for select using (is_inv_member(org_id) or is_platform_admin());
drop policy if exists inv_delivery_docs_ins on inv_delivery_docs;
create policy inv_delivery_docs_ins on inv_delivery_docs for insert with check (is_inv_manager(org_id));
drop policy if exists inv_delivery_docs_upd on inv_delivery_docs;
create policy inv_delivery_docs_upd on inv_delivery_docs for update using (is_inv_manager(org_id)) with check (is_inv_manager(org_id));
-- nur Entwürfe (noch nicht bestätigt) dürfen gelöscht werden
drop policy if exists inv_delivery_docs_del on inv_delivery_docs;
create policy inv_delivery_docs_del on inv_delivery_docs for delete using (is_inv_manager(org_id) and status = 'draft');

create or replace function inv_delivery_docs_guard() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.supplier_id is not null and not exists (select 1 from inv_suppliers where id = new.supplier_id and org_id = new.org_id) then raise exception 'inv_item_org'; end if;
  if new.order_id is not null and not exists (select 1 from inv_orders where id = new.order_id and org_id = new.org_id) then raise exception 'inv_item_org'; end if;
  new.ls_no := nullif(btrim(coalesce(new.ls_no, '')), '');
  new.supplier_name := nullif(btrim(coalesce(new.supplier_name, '')), '');
  if tg_op = 'INSERT' then
    new.by_user := auth.uid(); new.by_name := inv_who(); new.created_at := now(); new.status := 'draft';
    new.confirmed_at := null; new.confirmed_by_name := null;
  else
    new.org_id := old.org_id; new.by_user := old.by_user; new.by_name := old.by_name; new.created_at := old.created_at;
    if new.status = 'confirmed' and old.status <> 'confirmed' then new.confirmed_at := now(); new.confirmed_by_name := inv_who(); end if;
    if new.status = 'draft' and old.status = 'confirmed' then raise exception 'inv_doc_confirmed'; end if;
  end if;
  return new;
end $$;
drop trigger if exists trg_inv_delivery_docs_guard on inv_delivery_docs;
create trigger trg_inv_delivery_docs_guard before insert or update on inv_delivery_docs for each row execute function inv_delivery_docs_guard();
drop trigger if exists trg_trial_guard on inv_delivery_docs;
create trigger trg_trial_guard before insert or update or delete on inv_delivery_docs for each row execute function trial_guard();

-- Wareneingang ↔ gescannter Lieferschein
alter table inv_moves add column if not exists doc_id uuid references inv_delivery_docs(id) on delete set null;
create index if not exists inv_moves_doc on inv_moves(doc_id);

create or replace function inv_doc_attach(p_doc uuid, p_moves uuid[]) returns jsonb
language plpgsql security definer set search_path = public as $$
declare d inv_delivery_docs; n int;
begin
  select * into d from inv_delivery_docs where id = p_doc;
  if d.id is null or not is_inv_manager(d.org_id) then raise exception 'Keine Berechtigung'; end if;
  if coalesce(array_length(p_moves, 1), 0) = 0 then return jsonb_build_object('ok', true, 'n', 0); end if;
  select count(*) into n from inv_moves where id = any(p_moves) and org_id = d.org_id and kind = 'in';
  if n <> (select count(distinct x) from unnest(p_moves) x) then raise exception 'inv_moves_invalid'; end if;
  update inv_moves set doc_id = d.id, delivery_note = coalesce(delivery_note, d.ls_no) where id = any(p_moves);
  return jsonb_build_object('ok', true, 'n', n);
end $$;
revoke all on function inv_doc_attach(uuid, uuid[]) from public, anon;
grant execute on function inv_doc_attach(uuid, uuid[]) to authenticated;

-- Storage: privater Bucket, Pfad beginnt mit der org_id
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('lieferscheine', 'lieferscheine', false, 20971520, array['application/pdf', 'image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

create or replace function inv_path_org(p text) returns uuid language plpgsql immutable as $$
begin return split_part(p, '/', 1)::uuid; exception when others then return null; end $$;

drop policy if exists lieferscheine_read on storage.objects;
create policy lieferscheine_read on storage.objects for select to authenticated
  using (bucket_id = 'lieferscheine' and is_inv_member(public.inv_path_org(name)));
drop policy if exists lieferscheine_insert on storage.objects;
create policy lieferscheine_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'lieferscheine' and is_inv_manager(public.inv_path_org(name)));
drop policy if exists lieferscheine_delete on storage.objects;
create policy lieferscheine_delete on storage.objects for delete to authenticated
  using (bucket_id = 'lieferscheine' and is_inv_manager(public.inv_path_org(name))
    and exists (select 1 from public.inv_delivery_docs x where x.id::text = split_part(name, '/', 2) and x.status = 'draft'));
