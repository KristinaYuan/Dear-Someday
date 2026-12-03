begin;

alter table someday.collections add column is_builtin boolean not null default false;

create function someday.default_collections()
returns table (name text, color text, icon text)
language sql immutable set search_path = '' as $$
  values ('Letters','blue','letter'), ('Memories','pink','image'),
    ('Predictions','blue','star'), ('Thoughts','paper','book'),
    ('Dreams','pink','heart'), ('Miscellaneous','paper','box')
$$;

-- Legacy rows have no provenance. Preserve names, styles, IDs, and past deletions.
update someday.collections c
set is_builtin = true
from someday.default_collections() d
where (c.name,c.color,c.icon) = (d.name,d.color,d.icon);

create or replace function someday.bootstrap(owner uuid) returns void
language plpgsql set search_path = '' as $$
begin
  if owner is null or not exists(select 1 from auth.users where id=owner) then
    raise exception 'Sign in to continue.';
  end if;
  insert into someday.profiles(id) values(owner) on conflict do nothing;
  if found then
    insert into someday.counters(user_id) values(owner);
    insert into someday.collections(user_id,name,color,icon,is_builtin)
      select owner,name,color,icon,true from someday.default_collections();
  end if;
end $$;

create function someday.protect_default_collection() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    -- Allow account deletion to cascade through the owner's collections.
    if old.is_builtin and exists(select from someday.profiles where id=old.user_id) then
      raise exception 'Default collections are read-only.';
    end if;
    return old;
  end if;
  if old.is_builtin then raise exception 'Default collections are read-only.'; end if;
  return new;
end $$;

create trigger protect_default_collection
before update or delete on someday.collections
for each row execute function someday.protect_default_collection();

revoke execute on function someday.default_collections(), someday.protect_default_collection()
  from public, anon, authenticated;

commit;
