begin;

alter table someday.profiles
  add column display_name text check (length(display_name) between 1 and 60),
  add column avatar_version uuid;

create table someday.profile_avatars (
  user_id uuid primary key references someday.profiles on delete cascade,
  image bytea not null check (octet_length(image) between 45 and 196608)
);
alter table someday.profile_avatars enable row level security;
revoke all on someday.profile_avatars from public, anon, authenticated;

create function public.someday_identity(action text, p jsonb default '{}') returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  owner uuid := auth.uid();
  profile someday.profiles;
  new_name text;
  new_version uuid;
  encoded text;
  photo bytea;
begin
  perform set_config('response.headers','[{"Cache-Control":"private, no-store"}]',true);
  perform someday.bootstrap(owner);

  if action='profile_avatar' then
    return (
      select to_jsonb(encode(a.image,'base64'))
      from someday.profile_avatars a join someday.profiles pr on pr.id=a.user_id
      where a.user_id=owner and not pr.closing and pr.avatar_version::text=p->>'version'
    );
  end if;
  if action<>'save_identity' then raise exception 'Unknown operation.'; end if;

  select * into profile from someday.profiles where id=owner for update;
  if profile.closing then raise exception 'This account is being deleted.'; end if;
  new_name := profile.display_name;
  new_version := profile.avatar_version;

  if p ? 'display_name' then
    if jsonb_typeof(p->'display_name') not in ('string','null') then
      raise exception 'Enter a display name with up to 60 characters.';
    end if;
    new_name := nullif(regexp_replace(p->>'display_name','^[[:space:]]+|[[:space:]]+$','','g'),'');
    if length(new_name)>60 or new_name ~ '[[:cntrl:]]' then
      raise exception 'Enter a display name with up to 60 characters.';
    end if;
  end if;

  if p ? 'avatar' then
    if p->'avatar'='null'::jsonb then
      delete from someday.profile_avatars where user_id=owner;
      new_version := null;
    else
      encoded := p->>'avatar';
      if jsonb_typeof(p->'avatar')<>'string' or length(encoded)>262144 then
        raise exception 'Choose a valid avatar image.';
      end if;
      begin
        photo := decode(encoded,'base64');
      exception when invalid_parameter_value then
        raise exception 'Choose a valid avatar image.';
      end;
      if octet_length(photo) not between 45 and 196608
        or substring(photo from 1 for 16) <> decode('89504e470d0a1a0a0000000d49484452','hex')
        or substring(photo from octet_length(photo)-11) <> decode('0000000049454e44ae426082','hex') then
        raise exception 'Choose a valid avatar image.';
      end if;
      if substring(photo from 17 for 3) <> decode('000000','hex')
        or substring(photo from 21 for 3) <> decode('000000','hex')
        or get_byte(photo,19) not between 1 and 192 or get_byte(photo,23) not between 1 and 192 then
        raise exception 'Choose a valid avatar image.';
      end if;
      insert into someday.profile_avatars(user_id,image) values(owner,photo)
        on conflict (user_id) do update set image=excluded.image;
      new_version := gen_random_uuid();
    end if;
  end if;

  update someday.profiles set display_name=new_name,avatar_version=new_version where id=owner;
  return jsonb_build_object('display_name',new_name,'avatar_version',new_version);
end $$;

revoke all on function public.someday_identity(text,jsonb) from public, anon, service_role;
grant execute on function public.someday_identity(text,jsonb) to authenticated;

commit;
