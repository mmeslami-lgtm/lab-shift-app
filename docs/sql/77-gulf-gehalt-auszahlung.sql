-- 77 – Gulf Accounting: Auszahlung des Gehalts (30.11.2026)
-- Wunsch: „Was, wenn die Firma von Hand bezahlen will?“ + „ein Blatt für Barzahlung drucken, das der Mitarbeiter unterschreibt“.
-- Zahlart je Person (WPS, Überweisung, bar, Scheck) und je Gehaltszettel „bezahlt am / Scheck-Nr.“.
-- „Bezahlt“ darf auch nach dem Abschließen des Gehaltslaufs eingetragen werden (sonst bleibt alles gesperrt).

alter table acc_pay_profiles add column if not exists pay_method text not null default 'wps' check (pay_method in ('wps', 'bank', 'cash', 'cheque'));
alter table acc_payslips add column if not exists pay_method text not null default 'wps' check (pay_method in ('wps', 'bank', 'cash', 'cheque'));
alter table acc_payslips add column if not exists paid_on date;
alter table acc_payslips add column if not exists paid_ref text check (paid_ref is null or length(paid_ref) <= 60);

create or replace function acc_slip_guard() returns trigger language plpgsql as $$
declare st text; o uuid;
begin
  if tg_op = 'UPDATE' and new.staff_id is null and old.staff_id is not null and (to_jsonb(new) - 'staff_id') = (to_jsonb(old) - 'staff_id') then return new; end if; -- Person gelöscht
  select status, org_id into st, o from acc_payruns where id = coalesce(new.payrun_id, old.payrun_id);
  if st = 'final' then
    -- nach dem Abschließen: nur Auszahlung (Zahlart, bezahlt am, Scheck-Nr.)
    if tg_op = 'UPDATE' and (to_jsonb(new) - 'pay_method' - 'paid_on' - 'paid_ref') = (to_jsonb(old) - 'pay_method' - 'paid_on' - 'paid_ref') then return new; end if;
    raise exception 'Der Gehaltslauf ist abgeschlossen.' using errcode = 'P0001';
  end if;
  if tg_op <> 'DELETE' then
    if o is distinct from new.org_id then raise exception 'Falsche Firma.' using errcode = 'P0001'; end if;
    if new.staff_id is not null and not exists (select 1 from staff s where s.id = new.staff_id and s.org_id = new.org_id) then raise exception 'Falsche Person.' using errcode = 'P0001'; end if;
    return new;
  end if;
  return old;
end $$;
