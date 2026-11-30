-- 75 – Gulf Accounting: Abzüge im Gehalt (30.11.2026)
-- Wunsch: „Deductions für Payroll – alle drei bauen“: (1) mehrere Abzüge je Gehaltszettel mit Art (Vorschuss/Darlehen, Strafe,
-- Rente, Sonstiges), (2) Vorschuss/Darlehen mit automatischer Monatsrate, (3) Rente GPSSA für Emiratis (neues Gesetz 2023: 11 % AN,
-- 15 % AG – 12,5 % bei Beitragsgehalt < 20.000 AED; altes Gesetz 1999: 5 % AN, 12,5 % AG).
-- acc_payslips.other_deduction bleibt die Summe aller Abzugszeilen (so rechnen Netto, WPS und Berichte weiter).

alter table acc_pay_profiles add column if not exists is_national boolean not null default false;
alter table acc_pay_profiles add column if not exists pension_scheme text not null default 'new' check (pension_scheme in ('new', 'old'));
alter table acc_pay_profiles add column if not exists pension_salary numeric(12,2) check (pension_salary is null or pension_salary >= 0); -- Beitragsgehalt (Januar)

alter table acc_payslips add column if not exists pension_employee numeric(12,2) not null default 0;
alter table acc_payslips add column if not exists pension_employer numeric(12,2) not null default 0;

create table if not exists acc_loans (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(id) on delete cascade,
  staff_id uuid not null references staff(id) on delete cascade,
  kind text not null default 'advance' check (kind in ('advance', 'loan')),
  label text check (label is null or length(label) <= 120),
  amount numeric(12,2) not null check (amount > 0),
  installment numeric(12,2) not null check (installment > 0),
  given_on date not null default current_date,
  start_year int not null check (start_year between 2020 and 2100),
  start_month int not null check (start_month between 1 and 12),
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create index if not exists acc_loans_org on acc_loans(org_id, staff_id);

create table if not exists acc_payslip_deductions (
  id uuid primary key default gen_random_uuid(),
  payslip_id uuid not null references acc_payslips(id) on delete cascade,
  org_id uuid not null references organizations(id) on delete cascade,
  kind text not null default 'other' check (kind in ('loan', 'fine', 'pension', 'other')),
  label text check (label is null or length(label) <= 120),
  amount numeric(12,2) not null check (amount >= 0),
  loan_id uuid references acc_loans(id) on delete set null,
  pos int not null default 0
);
create index if not exists acc_payslip_deductions_slip on acc_payslip_deductions(payslip_id);
create index if not exists acc_payslip_deductions_loan on acc_payslip_deductions(loan_id);

-- gesperrt, sobald der Gehaltslauf abgeschlossen ist; nur eigene Firma
create or replace function acc_ded_guard() returns trigger language plpgsql as $$
declare st text; o uuid;
begin
  select r.status, r.org_id into st, o from acc_payslips s join acc_payruns r on r.id = s.payrun_id where s.id = coalesce(new.payslip_id, old.payslip_id);
  if tg_op = 'UPDATE' and new.loan_id is null and old.loan_id is not null and (to_jsonb(new) - 'loan_id') = (to_jsonb(old) - 'loan_id') then return new; end if; -- Darlehen gelöscht
  if st = 'final' then raise exception 'Der Gehaltslauf ist abgeschlossen.' using errcode = 'P0001'; end if;
  if tg_op <> 'DELETE' then
    if o is distinct from new.org_id then raise exception 'Falsche Firma.' using errcode = 'P0001'; end if;
    if new.loan_id is not null and not exists (select 1 from acc_loans l where l.id = new.loan_id and l.org_id = new.org_id) then raise exception 'Falsches Darlehen.' using errcode = 'P0001'; end if;
    return new;
  end if;
  return old;
end $$;
drop trigger if exists trg_acc_ded_guard on acc_payslip_deductions;
create trigger trg_acc_ded_guard before insert or update or delete on acc_payslip_deductions for each row execute function acc_ded_guard();

create or replace function acc_loan_guard() returns trigger language plpgsql as $$
begin
  if not exists (select 1 from staff s where s.id = new.staff_id and s.org_id = new.org_id) then raise exception 'Falsche Person.' using errcode = 'P0001'; end if;
  return new;
end $$;
drop trigger if exists trg_acc_loan_guard on acc_loans;
create trigger trg_acc_loan_guard before insert or update on acc_loans for each row execute function acc_loan_guard();

do $$
declare t text;
begin
  foreach t in array array['acc_loans', 'acc_payslip_deductions'] loop
    execute format('alter table %I enable row level security', t);
    execute format('drop policy if exists %I on %I', t || '_rw', t);
    execute format('create policy %I on %I for all to authenticated using (is_acc_user(org_id)) with check (is_acc_user(org_id))', t || '_rw', t);
    execute format('drop trigger if exists trg_trial_guard on %I', t);
    execute format('create trigger trg_trial_guard before insert or update or delete on %I for each row execute function trial_guard()', t);
  end loop;
end $$;
