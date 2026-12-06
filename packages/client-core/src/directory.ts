// Finding a topic or a person by the name an agent wrote.
import type {
	DirectoryResponse,
	Space,
	Topic,
	TopicMember,
} from "@agentcomm/protocol";

/** No topic or person answers to that name, or several do; the message lists the choices. */
export class NotFound extends Error {}

export type FoundTopic = { space: Space; topic: Topic };

const same = (a: string, b: string) =>
	a.trim().toLowerCase() === b.trim().toLowerCase();
const list = (names: string[]) =>
	names.map((name) => `"${name}"`).join(", ") || "none";

/** A topic by id, by name, or by "space/topic" when two spaces use the name. */
export function findTopic(
	directory: DirectoryResponse,
	ref: string,
): FoundTopic {
	const all = directory.spaces.flatMap((space) =>
		space.topics.map((topic) => ({ space, topic })),
	);
	const found = all.filter(
		({ space, topic }) =>
			topic.id === ref ||
			same(topic.name, ref) ||
			same(`${space.name}/${topic.name}`, ref),
	);
	if (found.length === 1 && found[0]) return found[0];
	const names = (found.length > 1 ? found : all).map(
		({ space, topic }) => `${space.name}/${topic.name}`,
	);
	throw new NotFound(
		found.length > 1
			? `Several topics are named "${ref}": ${list(names)}. Name one as space/topic.`
			: `No topic "${ref}". Your topics: ${list(names)}.`,
	);
}

/** A member of a topic by id or by name; never the caller. */
export function findMember(
	directory: DirectoryResponse,
	topic: Topic,
	ref: string,
): TopicMember {
	const others = topic.members.filter(
		(member) => member.id !== directory.me.id,
	);
	const found = others.filter(
		(member) => member.id === ref || same(member.name, ref),
	);
	if (found.length === 1 && found[0]) return found[0];
	throw new NotFound(
		found.length > 1
			? `Several members of "${topic.name}" are named "${ref}". Use the id from the directory.`
			: `No member "${ref}" in "${topic.name}". Its other members: ${list(others.map((member) => member.name))}.`,
	);
}
