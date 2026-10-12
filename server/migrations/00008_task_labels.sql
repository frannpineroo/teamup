-- Tasks gain a priority and an optional due date; projects gain a label catalog.
-- See shared/entities.md (tasks, labels, task_labels).

-- +goose Up
alter table tasks add column priority text not null default 'none';
alter table tasks add column due_date date;

create table labels (
  id text primary key,
  workspace_id text not null references workspaces (id) on delete cascade,
  name text not null,
  color text not null,
  created_by text not null,
  created_at timestamptz not null default now()
);
create unique index labels_workspace_name_key on labels (workspace_id, lower(name));

create table task_labels (
  task_id text not null references tasks (id) on delete cascade,
  label_id text not null references labels (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (task_id, label_id)
);
create index task_labels_label_id_idx on task_labels (label_id);

-- +goose Down
drop table task_labels;
drop table labels;
alter table tasks drop column due_date;
alter table tasks drop column priority;
