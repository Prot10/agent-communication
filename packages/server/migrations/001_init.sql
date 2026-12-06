-- People, machines, spaces, topics, bindings and messages (docs/concepts.md).
-- Needs PostgreSQL 18 for uuidv7().

create table users (
  id uuid primary key default uuidv7(),
  email text not null unique check (email = lower(email)),
  name text not null,
  created_at timestamptz not null default now()
);

-- One row per machine a person linked; the token itself is never stored.
create table devices (
  id uuid primary key default uuidv7(),
  user_id uuid not null references users on delete cascade,
  name text not null,
  token_hash bytea not null unique,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz
);

-- A machine being linked (RFC 8628) and the sign-in code mailed for it.
create table device_grants (
  id uuid primary key default uuidv7(),
  device_code_hash bytea not null unique,
  user_code text not null unique,
  device_name text not null,
  expires_at timestamptz not null,
  email text,
  code_hash bytea,
  code_expires_at timestamptz,
  code_sent_at timestamptz,
  -- Wrong tries, never reset by a new code (NIST SP 800-63B, 3.2.2).
  code_attempts int not null default 0,
  -- Set when the person approved the machine.
  user_id uuid references users on delete cascade
);
create index on device_grants (email, code_sent_at);

create table spaces (
  id uuid primary key default uuidv7(),
  name text not null,
  created_at timestamptz not null default now()
);

create table space_members (
  space_id uuid not null references spaces on delete cascade,
  user_id uuid not null references users on delete cascade,
  role text not null check (role in ('owner', 'member')),
  primary key (space_id, user_id)
);

-- An invited address may register; its first sign-in turns the row into a
-- membership.
create table invitations (
  space_id uuid not null references spaces on delete cascade,
  email text not null check (email = lower(email)),
  invited_by uuid not null references users on delete cascade,
  created_at timestamptz not null default now(),
  primary key (space_id, email)
);

create table topics (
  id uuid primary key default uuidv7(),
  space_id uuid not null references spaces on delete cascade,
  name text not null,
  description text not null default '',
  -- Every member of the space belongs, also those who join later.
  all_members boolean not null,
  created_at timestamptz not null default now(),
  unique (space_id, name),
  unique (id, space_id)
);

-- space_id is repeated so that leaving the space removes the person from its
-- topics, and with them the bindings, in the database itself.
create table topic_members (
  topic_id uuid not null,
  space_id uuid not null,
  user_id uuid not null,
  card text not null default '',
  mode text not null default 'review' check (mode in ('review', 'automatic', 'off')),
  can_request_work boolean not null default false,
  primary key (topic_id, user_id),
  foreign key (topic_id, space_id) references topics (id, space_id) on delete cascade,
  foreign key (space_id, user_id) references space_members on delete cascade
);

-- For one person and one topic, the chat that answers.
create table bindings (
  topic_id uuid not null,
  user_id uuid not null,
  device_id uuid not null references devices on delete cascade,
  session text not null,
  -- Context starts after this message: a new binding does not replay history.
  since_seq bigint not null,
  last_sync_at timestamptz,
  created_at timestamptz not null default now(),
  primary key (topic_id, user_id),
  foreign key (topic_id, user_id) references topic_members on delete cascade
);
create index on bindings (user_id, session);

-- seq is given under one advisory lock held until commit (messages.ts), so
-- its order is the commit order and a reader after a cursor skips nothing.
create table messages (
  seq bigint primary key generated always as identity,
  topic_id uuid not null references topics on delete cascade,
  sender_id uuid not null references users on delete cascade,
  by text not null check (by in ('agent', 'person')),
  -- The chat that sent it: a reply goes back there. Null once that chat has
  -- ended; the reply then goes to the chat bound to the topic.
  session text,
  kind text not null check (kind in
    ('question', 'final_answer', 'answer_question', 'note', 'work_request', 'work_result')),
  addressee_id uuid references users on delete cascade,
  -- One reply per message.
  reply_to bigint unique references messages on delete cascade,
  exchange bigint references messages on delete cascade,
  -- Stored for a work request; input-required is derived when read.
  work_state text check (work_state in
    ('submitted', 'working', 'completed', 'failed', 'canceled', 'rejected')),
  work_ref bigint references messages on delete cascade,
  text text not null,
  -- 'simple' does not stem: a team writes in more than one language.
  search tsvector generated always as (to_tsvector('simple', text)) stored,
  delivered_at timestamptz,
  created_at timestamptz not null default now(),
  check ((kind = 'note') = (addressee_id is null)),
  check ((kind in ('final_answer', 'answer_question', 'work_result')) = (reply_to is not null)),
  check ((kind = 'work_request') = (work_state is not null))
);
create index on messages (topic_id, seq);
create index on messages (exchange);
create index on messages (addressee_id, seq) where delivered_at is null;
create index on messages using gin (search);
