begin;

alter table someday.profiles
  alter column previews set default true,
  alter column atmosphere set default true,
  alter column color_progress set default true;

create function public.someday_preferences(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  owner uuid := auth.uid();
  saved someday.profiles;
begin
  perform set_config('response.headers','[{"Cache-Control":"private, no-store"}]',true);
  perform someday.bootstrap(owner);
  if p ? 'timezone' and not someday.zone_ok(p->>'timezone') then
    raise exception 'Choose a valid time zone.';
  end if;

  update someday.profiles pr set
    timezone=coalesce(p->>'timezone',pr.timezone),
    theme=coalesce(p->>'theme',pr.theme),
    reminders=coalesce((p->>'reminders')::boolean,pr.reminders),
    previews=coalesce((p->>'previews')::boolean,pr.previews),
    atmosphere=coalesce((p->>'atmosphere')::boolean,pr.atmosphere),
    color_progress=coalesce((p->>'color_progress')::boolean,pr.color_progress)
  where pr.id=owner and not pr.closing returning pr.* into saved;

  if not found then raise exception 'This account is being deleted.'; end if;
  return to_jsonb(saved)-'id'-'closing';
end $$;

revoke all on function public.someday_preferences(jsonb) from public, anon, service_role;
grant execute on function public.someday_preferences(jsonb) to authenticated;

commit;
