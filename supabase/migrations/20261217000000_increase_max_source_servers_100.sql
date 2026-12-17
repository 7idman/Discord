-- Raise per-tenant source server limit from 40 to 100.
do $$
declare
  constraint_row record;
begin
  for constraint_row in
    select c.conname
    from pg_constraint c
    join pg_attribute a
      on a.attrelid = c.conrelid
     and a.attnum = any(c.conkey)
    where c.conrelid = 'public.discord_tenants'::regclass
      and c.contype = 'c'
      and a.attname = 'max_source_servers'
  loop
    execute format('alter table public.discord_tenants drop constraint %I', constraint_row.conname);
  end loop;
end $$;

alter table public.discord_tenants
  alter column max_source_servers set default 100;

alter table public.discord_tenants
  add constraint discord_tenants_max_source_servers_check
  check (max_source_servers between 1 and 100);

update public.discord_tenants
  set max_source_servers = 100
  where max_source_servers < 100;

comment on column public.discord_tenants.max_source_servers is
  'Maximum monitored source servers per tenant (1 to 100).';
