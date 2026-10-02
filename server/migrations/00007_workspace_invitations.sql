-- Invitations belong to a workspace (a "project" in the UI): accepting one adds the user
-- to that workspace. Pending invitations from before this migration have no workspace and
-- are dropped; accepted ones stay as history with a null workspace_id.
-- See shared/entities.md (invitations).

-- +goose Up
delete from invitations where accepted_at is null;
alter table invitations add column workspace_id text references workspaces (id) on delete cascade;
alter table invitations add column revoked_at timestamptz;
drop index invitations_pending_org_email_key;
create unique index invitations_pending_workspace_email_key on invitations (workspace_id, email)
  where accepted_at is null and revoked_at is null;
create index invitations_workspace_id_idx on invitations (workspace_id);

-- +goose Down
delete from invitations where accepted_at is null;
drop index invitations_workspace_id_idx;
drop index invitations_pending_workspace_email_key;
alter table invitations drop column revoked_at;
alter table invitations drop column workspace_id;
create unique index invitations_pending_org_email_key on invitations (org_id, email) where accepted_at is null;
