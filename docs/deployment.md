# Deployment

State on 6 Dec 2026. `compose.yaml` and the image were run on a Mac with Docker Engine 28.3.2 ([testing](testing.md)); no team has deployed it yet, and nothing was run behind a proxy.

## What a team runs

One server and its PostgreSQL. HTTPS is the work of the team's own proxy: the server speaks HTTP on `127.0.0.1:8080`.

```bash
git clone git@github.com:Prot10/agent-communication.git && cd agent-communication
cp .env.example .env                      # then fill it in
mkdir -p secrets
openssl rand -base64 24 > secrets/postgres_password
printf '%s' 'the SMTP password' > secrets/smtp_password    # an empty file when the relay asks for none
chmod 644 secrets/*                       # the server runs as uid 65532 and must read them
docker compose up -d --wait
curl http://127.0.0.1:8080/healthz        # {"status":"ok"}
```

| Setting in `.env` | Meaning |
|---|---|
| `PUBLIC_URL` | The address people and their Claude Code reach, as the proxy serves it |
| `SMTP_URL`, `MAIL_FROM` | The mail server that sends the sign-in codes, and the sender |
| `ADMIN_EMAILS` | Addresses that sign in without an invitation ([decisions](decisions.md), 15) |
| `TRUST_PROXY` | `true` only behind your own proxy: limits per client then use `X-Forwarded-For` |
| `BIND` | Where the server listens on the host; `127.0.0.1:8080` when unset |
| `AGENTCOMM_VERSION` | The image tag; `latest` when unset |

Other settings and their defaults: `packages/server/src/config.ts`. A setting named `X` can come from a file named by `X_FILE`.

- **The image.** `docker compose up` pulls `ghcr.io/prot10/agent-communication-server`. No image is published yet: until the first release, `docker compose up -d --build` builds it from the checkout (not tried in that form: the test builds with `npm run build:image` and lays `test/compose.test.yaml` over `compose.yaml`). The repository is private, so the published image will be too: `docker login ghcr.io` with a token that reads packages.
- **An existing PostgreSQL** (18 or later): run the image alone with `DATABASE_URL` and `DATABASE_PASSWORD_FILE`. The server creates its tables at start. Not tried outside `compose.yaml`.
- **Upgrade**: set `AGENTCOMM_VERSION`, `docker compose pull && docker compose up -d --wait`. Migrations run at start and only go forward: back up first.
- **Backup**: `docker compose exec postgres pg_dump -U agentcomm agentcomm > backup.sql`. Not tried.
- **Several copies of the server** on one database work: each is woken by PostgreSQL `LISTEN/NOTIFY` (server tests). Not tried behind a load balancer.

## What each person does

In Claude Code 2.1.333 or later:

```
/plugin install agent-communication --marketplace Prot10/agent-communication
```

The install asks for the server's address. Then `/agentcomm` opens the panel and Link shows a code: the person opens the page, types the code and their email address, then the code they receive by email. The first person is one of `ADMIN_EMAILS`; they ask their agent to create a space and a topic and to invite the others. The line is the one `claude plugin validate` gives for this repository. Installing from the marketplace was not tried (the repository is not pushed); the mod was loaded with `--plugin-dir`.

## Releasing the server

A tag `v<major>.<minor>.<patch>` on a commit whose CI is green makes `.github/workflows/release.yml` publish the image for amd64 and arm64 as `<version>`, `<major>.<minor>` and `latest`. The workflow has never run. Steps and checks: skill `agentcomm-server-release`.

## Inside an organisation

README goal 5. No code is specific to an organisation. Nothing here was tried.

What the server needs from any host: a container runtime, PostgreSQL 18 or later, an SMTP server it may send through, an HTTPS address every colleague's machine reaches, and outgoing nothing else.

Questions for the organisation's IT:

1. Where may a team run a container of its own that every colleague's laptop reaches over HTTPS, also from outside the internal network?
2. Which PostgreSQL versions does the database service offer, and is 18 among them? The server needs `uuidv7()`.
3. Which mail relay may an application send through, from which sender address, and does it reach the colleagues' addresses?
4. May a service ask for sign-in by a code sent by email, or must it use single sign-on? The server has no single sign-on yet.
5. Do the organisation's Claude Team or Enterprise accounts load a mod a user installs? An administrator can refuse users' mods with `allowManagedModsOnly` ([mods admin](https://code.claude.com/docs/en/plugins/mods/admin)).
6. May colleagues' questions and answers, which can quote code and documents, be stored on that server, and under which data rules?
