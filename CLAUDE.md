# Instructions for AI agents

- Read `README.md` first. The game is in `neistadt/pixel-rpg`; what it sends is `src/report/` there. Change both sides
  together, and keep the server working with games that haven't been updated yet.
- This repository is public: never commit keys, tokens or addresses of players.
- One change, one pull request, with tests. Merging to `main` releases it, and every release costs Netlify credits: don't merge
  piecemeal.
- `npm run check` and `npm test` before every push.
- Rules go in `src/` as plain functions that get what they need handed to them, so that tests need no network and no
  Netlify. `netlify/functions/` stays thin.
- Everything needs a pass. Check what comes in strictly, log no passes, and give every new kind of upload a limit per player.
- Visitors must not cost David anything: `/` stays a plain file, and nothing reads the store for somebody who isn't signed in
  or guesses addresses (David, Dec 25). Only links to reports' files do. The first tests in `test/app.test.ts` keep it so.
- Reports are private (David, Dec 31). Only he publishes one, and only what he saw and chose may become public. Claude's key never gets that right.
- The GitHub token may only write issues. A feature that needs more is David's decision, as are cost and security.
- Prefer simple solutions, and no dependency without need.
- Change `LICENSE.md` only when David asks for it.
