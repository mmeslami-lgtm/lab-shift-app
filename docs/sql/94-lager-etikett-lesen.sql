-- 94 · Lager: Lot/Verfall vom Etikett lesen (KI) – Tageslimit je Firma (14.12.2026)
-- Für Packungen mit normalem Strichcode (EAN-13/EAN-8): Lot und Verfall stehen nur als Text auf Etikett/Deckel.
create table if not exists public.inv_label_usage (org_id uuid not null references public.organizations(id) on delete cascade, day date not null, n int not null default 0, primary key (org_id, day));
alter table public.inv_label_usage enable row level security;
create or replace function public.inv_label_count(p_org uuid, p_limit int) returns int language plpgsql security definer set search_path = public as $$
declare k int;
begin
  insert into inv_label_usage (org_id, day, n) values (p_org, current_date, 1)
  on conflict (org_id, day) do update set n = inv_label_usage.n + 1 returning n into k;
  if k > p_limit then update inv_label_usage set n = p_limit where org_id = p_org and day = current_date; return -1; end if;
  return p_limit - k;
end $$;
revoke all on function public.inv_label_count(uuid, int) from public, anon, authenticated;
