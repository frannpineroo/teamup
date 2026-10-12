-- Pull requests carry their branch, base and head; review decisions belong to a pull
-- request; a message can be anchored to a line of a pull request's diff.
-- See shared/entities.md (pull_requests, review_decisions, messages).

-- +goose Up
alter table pull_requests add column branch text not null default '';
alter table pull_requests add column base text not null default '';
alter table pull_requests add column head_sha text not null default '';
alter table pull_requests drop constraint pull_requests_state_check;
alter table pull_requests add constraint pull_requests_state_check
  check (state in ('open', 'draft', 'merged', 'closed'));
create unique index pull_requests_open_task_key on pull_requests (task_id)
  where state in ('open', 'draft');

alter table review_decisions add column pr_id text references pull_requests (id) on delete cascade;
alter table review_decisions alter column file_path drop not null;
create index review_decisions_pr_actor_idx on review_decisions (pr_id, actor_id, created_at desc);

alter table messages add column anchor_file text;
alter table messages add column anchor_line integer;
alter table messages add column anchor_side text check (anchor_side in ('old', 'new'));
alter table messages add column anchor_sha text;
alter table messages add constraint messages_anchor_check check (
  (anchor_file is null and anchor_line is null and anchor_side is null and anchor_sha is null)
  or (anchor_file is not null and anchor_line is not null and anchor_side is not null and anchor_sha is not null)
);

-- +goose Down
alter table messages drop constraint messages_anchor_check;
alter table messages drop column anchor_sha;
alter table messages drop column anchor_side;
alter table messages drop column anchor_line;
alter table messages drop column anchor_file;

drop index review_decisions_pr_actor_idx;
delete from review_decisions where file_path is null;
alter table review_decisions alter column file_path set not null;
alter table review_decisions drop column pr_id;

drop index pull_requests_open_task_key;
delete from pull_requests where state = 'closed';
alter table pull_requests drop constraint pull_requests_state_check;
alter table pull_requests add constraint pull_requests_state_check
  check (state in ('open', 'draft', 'merged'));
alter table pull_requests drop column head_sha;
alter table pull_requests drop column base;
alter table pull_requests drop column branch;
