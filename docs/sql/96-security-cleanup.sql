-- 96 – Sicherheits-Aufräumen vor den ersten Kunden (20.12.2026)
-- 1) SECURITY-DEFINER-Funktionen: Nicht angemeldete Besucher (anon) dürfen sie nicht mehr aufrufen.
--    Wer sie vorher aufrufen durfte (authenticated, service_role), behält das Recht genau so.
--    Funktionen, die bewusst nur der Server (service_role) aufruft, bleiben gesperrt.
-- 2) Feste Suchreihenfolge (search_path) für 13 Funktionen, die noch keine hatten.
-- Rückgängig: grant execute on function … to anon; bzw. alter function … reset search_path;

do $$
declare r record; auth_had boolean; svc_had boolean;
begin
  for r in
    select p.oid, p.oid::regprocedure as sig
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.prosecdef and has_function_privilege('anon', p.oid, 'execute')
  loop
    auth_had := has_function_privilege('authenticated', r.oid, 'execute');
    svc_had  := has_function_privilege('service_role', r.oid, 'execute');
    execute format('revoke execute on function %s from public, anon', r.sig);
    if auth_had then execute format('grant execute on function %s to authenticated', r.sig); end if;
    if svc_had  then execute format('grant execute on function %s to service_role', r.sig); end if;
  end loop;

  for r in
    select p.oid::regprocedure as sig
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname in ('touren_km','touren_series_hit','jobs_reopen_reset','planner_settings_stamp',
                        'acc_doc_guard','acc_line_guard','acc_slip_guard','acc_run_guard','acc_profile_guard',
                        'acc_ded_guard','acc_loan_guard','acc_price_guard','inv_path_org')
      and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%')
  loop
    execute format('alter function %s set search_path = public, extensions', r.sig);
  end loop;
end $$;
