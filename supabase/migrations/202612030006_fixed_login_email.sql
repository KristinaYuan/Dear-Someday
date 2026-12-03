begin;

create function someday.prevent_login_email_change() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception using errcode = '42501', message = 'Login email cannot be changed.';
end;
$$;

revoke all on function someday.prevent_login_email_change() from public, anon, authenticated, service_role;

-- Block both new change requests and completion of any previously issued email-change link.
create trigger someday_fixed_login_email
before update of email, email_change on auth.users
for each row
when (new.email is distinct from old.email or nullif(new.email_change, '') is not null)
execute function someday.prevent_login_email_change();

commit;
