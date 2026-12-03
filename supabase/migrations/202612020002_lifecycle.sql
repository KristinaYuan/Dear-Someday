begin;
alter table someday.schedules add column draft_spec jsonb;
create function someday.bootstrap(owner uuid) returns void
language plpgsql set search_path = '' as $$
begin
  if owner is null or not exists(select 1 from auth.users where id=owner) then
    raise exception 'Sign in to continue.';
  end if;
  insert into someday.profiles(id) values(owner) on conflict do nothing;
  if found then
    insert into someday.counters(user_id) values(owner);
    insert into someday.collections(user_id,name,color,icon) values
      (owner,'Letters','blue','letter'),(owner,'Memories','pink','image'),
      (owner,'Predictions','blue','star'),(owner,'Thoughts','paper','book'),
      (owner,'Dreams','pink','heart'),(owner,'Miscellaneous','paper','box');
  end if;
end $$;

create function someday.phase(c someday.capsules, due timestamptz, at_time timestamptz)
returns text language sql immutable set search_path = '' as $$
  select case when c.opened_at is not null then 'opened'
    when c.first_sealed_at is null then 'draft'
    when due <= at_time then 'ready'
    when c.grace_until > at_time and c.withdrawn then 'draft'
    when c.grace_until > at_time then 'grace'
    else 'sealed' end
$$;

create function someday.zone_ok(zone text) returns boolean
language sql stable set search_path = '' as $$
  select zone is not null and length(zone) <= 80 and (zone='UTC' or (zone like '%/%' and zone not like 'posix/%' and zone not like 'right/%')) and exists(select from pg_timezone_names where name=zone)
$$;

create function someday.local_instant(wall timestamp, zone text) returns timestamptz
language plpgsql stable set search_path = '' as $$
declare actual timestamptz;
begin
  if not someday.zone_ok(zone) or wall is null or not isfinite(wall) then
    raise exception 'Choose a valid date and time zone.';
  end if;
  actual := wall at time zone zone;
  if actual at time zone zone <> wall then
    raise exception 'That local time is skipped by daylight saving time.';
  end if;
  return actual;
end $$;

create function someday.resolve_schedule(spec jsonb, at_time timestamptz, draw boolean)
returns jsonb language plpgsql volatile set search_path = '' as $$
declare
  zone text := spec->>'zone'; kind text := spec->>'kind';
  local_time timestamp; due timestamptz;
  start_day date; end_day date; first_day date; amount integer;
begin
  if not someday.zone_ok(zone) then raise exception 'Choose a valid time zone.'; end if;
  case kind
    when 'date', 'special' then
      local_time := (spec->>'date')::date + coalesce(nullif(spec->>'time',''),'00:00')::time;
    when 'after' then
      amount := (spec->>'amount')::integer;
      if amount is null or amount not between 1 and 365000 then raise exception 'Enter a positive duration.'; end if;
      local_time := (at_time at time zone zone) + case spec->>'unit'
        when 'days' then make_interval(days => amount)
        when 'weeks' then make_interval(weeks => amount)
        when 'months' then make_interval(months => amount)
        when 'years' then make_interval(years => amount) end;
    when 'surprise' then
      start_day := (spec->>'start')::date;
      end_day := (spec->>'end')::date;
      if start_day is null or end_day is null or not isfinite(start_day) or not isfinite(end_day)
          or end_day < start_day or end_day - start_day > 3650000 then
        raise exception 'Choose a valid opening range.';
      end if;
      first_day := greatest(start_day,(at_time at time zone zone)::date + 1);
      if first_day > end_day or first_day <> start_day then
        raise exception 'Choose a range starting on a future date.';
      end if;
      if not draw then return jsonb_build_object('range',jsonb_build_array(start_day,end_day)); end if;
      local_time := (first_day + floor(random() * (end_day - first_day + 1))::integer)::timestamp;
      -- A time zone may skip midnight or an entire calendar day.
      due := local_time at time zone zone;
      if (due at time zone zone)::date > end_day then
        due := ((start_day::timestamp) at time zone zone);
        if (due at time zone zone)::date > end_day then raise exception 'Choose a range with a valid local date.'; end if;
      end if;
      local_time := due at time zone zone;
    else raise exception 'Choose an opening schedule.';
  end case;
  if due is null then due := someday.local_instant(local_time,zone); end if;
  if due <= at_time then raise exception 'The opening time must be in the future.'; end if;
  return jsonb_build_object('due',due,'local',local_time,'zone',zone);
exception when invalid_datetime_format or datetime_field_overflow or invalid_text_representation or numeric_value_out_of_range then
  raise exception 'Choose a valid opening date or duration.';
end $$;

create function someday.serial_label(n bigint, r integer default null) returns text
language sql immutable set search_path = '' as $$
  select case when n is null then null else '#'||lpad(n::text,greatest(4,length(n::text)),'0')
        ||coalesce('-R'||lpad(r::text,greatest(2,length(r::text)),'0'),'') end
$$;

create function someday.nodes(doc jsonb) returns setof jsonb
language sql immutable set search_path = '' as $$
  with recursive tree(node,path) as (
    select doc,array[]::bigint[] union all
    select child.node,path||child.position from tree cross join lateral jsonb_array_elements(
      case when jsonb_typeof(tree.node->'content')='array' then tree.node->'content' else '[]'::jsonb end)
      with ordinality child(node,position)
  ) select node from tree order by path
$$;

create function someday.search_text(doc jsonb) returns text
language sql immutable set search_path = '' as $$
  select regexp_replace(coalesce(string_agg(
    (select string_agg(case n->>'type' when 'hardBreak' then ' ' else n->>'text' end,'' order by i)
      from someday.nodes(block) with ordinality t(n,i)
      where n->>'type' in ('text','hardBreak')), ' ' order by position),''), '[[:space:]]+', ' ', 'g')
  from someday.nodes(doc) with ordinality blocks(block,position)
  where block->>'type' in ('paragraph','heading','codeBlock')
$$;

create function someday.visible(c someday.capsules, state text) returns boolean
language sql immutable set search_path = '' as $$
  select c.deleted_at is null and (c.visibility <> 'forgotten' or c.first_sealed_at is null or state in ('ready','opened'))
$$;

create function someday.concealed(c someday.capsules, state text) returns boolean
language sql immutable set search_path = '' as $$
  select c.first_sealed_at is not null and state not in ('ready','opened') and c.visibility in ('mystery','forgotten')
$$;

create function someday.meta(c someday.capsules, s someday.schedules, at_time timestamptz, hidden boolean default false)
returns jsonb language plpgsql stable set search_path = '' as $$
declare
  state text := someday.phase(c,s.unlock_at,at_time);
  masked boolean := hidden or someday.concealed(c,state);
  secret_date boolean := (s.spec->>'kind' = 'surprise') and state not in ('ready','opened');
begin
  if hidden then
    return jsonb_build_object('id',c.id,'serial',someday.serial_label(c.serial_number),
      'state',state,'deletedAt',c.deleted_at);
  end if;
  if masked then
    return jsonb_strip_nulls(jsonb_build_object('id',c.id,'serial',someday.serial_label(c.serial_number),
      'state',state,'visibility',c.visibility,'unlockAt',case when not secret_date then s.unlock_at end,
      'range',case when s.spec->>'kind'='surprise' then jsonb_build_array(s.spec->'start',s.spec->'end') end));
  end if;
  return jsonb_strip_nulls(jsonb_build_object(
    'id',c.id,'serial',someday.serial_label(c.serial_number),'state',state,'deletedAt',c.deleted_at,
    'title',case when not masked then c.public_title end,
    'collection',case when not masked then c.collection_id end,
    'tags',case when not masked then (select coalesce(jsonb_agg(name order by name),'[]') from someday.capsule_tags where user_id=c.user_id and capsule_id=c.id) end,
    'favorite',case when not masked then c.favorite end,
    'appearance',case when not masked then c.appearance end,'finish',case when not masked then c.finish end,
    'visibility',c.visibility,'reminder',case when not masked then c.reminder end,
    'createdAt',c.created_at,'sealedAt',c.first_sealed_at,'openedAt',c.opened_at,
    'graceUntil',case when state in ('draft','grace') and not secret_date then least(c.grace_until,s.unlock_at) end,
    'graceCap',case when state in ('draft','grace') then c.grace_until end,
    'withdrawn',state='draft' and c.withdrawn,'unlockAt',case when not secret_date then s.unlock_at end,
    'range',case when s.spec->>'kind'='surprise' then jsonb_build_array(s.spec->'start',s.spec->'end') end,
    'originalZone',case when not masked then s.original_timezone end,
    'originalLocal',case when not masked and not secret_date then s.original_local_datetime end,
    'hasFiles',case when not masked then exists(select 1 from someday.attachments a where a.user_id=c.user_id and a.capsule_id=c.id and a.reply_id is null and a.ready_at is not null) end
  ));
end $$;

create function someday.files(owner uuid, capsule uuid, reply uuid)
returns jsonb language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id',a.id,'name',a.filename,'mime',a.mime,'size',a.size,'checksum',a.checksum)
    order by a.created_at), '[]'::jsonb)
  from someday.attachments a where a.user_id=owner and a.capsule_id=capsule and a.reply_id is not distinct from reply and a.ready_at is not null
$$;

create function someday.replies_json(owner uuid, capsule uuid)
returns jsonb language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id',r.id,'serial',someday.serial_label(c.serial_number,r.reply_number),
    'body',case when r.deleted_at is null then r.body end,'version',r.version,'publishedAt',r.published_at,
    'createdAt',r.created_at,'updatedAt',r.updated_at,'deletedAt',r.deleted_at,
    'files',case when r.deleted_at is null then someday.files(owner,capsule,r.id) end)) order by r.created_at),'[]')
  from someday.replies r join someday.capsules c on c.id=r.capsule_id
  where r.user_id=owner and r.capsule_id=capsule
  and (r.deleted_at is null or r.deleted_at > statement_timestamp() - interval '30 days')
$$;

create function someday.detail(owner uuid, capsule uuid, at_time timestamptz)
returns jsonb language plpgsql stable set search_path = '' as $$
declare c someday.capsules; s someday.schedules; b someday.contents; state text; result jsonb;
begin
  select * into c from someday.capsules where id=capsule and user_id=owner and deleted_at is null;
  if not found then return null; end if;
  select * into s from someday.schedules where capsule_id=c.id;
  state := someday.phase(c,s.unlock_at,at_time);
  if not someday.visible(c,state) and state not in ('draft','grace') then return null; end if;
  result := someday.meta(c,s,at_time);
  if state in ('draft','grace','opened') then
    select * into b from someday.contents where capsule_id=c.id;
    result := result || jsonb_build_object('body',b.body,'snapshot',b.snapshot,'files',someday.files(owner,c.id,null));
  end if;
  if state in ('draft','grace') then
    result := result || jsonb_build_object('version',c.version,'editTitle',c.public_title,'editCollection',c.collection_id,
      'editTags',(select coalesce(jsonb_agg(name order by name),'[]') from someday.capsule_tags where user_id=owner and capsule_id=c.id),
      'editFavorite',c.favorite,'editAppearance',c.appearance,'editFinish',c.finish,'editReminder',c.reminder,'withdrawn',c.withdrawn,
      'graceUntil',case when s.spec->>'kind' is distinct from 'surprise' then least(c.grace_until,s.unlock_at) end,
      'future',exists(select 1 from someday.links l where l.user_id=owner and l.source_capsule=c.id and l.kind='future'),
      'schedule',case when state='draft' then coalesce(s.draft_spec,s.spec) else s.spec end);
  elsif state='opened' then
    result := result || jsonb_build_object('replies',someday.replies_json(owner,c.id));
  end if;
  return result || jsonb_build_object('checkedAt',at_time);
end $$;

create function someday.organize(owner uuid, capsule uuid, p jsonb) returns void
language plpgsql set search_path = '' as $$
begin
  update someday.capsules set collection_id=(p->>'collection')::uuid,
    favorite=coalesce((p->>'favorite')::boolean,false)
  where id=capsule and user_id=owner;
  delete from someday.capsule_tags where user_id=owner and capsule_id=capsule;
  insert into someday.tags(user_id,name)
    select owner,btrim(tag) from jsonb_array_elements_text(coalesce(p->'tags','[]')) tag
    where length(btrim(tag))>0 on conflict do nothing;
  insert into someday.capsule_tags(user_id,capsule_id,name)
    select distinct owner,capsule,btrim(tag) from jsonb_array_elements_text(coalesce(p->'tags','[]')) tag
    where length(btrim(tag))>0;
end $$;

create function someday.target(owner uuid, capsule uuid, reply uuid, at_time timestamptz)
returns jsonb language plpgsql stable set search_path = '' as $$
declare c someday.capsules; s someday.schedules; r someday.replies; state text;
begin
  select * into c from someday.capsules where id=capsule and user_id=owner and deleted_at is null and serial_number is not null;
  if not found then return null; end if;
  select * into s from someday.schedules where capsule_id=c.id;
  state := someday.phase(c,s.unlock_at,at_time);
  if not someday.visible(c,state) or someday.concealed(c,state) then return null; end if;
  if reply is not null then
    if state <> 'opened' then return null; end if;
    select * into r from someday.replies where id=reply and user_id=owner and capsule_id=c.id and deleted_at is null and published_at is not null;
    if not found then return null; end if;
  end if;
  return someday.meta(c,s,at_time) || jsonb_build_object('serial',someday.serial_label(c.serial_number,r.reply_number),'reply',r.id);
end $$;

create function someday.index_document(owner uuid, capsule uuid, reply uuid, doc jsonb, old_doc jsonb, at_time timestamptz)
returns void language plpgsql set search_path = '' as $$
declare node jsonb; attrs jsonb; target_id uuid; target_reply_id uuid; kind text;
begin
  if doc is null or doc->>'type' is distinct from 'doc' or octet_length(doc::text)>2000000 then
    raise exception 'The letter is too large or invalid.';
  end if;
  if (select count(*) from someday.nodes(doc)) > 20000 then raise exception 'The letter is too large.'; end if;
  delete from someday.links where user_id=owner and source_capsule=capsule
    and source_reply is not distinct from reply and someday.links.kind <> 'future';
  for node in select * from someday.nodes(doc) loop
    attrs := node->'attrs';
    if not coalesce(node->>'type' in ('doc','text','paragraph','heading','hardBreak','horizontalRule','bulletList',
      'orderedList','listItem','blockquote','codeBlock','vaultImage','capsuleRef'),false)
      or (node->>'type'='text' and coalesce(node->>'text','')='')
      or (node ? 'content' and jsonb_typeof(node->'content') <> 'array')
      or (node ? 'marks' and jsonb_typeof(node->'marks') <> 'array') then
      raise exception 'The letter contains unsupported formatting.';
    end if;
    if node->>'type'='vaultImage' and not exists(
      select 1 from someday.attachments a where a.id=(attrs->>'id')::uuid and a.user_id=owner
        and a.capsule_id=capsule and a.reply_id is not distinct from reply and a.ready_at is not null
        and a.mime in ('image/png','image/jpeg','image/webp','image/gif','image/avif')
    ) then raise exception 'Wait for the image to finish uploading.'; end if;
    if node->>'type'='capsuleRef' then
      target_id := (attrs->>'capsule')::uuid;
      target_reply_id := (attrs->>'reply')::uuid;
      kind := attrs->>'kind';
      if not exists(select from someday.nodes(old_doc) existing where existing=node) then
        if someday.target(owner,target_id,target_reply_id,at_time) is null then
          raise exception 'This reference is unavailable.';
        end if;
        if kind='quote' and not exists (
          select 1 from someday.capsules c join someday.contents b on b.capsule_id=c.id
          left join someday.replies r on r.id=target_reply_id and r.capsule_id=c.id and r.deleted_at is null
          where c.id=target_id and c.user_id=owner and c.opened_at is not null
            and length(btrim(attrs->>'quote')) between 1 and 12000
            and strpos(case when target_reply_id is null then b.searchable else r.searchable end,
              regexp_replace(btrim(attrs->>'quote'),'[[:space:]]+',' ','g'))>0
        ) then raise exception 'Select text from an opened letter or reply.'; end if;
      end if;
      insert into someday.links(user_id,source_capsule,source_reply,target_capsule,target_reply,kind)
        values(owner,capsule,reply,target_id,target_reply_id,kind);
    end if;
  end loop;
end $$;
commit;
