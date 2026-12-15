-- Who closed a task, and when a work request reached its state (issue 40).

-- The person who marked the task done or cancelled it. Their account going
-- away keeps the task and forgets who closed it.
alter table tasks add column closed_by uuid references users on delete set null;
alter table tasks add constraint tasks_closed_by_closed
  check (closed_by is null or closed_at is not null);

-- Tasks closed before this migration. Only the creator may cancel a task
-- (tasks.ts, since 002), so a cancelled one was closed by its creator. Done
-- cleared the holder in the same statement and kept nobody: those stay null.
update tasks set closed_by = created_by where status = 'cancelled';

-- When the work request's stored state was set, as A2A's TaskStatus.timestamp.
alter table messages add column work_state_at timestamptz;
alter table messages add constraint messages_work_state_at_work
  check (work_state is not null or work_state_at is null);

-- Work requests sent before this migration. Submitted is set when the request
-- is sent; completed and failed in the transaction that stores the result.
-- Accept, decline and cancel kept no time: working, rejected and canceled
-- requests stay null.
update messages m set work_state_at = m.created_at
where m.work_state = 'submitted';
update messages m set work_state_at = r.created_at
from messages r
where r.reply_to = m.seq and r.kind = 'work_result'
  and m.work_state in ('completed', 'failed');
