-- Email sign-in codes, declined invitations and the email identity provider.
-- See shared/entities.md (email_login_codes, invitations, identities).

-- +goose Up
create table email_login_codes (
  id text primary key,
  email text not null,
  code_hash text not null,
  ip text not null,
  attempts integer not null default 0,
  expires_at timestamptz not null,
  consumed_at timestamptz,
  created_at timestamptz not null
);
create index email_login_codes_email_created_idx on email_login_codes (email, created_at);
create index email_login_codes_ip_created_idx on email_login_codes (ip, created_at);

alter table invitations add column declined_at timestamptz;
drop index invitations_pending_workspace_email_key;
create unique index invitations_pending_workspace_email_key on invitations (workspace_id, email)
  where accepted_at is null and revoked_at is null and declined_at is null;

alter table identities drop constraint identities_provider_check;
alter table identities add constraint identities_provider_check
  check (provider in ('github', 'google', 'email'));

-- +goose Down
delete from identities where provider = 'email';
alter table identities drop constraint identities_provider_check;
alter table identities add constraint identities_provider_check
  check (provider in ('github', 'google'));

delete from invitations where declined_at is not null;
drop index invitations_pending_workspace_email_key;
create unique index invitations_pending_workspace_email_key on invitations (workspace_id, email)
  where accepted_at is null and revoked_at is null;
alter table invitations drop column declined_at;

drop table email_login_codes;
