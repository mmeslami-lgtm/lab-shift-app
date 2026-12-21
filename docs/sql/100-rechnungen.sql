-- 100 – Rechnungen Deutschland mit E-Rechnung (XRechnung + ZUGFeRD) (21.12.2026)
-- Eigenes Produkt „rechnungen“ (Admin), Menüpunkt in Touren; geht auch ohne Touren.
-- GoBD: ausgestellte Belege sind unveränderbar, Korrektur nur per Gutschrift; Nummern lückenlos je Jahr und Art.
-- Ausstellen nur über re_issue() (rechnet Summen auf dem Server nach, vergibt die Nummer, friert Firma/Kunde ein).

alter table public.org_products drop constraint if exists org_products_product_check;
alter table public.org_products add constraint org_products_product_check
  check (product = any (array['lab_planner', 'generic_planner', 'employee_app', 'time_tracking', 'touren', 'inventory', 'gulf_accounting',
                              'inv_purchasing', 'inv_docs_ai', 'ai_assistant', 'spesen', 'rechnungen']));

create or replace function public.is_re_user(o uuid) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from memberships m join organizations g on g.id = m.org_id and g.active
                 where m.user_id = auth.uid() and m.org_id = o and m.role in ('owner', 'supervisor', 'office'))
     and org_has_product(o, 'rechnungen')
$$;
revoke execute on function public.is_re_user(uuid) from public, anon;
grant execute on function public.is_re_user(uuid) to authenticated;

-- ---------- Firma (Absender) ----------
create table if not exists public.re_settings (
  org_id uuid primary key references public.organizations(id) on delete cascade,
  legal_name text, street text, zip text, city text, country text not null default 'DE',
  vat_id text, tax_number text, kleinunternehmer boolean not null default false,
  contact_name text, phone text, email text,
  iban text, bic text, account_holder text,
  payment_days int not null default 14 check (payment_days between 0 and 365),
  inv_prefix text not null default 'RE-' check (length(inv_prefix) <= 12),
  cr_prefix text not null default 'GS-' check (length(cr_prefix) <= 12),
  footer_note text check (footer_note is null or length(footer_note) <= 500),
  updated_at timestamptz not null default now()
);

-- ---------- Kunden (Rechnungsempfänger) ----------
create table if not exists public.re_contacts (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  name text not null check (length(name) between 1 and 200),
  contact_name text, street text, zip text, city text, country text not null default 'DE',
  email text, vat_id text, leitweg_id text, buyer_reference text,
  payment_days int check (payment_days is null or payment_days between 0 and 365),
  touren_customer_id uuid references public.customers(id) on delete set null,
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create unique index if not exists re_contacts_touren on public.re_contacts(org_id, touren_customer_id) where touren_customer_id is not null;

-- ---------- Preise je Leistung (optional je Kunde) ----------
create table if not exists public.re_prices (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  service_type_id uuid not null references public.service_types(id) on delete cascade,
  customer_id uuid references public.customers(id) on delete cascade,
  unit text not null default 'HUR' check (unit in ('HUR', 'LS', 'DAY', 'H87', 'C62', 'KMT', 'MTK')),
  price numeric(12, 2) not null check (price >= 0),
  per_person boolean not null default true,
  created_at timestamptz not null default now()
);
create unique index if not exists re_prices_uni on public.re_prices(org_id, service_type_id, customer_id) nulls not distinct;

-- ---------- Belege ----------
create table if not exists public.re_docs (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  kind text not null default 'invoice' check (kind in ('invoice', 'credit')),
  number text, status text not null default 'draft' check (status in ('draft', 'issued')),
  contact_id uuid references public.re_contacts(id) on delete restrict,
  buyer jsonb, seller jsonb,
  issue_date date, service_from date, service_to date, due_date date,
  buyer_reference text, leitweg_id text,
  vat_mode text not null default 'standard' check (vat_mode in ('standard', 'klein', 'rc')),
  ref_doc_id uuid references public.re_docs(id) on delete restrict,
  notes text check (notes is null or length(notes) <= 1000),
  subtotal numeric(12, 2) not null default 0, vat_total numeric(12, 2) not null default 0, total numeric(12, 2) not null default 0,
  paid numeric(12, 2) not null default 0,
  created_at timestamptz not null default now(), created_by uuid,
  issued_at timestamptz, issued_by_name text
);
create unique index if not exists re_docs_number on public.re_docs(org_id, number) where number is not null;
create index if not exists re_docs_org on public.re_docs(org_id, status, issue_date);

create table if not exists public.re_lines (
  id uuid primary key default gen_random_uuid(),
  doc_id uuid not null references public.re_docs(id) on delete cascade,
  org_id uuid not null references public.organizations(id) on delete cascade,
  pos int not null default 0,
  description text not null check (length(description) between 1 and 500),
  qty numeric(12, 4) not null default 1,
  unit text not null default 'HUR' check (unit in ('HUR', 'LS', 'DAY', 'H87', 'C62', 'KMT', 'MTK')),
  unit_price numeric(12, 2) not null default 0,
  vat_rate numeric(5, 2) not null default 19 check (vat_rate in (0, 7, 19)),
  touren_job_id uuid references public.jobs(id) on delete set null
);
create index if not exists re_lines_doc on public.re_lines(doc_id);
create index if not exists re_lines_job on public.re_lines(touren_job_id) where touren_job_id is not null;

create table if not exists public.re_payments (
  id uuid primary key default gen_random_uuid(),
  doc_id uuid not null references public.re_docs(id) on delete cascade,
  org_id uuid not null references public.organizations(id) on delete cascade,
  pay_date date not null default current_date,
  amount numeric(12, 2) not null check (amount > 0),
  note text check (note is null or length(note) <= 200),
  by_name text, created_at timestamptz not null default now()
);

create table if not exists public.re_counters (
  org_id uuid not null references public.organizations(id) on delete cascade,
  kind text not null, year int not null, last int not null default 0,
  primary key (org_id, kind, year)
);

-- ---------- Rechte ----------
alter table public.re_settings enable row level security;
alter table public.re_contacts enable row level security;
alter table public.re_prices enable row level security;
alter table public.re_docs enable row level security;
alter table public.re_lines enable row level security;
alter table public.re_payments enable row level security;
alter table public.re_counters enable row level security; -- nur re_issue() (security definer)
do $$ declare t text; begin
  foreach t in array array['re_settings', 're_contacts', 're_prices', 're_docs', 're_lines', 're_payments'] loop
    execute format('drop policy if exists %1$s_rw on public.%1$s', t);
    execute format('create policy %1$s_rw on public.%1$s for all using (public.is_re_user(org_id) or public.is_platform_admin()) with check (public.is_re_user(org_id))', t);
  end loop;
end $$;

-- ---------- Wächter ----------
create or replace function public.re_docs_guard() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'DELETE' then
    if old.status <> 'draft' then raise exception 're_doc_issued'; end if;
    return old;
  end if;
  if tg_op = 'INSERT' then
    new.status := 'draft'; new.number := null; new.paid := 0; new.buyer := null; new.seller := null;
    new.issued_at := null; new.issued_by_name := null; new.created_at := now(); new.created_by := auth.uid();
    if new.ref_doc_id is not null and not exists (select 1 from re_docs r where r.id = new.ref_doc_id and r.org_id = new.org_id and r.kind = 'invoice' and r.status = 'issued') then
      raise exception 're_ref_invalid';
    end if;
    return new;
  end if;
  new.org_id := old.org_id; new.created_at := old.created_at; new.created_by := old.created_by;
  if old.status = 'issued' then
    if (to_jsonb(new) - 'paid') is distinct from (to_jsonb(old) - 'paid') then raise exception 're_doc_issued'; end if;
    return new;
  end if;
  if new.status = 'issued' and coalesce(current_setting('re.issuing', true), '') <> 'on' then raise exception 're_issue_only'; end if;
  if coalesce(current_setting('re.issuing', true), '') <> 'on' then
    new.number := old.number; new.paid := old.paid; new.buyer := old.buyer; new.seller := old.seller; new.issued_at := old.issued_at; new.issued_by_name := old.issued_by_name;
  end if;
  return new;
end $$;
drop trigger if exists trg_re_docs_guard on public.re_docs;
create trigger trg_re_docs_guard before insert or update or delete on public.re_docs for each row execute function public.re_docs_guard();

create or replace function public.re_lines_guard() returns trigger language plpgsql security definer set search_path = public as $$
declare d re_docs; r record;
begin
  select * into d from re_docs where id = coalesce(new.doc_id, old.doc_id);
  if d.status <> 'draft' and coalesce(current_setting('re.issuing', true), '') <> 'on' then
    -- Zeilen eines ausgestellten Belegs bleiben (nur das Löschen des ganzen Entwurfs per Kaskade ist erlaubt)
    raise exception 're_doc_issued';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  new.org_id := d.org_id;
  if new.touren_job_id is not null then
    if not exists (select 1 from jobs j where j.id = new.touren_job_id and j.org_id = d.org_id) then raise exception 're_job_org'; end if;
    if d.kind = 'invoice' then
      select x.number, x.status into r from re_lines l join re_docs x on x.id = l.doc_id
       where l.touren_job_id = new.touren_job_id and x.kind = 'invoice' and l.doc_id <> new.doc_id limit 1;
      if found then raise exception 're_job_billed:%', coalesce(r.number, 'Entwurf'); end if;
    end if;
  end if;
  return new;
end $$;
drop trigger if exists trg_re_lines_guard on public.re_lines;
create trigger trg_re_lines_guard before insert or update or delete on public.re_lines for each row execute function public.re_lines_guard();

create or replace function public.re_payments_sync() returns trigger language plpgsql security definer set search_path = public as $$
declare did uuid := coalesce(new.doc_id, old.doc_id);
begin
  if tg_op = 'INSERT' then
    if not exists (select 1 from re_docs where id = new.doc_id and status = 'issued' and org_id = new.org_id) then raise exception 're_pay_draft'; end if;
    new.by_name := inv_who(); new.created_at := now();
    return new;
  end if;
  return old;
end $$;
create or replace function public.re_payments_after() returns trigger language plpgsql security definer set search_path = public as $$
declare did uuid := coalesce(new.doc_id, old.doc_id);
begin
  update re_docs set paid = coalesce((select sum(amount) from re_payments where doc_id = did), 0) where id = did;
  return null;
end $$;
drop trigger if exists trg_re_payments_sync on public.re_payments;
create trigger trg_re_payments_sync before insert on public.re_payments for each row execute function public.re_payments_sync();
drop trigger if exists trg_re_payments_after on public.re_payments;
create trigger trg_re_payments_after after insert or delete on public.re_payments for each row execute function public.re_payments_after();

do $$ declare t text; begin
  foreach t in array array['re_settings', 're_contacts', 're_prices', 're_docs', 're_lines', 're_payments'] loop
    execute format('drop trigger if exists trg_trial_guard on public.%I', t);
    execute format('create trigger trg_trial_guard before insert or update or delete on public.%I for each row execute function public.trial_guard()', t);
  end loop;
end $$;

-- ---------- Ausstellen ----------
create or replace function public.re_issue(p_doc uuid) returns text language plpgsql security definer set search_path = public as $$
declare d re_docs; s re_settings; c re_contacts; n int; y int; num text; sub numeric := 0; vat numeric := 0; g record; miss text[] := '{}'; cno int;
begin
  select * into d from re_docs where id = p_doc for update;
  if not found or not is_re_user(d.org_id) then raise exception 're_no_access' using errcode = '42501'; end if;
  if d.status <> 'draft' then return d.number; end if;
  select * into s from re_settings where org_id = d.org_id;
  select * into c from re_contacts where id = d.contact_id and org_id = d.org_id;
  if s.org_id is null then miss := array_append(miss, 'Firmendaten'::text); else
    if coalesce(btrim(s.legal_name), '') = '' then miss := array_append(miss, 'Firma: Name'::text); end if;
    if coalesce(btrim(s.street), '') = '' or coalesce(btrim(s.zip), '') = '' or coalesce(btrim(s.city), '') = '' then miss := array_append(miss, 'Firma: Anschrift'::text); end if;
    if coalesce(btrim(s.vat_id), '') = '' and coalesce(btrim(s.tax_number), '') = '' then miss := array_append(miss, 'Firma: USt-IdNr. oder Steuernummer'::text); end if;
    if coalesce(btrim(s.contact_name), '') = '' or coalesce(btrim(s.phone), '') = '' or coalesce(btrim(s.email), '') = '' then miss := array_append(miss, 'Firma: Ansprechpartner, Telefon, E-Mail'::text); end if;
    if coalesce(btrim(s.iban), '') = '' then miss := array_append(miss, 'Firma: IBAN'::text); end if;
  end if;
  if c.id is null then miss := array_append(miss, 'Kunde'::text); else
    if coalesce(btrim(c.street), '') = '' or coalesce(btrim(c.zip), '') = '' or coalesce(btrim(c.city), '') = '' then miss := array_append(miss, 'Kunde: Anschrift'::text); end if;
    if coalesce(btrim(c.email), '') = '' then miss := array_append(miss, 'Kunde: E-Mail'::text); end if;
    if d.vat_mode = 'rc' and coalesce(btrim(c.vat_id), '') = '' then miss := array_append(miss, 'Kunde: USt-IdNr.'::text); end if;
  end if;
  if d.service_from is null and d.service_to is null then miss := array_append(miss, 'Leistungsdatum'::text); end if;
  if not exists (select 1 from re_lines where doc_id = p_doc) then miss := array_append(miss, 'Positionen'::text); end if;
  if d.kind = 'credit' and d.ref_doc_id is null then miss := array_append(miss, 'Bezug auf eine Rechnung'::text); end if;
  if array_length(miss, 1) > 0 then raise exception 're_missing:%', array_to_string(miss, ', ') using errcode = 'P0001'; end if;
  -- Summen wie lib/eRechnung.js: Netto je Zeile gerundet, USt je Satz auf die Summe
  for g in select case when d.vat_mode = 'standard' then l.vat_rate else 0 end rate, sum(round(l.qty * l.unit_price, 2)) base
           from re_lines l where l.doc_id = p_doc group by 1 loop
    sub := sub + g.base; vat := vat + round(g.base * g.rate / 100, 2);
  end loop;
  y := extract(year from coalesce(d.issue_date, current_date))::int;
  insert into re_counters(org_id, kind, year, last) values (d.org_id, d.kind, y, 1)
    on conflict (org_id, kind, year) do update set last = re_counters.last + 1 returning last into n;
  num := (case when d.kind = 'credit' then s.cr_prefix else s.inv_prefix end) || y || '-' || lpad(n::text, 4, '0');
  select customer_no into cno from customers where id = c.touren_customer_id;
  perform set_config('re.issuing', 'on', true);
  update re_docs set status = 'issued', number = num,
    issue_date = coalesce(d.issue_date, current_date),
    due_date = case when d.kind = 'invoice' then coalesce(d.due_date, coalesce(d.issue_date, current_date) + coalesce(c.payment_days, s.payment_days)) else null end,
    subtotal = sub, vat_total = vat, total = sub + vat,
    seller = to_jsonb(s) - 'org_id' - 'updated_at',
    buyer = (to_jsonb(c) - 'org_id' - 'created_at' - 'active') || jsonb_build_object('customer_no', cno),
    issued_at = now(), issued_by_name = inv_who()
  where id = p_doc;
  perform set_config('re.issuing', '', true);
  return num;
end $$;
revoke execute on function public.re_issue(uuid) from public, anon;
grant execute on function public.re_issue(uuid) to authenticated;
