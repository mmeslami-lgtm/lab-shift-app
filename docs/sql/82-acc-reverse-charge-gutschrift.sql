-- 82 – Gulf Accounting (06.12.2026)
-- 1) Reverse Charge auf Verkaufsbelegen: keine MwSt auf den Positionen (Empfänger meldet sie) – vorher wurden 5 % trotzdem berechnet.
-- 2) Gutschriften zu einer Rechnung dürfen zusammen nicht höher sein als die Rechnung.
create or replace function public.acc_line_guard()
returns trigger language plpgsql as $$
declare d acc_docs;
begin
  if tg_op = 'UPDATE' and new.touren_job_id is null and old.touren_job_id is not null and (to_jsonb(new) - 'touren_job_id') = (to_jsonb(old) - 'touren_job_id') then return new; end if; -- Touren-Auftrag gelöscht
  select * into d from acc_docs where id = coalesce(new.doc_id, old.doc_id);
  if found and d.status <> 'draft' then raise exception 'Ausgestellte Belege sind gesperrt.' using errcode = 'P0001'; end if;
  if tg_op <> 'DELETE' then
    if d.org_id is distinct from new.org_id then raise exception 'Falsche Firma.' using errcode = 'P0001'; end if;
    if new.touren_job_id is not null and not exists (select 1 from jobs j where j.id = new.touren_job_id and j.org_id = new.org_id) then raise exception 'Falscher Auftrag.' using errcode = 'P0001'; end if;
    new.net := round(new.qty * new.unit_price * (1 - new.discount_pct / 100), 2);
    new.vat := case when new.vat_cat = 'S' and not coalesce(d.reverse_charge, false) then round(new.net * new.vat_rate / 100, 2) else 0 end;
    return new;
  end if;
  return old;
end $$;

create or replace function public.acc_issue(p_doc uuid)
returns text language plpgsql security definer set search_path = public as $$
declare d acc_docs; s acc_settings; n int; num text; sub numeric; vt numeric; inv acc_docs; used numeric;
begin
  select * into d from acc_docs where id = p_doc for update;
  if not found or not is_acc_user(d.org_id) then raise exception 'Kein Zugriff.' using errcode = '42501'; end if;
  if d.status <> 'draft' then return d.number; end if;
  if d.contact_id is null and d.kind <> 'quote' then raise exception 'Bitte zuerst einen Kunden wählen.' using errcode = 'P0001'; end if;
  if not exists (select 1 from acc_doc_lines where doc_id = p_doc) then raise exception 'Der Beleg hat keine Positionen.' using errcode = 'P0001'; end if;
  insert into acc_settings(org_id) values (d.org_id) on conflict (org_id) do nothing;
  select * into s from acc_settings where org_id = d.org_id for update;
  select coalesce(sum(net), 0), coalesce(sum(case when d.reverse_charge then 0 else vat end), 0) into sub, vt from acc_doc_lines where doc_id = p_doc;
  if d.kind = 'credit' and d.ref_doc_id is not null then
    select * into inv from acc_docs where id = d.ref_doc_id for update;
    select coalesce(sum(total), 0) into used from acc_docs
     where ref_doc_id = d.ref_doc_id and kind = 'credit' and id <> d.id and status not in ('draft', 'void');
    if used + sub + vt > inv.total + 0.005 then
      raise exception 'Die Gutschriften wären zusammen höher als die Rechnung (höchstens noch %).', greatest(inv.total - used, 0) using errcode = 'P0001';
    end if;
  end if;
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
