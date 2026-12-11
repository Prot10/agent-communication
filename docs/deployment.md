# Deployment

State on 11 Dec 2026. `compose.yaml` and the image were run on a Mac with Docker Engine 28.3.2 ([testing](testing.md)), and on two Linux hosts with rootless podman 5.8.2 and podman-compose 1.5.0: for a first team, reached through SSH tunnels ([below](#without-an-open-port)), and behind [the example proxy](#the-example-proxy) with a certificate of an organisation's own authority. That team [moved](#backup-restore-and-a-move-to-another-host) from the first host to the second on 8 Dec 2026, and two of its three people have worked through the proxy since.

## What a team runs

One server and its PostgreSQL. HTTPS is the work of the team's own proxy: the server speaks HTTP on `127.0.0.1:8080`. A team with no proxy of its own can run [the example](#the-example-proxy).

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
| `TLS_CERT`, `TLS_KEY`, `PROXY_PORT` | Only with `compose.proxy.yaml`: the certificate, its key and the port the proxy serves |

Other settings and their defaults: `packages/server/src/config.ts`. A setting named `X` can come from a file named by `X_FILE`.

- **The image.** `docker compose up` pulls `ghcr.io/prot10/agent-communication-server`. No image is published yet: until the first release, `docker compose up -d --build` builds it from the checkout (not tried in that form: the test builds with `npm run build:image` and lays `test/compose.test.yaml` over `compose.yaml`). After the first release, check on the package page that the image is public (not tried).
- **An existing PostgreSQL** (18 or later): run the image alone with `DATABASE_URL` and `DATABASE_PASSWORD_FILE`. The server creates its tables at start. Not tried outside `compose.yaml`.
- **Upgrade**: set `AGENTCOMM_VERSION`, `docker compose pull && docker compose up -d --wait`. Migrations run at start and only go forward: back up first.
- **Backup, restore, a move to another host**: [below](#backup-restore-and-a-move-to-another-host).
- **Several copies of the server** on one database work: each is woken by PostgreSQL `LISTEN/NOTIFY` (server tests). Not tried behind a load balancer.
- **A mail relay that needs no login**: `SMTP_URL=smtp://relay.example.org:25` and an empty `secrets/smtp_password`. The server uses STARTTLS when the relay offers it. On 8 Dec 2026 a sign-in code was asked for through such a relay and the mail arrived in the person's mailbox.

### The example proxy

`compose.proxy.yaml` adds [Caddy](https://caddyserver.com/docs/) in front of the server. It serves the address of `PUBLIC_URL` with a certificate and a key you give it; a certificate loaded this way is not one Caddy asks an authority for ([automatic HTTPS](https://caddyserver.com/docs/automatic-https#activation)). It adds `X-Forwarded-For`, which `TRUST_PROXY=true` reads ([reverse_proxy](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy#defaults)). In `.env`:

```bash
PUBLIC_URL=https://agents.example.org:8443
TRUST_PROXY=true
TLS_CERT=/etc/ssl/agents.example.org/fullchain.pem
TLS_KEY=/etc/ssl/agents.example.org/key.pem
PROXY_PORT=8443
```

`TLS_CERT` is the server's certificate followed by the authority's intermediate certificates; `PROXY_PORT` is the port of `PUBLIC_URL`, 443 when unset. Start with `docker compose -f compose.yaml -f compose.proxy.yaml up -d --wait`.

Tried on 8 Dec 2026 on a Linux host (amd64) with rootless podman, Caddy 2.11.9 and PostgreSQL 19.0, on port 8443, from another machine of the same network: `/healthz`, a request with a machine's token, and a `/v1/sync` held for 25 s passed through the proxy. Since 9 Dec 2026 the mods of two people of a first team, on macOS, send and receive their messages through it. Not tried: with Docker, on port 443. No test covers it.

- **The account that runs the containers must read the key.** Tried with the key left to root and one entry for that account on the file: `setfacl -m u:ACCOUNT:r KEY`.
- **A port under 1024** is not one a rootless container can take as it is ([podman, rootless](https://github.com/containers/podman/blob/main/rootless.md)). Not tried.
- **The host's firewall** must let the port in: `curl` answered on the host while other machines were refused, until a rule opened the port.
- **A certificate of the organisation's own authority** is trusted only by machines that trust that authority's root. Claude Code trusts the operating system's certificate store besides the set it ships, and `NODE_EXTRA_CA_CERTS` names one more root for it alone ([network configuration](https://code.claude.com/docs/en/network-config#ca-certificate-store)). Tried on macOS: `curl` refused the certificate until the root was in the login keychain (`security add-trusted-cert -r trustRoot -p ssl -k ~/Library/Keychains/login.keychain-db ROOT.pem`); after that the Claude Code 2.1.335 of the desktop app got the server's answer from the address (`claude mcp list`, with the address added as a server). A session that was already open when the root was added kept refusing the certificate (the mod's requests failed with `UNABLE_TO_GET_ISSUER_CERT_LOCALLY`), while sessions started after it worked, and so did that session once the app was restarted: add the root, then restart Claude Code. Not tried: `NODE_EXTRA_CA_CERTS` with Claude Code, Windows, Linux.

### Without an open port

When the host has no port people can reach but everyone can log in to it by SSH, the server listens on the host's loopback and each person forwards the same port from their own machine. The tunnel encrypts the traffic, so no proxy is needed. In `.env`, with a port free on the host and on everyone's machine:

```bash
PUBLIC_URL=http://127.0.0.1:8780
BIND=127.0.0.1:8780
TRUST_PROXY=false
```

Each person keeps a tunnel open while they use it: `ssh -N -L 8780:127.0.0.1:8780 host`, or `LocalForward 8780 127.0.0.1:8780` in that host's block of `~/.ssh/config`.

### Rootless podman

What two hosts with rootless podman 5.8.2, podman-compose 1.5.0 and SELinux enforcing needed (7 and 8 Dec 2026):

- **Give the account its own subordinate ID ranges**: one line for it in `/etc/subuid` and one in `/etc/subgid`, sharing no ID with another account's, then `podman system migrate` as that account ([subuid](https://man7.org/linux/man-pages/man5/subuid.5.html), [podman-system-migrate](https://docs.podman.io/en/latest/markdown/podman-system-migrate.1.html)). On the second host one account had no line and another's range in `/etc/subgid` overlapped a third account's. `usermod --add-subgids` refused while the account had processes running, so the lines were written by hand.
- **Build the image there** until the first release: `podman-compose build server`. Podman warns that the image's `HEALTHCHECK` is dropped in the OCI format; the server still answers `/healthz`.
- **Pull PostgreSQL by its full name first**, `podman pull docker.io/library/postgres:19`. Without it, `podman-compose up -d` sat for 5 minutes and started nothing on a host with `short-name-mode = "enforcing"`; the cause was not confirmed.
- **Let the containers read the secret files**: the `secrets/` folder readable by all (`chmod 755`), and `compose.podman.yaml` laid over `compose.yaml`. It sets `security_opt: ["label=disable"]` on the server and on PostgreSQL; without it PostgreSQL stopped with `/run/secrets/postgres_password: Permission denied`. Start with `podman-compose -f compose.yaml -f compose.podman.yaml up -d`, and with `-f compose.proxy.yaml` after it for [the example proxy](#the-example-proxy).
- **Start again after a reboot**: `loginctl enable-linger` and `systemctl --user enable --now podman-restart.service`, which restarts the containers whose policy is `unless-stopped`. A reboot was not tried.

### Backup, restore and a move to another host

```bash
docker compose exec -T postgres pg_dump -U agentcomm agentcomm > backup.sql
```

The file holds every message and every email address: keep it readable by its owner only. To load it into a stack, in place of what that stack holds:

```bash
docker compose stop server
docker compose exec -T postgres psql -U agentcomm -d postgres -c 'drop database agentcomm' -c 'create database agentcomm owner agentcomm'
docker compose exec -T postgres psql -U agentcomm -d agentcomm -q -v ON_ERROR_STOP=1 < backup.sql
docker compose start server
```

Tried on 8 Dec 2026 with `podman-compose` in place of `docker compose` and PostgreSQL 19.0, on a database that held one person and one linked machine: both came back, and the server took the machine's token again. The same day a first team's data (three people, two topics, 25 messages) was dumped on one host and loaded on another this way. Not tried: with Docker, from one PostgreSQL major to another.

A move to another host is a backup there, a restore here, then the new address in each person's plugin: the `claude plugin configure` line [below](#what-each-person-does). The dump carries the linked machines and the mod keeps its token apart from the address (`packages/claude-mod/src/sync.ts`), so nobody has to link again. A first team moved this way on 8 Dec 2026: the two people who have set the new address since kept their token and linked nothing again; the third has not set it yet. Tell everyone to stop writing before the dump: what reaches the old server after it is not carried over.

## What each person does

In Claude Code 2.1.333 or later, in a terminal:

```bash
claude plugin marketplace add Prot10/agent-communication
claude plugin install agent-communication@agent-communication
echo '{"server_url":"https://agents.example.org"}' | claude plugin configure agent-communication@agent-communication --values-stdin
```

These three lines were run with Claude Code 2.1.337 in an empty configuration (7 Dec 2026): the plugin came from GitHub as version 0.1.0. Then `/agentcomm` opens the panel and Link shows a code: the person opens the page, types the code and their email address, then the code they receive by email. The first person is one of `ADMIN_EMAILS`; they ask their agent to create a space and a topic and to invite the others.

## Releasing the server

A tag `v<major>.<minor>.<patch>` on a commit whose CI is green makes `.github/workflows/release.yml` publish the image for amd64 and arm64 as `<version>`, `<major>.<minor>` and `latest`. The workflow has never run. Steps and checks: skill `agentcomm-server-release`.

## Inside an organisation

README goal 5. No code is specific to an organisation. Tried so far: a host inside an organisation's network, with a certificate of its own authority ([the example proxy](#the-example-proxy)).

What the server needs from any host: a container runtime, PostgreSQL 18 or later, an SMTP server it may send through, an HTTPS address every colleague's machine reaches, and outgoing nothing else.

What to settle with the organisation's IT before deploying:

1. Where a team may run a container that every colleague's machine reaches over HTTPS, also from outside the internal network. The host tried answered on its port inside the network and timed out from outside it: a colleague outside needs the organisation's VPN there.
2. Which PostgreSQL versions its database service offers: the server needs 18 or later (`uuidv7()`).
3. Which mail relay an application may send through, from which sender address, and whether it reaches the colleagues' addresses.
4. Whether sign-in by a code sent by email is allowed, or single sign-on is required. The server has no single sign-on yet.
5. Whether the organisation's Claude Team or Enterprise accounts load a mod a user installs: an administrator can refuse users' mods with `allowManagedModsOnly` ([mods admin](https://code.claude.com/docs/en/plugins/mods/admin)).
6. Whether colleagues' questions and answers, which can quote code and documents, may be stored on that server, and under which data rules.
