-- 81 – Touren: Einsatz ohne „Ich bin da“ ist NICHT automatisch erledigt (Wunsch Nutzer 05.12.2026)
-- „Das System darf den Einsatz nicht als erledigt annehmen – Nachricht an Mitarbeiter, Büro und Inhaber, vielleicht war er abwesend.“
-- * Nicht bestätigt = Ende vorbei (letzte 3 Tage), Personal zugeteilt, weder angekommen noch fertig, Status new/accepted.
-- * Mitarbeiter-App: my_unconfirmed → gelber Hinweis „Warst du da?“; job_report:
--     „Ja“ → Ankunft + Fertig (+ nicht fertig mit Restdauer) nachtragen (als „nachgetragen“ markiert),
--     „Nein, war nicht da“ → absent_reported (+ Notiz); das Büro entscheidet.
-- * Büro/Inhaber: touren_attention.unconfirmed → „Bitte prüfen“ im Dispatcher.
alter table public.jobs add column if not exists absent_reported boolean not null default false;
alter table public.jobs add column if not exists absent_note text check (absent_note is null or length(absent_note) <= 300);
alter table public.jobs add column if not exists absent_at timestamptz;

-- gemeinsame Bedingung „nicht bestätigt“
create or replace function public.touren_is_unconfirmed(j jobs, d0 date, t0 time)
returns boolean language sql stable set search_path = public as $$
  select j.status in ('new', 'accepted') and not j.needs_confirm and j.arrived_at is null and j.finished_at is null
     and j.work_date between d0 - 3 and d0
     and (j.work_date < d0 or (j.start_time + make_interval(mins => j.duration_min) > j.start_time and (j.start_time + make_interval(mins => j.duration_min)) < t0))
     and exists (select 1 from job_staff x where x.job_id = j.id)
$$;

create or replace function public.my_unconfirmed(p_org uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare me uuid; d0 date; t0 time;
begin
  me := my_staff_id(p_org);
  if me is null or not org_has_product(p_org, 'touren') or not is_org_member(p_org) then return '[]'::jsonb; end if;
  d0 := (now() at time zone org_tz(p_org))::date; t0 := (now() at time zone org_tz(p_org))::time;
  return coalesce((select jsonb_agg(jsonb_build_object(
      'id', j.id, 'job_no', j.job_no, 'work_date', j.work_date, 'start_time', to_char(j.start_time, 'HH24:MI'), 'duration_min', j.duration_min,
      'address', j.address_text, 'service', touren_service_names(j.service_type_id, j.extra_service_ids),
      'customer', case when c.kind = 'company' and c.company is not null then c.company else c.name end
    ) order by j.work_date, j.start_time)
    from job_staff x join jobs j on j.id = x.job_id join customers c on c.id = j.customer_id
    where x.staff_id = me and j.org_id = p_org and not j.absent_reported and touren_is_unconfirmed(j, d0, t0)), '[]'::jsonb);
end $$;
revoke all on function public.my_unconfirmed(uuid) from public, anon;
grant execute on function public.my_unconfirmed(uuid) to authenticated;

create or replace function public.job_report(p_job uuid, p_absent boolean, p_arrived timestamptz, p_finished timestamptz,
                                             p_outcome text default 'done', p_remaining_min integer default null, p_note text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare j jobs; me uuid; d0 date; day0 timestamptz;
begin
  select * into j from jobs where id = p_job for update;
  if j.id is null then raise exception 'Auftrag nicht gefunden'; end if;
  me := my_staff_id(j.org_id);
  if me is null or not exists (select 1 from job_staff where job_id = j.id and staff_id = me) then raise exception 'Das ist nicht dein Einsatz.'; end if;
  if j.status = 'cancelled' then raise exception 'Der Auftrag ist storniert.'; end if;
  d0 := (now() at time zone org_tz(j.org_id))::date;
  if j.work_date > d0 or j.work_date < d0 - 3 then raise exception 'Dieser Einsatz kann nicht mehr gemeldet werden.'; end if;
  if p_absent then
    update jobs set absent_reported = true, absent_at = now(), absent_note = nullif(left(trim(coalesce(p_note, '')), 300), '') where id = j.id;
    return jsonb_build_object('ok', true, 'absent', true);
  end if;
  if p_arrived is null or p_finished is null then raise exception 'Bitte Ankunft und Ende angeben.'; end if;
  day0 := (j.work_date::timestamp) at time zone org_tz(j.org_id);
  if p_arrived < day0 or p_arrived >= day0 + interval '1 day' then raise exception 'Die Uhrzeit muss am Einsatztag liegen.'; end if;
  if p_finished <= p_arrived then raise exception 'Fertig kann nicht vor der Ankunft sein.'; end if;
  if p_finished > now() + interval '1 minute' then raise exception 'Die Uhrzeit liegt in der Zukunft.'; end if;
  if j.arrived_at is null then update jobs set arrived_at = p_arrived, arrived_corrected = true, absent_reported = false where id = j.id; end if;
  return job_finish(p_job, coalesce(p_outcome, 'done'), p_remaining_min, p_note, p_finished);
end $$;
revoke all on function public.job_report(uuid, boolean, timestamptz, timestamptz, text, integer, text) from public, anon;
grant execute on function public.job_report(uuid, boolean, timestamptz, timestamptz, text, integer, text) to authenticated;

-- „Bitte prüfen“ im Dispatcher: zusätzlich „unconfirmed“ (nicht bestätigt / als abwesend gemeldet)
create or replace function public.touren_attention(p_org uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare d0 date; t0 time;
begin
  if not is_touren_staff(p_org) then raise exception 'Keine Berechtigung'; end if;
  d0 := (now() at time zone org_tz(p_org))::date; t0 := (now() at time zone org_tz(p_org))::time;
  return jsonb_build_object(
    'overrun', coalesce((select jsonb_agg(jsonb_build_object(
        'job_id', j.id, 'job_no', j.job_no, 'customer', c.name, 'end', to_char(j.start_time + make_interval(mins => j.duration_min), 'HH24:MI'),
        'over_min', floor(extract(epoch from (t0 - (j.start_time + make_interval(mins => j.duration_min)))) / 60),
        'staff', (select jsonb_agg(s.name order by s.name) from job_staff x join staff s on s.id = x.staff_id where x.job_id = j.id),
        'next', (select jsonb_build_object('start', to_char(n.start_time, 'HH24:MI'), 'customer', nc.name, 'staff', s2.name)
                 from job_staff x2 join jobs n on n.id = x2.job_id join customers nc on nc.id = n.customer_id join staff s2 on s2.id = x2.staff_id
                 where x2.staff_id in (select staff_id from job_staff where job_id = j.id) and n.id <> j.id and n.work_date = d0
                   and n.start_time > j.start_time and n.status in ('new', 'accepted') and not n.needs_confirm
                 order by n.start_time limit 1)) order by j.start_time)
      from jobs j join customers c on c.id = j.customer_id
      where j.org_id = p_org and j.work_date = d0 and j.arrived_at is not null and j.finished_at is null and j.status <> 'cancelled'
        and j.start_time + make_interval(mins => j.duration_min) > j.start_time
        and (j.start_time + make_interval(mins => j.duration_min)) < t0), '[]'::jsonb),
    'confirm', coalesce((select jsonb_agg(jsonb_build_object(
        'job_id', j.id, 'job_no', j.job_no, 'customer', c.name, 'work_date', j.work_date, 'start_time', to_char(j.start_time, 'HH24:MI'),
        'duration_min', j.duration_min, 'parent_no', p.job_no) order by j.work_date, j.start_time)
      from jobs j join customers c on c.id = j.customer_id left join jobs p on p.id = j.parent_job_id
      where j.org_id = p_org and j.needs_confirm and j.status <> 'cancelled'), '[]'::jsonb),
    'unconfirmed', coalesce((select jsonb_agg(jsonb_build_object(
        'job_id', j.id, 'job_no', j.job_no, 'customer', c.name, 'work_date', j.work_date, 'start_time', to_char(j.start_time, 'HH24:MI'),
        'absent', j.absent_reported, 'note', j.absent_note,
        'staff', (select jsonb_agg(s.name order by s.name) from job_staff x join staff s on s.id = x.staff_id where x.job_id = j.id)) order by j.work_date, j.start_time)
      from jobs j join customers c on c.id = j.customer_id
      where j.org_id = p_org and touren_is_unconfirmed(j, d0, t0)), '[]'::jsonb)
  );
end $$;
