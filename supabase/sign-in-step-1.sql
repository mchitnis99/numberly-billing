-- Step 1: give members access. Safe to run while the old password screen is still live.
-- First create each person under Authentication > Users, then list their emails below.

create table if not exists public.app_members (
  user_id uuid primary key references auth.users (id) on delete cascade
);
alter table public.app_members enable row level security;
revoke all on public.app_members from anon, authenticated;
grant select on public.app_members to authenticated;
drop policy if exists "Members can see own row" on public.app_members;
create policy "Members can see own row" on public.app_members
  for select to authenticated using (user_id = auth.uid());

insert into public.app_members (user_id)
select id from auth.users where lower(email) in ('you@example.com')
on conflict do nothing;

do $$
declare t record;
begin
  for t in select tablename from pg_tables where schemaname = 'public' and tablename <> 'app_members' loop
    execute format('grant select, insert, update, delete on public.%I to authenticated', t.tablename);
    execute format('drop policy if exists "Members full access" on public.%I', t.tablename);
    execute format('create policy "Members full access" on public.%I for all to authenticated '
      'using (exists (select 1 from public.app_members m where m.user_id = auth.uid())) '
      'with check (exists (select 1 from public.app_members m where m.user_id = auth.uid()))', t.tablename);
  end loop;
end $$;

grant usage, select on all sequences in schema public to authenticated;

-- Who has access (should list exactly the people you expect):
select u.email from public.app_members m join auth.users u on u.id = m.user_id;
