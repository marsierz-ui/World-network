-- One page of the accounts of the shared sign-in for the company console (account-purge, action "list").
-- Holds addresses, so: service role only, called behind the console's secret, at most 100 rows, no account ids.
-- 'apps' names the apps this database has traces of: contacts (CrowdTrails) and feedback notes sent while signed in.
-- BrainTrails keeps its data elsewhere, so its use shows here only through a note.

create or replace function public.console_account_list(p_query text default '', p_sort text default 'newest', p_limit integer default 50, p_offset integer default 0)
returns jsonb
language sql
stable
security definer
set search_path = pg_catalog
set jit = off
as $$
  with q as (
    select lower(btrim(coalesce(p_query, ''))) as text
  ), hits as materialized (
    select u.id, u.email, u.created_at, u.last_sign_in_at, u.email_confirmed_at, u.phone_confirmed_at, u.raw_app_meta_data
    from auth.users u, q where q.text = '' or strpos(lower(coalesce(u.email, '')), q.text) > 0
  ), page as (
    select h.*, row_number() over (order by
      case when p_sort = 'email' then lower(h.email) end nulls last,
      case when p_sort = 'last_sign_in' then h.last_sign_in_at end desc nulls last,
      case when p_sort = 'oldest' then h.created_at end,
      h.created_at desc, h.id) as n
    from hits h
    order by n limit greatest(1, least(coalesce(p_limit, 50), 100)) offset greatest(0, coalesce(p_offset, 0))
  )
  select jsonb_build_object(
    'total', (select count(*) from hits),
    'rows', (select coalesce(jsonb_agg(jsonb_build_object(
      'email', p.email,
      'created_at', p.created_at,
      'confirmed', p.email_confirmed_at is not null or p.phone_confirmed_at is not null,
      'methods', coalesce(
        (select jsonb_agg(distinct i.provider) from auth.identities i where i.user_id = p.id),
        p.raw_app_meta_data -> 'providers', '[]'::jsonb),
      'last_sign_in_at', p.last_sign_in_at,
      -- Sign-ins that are still open; a sign-out removes one, so this is no lifetime count.
      'sessions', (select count(*) from auth.sessions s where s.user_id = p.id),
      'apps', (select coalesce(jsonb_agg(a order by a), '[]'::jsonb) from (
        select 'crowdtrails' as a where exists (select 1 from public.contacts c where c.user_id = p.id)
        union select f.app from public.feedback f where f.user_id = p.id and f.app is not null
      ) x)
    ) order by p.n), '[]'::jsonb) from page p)
  )
$$;

revoke all on function public.console_account_list(text, text, integer, integer) from public, anon, authenticated;
grant execute on function public.console_account_list(text, text, integer, integer) to service_role;

create index if not exists feedback_user_id_idx on public.feedback (user_id) where user_id is not null;
