-- A question takes more than one reply (issue 51): answers with a question,
-- each answered before the next reply, then one final answer. A message is
-- settled by at most one final answer or work result.
alter table messages drop constraint messages_reply_to_key;
create index on messages (reply_to);
create unique index on messages (reply_to) where kind in ('final_answer', 'work_result');
