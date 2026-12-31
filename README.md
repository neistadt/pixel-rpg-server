# Pixel RPG server

The small server behind [Pixel RPG](https://github.com/neistadt/pixel-rpg), on Netlify. It takes bug reports and ideas from the game. David's
become issues there; everybody else's stay here, for him alone. It is released on its own: merging to `main` puts it live, whatever the game does.

## Players

A player signs in from the game (TUNE, Settings) with Google or GitHub and waits until David approves them on the site's front page, where he
also says what they are called. Somebody without an account that can sign in gets a code from him instead: he types their name there, they
type the code. There he can also block somebody or sign their phones out. That page opens for his GitHub account only (`ADMIN` in `src/players.ts`).

1. The phone makes up its pass (`prpg_...`) and opens `/login?game=<the pass's SHA-256>`. The pass itself stays on the phone.
2. Google or GitHub says who it is. GitHub is asked for no permissions, Google for the name but not the address; only a number and the name are kept.
   A code (`src/invites.ts`) is good for one phone and a week. Half of it can only be worked out by the server, so guesses never get to the store.
3. The page asks whether the game shows the same four letters, so that nobody approves somebody else's link.
4. From then on the pass lets that phone in. The server keeps only its hash.

A player gets 30 reports a day, one address 30 requests a minute. Players are kept by their number at Google or
GitHub (a `Provider` in `src/login.ts`), or one we made up if they came with a code.

The front page is a plain file, and nothing reads the store before the last step of signing in or without a pass, the admin's
cookie, Claude's key, a code or the link to a report's file. A test keeps it so: visitors and scrapers must not use up the plan.

| | lasts |
|---|---|
| A sign-in that was begun, and its last question | 10 minutes each |
| The admin's sign-in | 7 days |
| A code from David | 7 days, or until it is used |
| A phone's pass | 90 days without use, or until its player is blocked or signed out |

## Reports

The front page lists every report. David's own link to their issues on GitHub, labeled `from David`. Everybody else's have a number of ours
and are read there: he approves, declines, finishes or deletes them (files included). No link leads to their files, and no shared cache keeps them.

Claude reads them with a key that David makes on that page and saves as a network secret in its cloud environment. It opens the three `GET`s below and
nothing else. Making a new one ends the old one. All need the admin's cookie or `Authorization: Bearer <key>`:

| | |
|---|---|
| `GET /api/reports` | `{"reports": [{"number" or "issue", "kind": "bug" or "idea", "title", "by", "made", "build", "state", "files"}]}` |
| `GET /api/reports/<number>` | that one with its `"body"` |
| `GET /api/reports/<number>/<file>` | one of its files |

## What the game asks

All with `Authorization: Bearer <pass>`. Errors are `{"error": "..."}`: 401 if the pass isn't known, 403 with `"state"` (`waiting` or
`blocked`) if its player isn't approved.

| | |
|---|---|
| `GET /api/me` | `{"name", "state", "private"}`: is this phone signed in? `private`: only David can read its reports. |
| `POST /api/bug-reports` | `{"id", "title", "body", "files": {"<name>": "<base64>"}}` gives `{"number", "private"}`: the issue's number, or ours if it is private. The title begins with `[Bug]` or `[Idea]`. Send it again with the same `id` until it does: it is filed once. |

The files (`.webp`, `.run`, `.json`, `.txt`, at most 8 and 4 million characters in all) stay here, and David's issue shows the pictures and links the
rest, where the text has the line `<!-- files -->`. Whoever has a link (`/reports/...`) can read the file, like the issue itself.
Addresses that somebody just tries out never get to the store, and Netlify's cache answers almost all real ones.
Build 1405 of the game still sends `comments` instead of `files`; that can go once nobody has it.

## Setting it up

On GitHub, Settings, Developer settings, OAuth Apps, make one with the callback URL `https://pixel-rpg-server.netlify.app/login/github`.
Then in Netlify, Project configuration, Environment variables:

- `GITHUB_LOGIN_ID` and `GITHUB_LOGIN_SECRET`: that app's client ID and a client secret. A new secret also signs the admin out.
- `GITHUB_ISSUES_TOKEN`: a fine-grained GitHub token for `pixel-rpg` only, with the permission Issues, read and write. No other.
- `GOOGLE_LOGIN_ID` and `GOOGLE_LOGIN_SECRET`: optional; without them the page doesn't offer Google. In the Google Cloud console, Google Auth
  Platform, make a client of the type "Web application" with the redirect URI `https://pixel-rpg-server.netlify.app/login/google`, and publish
  the app ("In production"). It asks for the name only, which needs no review by Google.
- `GITHUB_REPO`: optional, to file the issues somewhere else.

Give the secrets and the token only the context Production and the scope Functions. Changes count from the next deploy on. Never put
them in this repository. Previews of pull requests can't sign anybody in.

The project has to be public in Netlify (Visitor access), or the game can't reach it.

## Working on it

`npm ci`, `npm run check` (types), `npm test`. The rules are in `src/` and know nothing of Netlify; `netlify/functions/` only plugs them in. Netlify
Blobs (the store "server") holds the players, their passes, today's counts, the codes, how far each report came, the private reports and all reports' files.

## License

Source-available under the PolyForm Strict License 1.0.0, like the game. See [`LICENSE.md`](LICENSE.md). This is not an open source
license; commercial rights are reserved.
