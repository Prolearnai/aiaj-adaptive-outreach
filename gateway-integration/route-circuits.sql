create table aiaj_gateway.route_circuits (
 route_id text primary key check (length(route_id) between 1 and 200),
 blocked_until timestamptz not null default '-infinity',
 lease_id uuid, lease_until timestamptz,
 suspended boolean not null default false,
 updated_at timestamptz not null default now(),
 check ((lease_id is null) = (lease_until is null))
);
alter table aiaj_gateway.route_circuits enable row level security;
revoke all on aiaj_gateway.route_circuits from public,anon,authenticated;
grant select,insert,update,delete on aiaj_gateway.route_circuits to service_role;
create function public.aiaj_gateway_circuit_acquire(p_route text,p_lease uuid) returns boolean language plpgsql security invoker set search_path='' as $$
declare acquired boolean;
begin
 if p_lease is null then return false; end if;
 insert into aiaj_gateway.route_circuits(route_id) values(p_route) on conflict do nothing;
 update aiaj_gateway.route_circuits set lease_id=p_lease,lease_until=clock_timestamp()+interval '60 seconds',updated_at=clock_timestamp()
 where route_id=p_route and not suspended and blocked_until<=clock_timestamp() and (lease_until is null or lease_until<=clock_timestamp()) returning true into acquired;
 return coalesce(acquired,false);
end $$;
create function public.aiaj_gateway_circuit_finish(p_route text,p_lease uuid,p_outcome text,p_cooldown integer) returns boolean language plpgsql security invoker set search_path='' as $$
declare finished boolean;
begin
 if p_outcome not in ('success','cooldown','suspend','uncertain') or p_outcome is null or p_cooldown is null or p_cooldown<0 or p_cooldown>86400 then return false; end if;
 update aiaj_gateway.route_circuits set lease_id=null,lease_until=null,
 blocked_until=case when p_outcome='success' then '-infinity'::timestamptz else clock_timestamp()+make_interval(secs=>greatest(p_cooldown,case when p_outcome='uncertain' then 60 else 1 end)) end,
 suspended=(p_outcome='suspend'),updated_at=clock_timestamp()
 where route_id=p_route and lease_id=p_lease and lease_until>clock_timestamp() returning true into finished;
 return coalesce(finished,false);
end $$;
revoke all on function public.aiaj_gateway_circuit_acquire(text,uuid),public.aiaj_gateway_circuit_finish(text,uuid,text,integer) from public,anon,authenticated;
grant execute on function public.aiaj_gateway_circuit_acquire(text,uuid),public.aiaj_gateway_circuit_finish(text,uuid,text,integer) to service_role;