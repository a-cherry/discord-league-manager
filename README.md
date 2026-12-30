# Discord-Integrated League Management System

Roster, transfer, and match management for an online competitive card game league, run through Discord and backed by a Google Sheets database that non-technical staff can read and edit. Built and operated as a volunteer project for 32 teams, 380 active players, and 10 staff.

Terms: The code uses the league’s own words. A “gym” is a team and a “trainer” is a player.

## Features

| Command | Who | What it does |
|---|---|---|
| `/roster add`, `remove`, `update-trainer` | Gym Leaders and Vice-Leaders | Request a roster change for their gym. Leadership changes and removing the Vice-Leader are the Leader's alone |
| `/roster cancel-request` | Gym Leaders and Vice-Leaders | Withdraw a pending request |
| `/gym rebrand`, `disband` | Gym Leaders | Request a new name, abbreviation and emote, or to disband (off-season only). An in-season rebrand warns staff on its card |
| `/gym cancel-request` | Gym Leaders | Withdraw a pending gym request |
| `/match submit sheet:<link>` | Staff, in the staff channel | Asks the submitter to confirm there's no ongoing stream and the decks are right, then checks one match tab and saves it to the League DB and announces the result. On a match's first save it also posts an image of the match report to #battle-reports. Sheets with warnings get Save and Cancel buttons |
| `/ping` | Anyone | Check the bot is responding |

Each request posts an approval card in the staff channel. When staff approve it, the bot updates the League DB, changes the members' Discord roles and announces the change.

The bot also serves a read-only JSON API at `/api/v1` for PokeTracker (PKTR). It covers seasons, completed matches, gyms, trainers and decks, plus one lookup from a Discord ID to a trainer, for PokeTracker's Discord sign-in. No response contains a Discord ID: each trainer has a stable opaque ID instead.

**Stages:** a match is `Regular` (inside a division), `Regroup` (inside a mid-season group), a playoff round (`T12`, `Quarterfinals`, `Semifinals`, `Finals`) or `Relegation`. Regroup matches still count toward division standings. Staff fill in each gym's division and regroup in the Divisions tab, and `/match submit` warns when a Regular or Regroup pair doesn't match it.

## Status

- **Live in production:** roster transfers with staff approval (`/roster`, `/gym`), the nightly nickname and membership sync, match result ingestion (`/match submit`, `src/match/`), and the PokeTracker API (`src/api/`).
- **Not started:** League Stats views (`src/views.ts` is a placeholder).

## How it works

```mermaid
flowchart LR
    D["Discord: slash commands and buttons"] -->|"HTTP interactions, signature-verified"| B["Bot service: one Node.js process"]
    B -->|"roles, nicknames, announcements"| D
    B <-->|"read and write"| DB[("League DB: Google Sheets, staff only")]
    DB --> W["Public roster workbook"]
    DB --> R["Reference sheet: staff only"]
    R --> M["Weekly match sheets"]
    M -->|"/match submit"| B
    P["PokeTracker"] -->|"GET /api/v1, bearer key"| B
```

## Design decisions

- **Google Sheets is the database.** Staff are non-technical and need to read and fix league data themselves. Sheets has no constraints or transactions, so the bot enforces every league rule in code. Tables are normalized, so moving to a relational database later is an import.
- **One process, in-memory locks, startup recovery.** An approval touches several systems, so work is serialized and an approval interrupted by a restart is finished on the next start.
- **Retries depend on the failure.** Appends and row deletes are never retried after a timeout, because a retry could write the row twice or delete the rows that moved up.
- **Match sheets never read the database directly.** A staff-only reference sheet sits between them.
- **The match report image is made in a separate process.** Sheets has no image export, so the bot exports the tab's report cells (`REPORT_RANGE` in `src/match/report-image.ts`) as a one-page PDF and turns that into a PNG in a short-lived child process. Drawing the PDF takes about 270 MB at its peak, which Node wouldn't give back inside the bot, so the bot itself stays under 200 MB. Only one render runs at a time.
- **The API answers from memory.** The Sheets read quota is 60 reads a minute, shared with every command. So the API reads its eight tabs once a minute, keeps the last good copy if a read fails, and never calls Google for a request. After 10 failed reads in a row, the staff channel gets one alert, and another when reads recover.

## Project layout

```
src/
  server.ts          Express server: /interactions (signature-checked), /health and /api/v1
  interactions.ts    Deferred replies and button handling
  commands/          Slash command definitions and handlers (index.ts lists them)
  roster/            Roster requests: checks, approval cards, approval, Discord roles, recovery
  match/             Match sheets: parse, validate, save, announce, report image (pure modules have no I/O)
  api/               PokeTracker API: router, keys, snapshot; map/ turns tabs into responses (pure)
  schema.ts          League DB tabs and columns
  sheet-rows.ts      Typed reads and writes of League DB rows
  google.ts          Sheets client with timeouts and retries
  discord.ts         Discord REST calls
  locks.ts           In-memory locks
  seasons.ts         Active season, in-season vs off-season
  sheet-links.ts     Parse a Google Sheets link into workbook ID and tab gid
  roles.ts           How a trainer role is shown: player or coach
config/league.json   Role names and relegated gyms (reviewed in git)
scripts/             Dev and admin tools run with tsx (not part of the build)
test/                Tests and their fixtures
render.yaml          Render deploy config
```

## Running locally

Requires Node 22 or later, a Discord application and test server, and a Google Cloud service account with a JSON key.

1. **Install and configure**

    ```sh
    npm install
    cp .env.example .env
    ```

    Fill in `.env`. To get Discord IDs, turn on Developer Mode (User Settings > Advanced) and right-click the server, channel or role > Copy ID.

    | Variable | Value |
    |---|---|
    | `DISCORD_APPLICATION_ID`, `DISCORD_PUBLIC_KEY` | Developer Portal > your app > General Information |
    | `DISCORD_BOT_TOKEN` | Developer Portal > Bot > Reset Token |
    | `DISCORD_GUILD_ID` | The server the bot runs in |
    | `DISCORD_STAFF_CHANNEL_ID` | Where approval cards and staff notices go (#bot-ops). `/match submit` runs here and posts its failure lists, warnings and record posts here |
    | `DISCORD_TRANSFER_ANNOUNCEMENTS_CHANNEL_ID` | Where approved roster changes are announced |
    | `DISCORD_MATCH_RESULTS_ANNOUNCEMENTS_CHANNEL_ID` | Where match results are announced |
    | `DISCORD_BATTLE_REPORTS_CHANNEL_ID` | Where the match report image is posted (#battle-reports) |
    | `DISCORD_STAFF_ROLE_IDS` | Comma-separated IDs of the roles allowed to approve and reject requests |
    | `GOOGLE_SERVICE_ACCOUNT_KEY_B64` | The service account key, base64-encoded: `base64 -i key.json` |
    | `GOOGLE_LEAGUE_DB_ID` | The workbook ID, from its URL: `docs.google.com/spreadsheets/d/<ID>/edit` |
    | `API_ENABLED` | Optional. `true` serves the PokeTracker API at `/api/v1`. Unset, the API is off and the League DB isn't read for it |
    | `API_KEYS`, `API_LOOKUP_KEYS` | With the API on. Comma-separated `label:sha256hex` pairs: the SHA-256 of each key, never the key. `API_KEYS` is for the lists, `API_LOOKUP_KEYS` for the Discord ID lookup. A key works only on its own routes |
    | `API_ID_SECRET` | With the API on. The secret behind trainer IDs. Never change it in production, or every trainer ID PokeTracker holds changes |
    | `API_LOGO_BASE_URL` | With the API on. Where gym logos are served from: each gym's `logo_url` is this plus `/<gym_id>.png` |
    | `GGB_SEQUENCE_RULES` | Optional. `warn` turns the second-loss and repeat checks on match sheets into warnings instead of failures. Leave unset (`fail`) unless a rule proves wrong in practice |

    Match workbooks are separate from the League DB: share each with the service account (Viewer is enough) so `/match submit` can read it.

2. **Set up a League DB workbook.** Create an empty Google Sheet and share it as Editor with the service account (the `client_email` in its key). Then build the tabs and check access:

    ```sh
    npm run db:setup
    npm run sheets-smoke
    ```

3. **Register the slash commands** with your server:

    ```sh
    npm run register
    ```

4. **Start the bot and expose it to Discord:**

    ```sh
    npm run dev
    cloudflared tunnel --url http://localhost:3000
    ```

    Set the dev app's Interactions Endpoint URL (Developer Portal > General Information) to the tunnel URL plus `/interactions`. The tunnel URL changes each time cloudflared restarts.

5. **Discord server settings.** The bot needs Manage Roles, and its role must sit above every gym, gym fan, trainer and leadership role. To limit `/roster` and `/gym` to the request and staff channels, and `/match` to the staff channel, use Server Settings > Integrations > the bot. The bot also needs Send Messages and Embed Links in the match results channel, and Send Messages and Attach Files in #battle-reports.

## Commands

| Command | What it does |
|---|---|
| `npm run dev` | Runs the server, reloading on save |
| `npm run build` / `npm start` | Compiles to `dist/` and runs the compiled server |
| `npm test` | Runs the tests |
| `npm run typecheck` | Type-checks `src/`, `scripts/` and `test/` |
| `npm run register` | Replaces the server's slash commands with those in `src/commands/` |
| `npm run db:setup` | Creates any missing League DB tabs. Safe to re-run: it never overwrites a tab whose header doesn't match the schema |
| `npm run sheets-smoke` | Checks the service account can read and write the workbook |
| `npm run import -- --season N --dry-run` | Previews importing gyms and trainers from Discord roles. Writes nothing |
| `npm run import -- --season N --commit [--force]` | Runs the import. `--force` clears and re-imports the Gyms, Trainers and Roster history tabs |
| `npm run sync-names` | Previews the nightly name refresh: what the bot would change in Trainers, and whether its 90% safety check would trip. Writes nothing; the bot does the writing itself at 9 PM Denver |
| `npm run capture-match-fixtures` | Re-captures the match test fixtures, with players replaced by fake ones |
| `npm run report-image -- <tab link>` | Makes the #battle-reports image for one match tab and saves it to `report-smoke/` instead of posting it. Reads only. Run it after any layout change to the match template |

The scripts read `.env` by default. Add `--env <file>` to use another, e.g. `npm run register -- --env .env.production`. With any file other than `.env`, a script shows which server and workbook it will touch and waits for you to type `yes`.

**Changing the schema:** when you add or change a column in `src/schema.ts`, `db:setup` refuses on that tab. In a dev workbook, delete the tab and re-run `db:setup`. In the real League DB, insert the column by hand where the schema expects it, then run `db:setup` to confirm.

## Deploying

Production runs on [Render](https://render.com) as a single always-on web service defined in `render.yaml`. The comments in that file explain each setting.

- Deploys come from the `production` branch: `git push origin main:production`.
- Set the environment variables in the Render dashboard. `render.yaml` lists their names but never their values.
- After the first deploy, set the production app's Interactions Endpoint URL to `https://<service>.onrender.com/interactions`.
- When command definitions change, wait for the deploy to go live, then run `npm run register -- --env .env.production`.
- **Issuing an API key:** generate a key and its hash, keep the key for the client, and add `label:<hash>` to `API_KEYS` or `API_LOOKUP_KEYS` in Render. Removing the entry revokes the key.

    ```sh
    node -e "const c=require('crypto'),k=c.randomBytes(32).toString('base64url');console.log('key ',k);console.log('hash',c.createHash('sha256').update(k).digest('hex'))"
    ```
