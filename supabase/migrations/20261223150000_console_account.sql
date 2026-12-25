-- What the company console may ask about one address (account-purge, console mode).
--
-- Finds the sign-in accounts of an address and counts what hangs on them, so a data request can be answered or
-- carried out. auth.users is not reachable over the API; this answers for one address only, and only to the
-- service role. It returns ids, counts and file paths, never contents.
create or replace function public.console_account_find(p_email text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with ids as (
    select u.id from auth.users u where lower(u.email) = lower(btrim(p_email))
  ), notes as (
    -- Notes sent without signing in keep the reply address they were given.
    select f.id, f.screenshot_path from public.feedback f
    where f.user_id is null and lower(f.sender_email) = lower(btrim(p_email))
  )
  select jsonb_build_object(
    'user_ids', coalesce((select jsonb_agg(id) from ids), '[]'::jsonb),
    'protected', exists (select 1 from public.admins a join ids on ids.id = a.user_id),
    'note_ids', coalesce((select jsonb_agg(id) from notes), '[]'::jsonb),
    'note_files', coalesce((select jsonb_agg(screenshot_path) from notes where screenshot_path is not null), '[]'::jsonb),
    'counts', jsonb_build_object(
      'accounts', (select count(*) from ids),
      'contacts', (select count(*) from public.contacts c join ids on ids.id = c.user_id),
      'feedback', (select count(*) from public.feedback f join ids on ids.id = f.user_id) + (select count(*) from notes)
    )
  )
$$;

revoke all on function public.console_account_find(text) from public, anon, authenticated;
grant execute on function public.console_account_find(text) to service_role;

create index if not exists feedback_sender_email_idx on public.feedback (lower(sender_email)) where user_id is null;

-- Deleting an account that has contacts failed: the cascade removes the contacts, this trigger then writes
-- "removed" rows for an account that no longer exists, and contact_events_user_id_fkey refuses the whole
-- deletion. That also stopped the daily purge for such accounts. Nothing is logged for an account on its way out.
create or replace function public.log_contact_event() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  c record;
  act contact_event_action;
begin
  if tg_op = 'INSERT' then
    c := new; act := 'added';
  else
    if not exists (select 1 from auth.users where id = old.user_id) then return old; end if;
    c := old; act := 'removed';
  end if;

  insert into contact_events (
    user_id, contact_id, full_name, primary_email,
    current_city, current_country, category, source, action
  ) values (
    c.user_id, c.id, c.full_name, c.primary_email,
    c.current_city, c.current_country, c.category, c.source, act
  );

  if tg_op = 'INSERT' then return new; else return old; end if;
end $$;
