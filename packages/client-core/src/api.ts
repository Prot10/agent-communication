// The server's API as functions. The transport is injected, so the same
// client runs on Claude Code's fetch, on Node's, or on a fake in a test.
import type {
	BindRequest,
	Created,
	CreateSpaceRequest,
	CreateTaskRequest,
	CreateTopicRequest,
	Decision,
	DecisionsResponse,
	DeviceStartResponse,
	DirectoryResponse,
	HistoryQuery,
	HistoryResponse,
	InvitationsResponse,
	InviteResponse,
	MeResponse,
	Message,
	MyTopicRequest,
	PostMessageRequest,
	PostMessageResponse,
	RecordDecisionRequest,
	SyncRequest,
	SyncResponse,
	Task,
	TaskAction,
	TasksResponse,
	TopicMemberRequest,
	UpdateTopicRequest,
} from "@agentlane/protocol";

export type Transport = (
	url: string,
	init: {
		method: string;
		headers: Record<string, string>;
		body?: string;
		timeoutMs: number;
	},
) => Promise<{ status: number; text: string }>;

/** The server refused the call: its status, its stable code, its sentence. */
export class Refused extends Error {
	readonly status: number;
	readonly code: string;

	constructor(status: number, code: string, message: string) {
		super(message);
		this.status = status;
		this.code = code;
	}
}

/** The hold of a sync call (RFC 6202 gives 30 s as safe through proxies). */
export const HOLD_SECONDS = 25;
const CALL_TIMEOUT_MS = 30_000;
/** A held call is given its hold and this much more before the client gives up. */
const HOLD_MARGIN_MS = 10_000;

export type Client = ReturnType<typeof createClient>;

export function createClient(
	transport: Transport,
	baseUrl: string,
	token?: string,
) {
	async function call<T>(
		method: string,
		path: string,
		body?: unknown,
		timeoutMs = CALL_TIMEOUT_MS,
	): Promise<T> {
		const { status, text } = await transport(
			baseUrl.replace(/\/+$/, "") + path,
			{
				method,
				headers: {
					...(token ? { authorization: `Bearer ${token}` } : {}),
					...(body === undefined ? {} : { "content-type": "application/json" }),
				},
				...(body === undefined ? {} : { body: JSON.stringify(body) }),
				timeoutMs,
			},
		);
		let answer: unknown;
		try {
			answer = text ? JSON.parse(text) : undefined;
		} catch {
			// Not the server's JSON: a proxy's error page.
		}
		if (status >= 200 && status < 300) return answer as T;
		const { error, message } = (answer ?? {}) as {
			error?: string;
			message?: string;
		};
		throw new Refused(
			status,
			error ?? "http_error",
			message ?? `The server answered ${status}.`,
		);
	}
	const topic = (id: string) => `/v1/topics/${id}`;

	return {
		startLink: (deviceName: string) =>
			call<DeviceStartResponse>("POST", "/v1/device/start", {
				device_name: deviceName,
			}),
		/** The token once the person approved the machine; undefined while they have not. */
		async pollLink(deviceCode: string): Promise<string | undefined> {
			try {
				return (
					await call<{ token: string }>("POST", "/v1/device/token", {
						device_code: deviceCode,
					})
				).token;
			} catch (error) {
				if (error instanceof Refused && error.code === "authorization_pending")
					return undefined;
				throw error;
			}
		},
		me: () => call<MeResponse>("GET", "/v1/me"),
		revoke: (deviceId: string) =>
			call<void>("DELETE", `/v1/devices/${deviceId}`),
		directory: () => call<DirectoryResponse>("GET", "/v1/directory"),
		createSpace: (request: CreateSpaceRequest) =>
			call<Created>("POST", "/v1/spaces", request),
		invite: (spaceId: string, email: string) =>
			call<InviteResponse>("POST", `/v1/spaces/${spaceId}/invitations`, {
				email,
			}),
		/** The addresses invited to a space that have not signed in yet. Owners only. */
		invitations: (spaceId: string) =>
			call<InvitationsResponse>("GET", `/v1/spaces/${spaceId}/invitations`),
		/** Takes a person out of a space, its topics and their bindings in it. Owners only. */
		removeSpaceMember: (spaceId: string, userId: string) =>
			call<void>("DELETE", `/v1/spaces/${spaceId}/members/${userId}`),
		createTopic: (spaceId: string, request: CreateTopicRequest) =>
			call<Created>("POST", `/v1/spaces/${spaceId}/topics`, request),
		/** Renames a topic or changes its description; a field left out stays. Owners only. */
		updateTopic: (topicId: string, request: UpdateTopicRequest) =>
			call<void>("PATCH", topic(topicId), request),
		setTopicMember: (
			topicId: string,
			userId: string,
			request: TopicMemberRequest,
		) => call<void>("PUT", `${topic(topicId)}/members/${userId}`, request),
		setMine: (topicId: string, request: MyTopicRequest) =>
			call<void>("PUT", `${topic(topicId)}/me`, request),
		bind: (topicId: string, request: BindRequest) =>
			call<void>("PUT", `${topic(topicId)}/binding`, request),
		unbind: (topicId: string) =>
			call<void>("DELETE", `${topic(topicId)}/binding`),
		send: (topicId: string, message: PostMessageRequest) =>
			call<PostMessageResponse>("POST", `${topic(topicId)}/messages`, message),
		history(topicId: string, query: HistoryQuery = {}) {
			const search = new URLSearchParams(
				Object.entries(query).flatMap(([name, value]) =>
					value === undefined ? [] : [[name, String(value)]],
				),
			).toString();
			return call<HistoryResponse>(
				"GET",
				`${topic(topicId)}/messages${search && `?${search}`}`,
			);
		},
		work: (seq: number, action: "accept" | "decline" | "cancel") =>
			call<Message>("POST", `/v1/work-requests/${seq}/${action}`),
		tasks: (topicId: string, all = false) =>
			call<TasksResponse>(
				"GET",
				`${topic(topicId)}/tasks${all ? "?all=true" : ""}`,
			),
		addTask: (topicId: string, request: CreateTaskRequest) =>
			call<Task>("POST", `${topic(topicId)}/tasks`, request),
		/** `session`: the chat that claims, whose turns keep the claim. */
		task: (id: number, action: TaskAction, session: string) =>
			call<Task>(
				"POST",
				`/v1/tasks/${id}/${action}`,
				action === "claim" ? { session } : undefined,
			),
		decisions: (topicId: string, q?: string) =>
			call<DecisionsResponse>(
				"GET",
				`${topic(topicId)}/decisions${q ? `?${new URLSearchParams({ q })}` : ""}`,
			),
		recordDecision: (topicId: string, request: RecordDecisionRequest) =>
			call<Decision>("POST", `${topic(topicId)}/decisions`, request),
		sync: (request: SyncRequest) =>
			call<SyncResponse>(
				"POST",
				"/v1/sync",
				request,
				(request.hold ?? HOLD_SECONDS) * 1000 + HOLD_MARGIN_MS,
			),
	};
}
