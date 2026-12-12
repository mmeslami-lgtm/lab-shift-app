-- 92 · Zusatzprodukte (12.12.2026): Einkauf, Lieferschein-Scan mit KI, KI-Assistent – einzeln in der Plattform-Verwaltung schaltbar
--   inv_purchasing : Lieferanten, Bestellungen mit Positionen (PDF/E-Mail), Preisanfragen, Wareneingang-Abgleich, Reklamationen
--   inv_docs_ai    : Lieferscheine scannen, von der KI lesen lassen, Belege-Ordner
--   ai_assistant   : der Assistent (Roboter) in allen Bereichen
-- Lagerverwaltung (inventory) allein = Scanner-App, Bestand, „Zu bestellen“ und einfache Bestell-Markierung.
-- Bestehende Firmen behalten alles (wie bisher): Lager-Firmen bekommen Einkauf + Lieferschein-Scan, alle Firmen den Assistenten.
-- Assistent: höchstens 20 Fragen pro Person und Tag (Fragen an den Support zählen nicht).

alter table org_products drop constraint if exists org_products_product_check;
alter table org_products add constraint org_products_product_check
  check (product = any (array['lab_planner', 'generic_planner', 'employee_app', 'time_tracking', 'touren', 'inventory', 'gulf_accounting',
                              'inv_purchasing', 'inv_docs_ai', 'ai_assistant']));

insert into org_products (org_id, product, enabled)
select org_id, x.p, true from org_products, unnest(array['inv_purchasing', 'inv_docs_ai']) as x(p)
where product = 'inventory' and enabled
on conflict (org_id, product) do nothing;

insert into org_products (org_id, product, enabled)
select id, 'ai_assistant', true from organizations
on conflict (org_id, product) do nothing;

-- Fragen pro Person und Tag
create table if not exists public.assistant_usage_user (
  user_id uuid not null,
  org_id uuid not null references public.organizations(id) on delete cascade,
  day date not null,
  questions int not null default 0,
  primary key (user_id, org_id, day)
);
alter table public.assistant_usage_user enable row level security;

create or replace function public.assistant_count_user(p_user uuid, p_org uuid, p_limit int)
returns int language plpgsql security definer set search_path = public as $$
declare n int;
begin
  insert into assistant_usage_user (user_id, org_id, day, questions) values (p_user, p_org, current_date, 1)
  on conflict (user_id, org_id, day) do update set questions = assistant_usage_user.questions + 1
  returning questions into n;
  if n > p_limit then
    update assistant_usage_user set questions = p_limit where user_id = p_user and org_id = p_org and day = current_date;
    return -1;
  end if;
  return p_limit - n; -- übrige Fragen heute
end $$;
revoke all on function public.assistant_count_user(uuid, uuid, int) from public, anon, authenticated;

-- Produkt einer Firma an? (für Server-Prüfungen)
create or replace function public.has_product(p_org uuid, p_product text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from org_products where org_id = p_org and product = p_product and enabled)
$$;
