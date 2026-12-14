declare module "claude-code" {
	interface PluginState {
		"agent-communication": {
			/**
			 * Set while the chat's turn answers a colleague: that turn, the
			 * message it answers, and the subagents that already ran when it began.
			 */
			gate: { turnId: string; seq: number; agents: string[] } | null;
			/** The tab the pane shows. */
			tab: "inbox" | "waiting" | "topics" | "tasks" | "account";
			/** Whether the Account tab shows the list of the person's machines. */
			machines: boolean;
			/** The topic whose history the pane shows instead of its tabs, by state or the messages in order. */
			history: { topic: string; view: "state" | "messages" } | null;
		};
	}
}
