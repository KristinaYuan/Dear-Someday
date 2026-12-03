begin;

create function someday.draft_has_content(c someday.capsules) returns boolean
language sql stable set search_path = '' as $$
  select normalize(c.public_title,NFKC) ~ '[^[:space:]]'
    or exists (
      select from someday.contents b
      where b.user_id=c.user_id and b.capsule_id=c.id and (
        normalize(b.searchable,NFKC) ~ '[^[:space:]]'
        or exists (select from someday.nodes(b.body) n where n->>'type' in ('vaultImage','capsuleRef'))
        or exists (
          select from jsonb_each_text(case when jsonb_typeof(b.snapshot)='object' then b.snapshot else '{}' end) field
          where normalize(field.value,NFKC) ~ '[^[:space:]]'
        )
      )
    )
    or exists (
      select from someday.attachments a
      where a.user_id=c.user_id and a.capsule_id=c.id and a.reply_id is null and a.ready_at is not null
    )
$$;

revoke execute on function someday.draft_has_content(someday.capsules) from public, anon, authenticated;

create or replace function someday.catalog(owner uuid, p jsonb, at_time timestamptz)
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
      and (p->>'view'='deleted' or c.first_sealed_at is not null or someday.draft_has_content(c))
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

commit;
