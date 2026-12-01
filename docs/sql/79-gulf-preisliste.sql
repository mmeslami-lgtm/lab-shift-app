-- 79 – Gulf Accounting: Preisliste (01.12.2026)
-- Wunsch: Material „von uns“ kostet extra, „vom Kunden“ nicht; jede Leistungsart (General/Deep/Window cleaning …) hat
-- ihren eigenen Stundenpreis je Person; Pauschalpakete für mehrere Leistungen; Preise legt die Firma selbst fest.
-- Wird beim Übernehmen aus dem Dispatcher (Touren) in die Rechnung vorgeschlagen – jede Zahl bleibt von Hand änderbar.

-- 1) Stundenpreis je Leistungsart und Person (+ Mindeststunden)
create table if not exists acc_price_rates (
  org_id uuid not null references organizations(id) on delete cascade,
  service_type_id uuid not null references service_types(id) on delete cascade,
  rate numeric(12,2) not null default 0 check (rate >= 0),
  min_hours numeric(6,2) not null default 0 check (min_hours >= 0 and min_hours <= 24),
  updated_at timestamptz not null default now(),
  primary key (org_id, service_type_id)
);

-- 2) Material „von uns“: Aufschlag je Personenstunde oder je Auftrag
alter table acc_settings add column if not exists material_fee numeric(12,2) not null default 0 check (material_fee >= 0);
alter table acc_settings add column if not exists material_mode text not null default 'hour' check (material_mode in ('hour', 'job'));

-- 3) Pakete (Pauschalpreis) – je Auftrag oder je Monat
create table if not exists acc_packages (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(id) on delete cascade,
  name text not null check (length(name) between 1 and 120),
  service_ids uuid[] not null default '{}',
  price numeric(12,2) not null check (price >= 0),
  per text not null default 'job' check (per in ('job', 'month')),
  material_incl boolean not null default false,
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create index if not exists acc_packages_org on acc_packages(org_id);

-- 4) Sonderpreise je Kunde: entweder eigener Stundenpreis für eine Leistung oder ein Paket
create table if not exists acc_customer_prices (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(id) on delete cascade,
  contact_id uuid not null references acc_contacts(id) on delete cascade,
  service_type_id uuid references service_types(id) on delete cascade,
  rate numeric(12,2) check (rate is null or rate >= 0),
  package_id uuid references acc_packages(id) on delete cascade,
  created_at timestamptz not null default now(),
  check ((service_type_id is not null and rate is not null and package_id is null) or (package_id is not null and service_type_id is null and rate is null))
);
create unique index if not exists acc_customer_prices_svc on acc_customer_prices(contact_id, service_type_id) where service_type_id is not null;
create unique index if not exists acc_customer_prices_pkg on acc_customer_prices(contact_id, package_id) where package_id is not null;
create index if not exists acc_customer_prices_org on acc_customer_prices(org_id);

-- alles nur innerhalb der eigenen Firma
create or replace function acc_price_guard() returns trigger language plpgsql as $$
declare sid uuid;
begin
  if tg_table_name = 'acc_price_rates' then
    if not exists (select 1 from service_types s where s.id = new.service_type_id and s.org_id = new.org_id) then raise exception 'Falsche Leistungsart.' using errcode = 'P0001'; end if;
    new.updated_at := now();
  elsif tg_table_name = 'acc_packages' then
    foreach sid in array coalesce(new.service_ids, '{}') loop
      if not exists (select 1 from service_types s where s.id = sid and s.org_id = new.org_id) then raise exception 'Falsche Leistungsart.' using errcode = 'P0001'; end if;
    end loop;
  else
    if not exists (select 1 from acc_contacts c where c.id = new.contact_id and c.org_id = new.org_id) then raise exception 'Falscher Kunde.' using errcode = 'P0001'; end if;
    if new.service_type_id is not null and not exists (select 1 from service_types s where s.id = new.service_type_id and s.org_id = new.org_id) then raise exception 'Falsche Leistungsart.' using errcode = 'P0001'; end if;
    if new.package_id is not null and not exists (select 1 from acc_packages p where p.id = new.package_id and p.org_id = new.org_id) then raise exception 'Falsches Paket.' using errcode = 'P0001'; end if;
  end if;
  return new;
end $$;

do $$
declare t text;
begin
  foreach t in array array['acc_price_rates', 'acc_packages', 'acc_customer_prices'] loop
    execute format('alter table %I enable row level security', t);
    execute format('drop policy if exists %I on %I', t || '_rw', t);
    execute format('create policy %I on %I for all to authenticated using (is_acc_user(org_id)) with check (is_acc_user(org_id))', t || '_rw', t);
    execute format('drop trigger if exists trg_trial_guard on %I', t);
    execute format('create trigger trg_trial_guard before insert or update or delete on %I for each row execute function trial_guard()', t);
    execute format('drop trigger if exists trg_acc_price_guard on %I', t);
    execute format('create trigger trg_acc_price_guard before insert or update on %I for each row execute function acc_price_guard()', t);
  end loop;
end $$;
