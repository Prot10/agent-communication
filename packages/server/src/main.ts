import { serve } from "@hono/node-server";
import { createApp } from "./app.ts";
import { readConfig } from "./config.ts";
import { connect, migrate } from "./db.ts";
import { Hub } from "./hub.ts";
import { createMailer } from "./mail.ts";
import { stop } from "./stop.ts";

const config = readConfig();
const sql = connect(config.DATABASE_URL, config.DATABASE_PASSWORD);
for (const name of await migrate(sql))
	console.log(`migration applied: ${name}`);
const hub = new Hub();
await hub.listen(sql);

const app = createApp({ sql, config, mailer: createMailer(config), hub });
const server = serve({ fetch: app.fetch, port: config.PORT }, ({ port }) => {
	console.log(
		`AgentLane listening on port ${port}, public address ${config.PUBLIC_URL}`,
	);
});

for (const signal of ["SIGTERM", "SIGINT"] as const) {
	// The listener closes, then the database: no call is left to use it.
	process.once(signal, () => void stop(server, hub).then(() => sql.end()));
}
