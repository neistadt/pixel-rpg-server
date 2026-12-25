# Pixel RPG server

The small server behind [Pixel RPG](https://github.com/neistadt/pixel-rpg), on Netlify. It takes bug reports from the game and files
them as issues there. It is released on its own: merging to `main` puts it live, whatever the game does.

## Keys

Every player has a key (`prpg_...`) that you make for them and can revoke. The site's front page does both; it asks for the admin
key. Only a key's hash is stored, so a lost key can't be looked up: revoke it and make a new one.

A key allows 30 reports a day. Without a key everything is refused, and one address gets 30 requests a minute.

## What the game asks

All with `Authorization: Bearer <player's key>`. Errors are `{"error": "..."}`.

| | |
|---|---|
| `GET /api/me` | `{"name"}`: is this key good? |
| `POST /api/bug-reports` | `{"id", "title", "body", "comments"}` gives `{"number"}` of the issue. Send it again with the same `id` until it does: only what is missing is filed. |

`pixel-rpg` tidies the issues up from there (its `docs/bug-reports.md`), so this one only needs a key that may write issues.

## Setting it up

In Netlify, Project configuration, Environment variables:

- `ADMIN_KEY`: 20 characters or more, for the keys page. Make it with a password manager.
- `GITHUB_ISSUES_TOKEN`: a fine-grained GitHub token for `pixel-rpg` only, with the permission Issues, read and write. No other.
- `GITHUB_REPO`: optional, to file the issues somewhere else.

Give the first two only the context Production and the scope Functions. Changes count from the next deploy on. Never put them in
this repository.

The project has to be public in Netlify (Visitor access), or the game can't reach it. Its page is of no use without the admin key.

## Working on it

`npm ci`, `npm run check` (types), `npm test`. The rules are in `src/` and know nothing of Netlify; `netlify/functions/` only plugs them in. Netlify
Blobs (the store "server") holds the keys, today's counts and how far each report came.

## License

Source-available under the PolyForm Strict License 1.0.0, like the game. See [`LICENSE.md`](LICENSE.md). This is not an open source
license; commercial rights are reserved.
