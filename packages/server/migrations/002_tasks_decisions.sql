-- Shared tasks with expiring claims, and the record of decisions
-- (docs/decisions.md, decision 18).

create table tasks (
  id bigint primary key generated always as identity,
  topic_id uuid not null references topics on delete cascade,
  title text not null,
  body text not null default '',
  status text not null default 'open' check (status in ('open', 'claimed', 'done', 'cancelled')),
  created_by uuid not null references users on delete cascade,
  -- The person and the chat that hold it, and until when: past that moment
  -- the task reads open and anyone may claim it.
  claimed_by uuid references users on delete cascade,
  claim_session text,
  lease_until timestamptz,
  created_at timestamptz not null default now(),
  closed_at timestamptz,
  check ((status = 'claimed') = (claimed_by is not null)),
  check ((claimed_by is null) = (claim_session is null)),
  check ((claimed_by is null) = (lease_until is null)),
  check ((status in ('done', 'cancelled')) = (closed_at is not null))
);
create index on tasks (topic_id, id);
create index on tasks (claimed_by, claim_session) where status = 'claimed';

-- Rows are only added. `supersedes` is unique: a decision has one successor.
create table decisions (
  id bigint primary key generated always as identity,
  topic_id uuid not null references topics on delete cascade,
  decision text not null,
  why text not null,
  set_aside text not null default '',
  decided_by uuid not null references users on delete cascade,
  decided_at timestamptz not null default now(),
  supersedes bigint unique references decisions on delete cascade
);
create index on decisions (topic_id, id);
