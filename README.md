# Pixel RPG server

The small server behind [Pixel RPG](https://github.com/neistadt/pixel-rpg), on Netlify. It takes bug reports from the game and files
them as issues there. It is released on its own: merging to `main` puts it live, whatever the game does.

## Players

A player signs in with GitHub from the game (TUNE, Settings) and waits until David approves them on the site's front page. There he
can also block somebody or sign their phones out. That page opens for his GitHub account only (`ADMIN` in `src/players.ts`).

1. The phone makes up its pass (`prpg_...`) and opens `/login?game=<the pass's SHA-256>`. The pass itself stays on the phone.
2. GitHub says who it is. It is asked for no permissions, and its answer is used once and not kept.
3. The page asks whether the game shows the same four letters, so that nobody approves somebody else's link.
4. From then on the pass lets that phone in. The server keeps only its hash.

A player gets 30 reports a day, one address 30 requests a minute. Players are kept by their number at GitHub, so another way to sign in
(a `Provider` in `src/login.ts`) can lead to the same player later.

The front page is a plain file, and nothing reads the store before the last step of signing in or without a pass, the admin's
cookie or the link to a report's file. A test keeps it so: visitors and scrapers must not use up the plan.

| | lasts |
|---|---|
| A sign-in that was begun, and its last question | 10 minutes each |
| The admin's sign-in | 7 days |
| A phone's pass | 90 days without use, or until its player is blocked or signed out |

## What the game asks

All with `Authorization: Bearer <pass>`. Errors are `{"error": "..."}`: 401 if the pass isn't known, 403 with `"state"` (`waiting` or
`blocked`) if its player isn't approved.

| | |
|---|---|
| `GET /api/me` | `{"name", "state"}`: is this phone signed in? |
| `POST /api/bug-reports` | `{"id", "title", "body", "files": {"<name>": "<base64>"}}` gives `{"number"}` of the issue. Send it again with the same `id` until it does: it is filed once. |

The files (`.webp`, `.run`, `.json`, `.txt`, at most 8 and 4 million characters in all) stay here, and the issue shows the pictures and links the
rest, where the text has the line `<!-- files -->`. Whoever has a link (`/reports/...`) can read the file, like the issue itself.
Addresses that somebody just tries out never get to the store, and Netlify's cache answers almost all real ones.
Build 1405 of the game still sends `comments` instead of `files`; that can go once nobody has it.

## Setting it up

On GitHub, Settings, Developer settings, OAuth Apps, make one with the callback URL `https://pixel-rpg-server.netlify.app/login/github`.
Then in Netlify, Project configuration, Environment variables:

- `GITHUB_LOGIN_ID` and `GITHUB_LOGIN_SECRET`: that app's client ID and a client secret. A new secret also signs the admin out.
- `GITHUB_ISSUES_TOKEN`: a fine-grained GitHub token for `pixel-rpg` only, with the permission Issues, read and write. No other.
- `GITHUB_REPO`: optional, to file the issues somewhere else.

Give the secret and the token only the context Production and the scope Functions. Changes count from the next deploy on. Never put
them in this repository. Previews of pull requests can't sign anybody in.

The project has to be public in Netlify (Visitor access), or the game can't reach it.

## Working on it

`npm ci`, `npm run check` (types), `npm test`. The rules are in `src/` and know nothing of Netlify; `netlify/functions/` only plugs them in. Netlify
Blobs (the store "server") holds the players, their passes, today's counts, how far each report came and the reports' files.

## License

Source-available under the PolyForm Strict License 1.0.0, like the game. See [`LICENSE.md`](LICENSE.md). This is not an open source
license; commercial rights are reserved.
