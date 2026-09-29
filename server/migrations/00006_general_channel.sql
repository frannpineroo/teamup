-- The General channel: one project thread per workspace, visible to the whole team.
-- New workspaces get it from the seed; this backfills the ones that already exist.
-- See shared/entities.md (threads).

-- +goose Up
insert into threads (id, workspace_id, kind, subject_id, title, visibility, created_by)
select 'thread-general-' || w.id, w.id, 'project', null, 'General', 'team', owner.user_id
from workspaces w
join lateral (
  select m.user_id
  from workspace_memberships m
  where m.workspace_id = w.id and m.role = 'owner'
  order by m.created_at, m.user_id
  limit 1
) owner on true
on conflict do nothing;

-- +goose Down
-- Deletes the General channels and, by cascade, their messages.
delete from threads where kind = 'project' and id = 'thread-general-' || workspace_id;
