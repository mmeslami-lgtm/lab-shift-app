-- 83 – KI-Assistent + Support (11.12.2026)
-- support_tickets: Fragen, die der Assistent nicht sicher beantworten konnte → Plattform-Verwaltung „Support“.
--   Die Antwort erscheint im Chat der Person (Roboter „Antwort vom Support“) und per E-Mail.
-- assistant_usage: Anzahl Fragen je Firma und Tag (Kostenbremse).
-- Zugriff NUR über die Server-Routen (/api/assistant, /api/admin) mit dem Service-Schlüssel – darum RLS an, keine Policies.
create table if not exists public.support_tickets (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null,
  user_email text,
  user_name text,
  area text,
  question text not null check (length(question) between 1 and 4000),
  transcript jsonb not null default '[]'::jsonb,
  status text not null default 'open' check (status in ('open', 'answered', 'closed')),
  answer text check (answer is null or length(answer) <= 8000),
  answered_at timestamptz,
  answered_by text,
  seen_at timestamptz,
  mail_sent boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists support_tickets_org_user on public.support_tickets (org_id, user_id, created_at desc);
create index if not exists support_tickets_status on public.support_tickets (status, created_at desc);
alter table public.support_tickets enable row level security;

create table if not exists public.assistant_usage (
  org_id uuid not null references public.organizations(id) on delete cascade,
  day date not null,
  questions int not null default 0,
  primary key (org_id, day)
);
alter table public.assistant_usage enable row level security;

-- zählt eine Frage und sagt, ob das Tageslimit noch reicht (atomar)
create or replace function public.assistant_count(p_org uuid, p_limit int)
returns boolean language plpgsql security definer set search_path = public as $$
declare n int;
begin
  insert into assistant_usage (org_id, day, questions) values (p_org, current_date, 1)
  on conflict (org_id, day) do update set questions = assistant_usage.questions + 1
  returning questions into n;
  return n <= p_limit;
end $$;
revoke all on function public.assistant_count(uuid, int) from public, anon, authenticated;
