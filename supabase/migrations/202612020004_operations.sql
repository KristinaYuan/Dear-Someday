begin;
create function public.someday_file(owner uuid, action text, p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  capsule uuid := (p->>'capsule')::uuid; reply uuid := (p->>'reply')::uuid; file_id uuid := (p->>'id')::uuid;
  c someday.capsules; a someday.attachments; state text; due timestamptz;
  file_size bigint := (p->>'size')::bigint; editable boolean; body jsonb;
begin
  if not exists(select from auth.users where id=owner) then raise exception 'Sign in to continue.'; end if;
  if action in ('reserve','cancel_upload') and file_id is not null then
    perform pg_advisory_xact_lock(hashtextextended(owner::text||file_id::text,0));
  end if;
  if action <> 'reserve' then
    select * into a from someday.attachments where user_id=owner and id=file_id;
    if not found and action='cancel_upload' then return '{}'::jsonb; end if;
    if not found then raise exception 'This file is unavailable.'; end if;
    capsule := a.capsule_id; reply := a.reply_id;
  end if;
  if action='reserve' then
    perform someday.bootstrap(owner);
    perform 1 from someday.profiles where id=owner and not closing for update;
    if not found then raise exception 'This account is unavailable.'; end if;
  end if;
  select * into c from someday.capsules where id=capsule and user_id=owner and deleted_at is null for update;
  if not found then raise exception 'This file is unavailable.'; end if;
  if action <> 'reserve' then
    select * into a from someday.attachments where user_id=owner and id=file_id;
    if not found then raise exception 'This file is unavailable.'; end if;
  end if;
  select unlock_at into due from someday.schedules where capsule_id=c.id;
  state := someday.phase(c,due,clock_timestamp());
  if reply is not null then
    select r.body into body from someday.replies r where r.id=reply and r.capsule_id=c.id and r.user_id=owner and r.deleted_at is null;
    if not found or state<>'opened' then raise exception 'This file is unavailable.'; end if;
    editable := true;
  else
    select b.body into body from someday.contents b where b.capsule_id=c.id;
    editable := state in ('draft','grace');
  end if;
  if action='read' and (editable or state='opened') and a.ready_at is not null then
    return jsonb_build_object('path',a.object_path,'name',a.filename,'mime',a.mime,'size',a.size,'checksum',a.checksum);
  elsif action in ('remove','cancel_upload') and editable then
    if exists(select from someday.nodes(body) n where n->>'type'='vaultImage' and n->'attrs'->>'id'=file_id::text) then
      raise exception 'Remove the inline image from the letter first.';
    end if;
    delete from someday.attachments where id=a.id;
  elsif action='cancel' and a.ready_at is null then
    delete from someday.attachments where id=a.id;
  elsif action='reserve' and editable then
    if file_size is null or file_size not between 1 and (p->>'max')::bigint then raise exception 'This file exceeds the upload limit.'; end if;
    if (select coalesce(sum(size),0) from someday.attachments where user_id=owner)+file_size > (p->>'quota')::bigint
      then raise exception 'Your storage quota is full.'; end if;
    insert into someday.attachments(id,user_id,capsule_id,reply_id,object_path,filename,mime,size)
    values(coalesce(file_id,gen_random_uuid()),owner,c.id,reply,gen_random_uuid()::text,replace(p->>'name',chr(13),''),p->>'mime',file_size) returning * into a;
    return jsonb_build_object('id',a.id,'path',a.object_path);
  elsif action='commit' and editable and a.ready_at is null then
    if p->>'checksum' !~ '^[0-9a-f]{64}$' then raise exception 'The file could not be verified.'; end if;
    update someday.attachments set checksum=p->>'checksum',ready_at=clock_timestamp() where id=a.id and ready_at is null;
    if not found then raise exception 'This upload is unavailable.'; end if;
    return jsonb_build_object('id',a.id,'name',a.filename,'mime',a.mime,'size',a.size,'checksum',p->>'checksum');
  else raise exception 'This file is unavailable.';
  end if;
  return '{}'::jsonb;
end $$;

create function public.someday_maintenance(action text, p jsonb default '{}') returns jsonb
language plpgsql security definer set search_path = '' as $$
declare at_time timestamptz := clock_timestamp(); target_id uuid := (p->>'id')::uuid; owner uuid := (p->>'owner')::uuid; jobs jsonb;
begin
  case action
    when 'sweep' then
      delete from someday.attachments where ready_at is null and created_at<at_time-interval '30 minutes';
      delete from someday.replies where deleted_at<=at_time-interval '30 days';
      delete from someday.capsules where deleted_at<=at_time-interval '30 days';
      return (select coalesce(jsonb_agg(path),'[]') from (
        select object_path path from someday.object_gc where eligible_at<=at_time order by eligible_at limit 100
      ) g);
    when 'gc_done' then
      delete from someday.object_gc where object_path in (select jsonb_array_elements_text(p->'paths'));
    when 'close' then
      perform someday.bootstrap(owner);
      update someday.profiles set closing=true where id=owner;
      delete from someday.capsules where user_id=owner;
    when 'mail' then
      update someday.notification_jobs set abandoned=true
        where sent_at is null and not abandoned and first_attempt_at<=at_time-interval '23 hours';
      insert into someday.notification_jobs(capsule_id,user_id,retry_at)
        select c.id,c.user_id,at_time from someday.capsules c join someday.schedules s on s.capsule_id=c.id
          join someday.profiles pr on pr.id=c.user_id
        where c.reminder and pr.reminders and not pr.closing and c.first_sealed_at is not null
          and c.opened_at is null and c.deleted_at is null and s.unlock_at<=at_time
        on conflict do nothing;
      with eligible as (
        select n.capsule_id from someday.notification_jobs n join someday.capsules c on c.id=n.capsule_id
          join someday.profiles pr on pr.id=c.user_id
        where n.sent_at is null and not n.abandoned and n.retry_at<=at_time and n.attempts<5 and c.reminder
          and pr.reminders and not pr.closing and c.opened_at is null and c.deleted_at is null
          and (n.first_attempt_at is null or n.first_attempt_at > at_time-interval '23 hours')
        order by n.retry_at limit 12 for update of n skip locked
      ), claimed as (
        update someday.notification_jobs n set attempts=n.attempts+1,first_attempt_at=coalesce(n.first_attempt_at,at_time),retry_at=at_time+make_interval(mins=>(2^(n.attempts+1))::integer)
        from eligible e where e.capsule_id=n.capsule_id returning n.*
      )
      select coalesce(jsonb_agg(jsonb_build_object('id',n.capsule_id,
        'key','capsule-ready/'||n.capsule_id,'email',u.email,
        'title',case when pr.previews and c.visibility in ('normal','quiet') then nullif(c.public_title,'') end,
        'attempt',n.attempts)),'[]') into jobs
      from claimed n join auth.users u on u.id=n.user_id join someday.capsules c on c.id=n.capsule_id
      join someday.profiles pr on pr.id=n.user_id;
      return jobs;
    when 'mail_done' then
      update someday.notification_jobs set sent_at=case when (p->>'ok')::boolean then at_time end,
        abandoned=not (p->>'ok')::boolean and attempts>=5
      where capsule_id=target_id and attempts=(p->>'attempt')::integer and sent_at is null;
    else raise exception 'Unknown operation.';
  end case;
  return '{}'::jsonb;
end $$;
revoke all on function public.someday_file(uuid,text,jsonb), public.someday_maintenance(text,jsonb) from public, anon, authenticated;
grant execute on function public.someday_file(uuid,text,jsonb), public.someday_maintenance(text,jsonb) to service_role;
commit;
