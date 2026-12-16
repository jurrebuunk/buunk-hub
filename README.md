# buunk-hub

The people hub for buunk.org, at `https://hub.buunk.org`: everyone signs in
with their buunk account and sees the apps they can use, sets their profile
picture, keeps a browser start page with search and quick links, and makes
their own pages that embed the sites and tools they need. Keycloak stays where
accounts and passwords live.

It runs on the [hgd1 cluster](https://github.com/jurrebuunk/hgd1-k8s) and is
deployed by Flux from this repo's `deploy/`.

**Status:** milestone 8 (from the designs) of [PLAN.md](PLAN.md);
agents start with [AGENTS.md](AGENTS.md). The designs the pages follow are
the flatwork-saas mock-ups of the whole hub (Home, the WARP guide, and the
pages still to come).

## Develop

`nix develop` gives Go, Node, kustomize and sops. `dev/compose.yaml` runs
what the hub needs: Postgres, Keycloak with a test realm, and MinIO.

```bash
docker compose -f dev/compose.yaml up -d
npm --prefix web ci
npm --prefix web run build          # web/dist, embedded by web/embed.go
set -a; . dev/hub.env; set +a
go run .                            # http://localhost:8080
```

Sign in as `owner` (group admins), `family` or `friend`; the password is
`<username>-dev-password`. Keycloak's admin console is at
<http://localhost:8180/admin/> (`admin` / `admin`).

For frontend work, sign in once at :8080, then run `npm --prefix web run dev`
next to the server: Vite serves the app with hot reload at :5173 and proxies
`/api` and `/auth` to the server.

Tests: `go test ./...`. The database tests run when `HUB_TEST_DATABASE_URL`
is set, e.g. to the compose Postgres, `postgres://hub:hub@localhost:15432/hub`.

The image: `docker build .`; CI publishes `ghcr.io/jurrebuunk/buunk-hub:$(cat VERSION)`
from `main`. Bump `VERSION` with every change to what goes into the image.

## How signing in works

Everything except `/healthz` and `/auth/` needs a session. Without one, a
page redirects to `/auth/login`, which goes to Keycloak and comes back to
`/auth/callback` and then to the page; `/api/` answers 401 instead. The
server does the OIDC code flow (PKCE, state and nonce checked) with the
confidential client `hub` and keeps the tokens; the browser only gets an
`HttpOnly` session cookie.

- Sessions are in Postgres and last 30 days, sliding. The cookie holds a
  random value; the table holds its SHA-256, and the tokens sealed with
  `HUB_SESSION_KEY`.
- The hub asks for `offline_access`: a normal Keycloak refresh token ends
  with its SSO session after hours, an offline one lasts while it is used.
  With it, the roles are re-read at most once an hour. If Keycloak refuses
  (account disabled or token revoked) the session ends; if Keycloak can't
  be reached, the session keeps its roles and tries again later.
- Signing out (`POST /auth/logout`) deletes the session, revokes the
  offline token, ends the Keycloak session, and lands on `/auth/signed-out`.
- Authenticator apps (Settings > Security): the hub only lists them, through
  the admin API. Adding or removing one is Keycloak's own page, started with
  `GET /auth/account-action?do=otp-setup` (or `do=otp-remove&credential=<id>`),
  which signs in again with `kc_action` (application-initiated action) and
  comes back to `/settings/security?action=…&status=…`. So the secret never
  passes the hub, and Keycloak asks for the password again first. The new
  session replaces the browser's old one, whose offline token is revoked.
- Every request other than `GET`/`HEAD`/`OPTIONS` must carry an `Origin`
  equal to `HUB_PUBLIC_URL` (with `SameSite=Lax` cookies, that stops CSRF).

## Configuration

Environment variables only; `dev/hub.env` has values for development.

| Variable | Default | What |
| --- | --- | --- |
| `HUB_ADDR` | `:8080` | Where the HTTP server listens, `host:port` |
| `HUB_PUBLIC_URL` | required | The hub's address, `https://hub.buunk.org`: the OIDC redirect, the Origin check and `__Host-`/`Secure` cookies (for `https`) come from it |
| `HUB_DATABASE_URL` | required | Postgres connection string |
| `HUB_CATALOGUE` | `/etc/hub/catalogue.yaml` | The apps on Home ([`deploy/catalogue.yaml`](deploy/catalogue.yaml)) |
| `HUB_OIDC_ISSUER` | required | `https://auth.buunk.org/realms/hgd1` |
| `HUB_OIDC_CLIENT_ID` | `hub` | The Keycloak client |
| `HUB_OIDC_CLIENT_SECRET` | required | Its secret |
| `HUB_KEYCLOAK_ADMIN_URL` | the issuer with `/admin` | The realm's admin API, for setting pictures; on the cluster Keycloak's internal address (`/admin` is not public) |
| `HUB_S3_ENDPOINT` | required | S3 for profile pictures (path-style, region `us-east-1`) |
| `HUB_S3_BUCKET` | `hub-avatars` | The bucket |
| `HUB_S3_ACCESS_KEY`, `HUB_S3_SECRET_KEY` | required | Its key |
| `HUB_SESSION_KEY` | required | 32 random bytes, base64 (`openssl rand -base64 32`); seals the sign-in cookie and the stored tokens. Changing it signs everyone out |

The database schema is migrated at start (`internal/db/migrations`).

## Profile pictures

Settings → Profile uploads a picture (JPEG, PNG or WebP, up to 5 MB). The
server decodes it, crops the middle square and encodes a new 512×512 JPEG,
so nothing else from the file survives (`internal/avatar`). It is stored in
S3 as `<sub>/<hash>.jpg`, served without sign-in at `/avatars/<sub>/<hash>.jpg`
(cached forever: a new picture is a new name), and that address goes into
the person's `picture` attribute in Keycloak, through the `hub` client's
service account (`realm-management` `manage-users`, scope `kc-admin-api`).
Other apps get it as the `picture` claim with scope `profile`.

## Profile

On their first visit (and from Home's *Finish your profile*) people get a
dialog for their picture, first and last name, email and language;
Settings → Account edits the same and lists their groups. Name and email
are written to Keycloak through the service account, so every app gets
them; a changed email is unverified until they follow the mail Keycloak
sends. Groups are read from the admin API. The language is the hub's own
(`users.lang`): the realm has no languages switched on, so other apps
don't follow it.

## Start page

`/start` is a page of its own, rendered by the server (`internal/startpage`):
a DuckDuckGo search form, the person's apps and their quick links (Settings
→ Start page and quick links). No framework and no web fonts, about 8 KB;
the clock is the only script and the page works without it. Signed out, it
goes to sign-in and back.

Each person can add their own CSS (Settings → Start page, up to 10 KB),
put after the page's own. Its colours and radii are `--fw-*` tokens to
override on `.start`. When saved, `internal/startcss` removes `<`,
backslash escapes, `@import`, `@font-face` and anything that loads an
address (`url()`, `image-set()`, …); the page's CSP loads nothing from
other sites either way.

## My pages

Each person can make pages of their own (sidebar → **New page**): a title
and an `https://` address, shown inside the hub in a sandboxed iframe
(`allow-scripts allow-forms allow-popups allow-same-origin`). Only theirs:
every query is by their sub (`internal/pages`). The hub's own address is
refused, since a framed hub page could lift that sandbox.

On save the server asks the site whether it may be framed, as a browser
would: CSP `frame-ancestors` when there is one, else `X-Frame-Options`,
after redirects (5 s, public addresses only, `internal/safenet`). If it
refuses, the page is a card that opens the site in a new tab and names the
header. A site the hub can't reach (one behind WARP, say) is embedded
anyway; the person's browser may reach it.

Home lists the pages as thin cards after the apps. A page's icon, in the
sidebar and on Home, is its site's favicon (`/api/pages/{id}/favicon`,
fetched by the server like the apps' icons).

## Home and the catalogue

Home shows the apps in `deploy/catalogue.yaml` whose role is among the
person's client roles. Adding an app is an entry there (`go test
./internal/catalogue` checks the file; a broken one stops the hub from
starting). Apps with `internal: true` are behind WARP: the browser fetches
each one's `/` (`no-cors`, 1.5 s) and shows it as *Needs WARP* when that
fails, with a link to the WARP guide at `/warp`. Nothing about that check
reaches the hub.

`GET /healthz` answers `ok` without signing in, for Kubernetes probes.
