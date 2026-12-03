begin;
create schema someday;
revoke all on schema someday from public, anon, authenticated;

create table someday.profiles (
  id uuid primary key references auth.users on delete cascade,
  timezone text not null default 'UTC',
  theme text not null default 'system' check (theme in ('system','light','dark')),
  reminders boolean not null default true,
  previews boolean not null default false,
  atmosphere boolean not null default false,
  color_progress boolean not null default false
);
create table someday.counters (
  user_id uuid primary key references someday.profiles on delete cascade,
  next_serial bigint not null default 1 check (next_serial > 0)
);
create table someday.collections (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references someday.profiles on delete cascade,
  name text not null check (length(btrim(name)) between 1 and 80),
  color text not null check (color in ('blue','pink','paper')),
  icon text not null check (icon in ('letter','book','image','star','heart','box')),
  unique (user_id,id), unique (user_id,name)
);
create table someday.tags (
  user_id uuid not null references someday.profiles on delete cascade,
  name text not null check (length(btrim(name)) between 1 and 60),
  primary key (user_id,name)
);
create table someday.special_dates (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references someday.profiles on delete cascade,
  name text not null check (length(btrim(name)) between 1 and 80),
  day date not null,
  unique (user_id,name)
);
create table someday.capsules (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references someday.profiles on delete cascade,
  serial_number bigint,
  public_title text not null default '' check (length(public_title) <= 500),
  collection_id uuid,
  appearance text not null default 'letter' check (appearance in ('letter','postcard','notebook','keepsake','photograph','parcel')),
  finish jsonb not null default '{}',
  visibility text not null default 'normal' check (visibility in ('normal','quiet','mystery','forgotten')),
  favorite boolean not null default false,
  reminder boolean not null default false,
  created_at timestamptz not null default clock_timestamp(),
  first_sealed_at timestamptz,
  grace_until timestamptz,
  withdrawn boolean not null default false,
  opened_at timestamptz,
  deleted_at timestamptz,
  version bigint not null default 1,
  next_reply integer not null default 1,
  unique (user_id,id),
  unique (user_id,serial_number),
  foreign key (user_id,collection_id) references someday.collections (user_id,id) on delete set null (collection_id),
  check ((first_sealed_at is null) = (serial_number is null)),
  check ((first_sealed_at is null) = (grace_until is null)),
  check (not withdrawn or first_sealed_at is not null),
  check (opened_at is null or first_sealed_at is not null)
);
create table someday.schedules (
  capsule_id uuid primary key,
  user_id uuid not null,
  unlock_at timestamptz,
  spec jsonb not null default '{}',
  original_timezone text,
  original_local_datetime timestamp,
  foreign key (user_id,capsule_id) references someday.capsules (user_id,id) on delete cascade
);
create table someday.contents (
  capsule_id uuid primary key,
  user_id uuid not null,
  body jsonb not null default '{"type":"doc","content":[{"type":"paragraph"}]}',
  searchable text not null default '',
  snapshot jsonb not null default '{}',
  foreign key (user_id,capsule_id) references someday.capsules (user_id,id) on delete cascade
);
create table someday.capsule_tags (
  user_id uuid not null,
  capsule_id uuid not null,
  name text not null,
  primary key (user_id,capsule_id,name),
  foreign key (user_id,capsule_id) references someday.capsules (user_id,id) on delete cascade,
  foreign key (user_id,name) references someday.tags (user_id,name) on delete cascade
);
create table someday.replies (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  capsule_id uuid not null,
  reply_number integer not null,
  body jsonb not null default '{"type":"doc","content":[{"type":"paragraph"}]}',
  searchable text not null default '',
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz,
  published_at timestamptz,
  deleted_at timestamptz,
  version bigint not null default 1,
  unique (user_id,id),
  unique (user_id,capsule_id,id),
  unique (capsule_id,reply_number),
  foreign key (user_id,capsule_id) references someday.capsules (user_id,id) on delete cascade
);
create table someday.attachments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  capsule_id uuid not null,
  reply_id uuid,
  object_path text not null unique,
  filename text not null check (length(filename) between 1 and 1024),
  mime text not null,
  size bigint not null check (size > 0),
  checksum text,
  created_at timestamptz not null default clock_timestamp(),
  ready_at timestamptz,
  foreign key (user_id,capsule_id) references someday.capsules (user_id,id) on delete cascade,
  foreign key (user_id,capsule_id,reply_id) references someday.replies (user_id,capsule_id,id) on delete cascade
);
create table someday.links (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  source_capsule uuid not null,
  source_reply uuid,
  target_capsule uuid not null,
  target_reply uuid,
  kind text not null check (kind in ('reference','quote','embed','future')),
  foreign key (user_id,source_capsule) references someday.capsules (user_id,id) on delete cascade,
  foreign key (user_id,source_capsule,source_reply) references someday.replies (user_id,capsule_id,id) on delete cascade
);
create index links_target on someday.links (user_id,target_capsule);
create index links_source on someday.links (user_id,source_capsule);
create table someday.threads (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references someday.profiles on delete cascade,
  name text not null check (length(btrim(name)) between 1 and 120),
  unique (user_id,id)
);
create table someday.thread_members (
  user_id uuid not null,
  thread_id uuid not null,
  capsule_id uuid not null,
  added_at timestamptz not null default clock_timestamp(),
  primary key (user_id,thread_id,capsule_id),
  foreign key (user_id,thread_id) references someday.threads (user_id,id) on delete cascade,
  foreign key (user_id,capsule_id) references someday.capsules (user_id,id) on delete cascade
);
create table someday.notification_jobs (
  capsule_id uuid primary key,
  user_id uuid not null,
  attempts integer not null default 0,
  first_attempt_at timestamptz,
  retry_at timestamptz not null default clock_timestamp(),
  sent_at timestamptz,
  abandoned boolean not null default false,
  foreign key (user_id,capsule_id) references someday.capsules (user_id,id) on delete cascade
);
create table someday.object_gc (
  object_path text primary key,
  eligible_at timestamptz not null default clock_timestamp()
);
create index capsules_owner on someday.capsules (user_id,created_at desc);
create index capsules_deleted on someday.capsules (deleted_at) where deleted_at is not null;
create index schedules_due on someday.schedules (unlock_at) where unlock_at is not null;
create index attachments_owner on someday.attachments (user_id,capsule_id,reply_id);
create index replies_owner on someday.replies (user_id,capsule_id);

do $$
declare t text;
begin
  for t in select tablename from pg_tables where schemaname = 'someday' loop
    execute format('alter table someday.%I enable row level security',t);
  end loop;
end $$;
revoke all on all tables in schema someday from public, anon, authenticated;
alter default privileges in schema someday revoke execute on functions from public;

insert into storage.buckets (id,name,public) values ('capsule-files','capsule-files',false);
-- A restrictive policy protects the archive even when another bucket has a broad policy.
create policy someday_private_objects on storage.objects as restrictive for all to anon, authenticated
  using (bucket_id <> 'capsule-files') with check (bucket_id <> 'capsule-files');
create function someday.enqueue_object() returns trigger
language plpgsql set search_path = '' as $$
begin
  insert into someday.object_gc(object_path,eligible_at)
  values (old.object_path, clock_timestamp() + case when old.ready_at is null then interval '15 minutes' else interval '0' end)
  on conflict do nothing;
  return old;
end $$;
create trigger queue_capsule_file after delete on someday.attachments
for each row execute function someday.enqueue_object();
commit;
