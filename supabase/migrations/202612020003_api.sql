begin;
alter table someday.profiles add column closing boolean not null default false;

create function someday.matches(value text, needle text) returns boolean
language sql immutable set search_path = '' as $$
  select strpos(lower(normalize(coalesce(value,''),NFKC)),lower(normalize(coalesce(needle,''),NFKC)))>0
$$;

create function someday.catalog(owner uuid, p jsonb, at_time timestamptz)
returns jsonb language sql stable set search_path = '' as $$
  with projected as materialized (
    select c.id,c.public_title,c.first_sealed_at,
      someday.phase(c,s.unlock_at,at_time) state,
      someday.visible(c,someday.phase(c,s.unlock_at,at_time)) visible,
      someday.meta(c,s,at_time,not someday.visible(c,someday.phase(c,s.unlock_at,at_time))) m,
      ct.name collection_name
    from someday.capsules c join someday.schedules s on s.capsule_id=c.id
    left join someday.collections ct on ct.id=c.collection_id and ct.user_id=c.user_id
    where c.user_id=owner and case when p->>'view'='deleted'
        then c.deleted_at > at_time - interval '30 days' else c.deleted_at is null end
  ), candidates as (
    select id,m,state from projected x
    where case p->>'view'
      when 'deleted' then true
      when 'hidden' then not visible
      when 'drafts' then state in ('draft','grace') and visible
      else visible end
    and (coalesce(p->>'state','')='' or m->>'state'=p->>'state')
    and (coalesce(p->>'collection','')='' or (m ? 'title' and coalesce(m->>'collection','none')=p->>'collection'))
    and (coalesce(p->>'tag','')='' or coalesce((m->'tags') ? (p->>'tag'),false))
    and (not coalesce((p->>'favorites')::boolean,false) or m->>'favorite'='true')
    and (coalesce(p->>'files','')='' or m->>'hasFiles'=p->>'files')
    and (coalesce(p->>'from','')='' or (m->>coalesce(nullif(p->>'dateField',''),'createdAt'))::timestamptz
      >= (p->>'from')::date::timestamp at time zone (select timezone from someday.profiles where id=owner))
    and (coalesce(p->>'through','')='' or (m->>coalesce(nullif(p->>'dateField',''),'createdAt'))::timestamptz
      < ((p->>'through')::date + 1)::timestamp at time zone (select timezone from someday.profiles where id=owner))
    and (coalesce(p->>'q','')=''
      or someday.matches(m->>'serial',p->>'q')
      or someday.matches(m->>'title',p->>'q')
      or (m ? 'title' and someday.matches(collection_name,p->>'q'))
      or exists(select from jsonb_array_elements_text(m->'tags') t where someday.matches(t,p->>'q'))
      or (m ? 'title' and p->>'view' is distinct from 'deleted' and state in ('draft','grace','opened') and (
        exists(select from someday.contents b where b.capsule_id=x.id and b.user_id=owner
          and (someday.matches(b.searchable,p->>'q') or someday.matches(b.snapshot::text,p->>'q')))
        or exists(select from someday.attachments a left join someday.replies r on r.id=a.reply_id
          where a.capsule_id=x.id and a.user_id=owner and a.ready_at is not null and r.deleted_at is null and someday.matches(a.filename,p->>'q'))
        or exists(select from someday.replies r where r.capsule_id=x.id and r.user_id=owner and r.deleted_at is null and someday.matches(r.searchable,p->>'q'))
      )))
  )
  select coalesce(jsonb_agg(m order by
    case when p->>'sort' in ('unlockAt','remaining') and not (p->>'sort'='remaining' and m->>'visibility'='quiet') then (m->>'unlockAt')::timestamptz end asc nulls last,
    case p->>'sort' when 'sealedAt' then (m->>'sealedAt')::timestamptz when 'openedAt' then (m->>'openedAt')::timestamptz
      when 'unlockAt' then null when 'remaining' then null else (m->>'createdAt')::timestamptz end desc nulls last,
    id),'[]') from candidates
$$;

create function someday.references_for(owner uuid, query text, at_time timestamptz)
returns jsonb language sql stable set search_path = '' as $$
  with available as materialized (
    select someday.target(owner,c.id,null,at_time) m, ct.name collection_name
    from someday.capsules c left join someday.collections ct on ct.id=c.collection_id
    where c.user_id=owner and c.deleted_at is null and c.serial_number is not null
    union all
    select someday.target(owner,c.id,r.id,at_time),ct.name
    from someday.replies r join someday.capsules c on c.id=r.capsule_id
    left join someday.collections ct on ct.id=c.collection_id
    where r.user_id=owner and r.published_at is not null and r.deleted_at is null
  )
  select coalesce(jsonb_agg(m),'[]') from (
    select m from available where m is not null and
      (someday.matches(m->>'serial',query) or someday.matches(m->>'title',query)
       or someday.matches(collection_name,query) or someday.matches(m->>'unlockAt',query)
       or someday.matches(m->>'sealedAt',query) or someday.matches(m->>'openedAt',query))
    order by (m->>'createdAt')::timestamptz desc limit 30
  ) results
$$;

create function someday.relationships(owner uuid, capsule uuid, at_time timestamptz)
returns jsonb language sql stable set search_path = '' as $$
  with visible_links as materialized (
    select distinct l.source_capsule,l.source_reply,l.target_capsule,l.target_reply,l.kind
    from someday.links l join someday.capsules c on c.id=l.source_capsule
    left join someday.replies r on r.id=l.source_reply
    where l.user_id=owner and c.opened_at is not null and c.deleted_at is null
      and (l.source_reply is null or (r.deleted_at is null and r.published_at is not null))
      and (capsule is null or l.target_capsule=capsule)
  ), projected as materialized (
    select l.kind,someday.target(owner,l.source_capsule,l.source_reply,at_time) source,
      someday.target(owner,l.target_capsule,l.target_reply,at_time) target
    from visible_links l
  )
  select coalesce(jsonb_agg(jsonb_build_object('kind',kind,'source',source,'target',target)),'[]')
  from projected where source is not null and target is not null
$$;

create function someday.export_archive(owner uuid, at_time timestamptz) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object('format','dear-someday','version',1,'exportedAt',at_time,
    'collections',(select coalesce(jsonb_agg(to_jsonb(c)-'user_id'),'[]') from someday.collections c where user_id=owner),
    'threads',(select coalesce(jsonb_agg(jsonb_build_object('id',t.id,'name',t.name,'members',(
      select coalesce(jsonb_agg(m.capsule_id order by m.added_at),'[]') from someday.thread_members m
      where m.thread_id=t.id and someday.target(owner,m.capsule_id,null,at_time) is not null
    ))),'[]') from someday.threads t where t.user_id=owner),
    'relations',someday.relationships(owner,null,at_time),
    'capsules',(select coalesce(jsonb_agg(case when m->>'state' in ('draft','grace','opened')
        then (someday.detail(owner,(m->>'id')::uuid,at_time)-'editTitle'-'editTags'-'editCollection'-'editFavorite'-'editFinish'-'editAppearance'-'editReminder'-'checkedAt')
        else m end),'[]')
        from jsonb_array_elements(someday.catalog(owner,'{}',at_time)) m
        )
    )
$$;

create function public.someday_api(action text, p jsonb default '{}') returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  owner uuid := auth.uid();
  capsule uuid := (p->>'id')::uuid;
  reply uuid := (p->>'reply')::uuid;
  at_time timestamptz;
  state text; result jsonb; requested_schedule jsonb; resolved jsonb; doc jsonb; first_date timestamptz;
  c someday.capsules; s someday.schedules; r someday.replies; profile someday.profiles;
  fresh_id uuid; next_num bigint;
begin
  perform set_config('response.headers','[{"Cache-Control":"private, no-store"}]',true);
  perform someday.bootstrap(owner);
  select * into profile from someday.profiles where id=owner;
  if profile.closing then raise exception 'This account is being deleted.'; end if;
  at_time := clock_timestamp();
  case action
    when 'setup' then
      return jsonb_build_object('profile',to_jsonb(profile)-'id'-'closing','now',at_time,
        'collections',(select coalesce(jsonb_agg(to_jsonb(k)-'user_id' order by k.name),'[]') from someday.collections k where k.user_id=owner),
        'tags',(select coalesce(jsonb_agg(t.name order by t.name),'[]') from someday.tags t where t.user_id=owner
          and exists(select from someday.capsule_tags m join someday.capsules tag_capsule on tag_capsule.id=m.capsule_id
            join someday.schedules tag_schedule on tag_schedule.capsule_id=tag_capsule.id
            where m.user_id=owner and m.name=t.name and someday.visible(tag_capsule,someday.phase(tag_capsule,tag_schedule.unlock_at,at_time))
              and not someday.concealed(tag_capsule,someday.phase(tag_capsule,tag_schedule.unlock_at,at_time)))),
        'dates',(select coalesce(jsonb_agg(to_jsonb(d)-'user_id' order by d.day),'[]') from someday.special_dates d where d.user_id=owner));
    when 'profile' then
      if not someday.zone_ok(p->>'timezone') then raise exception 'Choose a valid time zone.'; end if;
      update someday.profiles set timezone=p->>'timezone',theme=p->>'theme',
        reminders=(p->>'reminders')::boolean,previews=(p->>'previews')::boolean,
        atmosphere=(p->>'atmosphere')::boolean,color_progress=(p->>'color_progress')::boolean where id=owner;
      return '{}'::jsonb;
    when 'collection' then
      if p->>'op'='delete' then
        delete from someday.collections where id=capsule and user_id=owner;
      elsif capsule is not null then
        update someday.collections set name=btrim(p->>'name'),color=p->>'color',icon=p->>'icon' where id=capsule and user_id=owner;
      else
        insert into someday.collections(user_id,name,color,icon) values(owner,btrim(p->>'name'),p->>'color',p->>'icon');
      end if;
      return '{}'::jsonb;
    when 'special' then
      if p->>'op'='delete' then
        delete from someday.special_dates where id=capsule and user_id=owner;
      elsif capsule is not null then
        update someday.special_dates set name=btrim(p->>'name'),day=(p->>'day')::date where id=capsule and user_id=owner;
      else
        insert into someday.special_dates(user_id,name,day) values(owner,btrim(p->>'name'),(p->>'day')::date);
      end if;
      return '{}'::jsonb;
    when 'catalog' then return someday.catalog(owner,p,at_time);
    when 'detail' then
      result := someday.detail(owner,capsule,at_time);
      if result is null then raise exception 'This capsule is unavailable.'; end if;
      if result->>'state'='draft' and result->>'withdrawn'='true' then
        select * into s from someday.schedules where capsule_id=capsule;
        if s.draft_spec is not null then result := result || jsonb_build_object('schedule',s.draft_spec); end if;
      end if;
      return result;
    when 'preview' then
      select * into c from someday.capsules where id=capsule and user_id=owner and deleted_at is null;
      select * into s from someday.schedules where capsule_id=c.id;
      if c.id is not null and someday.phase(c,s.unlock_at,at_time) not in ('draft','grace') then
        raise exception 'This capsule is sealed.';
      end if;
      if c.id is not null and c.first_sealed_at is not null and s.spec=p->'schedule' then
        result := case when s.spec->>'kind'='surprise' then jsonb_build_object('range',jsonb_build_array(s.spec->'start',s.spec->'end'))
          else jsonb_build_object('due',s.unlock_at) end;
      else
        result := someday.resolve_schedule(p->'schedule',at_time,false);
      end if;
      return result || jsonb_build_object('graceCap',coalesce(c.grace_until,at_time+interval '24 hours'),'now',at_time,
        'needsRedraw',coalesce(c.first_sealed_at is not null and p->'schedule'->>'kind'='surprise' and s.spec is distinct from p->'schedule',false));
    when 'references' then return someday.references_for(owner,coalesce(p->>'q',''),at_time);
    when 'target' then return someday.target(owner,capsule,reply,at_time);
    when 'echoes' then return someday.relationships(owner,capsule,at_time);
    when 'graph' then return someday.relationships(owner,null,at_time);
    when 'correspondence' then
      return jsonb_build_object('links',someday.relationships(owner,null,at_time),
        'replies',(select coalesce(jsonb_agg(jsonb_build_object('id',rr.id,'capsule',parent.id,'title',parent.public_title,
          'serial',someday.serial_label(parent.serial_number,rr.reply_number),'publishedAt',rr.published_at) order by rr.published_at desc),'[]')
          from someday.replies rr join someday.capsules parent on parent.id=rr.capsule_id
          where rr.user_id=owner and rr.deleted_at is null and rr.published_at is not null and parent.deleted_at is null and parent.opened_at is not null));
    when 'export' then return someday.export_archive(owner,at_time);
    when 'threads' then
      return (select coalesce(jsonb_agg(jsonb_build_object('id',t.id,'name',t.name,'members',(
        select coalesce(jsonb_agg(v.m order by v.added_at),'[]') from (
          select someday.target(owner,m.capsule_id,null,at_time) m,m.added_at
          from someday.thread_members m where m.user_id=owner and m.thread_id=t.id
        ) v where v.m is not null
      )) order by t.name),'[]') from someday.threads t where t.user_id=owner);
    when 'thread' then
      if p->>'op'='delete' then delete from someday.threads where id=capsule and user_id=owner;
      elsif p->>'op'='add' then
        fresh_id := (p->>'member')::uuid;
        if someday.target(owner,fresh_id,null,at_time) is null then raise exception 'This capsule is unavailable.'; end if;
        insert into someday.thread_members(user_id,thread_id,capsule_id) values(owner,capsule,fresh_id) on conflict do nothing;
      elsif p->>'op'='remove' then
        delete from someday.thread_members where thread_id=capsule and user_id=owner and capsule_id=(p->>'member')::uuid;
      elsif capsule is not null then
        update someday.threads set name=btrim(p->>'name') where id=capsule and user_id=owner;
      else insert into someday.threads(user_id,name) values(owner,btrim(p->>'name'));
      end if;
      return '{}'::jsonb;
    when 'deleted_replies' then
      return (select coalesce(jsonb_agg(jsonb_build_object('id',deleted_reply.id,'capsule',parent.id,'serial',someday.serial_label(parent.serial_number,deleted_reply.reply_number),
        'deletedAt',deleted_reply.deleted_at) order by deleted_reply.deleted_at desc),'[]')
        from someday.replies deleted_reply join someday.capsules parent on parent.id=deleted_reply.capsule_id
        where deleted_reply.user_id=owner and parent.deleted_at is null and deleted_reply.deleted_at>at_time-interval '30 days');
    when 'create' then
      if capsule is not null and not exists(select from someday.capsules where id=capsule and user_id=owner and opened_at is not null and deleted_at is null) then
        raise exception 'Open the source capsule first.';
      end if;
      insert into someday.capsules(user_id) values(owner) returning id into fresh_id;
      insert into someday.contents(capsule_id,user_id) values(fresh_id,owner);
      insert into someday.schedules(capsule_id,user_id,draft_spec) values(fresh_id,owner,jsonb_build_object('kind','date','zone',profile.timezone));
      if capsule is not null then insert into someday.links(user_id,source_capsule,target_capsule,kind) values(owner,fresh_id,capsule,'future'); end if;
      if p->'quote' is not null and jsonb_typeof(p->'quote')='object' then
        if p->'quote'->>'kind' is distinct from 'quote' then raise exception 'Select text from an opened letter or reply.'; end if;
        doc := jsonb_build_object('type','doc','content',jsonb_build_array(
          jsonb_build_object('type','capsuleRef','attrs',p->'quote'),jsonb_build_object('type','paragraph')));
        perform someday.index_document(owner,fresh_id,null,doc,null,at_time);
        update someday.contents set body=doc where capsule_id=fresh_id;
      end if;
      return jsonb_build_object('id',fresh_id);
    else null;
  end case;

  select * into c from someday.capsules where id=capsule and user_id=owner for update;
  if not found then raise exception 'This capsule is unavailable.'; end if;
  select * into s from someday.schedules where capsule_id=c.id;
  at_time := clock_timestamp();
  state := someday.phase(c,s.unlock_at,at_time);

  if action in ('restore','purge') then
    if action='restore' and c.deleted_at is null then return jsonb_build_object('id',c.id); end if;
    if c.deleted_at is null or c.deleted_at <= at_time-interval '30 days' then raise exception 'This capsule is unavailable.'; end if;
    if action='purge' then delete from someday.capsules where id=c.id;
    else update someday.capsules set deleted_at=null,version=version+1 where id=c.id;
    end if;
    return jsonb_build_object('id',c.id);
  end if;
  if c.deleted_at is not null then raise exception 'This capsule is unavailable.'; end if;

  case action
    when 'delete' then
      update someday.capsules set deleted_at=at_time,version=version+1 where id=c.id;
      return '{}'::jsonb;
    when 'open' then
      if state='ready' then update someday.capsules set opened_at=at_time,withdrawn=false,version=version+1 where id=c.id;
      elsif state<>'opened' then raise exception 'This capsule is still sealed.'; end if;
      return someday.detail(owner,c.id,at_time);
    when 'withdraw' then
      if state='draft' and c.withdrawn then return someday.detail(owner,c.id,at_time); end if;
      if state<>'grace' then raise exception 'The grace period has ended.'; end if;
      update someday.capsules set withdrawn=true,version=version+1 where id=c.id;
    when 'seal_now' then
      if state in ('sealed','ready','opened') then return coalesce(someday.detail(owner,c.id,at_time),jsonb_build_object('id',c.id,'hidden',true)); end if;
      if state<>'grace' then raise exception 'Seal this draft first.'; end if;
      if exists(select from someday.attachments where capsule_id=c.id and reply_id is null and ready_at is null)
        then raise exception 'Finish or cancel uploads before sealing.'; end if;
      update someday.capsules set grace_until=at_time,withdrawn=false,version=version+1 where id=c.id;
    when 'organize' then
      if not someday.visible(c,state) or someday.concealed(c,state) then raise exception 'This capsule is unavailable.'; end if;
      if state in ('draft','grace') then raise exception 'Organize this capsule in the editor.'; end if;
      perform someday.organize(owner,c.id,p);
      update someday.capsules set reminder=coalesce((p->>'reminder')::boolean,reminder) where id=c.id;
    when 'save' then
      if state not in ('draft','grace') then raise exception 'This capsule is sealed.'; end if;
      if (p->>'version')::bigint is distinct from c.version then raise sqlstate 'PT409' using message='This capsule changed on another device.'; end if;
      doc := p->'body';
      requested_schedule := p->'schedule';
      if requested_schedule is null or not someday.zone_ok(requested_schedule->>'zone') then raise exception 'Choose a valid time zone.'; end if;
      if octet_length(coalesce((p->'snapshot')::text,''))>32000 then raise exception 'The snapshot is too large.'; end if;
      perform someday.index_document(owner,c.id,null,doc,(select body from someday.contents where capsule_id=c.id),at_time);
      at_time := clock_timestamp();
      if someday.phase(c,s.unlock_at,at_time) not in ('draft','grace') then raise exception 'This capsule is sealed.'; end if;
      if state='grace' and requested_schedule is distinct from s.spec then
        if requested_schedule->>'kind'='surprise' and not coalesce((p->>'redraw')::boolean,false) then raise exception 'Confirm drawing a new opening date.'; end if;
        resolved := someday.resolve_schedule(requested_schedule,at_time,true);
        update someday.schedules set spec=requested_schedule,unlock_at=(resolved->>'due')::timestamptz,
          original_timezone=resolved->>'zone',original_local_datetime=(resolved->>'local')::timestamp where capsule_id=c.id;
      elsif state='draft' then
        update someday.schedules set draft_spec=requested_schedule where capsule_id=c.id;
      end if;
      perform someday.organize(owner,c.id,p);
      update someday.capsules set public_title=coalesce(p->>'title',''),appearance=coalesce(p->>'appearance','letter'),
        finish=coalesce(p->'finish','{}'),visibility=coalesce(p->>'visibility','normal'),reminder=coalesce((p->>'reminder')::boolean,false),
        version=version+1 where id=c.id;
      update someday.contents set body=doc,searchable=someday.search_text(doc),snapshot=coalesce(p->'snapshot','{}') where capsule_id=c.id;
    when 'seal' then
      if state<>'draft' then
        if c.first_sealed_at is not null then return coalesce(someday.detail(owner,c.id,at_time),jsonb_build_object('id',c.id,'hidden',true)); end if;
        raise exception 'Save the draft first.';
      end if;
      if (p->>'version')::bigint is distinct from c.version then raise sqlstate 'PT409' using message='This capsule changed on another device.'; end if;
      if exists(select from someday.attachments where capsule_id=c.id and reply_id is null and ready_at is null)
        then raise exception 'Finish or cancel uploads before sealing.'; end if;
      if not exists(select from someday.contents b where b.capsule_id=c.id and
        (btrim(b.searchable)<>'' or b.snapshot <> '{}' or exists(select from someday.nodes(b.body) n where n->>'type' in ('vaultImage','capsuleRef'))))
        and not exists(select from someday.attachments where capsule_id=c.id and reply_id is null and ready_at is not null)
        then raise exception 'Add a letter, image, attachment, or snapshot before sealing.'; end if;
      at_time := clock_timestamp();
      if someday.phase(c,s.unlock_at,at_time)<>'draft' then raise exception 'The grace period has ended.'; end if;
      requested_schedule := coalesce(s.draft_spec,s.spec);
      if c.first_sealed_at is null or requested_schedule is distinct from s.spec then
        if c.first_sealed_at is not null and requested_schedule->>'kind'='surprise' and not coalesce((p->>'redraw')::boolean,false)
          then raise exception 'Confirm drawing a new opening date.'; end if;
        resolved := someday.resolve_schedule(requested_schedule,at_time,true);
        if requested_schedule->>'kind'='after' and p->>'reviewedDue' is not null and
          ((p->>'reviewedDue')::timestamptz at time zone (resolved->>'zone'))::date <> (resolved->>'local')::timestamp::date then
          raise exception 'The opening date changed. Review it again.';
        end if;
        update someday.schedules set spec=requested_schedule,unlock_at=(resolved->>'due')::timestamptz,
          original_timezone=resolved->>'zone',original_local_datetime=(resolved->>'local')::timestamp,draft_spec=null where capsule_id=c.id;
      end if;
      next_num := c.serial_number;
      if next_num is null then
        update someday.counters set next_serial=next_serial+1 where user_id=owner returning next_serial-1 into next_num;
      end if;
      first_date := coalesce(c.first_sealed_at,at_time);
      update someday.capsules set serial_number=next_num,first_sealed_at=first_date,
        grace_until=case when coalesce((p->>'immediate')::boolean,false) then at_time else coalesce(c.grace_until,at_time+interval '24 hours') end,
        withdrawn=false, version=version+1 where id=c.id;
    when 'reply_new' then
      if state<>'opened' then raise exception 'Open this capsule before replying.'; end if;
      select id into fresh_id from someday.replies where capsule_id=c.id and published_at is null and deleted_at is null
        order by created_at desc limit 1;
      if found then return jsonb_build_object('id',fresh_id); end if;
      update someday.capsules set next_reply=next_reply+1 where id=c.id returning next_reply-1 into next_num;
      insert into someday.replies(user_id,capsule_id,reply_number) values(owner,c.id,next_num) returning id into fresh_id;
      return jsonb_build_object('id',fresh_id);
    when 'reply_save', 'reply_delete', 'reply_restore', 'reply_purge' then
      if state<>'opened' then raise exception 'This reply is unavailable.'; end if;
      select * into r from someday.replies where id=reply and user_id=owner and capsule_id=c.id for update;
      if not found then raise exception 'This reply is unavailable.'; end if;
      if action='reply_save' and r.deleted_at is null then
        if (p->>'version')::bigint is distinct from r.version then raise sqlstate 'PT409' using message='This reply changed on another device.'; end if;
        doc:=p->'body';
        perform someday.index_document(owner,c.id,r.id,doc,r.body,at_time);
        if exists(select from someday.attachments where reply_id=r.id and ready_at is null) then raise exception 'Finish or cancel uploads first.'; end if;
        if btrim(someday.search_text(doc))='' and not exists(select from someday.nodes(doc) n where n->>'type' in ('vaultImage','capsuleRef'))
          and not exists(select from someday.attachments where reply_id=r.id and ready_at is not null) then raise exception 'Write a reply or add an attachment.'; end if;
        update someday.replies set body=doc,searchable=someday.search_text(doc),published_at=coalesce(published_at,at_time),
          updated_at=case when published_at is not null then at_time end,version=version+1 where id=r.id;
      elsif action='reply_delete' and r.deleted_at is null then
        update someday.replies set deleted_at=at_time,version=version+1 where id=r.id;
      elsif action in ('reply_restore','reply_purge') and r.deleted_at>at_time-interval '30 days' then
        if action='reply_purge' then delete from someday.replies where id=r.id;
        else update someday.replies set deleted_at=null,version=version+1 where id=r.id; end if;
      else raise exception 'This reply is unavailable.';
      end if;
    else raise exception 'Unknown operation.';
  end case;
  return coalesce(someday.detail(owner,c.id,at_time),jsonb_build_object('id',c.id,'hidden',true));
exception when foreign_key_violation then
  raise exception 'That item is unavailable.';
when unique_violation then
  raise exception 'That name is already in use.';
when check_violation or not_null_violation then
  raise exception 'Check the values and try again.';
end $$;

revoke all on function public.someday_api(text,jsonb) from public, anon, service_role;
grant execute on function public.someday_api(text,jsonb) to authenticated;
commit;
