-- 99 – Spesen-Erstattung mit dem Gehalt (Gulf Accounting, 21.12.2026)
-- Freigegebene Spesen werden beim Gehaltslauf automatisch der Person erstattet (acc_payslips.reimb, zählt zum Netto,
-- nicht zum Gehalt/Abfindung). Jede Ausgabe merkt sich den Gehaltszettel (expenses.reimbursed_slip) → nie doppelt.
-- Entwurf des Gehaltslaufs gelöscht → Verknüpfung fällt weg (on delete set null), die Spesen kommen in den nächsten Lauf.
-- Nach dem Abschluss des Gehaltslaufs ist eine erstattete Ausgabe gesperrt.

alter table public.acc_payslips add column if not exists reimb numeric(12, 2) not null default 0;
alter table public.acc_payslips drop constraint if exists acc_payslips_reimb_ok;
alter table public.acc_payslips add constraint acc_payslips_reimb_ok check (reimb >= 0 and reimb < 10000000);

alter table public.expenses add column if not exists reimbursed_slip uuid references public.acc_payslips(id) on delete set null;
create index if not exists expenses_reimbursed_slip on public.expenses(reimbursed_slip);

create or replace function public.expense_slip_final(p_slip uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from acc_payslips s join acc_payruns r on r.id = s.payrun_id where s.id = p_slip and r.status = 'final')
$$;
revoke execute on function public.expense_slip_final(uuid) from public, anon;
grant execute on function public.expense_slip_final(uuid) to authenticated;

create or replace function public.expenses_guard() returns trigger language plpgsql security definer set search_path = public as $$
declare mgr boolean := is_spesen_manager(new.org_id) or coalesce(auth.role(), '') = 'service_role';
begin
  -- Nur die Erstattungs-Verknüpfung ändert sich (Gehaltslauf): auch in einem abgeschlossenen Spesen-Monat erlaubt,
  -- aber nicht mehr, wenn der Gehaltslauf schon abgeschlossen ist.
  if tg_op = 'UPDATE' and (to_jsonb(new) - 'reimbursed_slip' - 'updated_at') = (to_jsonb(old) - 'reimbursed_slip' - 'updated_at') then
    if old.reimbursed_slip is not null and new.reimbursed_slip is distinct from old.reimbursed_slip and expense_slip_final(old.reimbursed_slip) then
      raise exception 'expense_reimbursed';
    end if;
    if new.reimbursed_slip is not null and new.status <> 'approved' then raise exception 'expense_not_approved'; end if;
    return new;
  end if;
  if tg_op = 'UPDATE' and old.reimbursed_slip is not null and expense_slip_final(old.reimbursed_slip) then raise exception 'expense_reimbursed'; end if;
  if not exists (select 1 from staff where id = new.staff_id and org_id = new.org_id) then raise exception 'expense_staff_org'; end if;
  if expense_month_closed(new.org_id, new.day) then raise exception 'expense_month_closed'; end if;
  if tg_op = 'UPDATE' and expense_month_closed(old.org_id, old.day) then raise exception 'expense_month_closed'; end if;
  new.merchant := nullif(btrim(coalesce(new.merchant, '')), '');
  new.note := nullif(btrim(coalesce(new.note, '')), '');
  new.reject_reason := nullif(btrim(coalesce(new.reject_reason, '')), '');
  if not mgr then
    new.status := 'submitted'; new.reject_reason := null; new.decided_by_name := null; new.decided_at := null;
  elsif tg_op = 'INSERT' or new.status is distinct from old.status then
    if new.status in ('approved', 'rejected') and (tg_op = 'UPDATE') then
      new.decided_by_name := inv_who(); new.decided_at := now();
    end if;
    if new.status <> 'rejected' then new.reject_reason := null; end if;
  end if;
  if tg_op = 'INSERT' then
    new.by_user := auth.uid(); new.by_name := inv_who(); new.created_at := now(); new.updated_at := null; new.reimbursed_slip := null;
  else
    new.org_id := old.org_id; new.staff_id := case when mgr then new.staff_id else old.staff_id end;
    new.by_user := old.by_user; new.by_name := old.by_name; new.created_at := old.created_at; new.updated_at := now();
    if new.status <> 'approved' then new.reimbursed_slip := null; end if; -- Freigabe zurückgenommen → nicht erstatten
  end if;
  return new;
end $$;

-- Löschen einer schon mit abgeschlossenem Gehalt erstatteten Ausgabe verhindern
create or replace function public.expenses_del_guard() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if old.reimbursed_slip is not null and expense_slip_final(old.reimbursed_slip) then raise exception 'expense_reimbursed'; end if;
  return old;
end $$;
drop trigger if exists trg_expenses_del_guard on public.expenses;
create trigger trg_expenses_del_guard before delete on public.expenses for each row execute function public.expenses_del_guard();
