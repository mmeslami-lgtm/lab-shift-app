-- 80 – Touren: Ankunft / Fertig nachträglich mit richtiger Uhrzeit (Wunsch Nutzer 05.12.2026)
-- Vergisst jemand „Ich bin da“ oder „Fertig“ und tippt später, kann er in der Mitarbeiter-App die richtige Uhrzeit wählen.
-- * job_checkin / job_finish bekommen p_at (optional; ohne = jetzt, wie bisher – alte App-Versionen laufen weiter).
-- * Erlaubt: am Einsatztag, nicht in der Zukunft, „fertig“ nicht vor „angekommen“.
-- * Liegt die gewählte Zeit mehr als 2 Minuten vor „jetzt“, wird arrived_corrected / finished_corrected gesetzt:
--   das Büro sieht im Dispatcher „✎ vom Mitarbeiter korrigiert“. Büro/Inhaber korrigieren wie bisher im Einsatz (Ist-Zeiten).
alter table public.jobs add column if not exists arrived_corrected boolean not null default false;
alter table public.jobs add column if not exists finished_corrected boolean not null default false;

drop function if exists public.job_checkin(uuid);
create or replace function public.job_checkin(p_job uuid, p_at timestamptz default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare j jobs; me uuid; t timestamptz; day0 timestamptz;
begin
  select * into j from jobs where id = p_job for update;
  if j.id is null then raise exception 'Auftrag nicht gefunden'; end if;
  me := my_staff_id(j.org_id);
  if me is null or not exists (select 1 from job_staff where job_id = j.id and staff_id = me) then raise exception 'Das ist nicht dein Einsatz.'; end if;
  if j.status = 'cancelled' then raise exception 'Der Auftrag ist storniert.'; end if;
  if j.work_date <> (now() at time zone org_tz(j.org_id))::date then raise exception 'Dieser Einsatz ist nicht heute.'; end if;
  t := coalesce(p_at, now());
  day0 := (j.work_date::timestamp) at time zone org_tz(j.org_id);
  if t > now() + interval '1 minute' then raise exception 'Die Uhrzeit liegt in der Zukunft.'; end if;
  if t < day0 then raise exception 'Die Uhrzeit muss am Einsatztag liegen.'; end if;
  if j.arrived_at is null then
    update jobs set arrived_at = t, arrived_corrected = (t < now() - interval '2 minutes') where id = j.id returning * into j;
  end if;
  return jsonb_build_object('arrived_at', j.arrived_at);
end $$;
revoke all on function public.job_checkin(uuid, timestamptz) from public, anon;
grant execute on function public.job_checkin(uuid, timestamptz) to authenticated;

drop function if exists public.job_finish(uuid, text, integer, text);
create or replace function public.job_finish(p_job uuid, p_outcome text, p_remaining_min integer, p_reason text, p_at timestamptz default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare j jobs; me uuid; nid uuid; rest int; t timestamptz; day0 timestamptz;
begin
  select * into j from jobs where id = p_job for update;
  if j.id is null then raise exception 'Auftrag nicht gefunden'; end if;
  me := my_staff_id(j.org_id);
  if me is null or not exists (select 1 from job_staff where job_id = j.id and staff_id = me) then raise exception 'Das ist nicht dein Einsatz.'; end if;
  if j.status = 'cancelled' then raise exception 'Der Auftrag ist storniert.'; end if;
  if p_outcome not in ('done', 'partial') then raise exception 'Ungültig'; end if;
  if j.work_date > (now() at time zone org_tz(j.org_id))::date then raise exception 'Dieser Einsatz ist noch nicht dran.'; end if;
  if j.finished_at is not null then return jsonb_build_object('already', true, 'outcome', j.outcome); end if; -- Kolleg:in war schneller
  if p_outcome = 'partial' then
    rest := round(coalesce(p_remaining_min, 0) / 15.0) * 15;
    if rest < 15 or rest > 1440 then raise exception 'Bitte angeben, wie lange es noch dauert.'; end if;
  end if;
  t := coalesce(p_at, now());
  day0 := (j.work_date::timestamp) at time zone org_tz(j.org_id);
  if t > now() + interval '1 minute' then raise exception 'Die Uhrzeit liegt in der Zukunft.'; end if;
  if t < day0 then raise exception 'Die Uhrzeit muss am Einsatztag liegen.'; end if;
  if j.arrived_at is not null and t < j.arrived_at then raise exception 'Fertig kann nicht vor der Ankunft sein.'; end if;
  update jobs set arrived_at = coalesce(arrived_at, t), finished_at = t, outcome = p_outcome, status = 'done',
    finished_corrected = (t < now() - interval '2 minutes'),
    overrun_reason = nullif(left(trim(coalesce(p_reason, '')), 200), '')
    where id = j.id;
  if p_outcome = 'partial' and not exists (select 1 from jobs c where c.parent_job_id = j.id and c.status <> 'cancelled') then
    insert into jobs (org_id, customer_id, address_id, address_text, maps_url, lat, lng, work_date, start_time, duration_min,
                      service_type_id, staff_needed, notes_staff, notes_internal, source, status, extra, material, parent_job_id, needs_confirm)
    values (j.org_id, j.customer_id, j.address_id, j.address_text, j.maps_url, j.lat, j.lng, j.work_date + 1, j.start_time, rest,
            j.service_type_id, j.staff_needed, j.notes_staff, j.notes_internal, 'other', 'new', j.extra, j.material, j.id, true)
    returning id into nid;
  end if;
  return jsonb_build_object('ok', true, 'continuation', nid);
end $$;
revoke all on function public.job_finish(uuid, text, integer, text, timestamptz) from public, anon;
grant execute on function public.job_finish(uuid, text, integer, text, timestamptz) to authenticated;
