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

	// A stopping server refuses what arrives (503, RFC 9110 section 15.6.4)
	// and closes the connection after every answer, the held calls' too
	// (`Connection: close`, RFC 9112 section 9.6): a client's keep-alive
	// connection would otherwise hold `server.close()` open for ever.
	app.use(async (c, next) => {
		if (server.hub.closed) {
			c.header("Connection", "close");
			return c.json(
				{ error: "stopping", message: "The server is stopping. Try again." },
				503,
			);
		}
		await next();
		if (server.hub.closed) c.res.headers.set("Connection", "close");
	});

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
