-- Step 2: close public access. Run only after signing in on the live app and seeing your data.

do $$
declare t record; p record;
begin
  for t in select tablename from pg_tables where schemaname = 'public' loop
    execute format('alter table public.%I enable row level security', t.tablename);
  end loop;
  for p in select tablename, policyname from pg_policies
           where schemaname = 'public' and policyname not in ('Members full access', 'Members can see own row') loop
    execute format('drop policy %I on public.%I', p.policyname, p.tablename);
  end loop;
end $$;

revoke all on all tables in schema public from anon;
