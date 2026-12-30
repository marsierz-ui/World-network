-- The sign-in funnel of the xTrails console, third version: whose sign-ins were started and not finished.
-- Counts only, as before: the address is looked up inside the database and never leaves it. New in each of `days`:
--   open_known    the address had a confirmed account before the start: a person who could not get back in
--   open_new      the address had none: a new person who did not finish. Asking for a code already makes an unconfirmed
--                 row in auth.users, so "in the database" means confirmed before the start.
--   open_unnamed  left on the way to Google (or another provider). It tells us the address only when a person comes back,
--                 so nobody can say whether there is an account.
-- Mailed codes count here for the first time (auth.one_time_tokens keeps the newest unused one per account); `unfinished`
-- stays as it was, provider attempts only. A code that is used later takes its start out of the figures.
-- Read by the console with the publishable key. Same text as spendtrails migration 0170, but in public.

create or replace function public.fn_auth_funnel(p_days integer default 30)
returns jsonb
language sql
stable
security definer
set search_path = pg_catalog
set jit = off -- compiling this query took 30 times as long as running it
as $$
  with since as (
    select (now() - make_interval(days => greatest(1, least(coalesce(p_days, 30), 400))))::date as d
  ), flows as materialized (
    select f.created_at as at, coalesce(f.provider_type, f.authentication_method::text, 'other') as method, f.user_id,
      -- Back from the provider. A flow for a mailed link holds its account from the start, so only a code issued counts there.
      (f.auth_code_issued_at is not null or (f.user_id is not null and f.authentication_method::text = 'oauth')) as back
    from auth.flow_state f where f.created_at >= (select d from since)
      and coalesce(f.referrer, '') not like '%console-check=1%' -- the console's own look at the way to Google
  ), entries as materialized (
    select s.created_at as at from auth.sessions s where s.created_at >= (select d from since)
    union all
    -- A sign-out removes the session; the account still knows its last sign-in.
    select u.last_sign_in_at from auth.users u where u.last_sign_in_at >= (select d from since)
    union all
    select u.created_at from auth.users u where u.created_at >= (select d from since)
  ), marked as (
    select *, case when at - lag(at) over (partition by method order by at) < interval '10 minutes' then 0 else 1 end as starts,
      case when date_trunc('minute', at) = date_trunc('minute', lag(at) over (partition by method order by at)) then 1 else 0 end as again
    from flows
  ), numbered as (
    select *, sum(starts) over (partition by method order by at rows unbounded preceding) as try from marked
  ), tries as materialized (
    select method, try, min(at) as first_at, max(at) as last_at, count(*) as attempts, count(*) filter (where back) as came_back, sum(again) as duplicates,
      array_agg(distinct user_id) filter (where back and user_id is not null) as people
    from numbered group by method, try having max(at) < now() - interval '15 minutes'
  ), judged as materialized (
    -- The next entry at or after the start of the try, found in one pass from the newest to the oldest.
    select * from (
      select x.*, min(x.at) filter (where x.try is null) over (order by x.at desc, x.try nulls first rows unbounded preceding) as entry
      from (
        select method, try, first_at as at, last_at, attempts, came_back, duplicates, people from tries
        union all select null, null, e.at, null, null, null, null, null from entries e
      ) x
    ) y where y.try is not null
  ), outcome as materialized (
    select j.*, j.at::date as day, coalesce(j.entry <= j.last_at + interval '15 minutes', false) as got_in from judged j
  ), returned as (
    select o.day, o.method, unnest(o.people) as user_id from outcome o
  ), day_flows as (
    select at::date as day, count(*) as n from flows where at < now() - interval '10 minutes' group by 1
  ), day_users as (
    select u.created_at::date as day, count(*) as n, count(*) filter (where u.email_confirmed_at is not null) as confirmed
    from auth.users u where u.created_at >= (select d from since) group by 1
  ), day_sessions as (
    select s.created_at::date as day, count(*) as n from auth.sessions s where s.created_at >= (select d from since) group by 1
  ), codes as materialized (
    select t.user_id, t.created_at, u.last_sign_in_at from auth.one_time_tokens t join auth.users u on u.id = t.user_id
    where t.created_at < now() - interval '10 minutes'
  ), started as (
    -- Every start that is still open, with the account of the address it used, when an address was used.
    select f.at, f.user_id, f.user_id is null as unnamed from (
      select created_at as at, user_id from auth.flow_state
      where created_at >= (select d from since) and authentication_method::text = 'oauth' and coalesce(referrer, '') not like '%console-check=1%'
    ) f
    union all
    select t.created_at at time zone 'UTC', t.user_id, false from auth.one_time_tokens t
    where t.token_type::text in ('confirmation_token', 'recovery_token') and t.created_at >= (select d from since)
    union all
    -- A new address that was never confirmed and whose code is gone.
    select u.created_at, u.id, false from auth.users u
    where u.created_at >= (select d from since) and u.confirmed_at is null and not coalesce(u.is_anonymous, false)
      and not exists (select 1 from auth.one_time_tokens t where t.user_id = u.id and t.token_type::text in ('confirmation_token', 'recovery_token'))
  ), day_split as (
    select s.at::date as day, count(*) filter (where s.unnamed) as unnamed,
      count(*) filter (where not s.unnamed and coalesce(u.confirmed_at < s.at, false)) as known,
      count(*) filter (where not s.unnamed and not coalesce(u.confirmed_at < s.at, false)) as fresh
    from started s left join auth.users u on u.id = s.user_id
    where s.at < now() - interval '10 minutes' group by 1
  )
  select jsonb_build_object(
    'days', (
      select coalesce(jsonb_agg(jsonb_build_object('day', g.day::date, 'created', coalesce(u.n, 0), 'confirmed', coalesce(u.confirmed, 0),
        'signins', coalesce(s.n, 0), 'unfinished', coalesce(f.n, 0),
        'open_known', coalesce(o.known, 0), 'open_new', coalesce(o.fresh, 0), 'open_unnamed', coalesce(o.unnamed, 0)) order by g.day), '[]'::jsonb)
      from generate_series((select d from since), now()::date, interval '1 day') as g(day)
      left join day_users u on u.day = g.day::date left join day_sessions s on s.day = g.day::date left join day_flows f on f.day = g.day::date
      left join day_split o on o.day = g.day::date
    ),
    'unfinished_by_method', (
      select coalesce(jsonb_agg(jsonb_build_object('method', m, 'n', n) order by n desc), '[]'::jsonb) from (
        select method as m, count(*) as n from flows where at < now() - interval '10 minutes' group by 1
      ) y
    ),
    'codes_open', (select count(*) from auth.one_time_tokens t where t.created_at < now() - interval '10 minutes'),
    'accounts', (select count(*) from auth.users),
    'never_confirmed', (select count(*) from auth.users u where u.email_confirmed_at is null and u.created_at < now() - interval '1 day'),
    'tries', jsonb_build_object(
      'attempts', (select coalesce(sum(attempts), 0) from outcome),
      'tries', (select count(*) from outcome),
      'got_in', (select count(*) from outcome where got_in),
      'never_in', (select count(*) from outcome where not got_in),
      'came_back', (select coalesce(sum(came_back), 0) from outcome),
      'came_back_accounts', (select count(distinct user_id) from returned),
      'duplicates', (select coalesce(sum(duplicates), 0) from outcome),
      'days', (
        select coalesce(jsonb_agg(d order by d.day desc, d.method), '[]'::jsonb) from (
          select o.day, o.method, sum(o.attempts) as attempts, count(*) as tries, count(*) filter (where o.got_in) as got_in,
            count(*) filter (where not o.got_in) as never_in, sum(o.came_back) as came_back,
            (select count(distinct r.user_id) from returned r where r.day = o.day and r.method = o.method) as came_back_accounts,
            sum(o.duplicates) as duplicates
          from outcome o group by o.day, o.method
        ) d
      )
    ),
    'codes', jsonb_build_object(
      'unused', (select count(*) from codes),
      'accounts', (select count(distinct user_id) from codes),
      -- Of these, the accounts that have not signed in since the code was sent.
      'accounts_never_in', (select count(distinct user_id) from codes where last_sign_in_at is null or last_sign_in_at < created_at)
    )
  )
$$;

revoke all on function public.fn_auth_funnel(integer) from public;
grant execute on function public.fn_auth_funnel(integer) to anon, authenticated;
