# Self-hosting Cortex

Cortex v2 is **one container**. It holds the web app, the API, sign-in, and
your data: a SQLite database and uploaded files in `/data`. Nothing else to
install or connect.

```bash
docker run -d --name cortex -p 8080:8080 -v cortex-data:/data ghcr.io/fergtato/cortex:latest
```

Open `http://<host>:8080`. The first visit asks you to **set up Cortex**, and
the account you create becomes the admin. After that, sign-up is closed.
Add other people from **Settings → Users**.

## Configuration

Everything is optional.

| Variable | Default | What it does |
| --- | --- | --- |
| `CORTEX_URL` | unset | Public address, e.g. `https://cortex.example.com`. Set it when you're behind a reverse proxy or on HTTPS: an `https://` address also makes the session cookie `Secure`. Unset, Cortex trusts whatever address the browser used, which suits LAN installs. |
| `CORTEX_SECRET` | generated | Signs sessions and encrypts stored tokens and AI keys. If unset, Cortex generates one on first start and keeps it in `/data/secret`. **Back it up with the data.** |
| `DATABASE_URL` | unset (SQLite) | A Postgres connection string. Used by the hosted version. Self-hosters can stay on SQLite. |
| `ALLOW_SIGNUP` | `false` | `true` lets anyone create an account (hosted mode). |
| `TMDB_API_KEY` | unset | The TMDB key Watchlist uses (a v4 read access token or a v3 key). Optional: an admin can instead paste it in **Settings → Watchlist**, where it's stored encrypted. The env var wins if both are set. |
| `TMDB_REGION` | `GB` | Default region for "In cinemas" and "Upcoming". Admins can change it in Settings → Watchlist. |
| `FX_RATES_URL` | Frankfurter (ECB) | Where Finance gets exchange rates for totals across currencies. Any Frankfurter-compatible `/latest` endpoint works, including a self-hosted one. |
| `PROXY_PRIVATE_NETWORKS` | `allow` (`deny` when `ALLOW_SIGNUP=true`) | Whether **admins'** API connections, Plex import, link imports, calendar subscriptions and AI connections may reach private addresses (LAN, localhost). `allow` lets you reach home devices and local models (Ollama, LM Studio). Everyone who isn't an admin is always kept off private addresses, whatever this says. |
| `TRUSTED_IP_HEADER` | unset | The header your reverse proxy puts the visitor's real IP in, used to rate-limit sign-in attempts per visitor. Behind a Cloudflare Tunnel: `cf-connecting-ip`. Set it whenever Cortex is behind a proxy; unset, visitors can spoof `x-forwarded-for`. |
| `DEMO_EMAILS` | unset | Comma-separated accounts to treat as shared demo logins. See [Demo account](#demo-account). |
| `CORTEX_VERSION` | set by the image | The build shown in the app (`sha-abc1234` or a release tag). |
| `MAX_UPLOAD_MB` | `25` | Largest file upload. |
| `YTDLP_PATH` / `FFMPEG_PATH` | found on `PATH` | Where Bookmarks finds yt-dlp and ffmpeg for saving videos. The image includes both. See [Bookmarks and saved videos](#bookmarks-and-saved-videos). |
| `VIDEO_DOWNLOAD_MAX_MB` | `300` | Largest video Bookmarks will save (10–4096). |
| `VIDEO_DOWNLOAD_TIMEOUT_S` | `900` | How long one video download may run before it's stopped. |
| `PORT` | `8080` | Port inside the container. |

## Backups

Everything lives in the `/data` volume:

- `cortex.db`: the SQLite database (plus `-wal` and `-shm` files while running)
- `files/`: uploads
- `secret`: the generated secret

To back up, stop the container and copy the volume, or snapshot the dataset on
a NAS. You can also download everything (notes, dashboards…) as one JSON file
from **Settings → Backup**. API connection tokens are not in that file; they
stay encrypted in the database.

**Saved backups** (also in Settings → Backup) are copies Cortex keeps for each
person in `backups/` inside the data folder, daily, weekly or monthly. They
undo mistakes; they don't replace backing up the volume, because they live on
it. A downloaded one can be uploaded again only to the same server (it's signed
with the server's secret) and the same account.

## TrueNAS (custom app, YAML)

GitHub Actions builds the image on every push to `main` and publishes it to
`ghcr.io/fergtato/cortex:latest`. The package must be **public**, or TrueNAS
needs registry credentials (**Apps → Configuration → Manage Container Image
Registries**).

**Apps → Discover Apps → ⋮ → Install via YAML**, name it `cortex`:

```yaml
services:
  cortex:
    image: ghcr.io/fergtato/cortex:latest
    pull_policy: always
    ports:
      - "8080:8080"
    volumes:
      - /mnt/<pool>/apps/cortex:/data   # a dataset you snapshot
    restart: unless-stopped
```

The container runs as the `node` user (uid 1000). Give that uid write access
to the dataset: `chown -R 1000:1000 /mnt/<pool>/apps/cortex`.

**Updating:** when TrueNAS shows **Update available**, click **Update**. With
`pull_policy: always`, **Stop** then **Start** also fetches the newest image.
Database migrations run automatically on start.

## Public hosting with a Cloudflare Tunnel

A tunnel publishes Cortex at `https://cortex.example.com` without opening a
port on your router: a small `cloudflared` container dials out to Cloudflare,
and Cloudflare sends visitors down that connection. Cortex itself is then
reachable only through Cloudflare, with HTTPS and Cloudflare's bot filtering
in front.

### 1. First start, on your network only

The first account becomes the admin, so create it before the site is public.
(Cortex also refuses a first sign-up that arrives through the tunnel.)

1. Create a dataset, e.g. `/mnt/<pool>/apps/cortex`, and
   `chown -R 1000:1000` it.
2. Install the app from the YAML in [TrueNAS](#truenas-custom-app-yaml)
   above, with the port published and no `CORTEX_URL`.
3. Open `http://<truenas-ip>:8080`, create your admin account and turn on
   two-factor sign-in (**Settings → Account**).

### 2. Create the tunnel

In the Cloudflare dashboard (your domain must use Cloudflare's DNS):

1. **Zero Trust → Networks → Tunnels → Create a tunnel → Cloudflared**.
   Name it `cortex`, choose **Docker**, and copy the token from the command
   it shows (the long string after `--token`).
2. **Public hostname**: subdomain `cortex`, your domain, service type
   `HTTP`, URL `cortex:8080`.

### 3. Final app YAML

Edit the app (**Apps → cortex → Edit**) and replace the YAML:

```yaml
services:
  cortex:
    image: ghcr.io/fergtato/cortex:latest
    pull_policy: always
    restart: unless-stopped
    volumes:
      - /mnt/<pool>/apps/cortex:/data
    environment:
      CORTEX_URL: https://cortex.example.com
      TRUSTED_IP_HEADER: cf-connecting-ip
      # DEMO_EMAILS: demo@example.com
      # TMDB_API_KEY: ...
    # Hardening: nothing in the image needs to write outside /data.
    read_only: true
    tmpfs: [/tmp]
    cap_drop: [ALL]
    security_opt: [no-new-privileges:true]
    # No ports: only cloudflared can reach it.

  cloudflared:
    image: cloudflare/cloudflared:2026.11.0
    command: tunnel --no-autoupdate run
    environment:
      TUNNEL_TOKEN: <token from step 2>
    restart: unless-stopped
    depends_on: [cortex]
    read_only: true
    cap_drop: [ALL]
    security_opt: [no-new-privileges:true]
```

With an `https://` `CORTEX_URL` the session cookie is `Secure`, so sign in at
the public address, at home too. Plain `http://<truenas-ip>:8080` sign-in
stops working on purpose; keep a LAN-only port published if you want it, but
then that port skips Cloudflare.

### 4. Cloudflare settings

- **SSL/TLS → Edge Certificates**: Always Use HTTPS on, Minimum TLS 1.2,
  HSTS on (max-age 6 months; leave preload off until you're sure).
- **Security → Bots**: Bot Fight Mode on, and **Block AI bots** on. Cortex
  also serves `robots.txt` (`Disallow: /`) and `noindex` headers, and every
  page except sign-in needs an account, so crawlers only ever see the sign-in
  form.
- **Security → WAF → Rate limiting rules** (one is free): if URI path
  starts with `/api/auth/sign-in`, 10 requests per minute per IP, block for
  10 minutes. Cortex has its own limit (5 a minute per visitor) behind it.
- Optional: a WAF custom rule that blocks countries you never sign in from.

### What protects a public Cortex

- Every `/api` route except sign-in, instance info and health needs a
  session; each person only ever reads their own rows.
- Sign-up is closed after the first account; admins add people. Sign-in is
  rate-limited per visitor, and two-factor sign-in is available per account.
- Strict security headers: a Content Security Policy (scripts only from
  Cortex itself), no framing, no referrer leaks, `nosniff`.
- Uploaded files and proxied responses are served with a sandbox CSP and
  never run as pages.
- People who aren't admins can't make the server reach private addresses
  (your LAN, the TrueNAS UI, cloud metadata), including IPv6 and DNS
  rebinding tricks.
- Request bodies are size-limited, errors never include stack traces, and
  writes from other sites are refused.
- Tokens and AI keys are encrypted with `CORTEX_SECRET` and never sent to the
  browser.

### Updating

Merging to `main` builds a new `:latest` image (about 5 minutes; watch it
under the repo's **Actions** tab). TrueNAS then shows **Update available**;
click **Update**. Data in the dataset is kept and migrations run on start.
To roll back, set the image to an earlier `:sha-abc1234` tag (listed under
the repo's **Packages**). A `v1.2.3` git tag builds `:1.2.3` to pin to.

Snapshot the dataset on a schedule (**Data Protection → Periodic Snapshot
Tasks**). It holds the database, uploads and `secret`, everything needed to
restore.

## On an iPhone

Cortex installs as a web app. Open your https address in Safari, tap
Share, then **Add to Home Screen**. It opens full screen with its own icon
and keeps you signed in. Add it from the https address, not a LAN one: the
installed app keeps the address it was added from.

Updates arrive on their own the next time it opens. If an update changes
the icon or the app's name, remove the Home Screen icon and add it again.

## Capture from any app

Capture keeps quick thoughts in an inbox to sort later. On a phone, tap
the Capture button on the bar; on a computer, press Ctrl+Shift+Space
(⌘+Shift+Space on a Mac) or use New capture at the bottom of the rail.
Captures saved without a connection stay on the device and are sent when
it's back.

To capture from other apps on an iPhone, make a Shortcut that sends text
to the API:

1. In Cortex, Settings → API → New token. Name it "iPhone Shortcut",
   set Capture to Read and write and leave the other apps at None. Copy
   the token.
2. In the Shortcuts app, make a new shortcut named "Capture". In its
   settings, turn on **Show in Share Sheet** and let it receive **URLs**
   and **Text**.
3. Add **Get Contents of URL**:
   - URL: `https://<your Cortex>/api/v1/capture`
   - Method: POST
   - Headers: `Authorization` = `Bearer <token>`
   - Request Body: JSON, with one Text field `text` = Shortcut Input
4. Optionally add **Show Notification** ("Saved to Cortex").

Share a page or some selected text to "Capture" and it lands in the
inbox. Run the shortcut from the Home Screen or Back Tap and it asks for
text first if you add **Ask for Input** before step 3 and use that
instead of Shortcut Input.

The same request works from anywhere:

```sh
curl -X POST https://<your Cortex>/api/v1/capture \
  -H "Authorization: Bearer <token>" -H "Content-Type: application/json" \
  -d '{"text":"Call the plumber"}'
```

## Demo account

To let visitors try Cortex, create an ordinary account for them (**Settings →
Users**) and list it in `DEMO_EMAILS`. A demo account:

- can't add API connections, use the proxy, or use AI (not even a shared
  connection), and can't reach private addresses;
- can't change its password, email or name, delete itself, sign other
  sessions out, or turn on two-factor sign-in;
- can upload files up to 5 MB, 50 MB in total;
- shows a "Demo account · resets every night" badge.

Fill the account with example data (`node scripts/seed-demo.mjs
https://cortex.example.com demo@example.com <password>` does the lot), then
press **Save snapshot** under **Settings → Users → Demo accounts**. Every
night at 04:00 (server time) the account goes back to that snapshot: rows
visitors added, changed or deleted are restored, and files they uploaded are
removed. **Reset now** does it on demand.

## Watchlist and TMDB

Watchlist gets movie and TV data from [TMDB](https://www.themoviedb.org/).
Create a free account, open **Settings → API**, and copy the **API Read
Access Token**. Then either paste it in Cortex (**Settings → Watchlist**,
admins only) or set `TMDB_API_KEY`. One key serves everyone on the instance.
The server calls TMDB and caches responses, so the key never reaches
browsers. Posters load directly from TMDB's image servers.

### Media servers (Seerr, Jellyfin, Plex)

Each person can connect their own servers in **Settings → Watchlist → Media
servers**. Keys are stored encrypted and never shown again.

- **Seerr** (Jellyseerr or Overseerr): adding a title to your watchlist
  requests it automatically (you can turn that off), and title pages get a
  request button that shows its status.
- **Jellyfin**: your watched history syncs into Watchlist on a schedule
  you choose.
- **Plex**: sign in with Plex, pick a server (yours or one shared with you)
  and import what you've watched. It works without Plex Pass and on
  friends' servers, because it reads watched state from the libraries
  rather than the server's history. Cortex doesn't keep a Plex token, so
  Plex is a manual import, not a sync. Run it again any time: titles
  already logged are skipped.

A server on your LAN (`http://192.168.…`) is reachable only by admins, and
only while `PROXY_PRIVATE_NETWORKS=allow`. Everyone else needs a public
address. Demo accounts can't connect servers.

## Bookmarks and saved videos

Bookmarks reads every link on the server, through the same guarded fetcher
as the other apps (no private addresses for anyone but admins), and keeps
the preview picture and favicon as uploaded files. **Save a copy** keeps
what a link points to in case it disappears: the full-size picture, the
article text (with its pictures) for a reader view, or the video.

Videos are saved with [yt-dlp](https://github.com/yt-dlp/yt-dlp), and
YouTube's 720p needs ffmpeg to join its separate video and audio. The image
installs both from Alpine's packages (`yt-dlp-core`, `ffmpeg`, about 200 MB);
build with `--build-arg VIDEO_TOOLS=false` to leave them out. Running Cortex
without Docker, install them yourself or point `YTDLP_PATH` / `FFMPEG_PATH`
at them. Without yt-dlp, the Save video option hides itself; without ffmpeg,
only sites that serve one file can be saved (YouTube then tops out at 360p).
**Settings → Bookmarks** shows what the server found.

How downloads are kept safe:

- Only links on known video sites are accepted (YouTube, TikTok, Instagram,
  Pinterest, Vimeo, X, Reddit, Facebook, Dailymotion, Streamable, Bluesky,
  Twitch), and yt-dlp is limited to those sites' extractors, so it never
  falls back to fetching an arbitrary page.
- yt-dlp runs without a shell, with fixed arguments: no config files,
  plugins, cookies or cache, no playlists or live streams, at most 720p,
  the size cap above, a timeout, and its own empty temporary folder that's
  removed afterwards. The finished file is stored like any upload.
- Downloads run in the background, one at a time per person and two at
  once on the server. The demo account can't save videos.

yt-dlp has to keep up with the sites it reads. When saving from a site
starts failing, update the image (Alpine ships new yt-dlp releases).

## Connecting an AI

AI features (recipes from an idea, category suggestions in Finance, rewriting
and writing in Notes) appear once a provider is connected in **Settings →
AI**. There's nothing to set in the environment.

- **Hosted providers** (Claude, ChatGPT, Gemini, OpenRouter): paste an API key
  from the provider's console. Usage is billed by the provider to that key.
- **Local models** (Ollama, LM Studio, or any OpenAI-compatible server): give
  its address, e.g. `http://192.168.1.20:11434/v1` for Ollama. Inside the
  Docker container, `localhost` means the container, so use the host's LAN IP
  or `host.docker.internal` (on Linux, add
  `extra_hosts: ["host.docker.internal:host-gateway"]` to the compose file).
  If a firewall on the host blocks containers, allow the model's port.
  `PROXY_PRIVATE_NETWORKS` must be `allow`.

Each person connects their own provider. An admin can tick **Share with
everyone** so accounts without their own use that one. Keys are encrypted
with `CORTEX_SECRET` and never sent to browsers. Only the server calls the
provider, and only when someone uses an AI feature. Each feature sends just
what it needs: the idea, the payee names and category list, or the selected
note text.

## Agents and the API

Cortex has an API for agents (Muse, OpenClaw, Claude and other MCP clients)
and your own scripts. Each agent gets its own token, so you can see what it
did and cut it off without touching the others.

**Make a token.** Settings → API → New token. Name it after the agent, then
choose:

- each app: None, Read, or Read and write;
- Allow deleting (off by default; deleted things go to Trash either way);
- requests per minute (60 by default) and an expiry (90 days by default).

The token (`cortex_…`) is shown once. Cortex keeps only a hash.

**Connect an agent.** The page shows the addresses with your Cortex URL
filled in:

- **MCP:** `https://<your Cortex>/api/mcp`, with the header
  `Authorization: Bearer <token>`. In Muse, enter the token in the secure
  credential prompt, never in chat.
- **OpenClaw:** an `mcp.servers` entry:

  ```json
  { "url": "https://<your Cortex>/api/mcp", "transport": "streamable-http", "headers": { "Authorization": "Bearer <token>" } }
  ```

- **REST:** `curl -H "Authorization: Bearer <token>" https://<your Cortex>/api/v1/`
  lists what the token can do; the full description is at `/api/v1/openapi.json`.

When `CORTEX_URL` is https, tokens are refused over plain http.

**Watch and stop it.** Each token's page shows requests per day, its log
(30 days) and the name the MCP client reported. Turn off stops the agent on
its next call; Revoke deletes the token.

**What a token can't do**, whatever its permissions: anything in Settings
(users, account, connections and their keys, AI, backup, other tokens),
emptying or restoring Trash, changing flows, or reaching addresses on your
own network. Your own saved connections (Seerr, Lidarr) still work when an
agent adds a title or an artist.

Agents can be misled by what they read, such as a saved web page. Give
each one only the apps it needs, leave deleting off unless it needs it, and
use the agent's own approval settings for actions.

## Coming from Cortex v0 (Supabase)

1. In v0, open **settings** and click **[ export backup ]**.
2. In v2, open **Settings → Backup → Choose backup file**.
3. If the backup has images stored in Supabase, keep **Copy images from my old
   Supabase** ticked. Enter the Supabase URL (e.g. `http://192.168.1.10:8000`),
   the **anon** key, and your v0 email and password. The browser signs in and
   copies each image to v2. Nothing is saved.
4. Choose **Add to what I have** or **Replace what I have**, then **Import**.

Pages, databases and dashboards (with folders) all come across. v0 API
connections aren't in the backup because their tokens never left Supabase, so
re-add them in **Settings → Connections** using the same names. Then open each
API widget's settings and pick the connection again. A v0 TMDB connection
isn't needed any more: Watchlist has its own TMDB setting.

If v2 is on HTTPS and Supabase on plain HTTP, the browser blocks the image
copy. Run the import from an `http://` address of v2, or skip images.
