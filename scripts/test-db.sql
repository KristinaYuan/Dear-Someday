insert into auth.users values ('10000000-0000-0000-0000-000000000001','first@example.test'), ('20000000-0000-0000-0000-000000000002','second@example.test');
do $$
declare account uuid := '10000000-0000-0000-0000-000000000001';
        pending uuid := '30000000-0000-0000-0000-000000000001';
begin
  begin
    update auth.users set email_change = 'pending@example.test' where id = account;
    raise exception 'Expected self-service email change request to fail';
  exception when insufficient_privilege then null;
  end;
  insert into auth.users values (pending, 'old@example.test', 'new@example.test');
  begin
    update auth.users set email = 'new@example.test', email_change = '' where id = pending;
    raise exception 'Expected email change confirmation to fail';
  exception when insufficient_privilege then null;
  end;
  delete from auth.users where id = pending;
  update auth.users set email = 'first@example.test', email_change = '' where id = account;
end $$;
create function pg_temp.require(test boolean, description text) returns void language plpgsql as $$
begin
  if test is distinct from true then raise exception 'FAILED: %', description; end if;
end $$;
create function pg_temp.reject(command text, expected text) returns void language plpgsql as $$
begin
  execute command;
  raise exception 'FAILED: accepted command expected to fail with %',expected;
exception when others then
  if sqlerrm <> expected and sqlstate <> expected then raise; end if;
end $$;

insert into storage.buckets values ('other-bucket','other-bucket',true);
insert into storage.objects(bucket_id) values ('capsule-files'),('other-bucket');
set role authenticated;
do $$
begin
  if (select count(*) from storage.objects) <> 1
    or exists(select from storage.objects where bucket_id='capsule-files') then
    raise exception 'FAILED: browser role can query private Storage objects';
  end if;
  begin
    insert into storage.objects(bucket_id) values ('capsule-files');
    raise exception 'FAILED: browser role can add private Storage objects';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

do $$
declare
  owner_a uuid := '10000000-0000-0000-0000-000000000001';
  owner_b uuid := '20000000-0000-0000-0000-000000000002';
  doc jsonb := '{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"Secret 橘子"},{"type":"text","text":"果酱","marks":[{"type":"bold"}]}]}]}';
  args jsonb; spec jsonb; data jsonb; file_data jsonb; relation_node jsonb; quoted_doc jsonb; profile jsonb;
  builtin uuid; custom uuid; draft uuid; successor uuid; reply uuid; surprise uuid; hidden uuid; mystery uuid; short_grace uuid;
  due timestamptz; cap timestamptz; first_open text; actual_serial text; prior_version bigint; file_id uuid;
begin
  perform set_config('request.jwt.claim.sub',owner_a::text,true);
  profile := public.someday_api('setup')->'profile';
  perform pg_temp.require(profile->>'timezone'='Asia/Shanghai','new account defaults to Shanghai');
  perform pg_temp.require(profile @> '{"previews":true,"atmosphere":true,"color_progress":true}','new account enables title previews and visual preferences');
  perform pg_temp.require(not has_function_privilege('anon','public.someday_preferences(jsonb)','EXECUTE'),'anonymous preferences access denied');
  data := public.someday_preferences('{"atmosphere":false}');
  perform pg_temp.require(data @> '{"atmosphere":false,"previews":true,"color_progress":true,"timezone":"Asia/Shanghai"}','preference save updates only supplied fields');
  perform pg_temp.reject('select public.someday_preferences(''{"timezone":"invalid","previews":false}'')','Choose a valid time zone.');
  perform pg_temp.require(public.someday_api('setup')->'profile'->>'previews'='true','invalid change does not affect other preferences');
  perform public.someday_preferences('{"atmosphere":true}');
  select (item->>'id')::uuid into builtin from jsonb_array_elements(public.someday_api('setup')->'collections') item
    where item->>'name'='Letters' and item->>'is_builtin'='true';
  perform pg_temp.require(builtin is not null and (select count(*)=6 from someday.collections where user_id=owner_a and is_builtin),
    'account receives six built-in collections');
  perform pg_temp.reject(format('select public.someday_api(''collection'',%L)',
    jsonb_build_object('id',builtin,'name','Edited','color','pink','icon','heart')),
    'Default collections are read-only.');
  perform pg_temp.reject(format('select public.someday_api(''collection'',%L)',jsonb_build_object('op','delete','id',builtin)),
    'Default collections are read-only.');
  perform public.someday_api('collection','{"name":"Custom","color":"blue","icon":"letter"}');
  select id into custom from someday.collections where user_id=owner_a and name='Custom' and not is_builtin;
  perform public.someday_api('collection',jsonb_build_object('id',custom,'name','Renamed','color','paper','icon','book'));
  perform pg_temp.require((select name='Renamed' from someday.collections where id=custom),'custom collection can be edited');
  perform pg_temp.require(not has_schema_privilege('authenticated','someday','USAGE'),'private schema');
  perform pg_temp.require(not has_table_privilege('authenticated','someday.schedules','SELECT'),'private schedule table');
  perform pg_temp.require(not has_function_privilege('anon','public.someday_api(text,jsonb)','EXECUTE'),'anonymous RPC');
  perform pg_temp.require(not has_function_privilege('authenticated','public.someday_file(uuid,text,jsonb)','EXECUTE'),'service-only file authorization');
  perform pg_temp.require(not has_function_privilege('authenticated','public.someday_maintenance(text,jsonb)','EXECUTE'),'service-only maintenance');

  perform pg_temp.require(someday.local_instant('2026-11-01 01:30','America/New_York')='2026-11-01 06:30Z','DST overlap');
  perform pg_temp.reject('select someday.local_instant(''2026-03-08 02:30'',''America/New_York'')','That local time is skipped by daylight saving time.');
  perform pg_temp.require((someday.resolve_schedule('{"zone":"Asia/Shanghai","kind":"after","amount":1,"unit":"months"}',
    '2026-01-31 16:00Z',false)->>'due')::timestamptz='2026-02-28 16:00Z','calendar month');
  perform pg_temp.require((someday.resolve_schedule('{"zone":"Asia/Shanghai","kind":"date","date":"2030-01-01"}',
      '2026-01-01 00:00Z',false)->>'due')::timestamptz='2029-12-31 16:00Z','local midnight');

  draft := (public.someday_api('create')->>'id')::uuid;
  args := jsonb_build_object('id',draft);
  perform pg_temp.require(public.someday_api('catalog','{"view":"drafts"}')='[]','new blank draft is absent from Drafts');
  perform pg_temp.require(public.someday_api('catalog')='[]','new blank draft is absent from Archive and statistics');
  perform pg_temp.require(public.someday_api('detail',args)->>'state'='draft','blank draft can still be edited directly');
  perform pg_temp.require(public.someday_api('detail',args)->'schedule'->>'zone'='Asia/Shanghai','new capsule inherits account time zone');
  perform public.someday_api('profile',profile||'{"timezone":"America/New_York"}');
  perform pg_temp.require(public.someday_api('setup')->'profile'->>'timezone'='America/New_York','account can choose another time zone');
  perform pg_temp.require(public.someday_api('detail',args)->'schedule'->>'zone'='Asia/Shanghai','changing preference preserves existing capsule time zone');
  perform public.someday_api('profile',profile);
  spec := jsonb_build_object('kind','after','zone','UTC','amount',2,'unit','days');
  data := public.someday_api('save',args||jsonb_build_object('version',1,'title','中 English','body',doc,'schedule',spec,
    'snapshot','{"Feeling":"橘蓝"}'::jsonb,'tags','["test"]'::jsonb,'reminder',true,'collection',custom));
  perform pg_temp.require(data->>'collection'=custom::text,'capsule can use custom collection');
  perform public.someday_api('collection',jsonb_build_object('id',custom,'op','delete'));
  perform pg_temp.require(public.someday_api('catalog','{"collection":"none"}')->0->>'id'=draft::text,'custom deletion keeps the capsule in Uncategorized');
  perform pg_temp.require(data->>'state'='draft' and not data?'serial','draft consumes no number');
  perform pg_temp.require(jsonb_array_length(public.someday_api('catalog','{"q":"橘子果酱"}'))=1,'mixed-language search preserves formatting boundaries');
  perform pg_temp.reject(format('select public.someday_api(''save'',%L)',args||jsonb_build_object('version',1,'body',doc,'schedule',spec)),'PT409');

  file_data := public.someday_file(owner_a,'reserve',jsonb_build_object('capsule',draft,'name','original.txt','mime','text/plain','size',8,'max',100,'quota',100));
  file_id := (file_data->>'id')::uuid;
  perform pg_temp.reject(format('select public.someday_api(''seal'',%L)',args||'{"version":2}'::jsonb),'Finish or cancel uploads before sealing.');
  perform public.someday_file(owner_a,'commit',jsonb_build_object('id',file_id,'checksum',repeat('a',64)));
  perform pg_temp.require(public.someday_file(owner_a,'read',jsonb_build_object('id',file_id))->>'name'='original.txt','draft file readable');
  perform pg_temp.require(jsonb_array_length(public.someday_api('catalog','{"q":"original.txt"}'))=1,'draft filenames searchable');
  perform pg_temp.reject(format('select public.someday_file(%L,''read'',%L)',owner_b,jsonb_build_object('id',file_id)),'This file is unavailable.');

  data := public.someday_api('seal',args||'{"version":2}'::jsonb);
  cap := (data->>'graceCap')::timestamptz;
  perform pg_temp.require(data->>'state'='grace' and data->>'serial'='#0001','first seal enters grace with number');
  perform pg_temp.require(public.someday_api('seal',args||'{"version":2}'::jsonb)->>'serial'='#0001','duplicate seal');
  data := public.someday_api('withdraw',args);
  perform pg_temp.require(data->>'state'='draft' and (data->>'graceCap')::timestamptz=cap,'withdraw preserves cap');
  perform pg_temp.require(public.someday_api('withdraw',args)->>'state'='draft','duplicate withdrawal');
  select unlock_at into due from someday.schedules where capsule_id=draft;
  data := public.someday_api('save',args||jsonb_build_object('version',data->'version','title','中 English','body',doc,
    'schedule',spec||'{"amount":7}'::jsonb,'reminder',true));
  perform pg_temp.require((select unlock_at from someday.schedules where capsule_id=draft)=due,'withdrawn draft cannot alter old opening until reseal');
  update someday.capsules set grace_until=clock_timestamp()-interval '1 second' where id=draft;
  data := public.someday_api('detail',args);
  perform pg_temp.require(data->>'state'='sealed' and not data?'body' and not data?'schedule','withdrawn draft auto-seals at original cap');
  perform pg_temp.require(public.someday_api('catalog','{"q":"橘子"}')='[]','sealed search is empty');
  perform pg_temp.require(public.someday_api('catalog','{"q":"original.txt"}')='[]','sealed file names unavailable');
  perform pg_temp.require(not (public.someday_api('export')->'capsules'->0)?'body','sealed export carries no content');
  perform pg_temp.reject(format('select public.someday_api(''open'',%L)',args||'{"unlockAt":"2000-01-01"}'::jsonb),'This capsule is still sealed.');
  perform pg_temp.reject(format('select public.someday_file(%L,''read'',%L)',owner_a,jsonb_build_object('id',file_id)),'This file is unavailable.');
  perform set_config('request.jwt.claim.sub',owner_b::text,true);
  perform pg_temp.require(public.someday_api('catalog','{"q":"#0001"}')='[]','other owner cannot search');
  perform pg_temp.reject(format('select public.someday_api(''detail'',%L)',args),'This capsule is unavailable.');
  perform pg_temp.reject(format('select public.someday_api(''restore'',%L)',args),'This capsule is unavailable.');
  perform pg_temp.require(public.someday_api('target',args)='null'::jsonb or public.someday_api('target',args) is null,'other owner cannot reference');
  perform set_config('request.jwt.claim.sub',owner_a::text,true);
  update someday.schedules set unlock_at=clock_timestamp()-interval '1 second' where capsule_id=draft;
  data := public.someday_api('detail',args);
  perform pg_temp.require(data->>'state'='ready' and not data?'body','ready does not return content');
  perform pg_temp.require(public.someday_api('catalog','{"q":"橘子"}')='[]','ready content excluded from search');
  data := public.someday_maintenance('mail');
  perform pg_temp.require(jsonb_array_length(data)=1 and data->0->>'title'='中 English','due reminder includes the available public title');
  perform pg_temp.require(public.someday_maintenance('mail')='[]','duplicate mail claim');
  perform public.someday_maintenance('mail_done',args||'{"attempt":1,"ok":true}'::jsonb);
  perform pg_temp.require(public.someday_maintenance('mail')='[]','sent reminder remains idempotent');
  first_open := public.someday_api('open',args)->>'openedAt';
  perform pg_temp.require(first_open is not null and public.someday_api('open',args)->>'openedAt'=first_open,'manual opening is idempotent');
  perform pg_temp.require(public.someday_api('detail',args)->'body'=doc,'opened letter preserved');
  perform pg_temp.require(public.someday_file(owner_a,'read',jsonb_build_object('id',file_id))->>'name'='original.txt','opened attachment readable');

  reply := (public.someday_api('reply_new',args)->>'id')::uuid;
  perform pg_temp.require(public.someday_api('reply_new',args)->>'id'=reply::text,'reuse unfinished reply draft');
  data := public.someday_api('reply_save',args||jsonb_build_object('reply',reply,'version',1,'body',doc));
  perform pg_temp.require(data->'replies'->0->>'serial'='#0001-R01','reply numbering');
  perform public.someday_api('reply_delete',args||jsonb_build_object('reply',reply));
  perform pg_temp.require(jsonb_array_length(public.someday_api('deleted_replies'))=1,'independent reply retention');
  perform public.someday_api('reply_restore',args||jsonb_build_object('reply',reply));
  perform pg_temp.require(jsonb_array_length(public.someday_api('correspondence')->'replies')=1,'restored reply visible');

  relation_node := jsonb_build_object('capsule',draft,'reply',reply,'serial','#0001-R01','kind','quote','quote','橘子果酱');
  successor := (public.someday_api('create',args||jsonb_build_object('quote',relation_node))->>'id')::uuid;
  args := jsonb_build_object('id',successor);
  data := public.someday_api('detail',args);
  quoted_doc:=data->'body';
  perform pg_temp.require(quoted_doc->'content'->0->'attrs'->>'quote'='橘子果酱' and data->>'future'='true','saved quotation and future link');
  perform pg_temp.require(public.someday_api('graph')='[]','unopened source has no visible relationships');
  perform public.someday_api('save',args||jsonb_build_object('version',1,'body',quoted_doc,'schedule',spec));
  perform public.someday_api('seal',args||'{"version":2,"immediate":true}'::jsonb);
  update someday.schedules set unlock_at=clock_timestamp()-interval '1 second' where capsule_id=successor;
  perform public.someday_api('open',args);
  perform pg_temp.require(jsonb_array_length(public.someday_api('echoes',jsonb_build_object('id',draft)))=2,'opened source projects both reverse links');
  perform public.someday_api('delete',jsonb_build_object('id',draft));
  perform pg_temp.require(public.someday_api('graph')='[]','deleted target removed from graph');
  perform public.someday_api('restore',jsonb_build_object('id',draft));
  perform public.someday_api('restore',jsonb_build_object('id',draft));
  data := public.someday_api('detail',jsonb_build_object('id',draft));
  perform pg_temp.require(data->>'serial'='#0001' and data->>'openedAt'=first_open,'restore keeps number and state');
  perform public.someday_api('delete',jsonb_build_object('id',draft));
  perform public.someday_api('purge',jsonb_build_object('id',draft));
  perform pg_temp.require(public.someday_api('detail',args)->'body'->'content'->0->'attrs'->>'quote'='橘子果酱','purge preserves copied quotation');
  perform pg_temp.require(jsonb_array_length(public.someday_maintenance('sweep'))=1,'purged attachment queued');

  surprise := (public.someday_api('create')->>'id')::uuid;
  args := jsonb_build_object('id',surprise);
  spec := jsonb_build_object('kind','surprise','zone','UTC','start',(current_date+3)::text,'end',(current_date+12)::text);
  perform public.someday_api('save',args||jsonb_build_object('version',1,'body',doc,'title','Surprise','schedule',spec));
  data := public.someday_api('seal',args||'{"version":2}'::jsonb);
  actual_serial := data->>'serial';
  cap := (data->>'graceCap')::timestamptz;
  select unlock_at into due from someday.schedules where capsule_id=surprise;
  perform pg_temp.require(actual_serial='#0003' and not data?'unlockAt' and not data?'originalLocal','random date hidden, numbers never reused');
  args := args||jsonb_build_object('version',data->'version','body',doc,'title','Surprise','schedule',spec||jsonb_build_object('end',(current_date+13)::text));
  perform pg_temp.reject(format('select public.someday_api(''save'',%L)',args),'Confirm drawing a new opening date.');
  data := public.someday_api('save',args||'{"redraw":true}'::jsonb);
  perform pg_temp.require((data->>'graceCap')::timestamptz=cap and not data?'unlockAt','redraw preserves cap');
  select unlock_at into due from someday.schedules where capsule_id=surprise;
  perform public.someday_api('seal_now',jsonb_build_object('id',surprise));
  data:=public.someday_api('catalog','{"sort":"unlockAt","q":"Surprise"}')->0;
  perform pg_temp.require(not data?'unlockAt' and data?'range','catalog/sort projects range');
  perform pg_temp.require(public.someday_api('catalog',jsonb_build_object('dateField','unlockAt','from',(due::date)::text,'q','Surprise'))='[]','date filter does not probe random date');
  perform pg_temp.require((select unlock_at from someday.schedules where capsule_id=surprise)=due,'date is persisted across reads');
  perform pg_temp.require(not exists(select from jsonb_array_elements(public.someday_api('export')->'capsules') e
    where e->>'id'=surprise::text and (e?'unlockAt' or e?'body')),'random sealed export omits date and letter');

  hidden := (public.someday_api('create')->>'id')::uuid;
  args:=jsonb_build_object('id',hidden);
  spec:=jsonb_build_object('kind','after','zone','UTC','amount',1,'unit','days');
  perform public.someday_api('save',args||jsonb_build_object('version',1,'visibility','forgotten','title','Lost title','body',doc,'schedule',spec,'tags','["private-tag"]'::jsonb));
  perform public.someday_api('seal',args||'{"version":2,"immediate":true}'::jsonb);
  perform pg_temp.require(public.someday_api('catalog','{"q":"Lost title"}')='[]','forgotten capsule does not match search');
  perform pg_temp.require(not (public.someday_api('setup')->'tags')?'private-tag','forgotten tag does not leak through suggestions');
  perform pg_temp.require(jsonb_array_length(public.someday_api('catalog','{"view":"hidden"}'))=1,'hidden settings accessible');
  perform pg_temp.require(not (public.someday_api('catalog','{"view":"hidden"}')->0)?'title','settings metadata minimized');
  perform pg_temp.reject(format('select public.someday_api(''detail'',%L)',args),'This capsule is unavailable.');
  update someday.schedules set unlock_at=clock_timestamp()-interval '1 second' where capsule_id=hidden;
  perform pg_temp.require(public.someday_api('detail',args)->>'state'='ready','forgotten resurfaces when due');

  mystery := (public.someday_api('create')->>'id')::uuid;
  args:=jsonb_build_object('id',mystery);
  perform public.someday_api('save',args||jsonb_build_object('version',1,'visibility','mystery','title','Mystery title','body',doc,'schedule',spec));
  perform public.someday_api('seal',args||'{"version":2,"immediate":true}'::jsonb);
  data := public.someday_api('detail',args);
  perform pg_temp.require(not data?'title' and not data?'createdAt' and not data?'hasFiles' and data?'unlockAt','mystery projection');
  perform pg_temp.require(public.someday_api('references','{"q":"Mystery title"}')='[]','mystery target not suggested');
  perform pg_temp.require(public.someday_api('target',args) is null,'mystery target hidden');

  short_grace := (public.someday_api('create')->>'id')::uuid;
  args:=jsonb_build_object('id',short_grace);
  perform public.someday_api('save',args||jsonb_build_object('version',1,'body',doc,'schedule',jsonb_build_object('kind','date','zone','UTC',
    'date',(clock_timestamp() at time zone 'UTC'+interval '1 minute')::date,
    'time',(clock_timestamp() at time zone 'UTC'+interval '1 minute')::time)));
  data := public.someday_api('seal',args||'{"version":2}'::jsonb);
  perform pg_temp.require(data->>'state'='grace' and data->>'graceUntil'=data->>'unlockAt','short opening truncates effective grace');
  update someday.schedules set unlock_at=clock_timestamp()-interval '1 second' where capsule_id=short_grace;
  perform pg_temp.require(public.someday_api('detail',args)->>'state'='ready','short grace expires without cron');

  -- A real file checksum and a tombstoned quotation are retained for the separate restore check.
  file_data := public.someday_file(owner_a,'reserve',jsonb_build_object('capsule',(public.someday_api('create')->>'id')::uuid,
    'name','restoration.txt','mime','text/plain','size',3,'max',100,'quota',100));
  perform public.someday_file(owner_a,'commit',jsonb_build_object('id',file_data->>'id',
    'checksum','ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'));
end $$;

do $$
declare owner uuid := '30000000-0000-0000-0000-000000000003';
begin
  insert into auth.users values (owner,'deletion@example.test');
  perform set_config('request.jwt.claim.sub',owner::text,true);
  perform public.someday_api('setup');
  delete from auth.users where id=owner;
  perform pg_temp.require(not exists(select from someday.collections where user_id=owner),'default collections cascade when deleting an account');
end $$;

do $$
declare
  owner uuid := '30000000-0000-0000-0000-000000000003';
  draft uuid;
  file_id uuid;
  changes jsonb := '{"version":1,"body":{"type":"doc","content":[{"type":"paragraph"}]},"schedule":{"kind":"date","zone":"UTC"}}';
begin
  insert into auth.users values (owner,'draft-content@example.test');
  perform set_config('request.jwt.claim.sub',owner::text,true);
  draft := (public.someday_api('create')->>'id')::uuid;
  changes := changes || jsonb_build_object('id',draft);
  perform public.someday_api('save',changes||'{"title":"  ","tags":["metadata"],"snapshot":{"Feeling":"  "}}');
  perform pg_temp.require(public.someday_api('catalog','{"view":"drafts"}')='[]','whitespace and metadata do not make a draft visible');
  perform public.someday_api('save',changes||'{"version":2,"title":"A title"}');
  perform pg_temp.require(jsonb_array_length(public.someday_api('catalog','{"view":"drafts"}'))=1,'title alone preserves a draft');
  perform public.someday_api('save',changes||'{"version":3,"snapshot":{"Feeling":"Curious"}}');
  perform pg_temp.require(jsonb_array_length(public.someday_api('catalog','{"view":"drafts"}'))=1,'a snapshot preserves a draft');
  perform public.someday_api('save',changes||'{"version":4}');
  file_id := (public.someday_file(owner,'reserve',jsonb_build_object(
    'capsule',draft,'name','original.txt','mime','text/plain','size',8,'max',100,'quota',100))->>'id')::uuid;
  perform pg_temp.require(public.someday_api('catalog','{"view":"drafts"}')='[]','unfinished attachment does not make a draft visible');
  perform public.someday_file(owner,'commit',jsonb_build_object('id',file_id,'checksum',repeat('a',64)));
  perform pg_temp.require(jsonb_array_length(public.someday_api('catalog','{"view":"drafts"}'))=1,'completed attachment preserves a draft');
  delete from auth.users where id=owner;
end $$;

do $$
declare
  owner_a uuid := '10000000-0000-0000-0000-000000000001';
  owner_b uuid := '20000000-0000-0000-0000-000000000002';
  png text := 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jf5sAAAAASUVORK5CYII=';
  identity jsonb;
  image_args jsonb;
begin
  perform pg_temp.require(not has_function_privilege('anon','public.someday_identity(text,jsonb)','EXECUTE'),'anonymous profile access denied');
  perform set_config('request.jwt.claim.sub',owner_a::text,true);
  perform pg_temp.reject('select public.someday_identity(''save_identity'',''{"display_name":"Rejected","avatar":"not-a-png"}'')',
    'Choose a valid avatar image.');
  perform pg_temp.require(public.someday_api('setup')->'profile'->>'display_name' is null,'invalid avatar cannot partially change the display name');
  identity := public.someday_identity('save_identity',jsonb_build_object('display_name','  Alice 梦  ','avatar',png));
  perform pg_temp.require(identity->>'display_name'='Alice 梦','display name is saved and trimmed');
  perform pg_temp.require(not (public.someday_api('setup')->'profile')?'image','setup keeps avatar bytes out of profile metadata');
  image_args := jsonb_build_object('version',identity->>'avatar_version');
  perform pg_temp.require(decode(public.someday_identity('profile_avatar',image_args)#>>'{}','base64')=decode(png,'base64'),
    'profile owner can read avatar');
  perform set_config('request.jwt.claim.sub',owner_b::text,true);
  perform pg_temp.require(public.someday_identity('profile_avatar',image_args) is null,'other accounts cannot read avatar');
  perform public.someday_identity('save_identity',jsonb_build_object('display_name','B','avatar',png));
  perform public.someday_identity('save_identity','{"avatar":null}');
  perform pg_temp.require(not exists(select from someday.profile_avatars a where a.user_id=owner_b),'removing avatar deletes bytes');
  perform pg_temp.require(public.someday_api('setup')->'profile'->>'display_name'='B','removing avatar keeps display name');
  perform public.someday_identity('save_identity','{"display_name":""}');
  perform pg_temp.require(public.someday_api('setup')->'profile'->>'display_name' is null,'empty display name restores account fallback');
end $$;

\echo PostgreSQL lifecycle, privacy, search, attachments, reminders, correspondence, collection, and account profile checks passed.
