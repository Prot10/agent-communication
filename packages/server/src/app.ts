import { Hono } from "hono";
import { accountRoutes, authenticate, linkRoutes } from "./auth.ts";
import { type Env, Refusal, type Server } from "./http.ts";
import { messageRoutes } from "./messages.ts";
import { spaceRoutes } from "./spaces.ts";
import { syncRoutes } from "./sync.ts";
import { taskRoutes } from "./tasks.ts";

export function createApp(server: Server): Hono<Env> {
	const app = new Hono<Env>();

	app.onError((error, c) => {
		if (error instanceof Refusal)
			return c.json(
				{ error: error.code, message: error.message },
				error.status,
			);
		console.error(error);
		return c.json(
			{ error: "internal", message: "The server failed. Try again." },
			500,
		);
	});
	app.notFound((c) =>
		c.json({ error: "not_found", message: "No such route." }, 404),
	);

	app.get("/healthz", async (c) => {
		await server.sql`select 1`;
		return c.json({ status: "ok" });
	});

	// Registered before the token check: these are how a machine gets its token.
	linkRoutes(app, server);
	app.use("/v1/*", authenticate(server));
	accountRoutes(app, server);
	spaceRoutes(app, server);
	messageRoutes(app, server);
	syncRoutes(app, server);
	taskRoutes(app, server);
	return app;
}
