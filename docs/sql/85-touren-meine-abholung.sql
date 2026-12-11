-- 85 · Touren: Abholzeit in der Mitarbeiter-App (11.12.2026)
-- Wer von „Zuhause“ oder einem Sammelpunkt abgeholt wird, sieht in der App: wann, wo, welche Fahrer:in, und ab wann die Rückfahrt geht.
-- Die Zeiten rechnet die App mit derselben Logik wie das Transport-Blatt (lib/tourenTrips.js). Dafür braucht sie die Mitfahrenden
-- derselben Fahrer:in an diesem Tag – aber NUR anonym: ohne Name, Telefon und Adresse; Koordinaten gerundet (ca. 100 m).
-- Aufträge, auf denen die Person nicht selbst ist: ohne Kunde und Adresse.

create or replace function my_pickups(p_org uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare me uuid; d0 date; grp jsonb;
begin
  me := my_staff_id(p_org);
  if me is null or not org_has_product(p_org, 'touren') then return jsonb_build_object('me', null); end if;
  d0 := (now() at time zone org_tz(p_org))::date;
  -- je Tag (heute, morgen): alle mit derselben Fahrer:in wie ich (auch „keine Fahrer:in“)
  select coalesce(jsonb_agg(jsonb_build_object('d', q.d, 's', q.s)), '[]'::jsonb) into grp from (
    select distinct j.work_date d, x.staff_id s from job_staff x join jobs j on j.id = x.job_id
    where x.org_id = p_org and j.work_date between d0 and d0 + 1 and j.status <> 'cancelled' and not j.needs_confirm
      and not touren_is_absent(p_org, x.staff_id, j.work_date)
      and exists (select 1 from job_staff y join jobs k on k.id = y.job_id where y.staff_id = me and k.work_date = j.work_date and k.status <> 'cancelled' and not k.needs_confirm)
      and touren_driver_for(p_org, x.staff_id, j.work_date) is not distinct from touren_driver_for(p_org, me, j.work_date)) q;
  return jsonb_build_object(
    'me', me, 'today', d0,
    'travel_min', coalesce((select travel_min from touren_settings where org_id = p_org), 30),
    'staff', coalesce((select jsonb_agg(case when s.id = me then jsonb_build_object(
          'id', s.id, 'name', s.name, 'start_kind', coalesce(t.start_kind, 'none'),
          'start_name', case when t.start_kind = 'place' then p.name end,
          'start_address', case when t.start_kind = 'place' then p.address when t.start_kind = 'home' then t.home_address end,
          'start_lat', case when t.start_kind = 'place' then p.lat when t.start_kind = 'home' then t.home_lat end,
          'start_lng', case when t.start_kind = 'place' then p.lng when t.start_kind = 'home' then t.home_lng end)
        else jsonb_build_object(
          'id', s.id, 'name', '', 'start_kind', coalesce(t.start_kind, 'none'),
          'start_name', case when t.start_kind = 'place' then p.name end,
          'start_address', case when t.start_kind = 'place' then p.address when t.start_kind = 'home' and t.home_address is not null then '·' end,
          'start_lat', round((case when t.start_kind = 'place' then p.lat when t.start_kind = 'home' then t.home_lat end)::numeric, 3),
          'start_lng', round((case when t.start_kind = 'place' then p.lng when t.start_kind = 'home' then t.home_lng end)::numeric, 3)) end)
      from staff s left join staff_touren t on t.staff_id = s.id left join touren_places p on p.id = t.place_id
      where s.org_id = p_org and s.id in (select (e->>'s')::uuid from jsonb_array_elements(grp) e)), '[]'::jsonb),
    'jobs', coalesce((select jsonb_agg(jsonb_build_object(
        'id', j.id, 'work_date', j.work_date, 'start_time', to_char(j.start_time, 'HH24:MI'), 'duration_min', j.duration_min,
        'address', case when mine then j.address_text else '' end,
        'lat', case when mine then j.lat else round(j.lat::numeric, 3) end, 'lng', case when mine then j.lng else round(j.lng::numeric, 3) end,
        'customer', case when not mine then '' when c.kind = 'company' and c.company is not null then c.company || ' – ' || c.name else c.name end,
        'staff', (select jsonb_agg(x.staff_id) from job_staff x where x.job_id = j.id and (j.work_date, x.staff_id) in (select (e->>'d')::date, (e->>'s')::uuid from jsonb_array_elements(grp) e)),
        'absent', '[]'::jsonb) order by j.work_date, j.start_time)
      from (select j.*, exists (select 1 from job_staff z where z.job_id = j.id and z.staff_id = me) mine from jobs j where j.org_id = p_org and j.work_date between d0 and d0 + 1) j join customers c on c.id = j.customer_id
      where j.org_id = p_org and j.status <> 'cancelled' and not j.needs_confirm
        and exists (select 1 from job_staff x where x.job_id = j.id and (j.work_date, x.staff_id) in (select (e->>'d')::date, (e->>'s')::uuid from jsonb_array_elements(grp) e))), '[]'::jsonb),
    'driver_of', coalesce((select jsonb_agg(jsonb_build_object('work_date', (e->>'d')::date, 'staff_id', (e->>'s')::uuid,
        'driver_id', touren_driver_for(p_org, (e->>'s')::uuid, (e->>'d')::date), 'manual', false)) from jsonb_array_elements(grp) e), '[]'::jsonb),
    'drivers', coalesce((select jsonb_agg(jsonb_build_object('id', d.staff_id, 'name', s.name, 'phone', s.phone))
      from touren_drivers d join staff s on s.id = d.staff_id where d.org_id = p_org and s.active
        and d.staff_id in (select touren_driver_for(p_org, me, k.work_date) from job_staff y join jobs k on k.id = y.job_id where y.staff_id = me and k.work_date between d0 and d0 + 1)), '[]'::jsonb)
  );
end $$;
revoke all on function my_pickups(uuid) from public, anon;
grant execute on function my_pickups(uuid) to authenticated;
