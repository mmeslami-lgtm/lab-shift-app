-- 74 – Gulf Accounting (30.11.2026): Buchhaltung nur für Firmen in den Golfstaaten (AE, SA, OM, BH, QA, KW).
-- Wunsch: „Rechnungen, Gehaltsabrechnungen und alles, was eine Buchhaltung braucht; E-Rechnung wählbar; Statistik;
--          Titel Gulf Accounting; nur für arabische Länder; erste Version für die VAE.“
-- Produkt „gulf_accounting“ (Admin schaltet es ein – nur wenn organizations.country ein Golfstaat ist).
-- Zugriff: Inhaber und Büro (Gehälter sind vertraulich).
-- Rechnungen: Entwurf frei änderbar; „Ausstellen“ (acc_issue) vergibt die fortlaufende Nummer und sperrt den Inhalt –
-- danach nur noch Zahlung, Storno (void) per Gutschrift, E-Rechnungs-Status.
-- Gehaltslauf je Monat: fester Monatslohn (Grundgehalt + Zulagen), Überstunden/Abzüge, Rückstellung Abfindung (Gratuity).

-- ---------- Produkt ----------
alter table org_products drop constraint if exists org_products_product_check;
alter table org_products add constraint org_products_product_check
  check (product = any (array['lab_planner', 'generic_planner', 'employee_app', 'time_tracking', 'touren', 'inventory', 'gulf_accounting']));

create or replace function acc_gulf_only() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.product = 'gulf_accounting' and new.enabled
     and not exists (select 1 from organizations g where g.id = new.org_id and upper(coalesce(g.country, '')) in ('AE', 'SA', 'OM', 'BH', 'QA', 'KW')) then
    raise exception 'Gulf Accounting gibt es nur für Firmen in den Golfstaaten (AE, SA, OM, BH, QA, KW).' using errcode = 'P0001';
  end if;
  return new;
end $$;
drop trigger if exists trg_acc_gulf_only on org_products;
create trigger trg_acc_gulf_only before insert or update on org_products for each row execute function acc_gulf_only();

create or replace function is_acc_user(o uuid) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from memberships m join organizations g on g.id = m.org_id and g.active
                 where m.user_id = auth.uid() and m.org_id = o and m.role in ('owner', 'office'))
     and org_has_product(o, 'gulf_accounting')
$$;

-- ---------- Einstellungen ----------
create table if not exists acc_settings (
  org_id uuid primary key references organizations(id) on delete cascade,
  legal_name text check (legal_name is null or length(legal_name) <= 160),
  legal_name_ar text check (legal_name_ar is null or length(legal_name_ar) <= 160),
  trn text check (trn is null or trn ~ '^[0-9]{15}$'),                       -- Tax Registration Number (15 Ziffern)
  address text check (address is null or length(address) <= 400),
  address_ar text check (address_ar is null or length(address_ar) <= 400),
  emirate text check (emirate is null or emirate in ('AZ', 'DU', 'SH', 'AJ', 'UQ', 'RK', 'FU')),
  vat_registered boolean not null default true,
  vat_rate numeric(5,2) not null default 5 check (vat_rate between 0 and 30),
  invoice_prefix text not null default 'INV-' check (length(invoice_prefix) <= 12),
  next_invoice_no int not null default 1 check (next_invoice_no between 1 and 99999999),
  credit_prefix text not null default 'CN-' check (length(credit_prefix) <= 12),
  next_credit_no int not null default 1 check (next_credit_no between 1 and 99999999),
  quote_prefix text not null default 'QT-' check (length(quote_prefix) <= 12),
  next_quote_no int not null default 1 check (next_quote_no between 1 and 99999999),
  payment_days int not null default 30 check (payment_days between 0 and 365),
  bank_name text check (bank_name is null or length(bank_name) <= 120),
  iban text check (iban is null or iban ~ '^[A-Z]{2}[0-9A-Z]{13,32}$'),
  swift text check (swift is null or length(swift) <= 11),
  invoice_note text check (invoice_note is null or length(invoice_note) <= 600),
  einvoice_enabled boolean not null default false,                           -- E-Rechnung (Peppol PINT AE) wählbar
  einvoice_asp text check (einvoice_asp is null or length(einvoice_asp) <= 120), -- Accredited Service Provider
  peppol_id text check (peppol_id is null or length(peppol_id) <= 80),
  wps_employer_id text check (wps_employer_id is null or wps_employer_id ~ '^[0-9]{13}$'), -- MOHRE Establishment ID
  wps_routing text check (wps_routing is null or wps_routing ~ '^[0-9]{9}$'),             -- Routing Code der Bank/Agentur
  updated_at timestamptz not null default now()
);

-- ---------- Kunden & Lieferanten ----------
create table if not exists acc_contacts (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(id) on delete cascade,
  kind text not null default 'customer' check (kind in ('customer', 'supplier', 'both')),
  name text not null check (length(btrim(name)) between 1 and 160),
  name_ar text check (name_ar is null or length(name_ar) <= 160),
  trn text check (trn is null or trn ~ '^[0-9]{15}$'),
  email text check (email is null or length(email) <= 160),
  phone text check (phone is null or length(phone) <= 40),
  address text check (address is null or length(address) <= 400),
  emirate text check (emirate is null or emirate in ('AZ', 'DU', 'SH', 'AJ', 'UQ', 'RK', 'FU')),
  country text not null default 'AE' check (country ~ '^[A-Z]{2}$'),
  peppol_id text check (peppol_id is null or length(peppol_id) <= 80),
  payment_days int check (payment_days is null or payment_days between 0 and 365),
  notes text check (notes is null or length(notes) <= 1000),
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create index if not exists acc_contacts_org on acc_contacts(org_id, name);

-- ---------- Rechnungen, Gutschriften, Angebote ----------
create table if not exists acc_docs (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(id) on delete cascade,
  kind text not null default 'invoice' check (kind in ('invoice', 'credit', 'quote')),
  number text,                                                              -- erst beim Ausstellen
  status text not null default 'draft' check (status in ('draft', 'issued', 'paid', 'void')),
  contact_id uuid references acc_contacts(id) on delete restrict,
  issue_date date not null default current_date,
  supply_date date,
  due_date date,
  currency text not null default 'AED' check (currency ~ '^[A-Z]{3}$'),
  fx_rate numeric(12,6) not null default 1 check (fx_rate > 0),              -- 1 Fremdwährung = x AED
  ref_doc_id uuid references acc_docs(id) on delete restrict,                -- Gutschrift → Rechnung
  place_emirate text check (place_emirate is null or place_emirate in ('AZ', 'DU', 'SH', 'AJ', 'UQ', 'RK', 'FU')),
  reverse_charge boolean not null default false,
  notes text check (notes is null or length(notes) <= 1500),
  subtotal numeric(14,2) not null default 0,
  vat_total numeric(14,2) not null default 0,
  total numeric(14,2) not null default 0,
  paid numeric(14,2) not null default 0,
  einv_status text check (einv_status is null or einv_status in ('ready', 'sent', 'accepted', 'rejected')),
  einv_uuid uuid not null default gen_random_uuid(),
  einv_note text check (einv_note is null or length(einv_note) <= 500),
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid(),
  issued_at timestamptz,
  unique (org_id, kind, number)
);
create index if not exists acc_docs_org on acc_docs(org_id, kind, issue_date desc);

create table if not exists acc_doc_lines (
  id uuid primary key default gen_random_uuid(),
  doc_id uuid not null references acc_docs(id) on delete cascade,
  org_id uuid not null references organizations(id) on delete cascade,
  pos int not null default 0,
  description text not null check (length(btrim(description)) between 1 and 500),
  qty numeric(14,3) not null default 1 check (qty > 0),
  unit text check (unit is null or length(unit) <= 20),
  unit_price numeric(14,4) not null default 0 check (unit_price >= 0),
  discount_pct numeric(5,2) not null default 0 check (discount_pct between 0 and 100),
  vat_cat text not null default 'S' check (vat_cat in ('S', 'Z', 'E', 'O')),  -- Standard, Null, Befreit, nicht steuerbar
  vat_rate numeric(5,2) not null default 5 check (vat_rate between 0 and 30),
  net numeric(14,2) not null default 0,
  vat numeric(14,2) not null default 0
);
create index if not exists acc_doc_lines_doc on acc_doc_lines(doc_id, pos);

create table if not exists acc_payments (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(id) on delete cascade,
  doc_id uuid not null references acc_docs(id) on delete cascade,
  pay_date date not null default current_date,
  amount numeric(14,2) not null check (amount > 0),
  method text not null default 'bank' check (method in ('bank', 'cash', 'card', 'cheque', 'other')),
  note text check (note is null or length(note) <= 300),
  created_at timestamptz not null default now()
);
create index if not exists acc_payments_doc on acc_payments(doc_id);

-- ---------- Ausgaben ----------
create table if not exists acc_expenses (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(id) on delete cascade,
  contact_id uuid references acc_contacts(id) on delete set null,
  exp_date date not null default current_date,
  category text not null default 'other' check (length(category) between 1 and 40),
  description text check (description is null or length(description) <= 500),
  ref_no text check (ref_no is null or length(ref_no) <= 60),               -- Belegnummer des Lieferanten
  net numeric(14,2) not null default 0 check (net >= 0),
  vat numeric(14,2) not null default 0 check (vat >= 0),
  total numeric(14,2) not null default 0 check (total >= 0),
  vat_recoverable boolean not null default true,
  reverse_charge boolean not null default false,                            -- Import von Leistungen
  method text not null default 'bank' check (method in ('bank', 'cash', 'card', 'cheque', 'other')),
  has_receipt boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists acc_expenses_org on acc_expenses(org_id, exp_date desc);

create table if not exists acc_receipts (
  expense_id uuid primary key references acc_expenses(id) on delete cascade,
  org_id uuid not null references organizations(id) on delete cascade,
  data text not null check (length(data) < 700000)                          -- verkleinertes Foto/PDF-Bild
);

-- ---------- Gehalt ----------
create table if not exists acc_pay_profiles (
  staff_id uuid primary key references staff(id) on delete cascade,
  org_id uuid not null references organizations(id) on delete cascade,
  basic numeric(12,2) not null default 0 check (basic >= 0),
  housing numeric(12,2) not null default 0 check (housing >= 0),
  transport numeric(12,2) not null default 0 check (transport >= 0),
  other_allow numeric(12,2) not null default 0 check (other_allow >= 0),
  join_date date,
  job_title text check (job_title is null or length(job_title) <= 80),
  mol_id text check (mol_id is null or mol_id ~ '^[0-9]{14}$'),             -- MOHRE Personal ID (WPS)
  emirates_id text check (emirates_id is null or length(emirates_id) <= 20),
  iban text check (iban is null or iban ~ '^[A-Z]{2}[0-9A-Z]{13,32}$'),
  routing text check (routing is null or routing ~ '^[0-9]{9}$'),           -- Routing Code der Bank des Mitarbeiters
  overtime_eligible boolean not null default true,
  active boolean not null default true,
  updated_at timestamptz not null default now()
);

create table if not exists acc_payruns (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(id) on delete cascade,
  year int not null check (year between 2020 and 2100),
  month int not null check (month between 1 and 12),
  status text not null default 'draft' check (status in ('draft', 'final')),
  pay_date date,
  created_at timestamptz not null default now(),
  finalized_at timestamptz,
  unique (org_id, year, month)
);

create table if not exists acc_payslips (
  id uuid primary key default gen_random_uuid(),
  payrun_id uuid not null references acc_payruns(id) on delete cascade,
  org_id uuid not null references organizations(id) on delete cascade,
  staff_id uuid references staff(id) on delete set null,                -- Person gelöscht: Name bleibt im Beleg
  name text not null,
  basic numeric(12,2) not null default 0,
  housing numeric(12,2) not null default 0,
  transport numeric(12,2) not null default 0,
  other_allow numeric(12,2) not null default 0,
  ot_hours numeric(7,2) not null default 0 check (ot_hours >= 0),
  ot_night_hours numeric(7,2) not null default 0 check (ot_night_hours >= 0),
  ot_amount numeric(12,2) not null default 0,
  unpaid_days numeric(5,2) not null default 0 check (unpaid_days between 0 and 31),
  unpaid_amount numeric(12,2) not null default 0,
  bonus numeric(12,2) not null default 0 check (bonus >= 0),
  other_deduction numeric(12,2) not null default 0 check (other_deduction >= 0),
  deduction_note text check (deduction_note is null or length(deduction_note) <= 200),
  gross numeric(12,2) not null default 0,
  net numeric(12,2) not null default 0,
  gratuity_accrual numeric(12,2) not null default 0,
  unique (payrun_id, staff_id)
);

-- ---------- Sperren nach dem Ausstellen / Abschließen ----------
create or replace function acc_doc_guard() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    if old.status <> 'draft' then raise exception 'Ausgestellte Belege können nicht gelöscht werden – bitte Gutschrift erstellen.' using errcode = 'P0001'; end if;
    return old;
  end if;
  if old.status <> 'draft' then
    if (new.kind, new.number, new.contact_id, new.issue_date, new.supply_date, new.due_date, new.currency, new.fx_rate, new.ref_doc_id,
        new.place_emirate, new.reverse_charge, new.subtotal, new.vat_total, new.total, new.org_id)
       is distinct from
       (old.kind, old.number, old.contact_id, old.issue_date, old.supply_date, old.due_date, old.currency, old.fx_rate, old.ref_doc_id,
        old.place_emirate, old.reverse_charge, old.subtotal, old.vat_total, old.total, old.org_id) then
      raise exception 'Ausgestellte Belege sind gesperrt – nur Zahlung, Storno und E-Rechnung sind möglich.' using errcode = 'P0001';
    end if;
    if new.status = 'draft' then raise exception 'Zurück zum Entwurf ist nicht möglich.' using errcode = 'P0001'; end if;
  end if;
  return new;
end $$;
drop trigger if exists trg_acc_doc_guard on acc_docs;
create trigger trg_acc_doc_guard before update or delete on acc_docs for each row execute function acc_doc_guard();

create or replace function acc_line_guard() returns trigger language plpgsql as $$
declare d acc_docs;
begin
  select * into d from acc_docs where id = coalesce(new.doc_id, old.doc_id);
  if found and d.status <> 'draft' then raise exception 'Ausgestellte Belege sind gesperrt.' using errcode = 'P0001'; end if;
  if tg_op <> 'DELETE' then
    if d.org_id is distinct from new.org_id then raise exception 'Falsche Firma.' using errcode = 'P0001'; end if;
    new.net := round(new.qty * new.unit_price * (1 - new.discount_pct / 100), 2);
    new.vat := case when new.vat_cat = 'S' then round(new.net * new.vat_rate / 100, 2) else 0 end;
    return new;
  end if;
  return old;
end $$;
drop trigger if exists trg_acc_line_guard on acc_doc_lines;
create trigger trg_acc_line_guard before insert or update or delete on acc_doc_lines for each row execute function acc_line_guard();

create or replace function acc_slip_guard() returns trigger language plpgsql as $$
declare st text; o uuid;
begin
  if tg_op = 'UPDATE' and new.staff_id is null and old.staff_id is not null and (to_jsonb(new) - 'staff_id') = (to_jsonb(old) - 'staff_id') then return new; end if; -- Person gelöscht
  select status, org_id into st, o from acc_payruns where id = coalesce(new.payrun_id, old.payrun_id);
  if st = 'final' then raise exception 'Der Gehaltslauf ist abgeschlossen.' using errcode = 'P0001'; end if;
  if tg_op <> 'DELETE' then
    if o is distinct from new.org_id then raise exception 'Falsche Firma.' using errcode = 'P0001'; end if;
    if new.staff_id is not null and not exists (select 1 from staff s where s.id = new.staff_id and s.org_id = new.org_id) then raise exception 'Falsche Person.' using errcode = 'P0001'; end if;
    return new;
  end if;
  return old;
end $$;
drop trigger if exists trg_acc_slip_guard on acc_payslips;
create trigger trg_acc_slip_guard before insert or update or delete on acc_payslips for each row execute function acc_slip_guard();

create or replace function acc_run_guard() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' and old.status = 'final' then raise exception 'Abgeschlossene Gehaltsläufe bleiben erhalten.' using errcode = 'P0001'; end if;
  if tg_op = 'UPDATE' and old.status = 'final' and new.status <> 'final' then raise exception 'Der Gehaltslauf ist abgeschlossen.' using errcode = 'P0001'; end if;
  if tg_op = 'UPDATE' and new.status = 'final' and old.status = 'draft' then new.finalized_at := now(); end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
drop trigger if exists trg_acc_run_guard on acc_payruns;
create trigger trg_acc_run_guard before update or delete on acc_payruns for each row execute function acc_run_guard();

-- Zahlungen: „bezahlt“ und Status der Rechnung nachführen
create or replace function acc_pay_sync() returns trigger language plpgsql security definer set search_path = public as $$
declare did uuid := coalesce(new.doc_id, old.doc_id); s numeric; d acc_docs;
begin
  select * into d from acc_docs where id = did;
  if tg_op <> 'DELETE' then
    if d.org_id is distinct from new.org_id then raise exception 'Falsche Firma.' using errcode = 'P0001'; end if;
    if d.status not in ('issued', 'paid') or d.kind <> 'invoice' then raise exception 'Zahlungen nur für ausgestellte Rechnungen.' using errcode = 'P0001'; end if;
  end if;
  select coalesce(sum(amount), 0) into s from acc_payments where doc_id = did;
  update acc_docs set paid = s, status = case when status = 'void' then status when s >= total and total > 0 then 'paid' else 'issued' end where id = did;
  return null;
end $$;
drop trigger if exists trg_acc_pay_sync on acc_payments;
create trigger trg_acc_pay_sync after insert or update or delete on acc_payments for each row execute function acc_pay_sync();

-- Ausstellen: Summen aus den Positionen, fortlaufende Nummer (gesperrte Zeile = keine doppelte Nummer)
create or replace function acc_issue(p_doc uuid) returns text language plpgsql security definer set search_path = public as $$
declare d acc_docs; s acc_settings; n int; num text; sub numeric; vt numeric;
begin
  select * into d from acc_docs where id = p_doc for update;
  if not found or not is_acc_user(d.org_id) then raise exception 'Kein Zugriff.' using errcode = '42501'; end if;
  if d.status <> 'draft' then return d.number; end if;
  if d.contact_id is null and d.kind <> 'quote' then raise exception 'Bitte zuerst einen Kunden wählen.' using errcode = 'P0001'; end if;
  if not exists (select 1 from acc_doc_lines where doc_id = p_doc) then raise exception 'Der Beleg hat keine Positionen.' using errcode = 'P0001'; end if;
  insert into acc_settings(org_id) values (d.org_id) on conflict (org_id) do nothing;
  select * into s from acc_settings where org_id = d.org_id for update;
  select coalesce(sum(net), 0), coalesce(sum(vat), 0) into sub, vt from acc_doc_lines where doc_id = p_doc;
  if d.kind = 'invoice' then n := s.next_invoice_no; num := s.invoice_prefix || lpad(n::text, 5, '0'); update acc_settings set next_invoice_no = n + 1 where org_id = d.org_id;
  elsif d.kind = 'credit' then n := s.next_credit_no; num := s.credit_prefix || lpad(n::text, 5, '0'); update acc_settings set next_credit_no = n + 1 where org_id = d.org_id;
  else n := s.next_quote_no; num := s.quote_prefix || lpad(n::text, 5, '0'); update acc_settings set next_quote_no = n + 1 where org_id = d.org_id;
  end if;
  update acc_docs set number = num, status = 'issued', issued_at = now(), subtotal = sub, vat_total = vt, total = sub + vt,
    due_date = coalesce(due_date, issue_date + coalesce((select payment_days from acc_contacts where id = d.contact_id), s.payment_days)),
    einv_status = case when s.einvoice_enabled and d.kind <> 'quote' then 'ready' else einv_status end
  where id = p_doc;
  return num;
end $$;
grant execute on function acc_issue(uuid) to authenticated;

-- ---------- Rechte ----------
do $$
declare t text;
begin
  foreach t in array array['acc_settings', 'acc_contacts', 'acc_docs', 'acc_doc_lines', 'acc_payments', 'acc_expenses', 'acc_receipts', 'acc_pay_profiles', 'acc_payruns', 'acc_payslips'] loop
    execute format('alter table %I enable row level security', t);
    execute format('drop policy if exists %I on %I', t || '_rw', t);
    execute format('create policy %I on %I for all to authenticated using (is_acc_user(org_id)) with check (is_acc_user(org_id))', t || '_rw', t);
    execute format('drop trigger if exists trg_trial_guard on %I', t);
    execute format('create trigger trg_trial_guard before insert or update or delete on %I for each row execute function trial_guard()', t);
  end loop;
end $$;

-- Gehaltsprofil nur für Personen derselben Firma
create or replace function acc_profile_guard() returns trigger language plpgsql as $$
begin
  if not exists (select 1 from staff s where s.id = new.staff_id and s.org_id = new.org_id) then raise exception 'Falsche Person.' using errcode = 'P0001'; end if;
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists trg_acc_profile_guard on acc_pay_profiles;
create trigger trg_acc_profile_guard before insert or update on acc_pay_profiles for each row execute function acc_profile_guard();
