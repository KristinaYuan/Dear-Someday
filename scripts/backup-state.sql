set timezone='UTC';
select jsonb_build_object(
  'format','dear-someday-recovery',
  'version',1,
  'counts',(select jsonb_object_agg(name,amount) from (
    select 'profiles' name,count(*) amount from someday.profiles
    union all select 'profile_avatars',count(*) from someday.profile_avatars
    union all select 'counters',count(*) from someday.counters
    union all select 'capsules',count(*) from someday.capsules
    union all select 'schedules',count(*) from someday.schedules
    union all select 'contents',count(*) from someday.contents
    union all select 'collections',count(*) from someday.collections
    union all select 'tags',count(*) from someday.tags
    union all select 'capsule_tags',count(*) from someday.capsule_tags
    union all select 'special_dates',count(*) from someday.special_dates
    union all select 'attachments',count(*) from someday.attachments
    union all select 'replies',count(*) from someday.replies
    union all select 'links',count(*) from someday.links
    union all select 'threads',count(*) from someday.threads
    union all select 'thread_members',count(*) from someday.thread_members
    union all select 'notification_jobs',count(*) from someday.notification_jobs
    union all select 'object_gc',count(*) from someday.object_gc
    union all select 'auth_users',count(*) from auth.users
    union all select 'auth_identities',count(*) from auth.identities
    union all select 'auth_mfa_factors',count(*) from auth.mfa_factors
  ) t),
  'records',jsonb_build_object(
    'profiles',(select md5(coalesce(string_agg(md5(to_jsonb(p)::text),',' order by id),'')) from someday.profiles p),
    'profile_avatars',(select md5(coalesce(string_agg(md5(image),',' order by user_id),'')) from someday.profile_avatars),
    'capsules',(select md5(coalesce(string_agg(md5(to_jsonb(c)::text),',' order by id),'')) from someday.capsules c),
    'contents',(select md5(coalesce(string_agg(md5(to_jsonb(b)::text),',' order by capsule_id),'')) from someday.contents b),
    'schedules',(select md5(coalesce(string_agg(md5(to_jsonb(s)::text),',' order by capsule_id),'')) from someday.schedules s),
    'replies',(select md5(coalesce(string_agg(md5(to_jsonb(r)::text),',' order by id),'')) from someday.replies r),
    'links',(select md5(coalesce(string_agg(md5(to_jsonb(l)::text),',' order by id),'')) from someday.links l),
    'thread_members',(select md5(coalesce(string_agg(md5(to_jsonb(m)::text),',' order by thread_id,capsule_id),'')) from someday.thread_members m),
    'counters',(select md5(coalesce(string_agg(md5(to_jsonb(n)::text),',' order by user_id),'')) from someday.counters n)
  ),
  'files',(select coalesce(jsonb_agg(jsonb_build_object('path',object_path,'size',size,'sha256',checksum)
    order by object_path),'[]') from someday.attachments where ready_at is not null),
  'integrity',not exists(
    select 1 from someday.profiles pr left join someday.profile_avatars a on a.user_id=pr.id
    where (pr.avatar_version is null) <> (a.user_id is null)
  ) and not exists(
    select 1 from someday.capsules c left join someday.counters n on n.user_id=c.user_id
      left join someday.schedules s on s.capsule_id=c.id left join someday.contents b on b.capsule_id=c.id
    where n.user_id is null or s.capsule_id is null or b.capsule_id is null or n.next_serial<=c.serial_number
      or (c.first_sealed_at is not null and s.unlock_at is null)
      or c.next_reply<=(select max(reply_number) from someday.replies r where r.capsule_id=c.id)
  ) and not exists(
    select 1 from someday.links l left join someday.capsules c on c.id=l.target_capsule
      left join someday.replies r on r.id=l.target_reply
    where (c.id is not null and c.user_id<>l.user_id) or (r.id is not null and (r.user_id<>l.user_id or r.capsule_id<>l.target_capsule))
  )
);
