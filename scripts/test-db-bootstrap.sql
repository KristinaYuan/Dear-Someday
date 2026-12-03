create schema auth;
create table auth.users(id uuid primary key,email text,email_change text);
create table auth.identities(id uuid primary key,user_id uuid not null references auth.users);
create table auth.mfa_factors(id uuid primary key,user_id uuid not null references auth.users);
create function auth.uid() returns uuid language sql stable as
  'select nullif(current_setting(''request.jwt.claim.sub'',true),'''')::uuid';
create schema storage;
create table storage.buckets(id text primary key,name text,public boolean);
create table storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text not null references storage.buckets);
alter table storage.objects enable row level security;
grant usage on schema storage to anon, authenticated;
grant select,insert,update,delete on storage.objects to anon, authenticated;
create policy unrelated_broad_example on storage.objects for all to anon, authenticated using (true) with check (true);
