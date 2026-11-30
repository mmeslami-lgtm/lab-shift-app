-- 76 – Gulf Accounting ↔ Touren (30.11.2026)
-- Wunsch: „Ist das nicht mit Touren derselben Firma verbunden? Dann muss es seine Kunden auch in dieses Programm holen können.“ → „Ja, bauen.“
-- (1) Kontakte merken, aus welchem Touren-Kunden sie kommen (kein doppelter Import).
-- (2) Rechnungspositionen merken, aus welchem Touren-Auftrag sie kommen (ein Auftrag wird nicht zweimal berechnet).

alter table acc_contacts add column if not exists touren_customer_id uuid references customers(id) on delete set null;
create unique index if not exists acc_contacts_touren on acc_contacts(org_id, touren_customer_id) where touren_customer_id is not null;

alter table acc_doc_lines add column if not exists touren_job_id uuid references jobs(id) on delete set null;
create index if not exists acc_doc_lines_job on acc_doc_lines(touren_job_id) where touren_job_id is not null;

-- Positionen: Touren-Auftrag muss zur Firma gehören; Löschen eines Auftrags (FK → null) darf auch ausgestellte Belege ändern
create or replace function acc_line_guard() returns trigger language plpgsql as $$
declare d acc_docs;
begin
  if tg_op = 'UPDATE' and new.touren_job_id is null and old.touren_job_id is not null and (to_jsonb(new) - 'touren_job_id') = (to_jsonb(old) - 'touren_job_id') then return new; end if; -- Touren-Auftrag gelöscht
  select * into d from acc_docs where id = coalesce(new.doc_id, old.doc_id);
  if found and d.status <> 'draft' then raise exception 'Ausgestellte Belege sind gesperrt.' using errcode = 'P0001'; end if;
  if tg_op <> 'DELETE' then
    if d.org_id is distinct from new.org_id then raise exception 'Falsche Firma.' using errcode = 'P0001'; end if;
    if new.touren_job_id is not null and not exists (select 1 from jobs j where j.id = new.touren_job_id and j.org_id = new.org_id) then raise exception 'Falscher Auftrag.' using errcode = 'P0001'; end if;
    new.net := round(new.qty * new.unit_price * (1 - new.discount_pct / 100), 2);
    new.vat := case when new.vat_cat = 'S' then round(new.net * new.vat_rate / 100, 2) else 0 end;
    return new;
  end if;
  return old;
end $$;
