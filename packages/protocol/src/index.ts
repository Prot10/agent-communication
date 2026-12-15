// The messages of the HTTP API, shared by the server and its clients.
// The server parses with the schemas; clients import the types only, so
// nothing of this file's runtime enters a client's bundle.
import * as z from "zod";

// --- Vocabulary (docs/concepts.md) ---------------------------------------

export const MessageKind = z.enum([
	"question",
	"final_answer",
	"answer_question",
	"note",
	"work_request",
	"work_result",
]);
export type MessageKind = z.infer<typeof MessageKind>;

/** Who wrote the text: the person's agent, or the person. */
export const Author = z.enum(["agent", "person"]);
export type Author = z.infer<typeof Author>;

/** How a person's chat answers in one topic (decision 4). */
export const Mode = z.enum(["review", "automatic", "off"]);
export type Mode = z.infer<typeof Mode>;

export const Role = z.enum(["owner", "member"]);
export type Role = z.infer<typeof Role>;

/** Task states of A2A 1.0, so a bridge stays possible (docs/security.md). */
export const WorkState = z.enum([
	"submitted",
	"working",
	"input-required",
	"completed",
	"failed",
	"canceled",
	"rejected",
]);
export type WorkState = z.infer<typeof WorkState>;

export const TaskStatus = z.enum(["open", "claimed", "done", "cancelled"]);
export type TaskStatus = z.infer<typeof TaskStatus>;

const Id = z.uuid();
/** A person or a topic, with the name to show. */
const Ref = z.object({ id: Id, name: z.string() });
const Seq = z.int().positive();
const Name = z.string().trim().min(1).max(80);
const Text = z.string().trim().min(1).max(20_000);
const Email = z
	.email()
	.max(254)
	.transform((value) => value.toLowerCase());
/** A chat: the session id Claude Code gives it. */
const Session = z.string().min(1).max(128);

// --- Errors ---------------------------------------------------------------

/** Every refusal: an HTTP status, a stable code and a sentence for the agent. */
export const ApiError = z.object({ error: z.string(), message: z.string() });
export type ApiError = z.infer<typeof ApiError>;

// --- Linking a machine (RFC 8628) -----------------------------------------

export const DeviceStartRequest = z.object({ device_name: Name });
export type DeviceStartRequest = z.infer<typeof DeviceStartRequest>;

export const DeviceStartResponse = z.object({
	device_code: z.string(),
	user_code: z.string(),
	verification_uri: z.url(),
	expires_in: z.int(),
	interval: z.int(),
});
export type DeviceStartResponse = z.infer<typeof DeviceStartResponse>;

export const DeviceTokenRequest = z.object({ device_code: z.string().min(1) });
export type DeviceTokenRequest = z.infer<typeof DeviceTokenRequest>;

export const DeviceTokenResponse = z.object({ token: z.string() });
export type DeviceTokenResponse = z.infer<typeof DeviceTokenResponse>;

/** The `error` codes of RFC 8628, section 3.5. */
export const DeviceTokenError = z.enum([
	"authorization_pending",
	"slow_down",
	"expired_token",
	"access_denied",
]);
export type DeviceTokenError = z.infer<typeof DeviceTokenError>;

// --- Account --------------------------------------------------------------

export const Person = z.object({ id: Id, name: z.string(), email: z.string() });
export type Person = z.infer<typeof Person>;

export const Device = z.object({
	id: Id,
	name: z.string(),
	created_at: z.iso.datetime(),
	last_seen_at: z.iso.datetime().nullable(),
	is_current: z.boolean(),
});
export type Device = z.infer<typeof Device>;

export const MeResponse = z.object({
	person: Person,
	devices: z.array(Device),
});
export type MeResponse = z.infer<typeof MeResponse>;

// --- Spaces and topics ----------------------------------------------------

export const CreateSpaceRequest = z.object({ name: Name });
export type CreateSpaceRequest = z.infer<typeof CreateSpaceRequest>;

export const InviteRequest = z.object({ email: Email });
export type InviteRequest = z.infer<typeof InviteRequest>;

/**
 * `added`: the address had an account. `invited`: it may now register.
 * `email`: an invitation's email was `sent` or `not_sent` (the invitation
 * stands either way); `none` when the address was added and needs no email.
 */
export const InviteResponse = z.object({
	status: z.enum(["added", "invited"]),
	email: z.enum(["sent", "not_sent", "none"]),
});
export type InviteResponse = z.infer<typeof InviteResponse>;

/**
 * An address invited to a space that has not signed in yet. The first sign-in
 * ends it: the person then is a member, listed in the directory.
 */
export const Invitation = z.object({
	email: z.string(),
	invited_by: Ref,
	created_at: z.iso.datetime(),
});
export type Invitation = z.infer<typeof Invitation>;

/** A space's pending invitations, oldest first. Owners only. */
export const InvitationsResponse = z.object({
	invitations: z.array(Invitation),
});
export type InvitationsResponse = z.infer<typeof InvitationsResponse>;

export const Created = z.object({ id: Id });
export type Created = z.infer<typeof Created>;

export const CreateTopicRequest = z.object({
	name: Name,
	description: z.string().trim().max(2000).default(""),
	/** Absent: every member of the space, now and later. */
	members: z.array(Id).min(1).optional(),
});
export type CreateTopicRequest = z.input<typeof CreateTopicRequest>;

export const UpdateTopicRequest = z.object({
	name: Name.optional(),
	description: z.string().trim().max(2000).optional(),
});
export type UpdateTopicRequest = z.infer<typeof UpdateTopicRequest>;

/** An owner sets a person's place in a topic. */
export const TopicMemberRequest = z.object({
	is_member: z.boolean().optional(),
	can_request_work: z.boolean().optional(),
});
export type TopicMemberRequest = z.infer<typeof TopicMemberRequest>;

/** A person's own settings in a topic. */
export const MyTopicRequest = z.object({
	card: z.string().trim().max(300).optional(),
	mode: Mode.optional(),
});
export type MyTopicRequest = z.infer<typeof MyTopicRequest>;

export const BindRequest = z.object({ session: Session });
export type BindRequest = z.infer<typeof BindRequest>;

// --- Messages -------------------------------------------------------------

export const Message = z.object({
	seq: Seq,
	topic: Ref,
	kind: MessageKind,
	sender: Ref,
	by: Author,
	/** The one who owes or receives the reply; null on a note. */
	addressee: Ref.nullable(),
	reply_to: Seq.nullable(),
	/** The question or work request the exchange started with. */
	exchange: Seq.nullable(),
	work_state: WorkState.nullable(),
	/**
	 * When the work request reached `work_state`, as A2A's
	 * `TaskStatus.timestamp`: sent, accepted, declined, cancelled, its result
	 * sent; input-required since the question that made it so. Null on other
	 * kinds, and on a request accepted, declined or cancelled before the
	 * server kept the time.
	 */
	work_state_at: z.iso.datetime().nullable(),
	/** On a question asked while doing a work request: that request. */
	work_ref: Seq.nullable(),
	text: z.string(),
	created_at: z.iso.datetime(),
});
export type Message = z.infer<typeof Message>;

const Sent = { text: Text, by: Author, session: Session };

export const PostMessageRequest = z.discriminatedUnion("kind", [
	z.object({
		kind: z.literal("question"),
		to: Id,
		work_ref: Seq.optional(),
		...Sent,
	}),
	z.object({ kind: z.literal("work_request"), to: Id, ...Sent }),
	z.object({ kind: z.literal("note"), ...Sent }),
	z.object({
		kind: z.enum(["final_answer", "answer_question"]),
		reply_to: Seq,
		...Sent,
	}),
	z.object({
		kind: z.literal("work_result"),
		reply_to: Seq,
		outcome: z.enum(["completed", "failed"]),
		...Sent,
	}),
]);
export type PostMessageRequest = z.infer<typeof PostMessageRequest>;

export const PostMessageResponse = z.object({
	message: Message,
	/** For a question or work request: is the addressee's bound chat syncing? */
	addressee: z.enum(["online", "offline", "unbound"]).nullable(),
});
export type PostMessageResponse = z.infer<typeof PostMessageResponse>;

export const HistoryQuery = z.object({
	before: z.coerce.number().int().positive().optional(),
	limit: z.coerce.number().int().min(1).max(100).default(30),
	q: z.string().trim().min(1).max(200).optional(),
	/** Only the messages of one exchange: the one that opened it and every reply in it. */
	exchange: z.coerce.number().int().positive().optional(),
});
export type HistoryQuery = z.input<typeof HistoryQuery>;

export const HistoryResponse = z.object({ messages: z.array(Message) });
export type HistoryResponse = z.infer<typeof HistoryResponse>;

// --- Tasks and decisions (docs/decisions.md, 18) --------------------------

export const Task = z.object({
	id: Seq,
	topic: Ref,
	title: z.string(),
	body: z.string(),
	/** `claimed` only while the claim's lease runs: after it the task reads open. */
	status: TaskStatus,
	created_by: Ref,
	claimed_by: Ref.nullable(),
	/** Until when the claim holds unless its chat renews it. */
	lease_until: z.iso.datetime().nullable(),
	created_at: z.iso.datetime(),
	/** When it was marked done or cancelled; null while open or held. */
	closed_at: z.iso.datetime().nullable(),
	/** Who marked it done or cancelled it; null while open, and on a task done before the server kept it. */
	closed_by: Ref.nullable(),
});
export type Task = z.infer<typeof Task>;

export const CreateTaskRequest = z.object({
	title: z.string().trim().min(1).max(200),
	body: z.string().trim().max(20_000).default(""),
});
export type CreateTaskRequest = z.input<typeof CreateTaskRequest>;

/** The chat that takes the task: its completed turns renew the claim. */
export const ClaimTaskRequest = z.object({ session: Session });
export type ClaimTaskRequest = z.infer<typeof ClaimTaskRequest>;

export const TaskAction = z.enum(["claim", "release", "done", "cancel"]);
export type TaskAction = z.infer<typeof TaskAction>;

export const TasksQuery = z.object({
	/** Also the tasks that are done or cancelled. */
	all: z.stringbool().default(false),
});
export type TasksQuery = z.input<typeof TasksQuery>;

export const TasksResponse = z.object({ tasks: z.array(Task) });
export type TasksResponse = z.infer<typeof TasksResponse>;

export const Decision = z.object({
	id: Seq,
	topic: Ref,
	decision: z.string(),
	why: z.string(),
	set_aside: z.string(),
	decided_by: Ref,
	decided_at: z.iso.datetime(),
	/** The decision this one replaces, and the one that replaced this one. */
	supersedes: Seq.nullable(),
	superseded_by: Seq.nullable(),
});
export type Decision = z.infer<typeof Decision>;

export const RecordDecisionRequest = z.object({
	decision: z.string().trim().min(1).max(2000),
	why: z.string().trim().min(1).max(2000),
	set_aside: z.string().trim().max(2000).default(""),
	supersedes: Seq.optional(),
});
export type RecordDecisionRequest = z.input<typeof RecordDecisionRequest>;

export const DecisionsQuery = z.object({
	q: z.string().trim().min(1).max(200).optional(),
});
export type DecisionsQuery = z.input<typeof DecisionsQuery>;

export const DecisionsResponse = z.object({ decisions: z.array(Decision) });
export type DecisionsResponse = z.infer<typeof DecisionsResponse>;

// --- Directory ------------------------------------------------------------

export const TopicMember = z.object({
	id: Id,
	name: z.string(),
	card: z.string(),
	mode: Mode,
	can_request_work: z.boolean(),
});
export type TopicMember = z.infer<typeof TopicMember>;

export const Topic = z.object({
	id: Id,
	name: z.string(),
	description: z.string(),
	members: z.array(TopicMember),
	/** The chat this person bound, on whatever machine. */
	my_binding: Session.nullable(),
});
export type Topic = z.infer<typeof Topic>;

export const Space = z.object({
	id: Id,
	name: z.string(),
	my_role: Role,
	members: z.array(z.object({ id: Id, name: z.string(), role: Role })),
	topics: z.array(Topic),
});
export type Space = z.infer<typeof Space>;

export const DirectoryResponse = z.object({
	me: Person,
	spaces: z.array(Space),
	/** Questions and work requests addressed to me that have no reply yet. */
	owed: z.array(Message),
	/** Mine that have no reply yet. */
	awaited: z.array(Message),
	/** The tasks I hold. */
	tasks: z.array(Task),
});
export type DirectoryResponse = z.infer<typeof DirectoryResponse>;

// --- Sync -----------------------------------------------------------------

export const SyncRequest = z.object({
	session: Session,
	/** The cursor of the last answer; absent on a chat's first call. */
	since: z.int().nonnegative().optional(),
	/** Turn items whose turn has started since the last call. */
	delivered: z.array(Seq).max(100).default([]),
	/** The chat this one replaced: replies to what it asked go to the bound chat. */
	ended: Session.optional(),
	/** A turn of this chat completed since its last call: renews the claims it holds. */
	is_active: z.boolean().default(false),
	/** Seconds to hold the request; tests shorten it. */
	hold: z.int().min(0).max(25).default(25),
});
export type SyncRequest = z.input<typeof SyncRequest>;

export const SyncResponse = z.object({
	cursor: z.int().nonnegative(),
	/** Start a turn, oldest first. Repeated until reported in `delivered`. */
	turn: z.array(Message),
	/** Read at the next turn, start none. */
	context: z.array(Message),
	/** Something of this person's changed during the call, or `turn` has an item after `since`: read the directory again. */
	refresh: z.boolean(),
});
export type SyncResponse = z.infer<typeof SyncResponse>;
