# Faethorne server

The small server behind [Faethorne](https://github.com/neistadt/pixel-rpg), on Netlify. It takes bug reports and ideas from the game. They stay
here, for him alone, until he publishes one as an issue there. It is released on its own: merging to `main` puts it live, whatever the game does.

It lives at https://faethorne.indigosquall.com. Its old address, `pixel-rpg-server.netlify.app`, has to keep working: games up to build
1434 send their reports there.

## Players

A player signs in from the game (Settings; in older builds TUNE, Settings) with Google or GitHub and waits until David approves them on the site's front page, where he
also says what they are called. Somebody without an account that can sign in gets a code from him instead: he types their name there, they
type the code. There he can also block somebody, sign their phones out or give them the dev tools. That page opens for his GitHub account only (`ADMIN` in `src/players.ts`).

1. The phone makes up its pass (`prpg_...`) and opens `/login?game=<the pass's SHA-256>`. The pass itself stays on the phone.
2. Google or GitHub says who it is. GitHub is asked for no permissions, Google for the name but not the address; only a number and the name are kept.
   A code (`src/invites.ts`) is good for one phone and a week. Half of it can only be worked out by the server, so guesses never get to the store.
3. The page asks whether the game shows the same four letters, so that nobody approves somebody else's link.
4. From then on the pass lets that phone in. The server keeps only its hash.

The game shows its dev tools (TUNE, GEAR, LOG...) only to David and to whom he gives them (`tools` below). It never asks for that on its own: it
remembers what it was told when its player signed in and with every report. So taking them away counts from the next report on.

A player gets 30 reports a day, one address 30 requests a minute. Players are kept by their number at Google or
GitHub (a `Provider` in `src/login.ts`), or one we made up if they came with a code.

The front page is a plain file, and nothing reads the store before the last step of signing in or without a pass, the admin's
cookie, Claude's key, a code or the link to a report's file. A test keeps it so: visitors and scrapers must not use up the plan.

| | lasts |
|---|---|
| A sign-in that was begun, and its last question | 10 minutes each |
| The admin's sign-in | 30 days from the last time he opened the reports |
| A code from David | 7 days, or until it is used |
| A phone's pass | 90 days without use, or until its player is blocked or signed out |

## Reports

Every report is private, David's own too. The front page (the address to bookmark) lists them for him, the open ones first: `new`, `approved`, `progress`, `fixed` (in which build), `done` or
`declined`, with comments and a history of who did what. Approved means that it is worth talking over, not that it gets built. His own begin there. No link leads to a report's files, and no shared cache keeps them.

- **Publishing** (`src/publish.ts`) makes an issue on GitHub. He sees and changes the words first and chooses whether the picture and the rest go along; only
  those files get a public address. Who sent it isn't added. The issue doesn't follow the report's state afterwards.
- **Deleted** reports can come back for 30 days. Then, or when he erases them, nothing is left here; what was published stays public.
- **Claude** has a key that David makes on that page and saves as a network secret in its cloud environment. It reads reports, comments, changes states,
  deletes and brings back. It can't publish, erase or open the players. Making a new key ends the old one.

All need the admin's cookie or `Authorization: Bearer <key>`:

| | |
|---|---|
| `GET /api/reports` | `{"reports": [{"number", "issue", "kind", "title", "by", "admin", "made", "build", "state", "fixedIn", "deleted", "files"}]}` |
| `GET /api/reports/<number>` | that one with its `"words"`, `"details"` and `"talk"` (comments and history) |
| `GET /api/reports/<number>/<file>` | one of its files |
| `POST /api/reports/<number>` | `{"do": "state", "state", "build"}`, `{"do": "comment", "text"}`, `{"do": "delete"}`, `{"do": "restore"}`; only David: `{"do": "erase"}`, `{"do": "publish", "title", "words", "picture", "details"}` |

## What the game asks

All with `Authorization: Bearer <pass>`. Errors are `{"error": "..."}`: 401 if the pass isn't known, 403 with `"state"` (`waiting` or
`blocked`) if its player isn't approved.

| | |
|---|---|
| `GET /api/me` | `{"name", "state", "tools"}`: is this phone signed in, and does it get the dev tools? |
| `POST /api/bug-reports` | `{"id", "title", "body", "files": {"<name>": "<base64>"}}` gives `{"number", "tools"}`, the report's number and whether the player has the dev tools (401 and 403 mean no). The title begins with `[Bug]` or `[Idea]`. Send it again with the same `id` until it does: it is kept once. |

The files (`.webp`, `.run`, `.json`, `.txt`, at most 8 and 4 million characters in all) stay here. The text has the line `<!-- files -->` where they belong. A published issue shows the picture
and links the rest: whoever has such a link (`/reports/...`) can read the file, like the issue itself.
Addresses that somebody just tries out never get to the store, and Netlify's cache answers almost all real ones.
Build 1405 of the game still sends `comments` instead of `files`; that can go once nobody has it.

## Setting it up

On GitHub, Settings, Developer settings, OAuth Apps, make one with the callback URL `https://faethorne.indigosquall.com/login/github`.
Then in Netlify, Project configuration, Environment variables:

- `GITHUB_LOGIN_ID` and `GITHUB_LOGIN_SECRET`: that app's client ID and a client secret. A new secret also signs the admin out.
- `GITHUB_ISSUES_TOKEN`: a fine-grained GitHub token for `pixel-rpg` only, with the permission Issues, read and write. No other.
- `GOOGLE_LOGIN_ID` and `GOOGLE_LOGIN_SECRET`: optional; without them the page doesn't offer Google. In the Google Cloud console, Google Auth
  Platform, make a client of the type "Web application" with the redirect URI `https://faethorne.indigosquall.com/login/google`, and publish
  the app ("In production"). It asks for the name only, which needs no review by Google.
- `GITHUB_REPO`: optional, to file the issues somewhere else.

Give the secrets and the token only the context Production and the scope Functions. Changes count from the next deploy on. Never put
them in this repository. Previews of pull requests can't sign anybody in.

The project has to be public in Netlify (Visitor access), or the game can't reach it.

## Working on it

`npm ci`, `npm run check` (types), `npm test`. The rules are in `src/` and know nothing of Netlify; `netlify/functions/` only plugs them in. Netlify
Blobs (the store "server") holds the players, their passes, today's counts, the codes, how far each report came, and the reports with their files and comments.

## License

Source-available under the PolyForm Strict License 1.0.0, like the game. See [`LICENSE.md`](LICENSE.md). This is not an open source
license; commercial rights are reserved.
