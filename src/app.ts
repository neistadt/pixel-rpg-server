import type { GitHub } from "./github.ts";
import { challenge, cookie, type Provider, random, same, setCookie, type Signer } from "./login.ts";
import { page } from "./page.ts";
import { addPass, ADMIN, allPlayers, bearer, change, code, isFingerprint, playerOf } from "./players.ts";
import { fileReport, LONGEST, readReport, showFile } from "./reports.ts";
import type { Store } from "./store.ts";

const json = (status: number, body: unknown): Response => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
const wrong = (status: number, error: string): Response => json(status, { error });

async function read(request: Request, longest: number): Promise<any> {
  const text = await request.text();
  if (text.length > longest) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** For the game, with a phone's pass: GET /api/me, POST /api/bug-reports. For everybody: GET /reports/... */
export async function game(request: Request, store: Store, github: GitHub): Promise<Response> {
  const { origin, pathname } = new URL(request.url);
  if (request.method === "GET" && pathname.startsWith("/reports/")) return showFile(pathname, store);
  const player = await playerOf(store, bearer(request));
  if (!player) return wrong(401, "Not signed in");
  const what = `${request.method} ${pathname}`;
  if (what === "GET /api/me") return json(200, { name: player.name, state: player.state });
  if (player.state !== "approved") return json(403, { error: "Not approved", state: player.state });
  if (what === "POST /api/bug-reports") {
    const report = readReport(await read(request, LONGEST));
    if (typeof report === "string") return wrong(400, report);
    const answer = await fileReport(report, player, store, github, origin);
    return json(answer.status, answer.body);
  }
  return wrong(404, "Nothing here");
}

const LOGIN = "__Host-login";
const ADMITTED = "__Host-admin";
const A_WEEK = 7 * 24 * 3600;
const TEN_MINUTES = 600;

/** For browsers: signing in (/login...) and the players page's data (/api/admin/players). Nothing before the last step of
 * signing in, and nothing without the admin's cookie, touches the store: whoever just wanders by costs next to nothing. */
export async function web(request: Request, store: Store, provider: Provider, signer: Signer): Promise<Response> {
  const url = new URL(request.url);
  switch (`${request.method} ${url.pathname}`) {
    case "GET /login":
      return start(url, provider);
    case "GET /login/github":
      return comeBack(request, url, provider, signer);
    case "POST /login/allow":
      return allow(request, store, signer);
    case "GET /api/admin/players":
    case "POST /api/admin/players":
      return players(request, store, signer);
  }
  return wrong(404, "Nothing here");
}

const back = (url: URL): string => `${url.origin}/login/github`;
const go = (to: string, ...cookies: string[]): Response =>
  new Response(null, { status: 303, headers: [["Location", to], ["Cache-Control", "no-store"], ...cookies.map((c): [string, string] => ["Set-Cookie", c])] });

/** ?game=<fingerprint of the phone's pass> from the game, nothing from the players page. */
function start(url: URL, provider: Provider): Response {
  const print = url.searchParams.get("game");
  if (print !== null && !isFingerprint(print)) return page(400, "That link is broken", ["Go back to the game and start again."]);
  const state = random(), verifier = random();
  return go(provider.page(back(url), state, challenge(verifier)), setCookie(LOGIN, [state, verifier, print ?? ""].join("."), TEN_MINUTES, "Lax"));
}

async function comeBack(request: Request, url: URL, provider: Provider, signer: Signer): Promise<Response> {
  const over = setCookie(LOGIN, "", 0, "Lax");
  const [state = "", verifier = "", print = ""] = cookie(request, LOGIN).split(".");
  const given = url.searchParams.get("code");
  // The browser that comes back has to be the one that left.
  const who = given && state !== "" && same(state, url.searchParams.get("state") ?? "") ? await provider.who(given, back(url), verifier) : null;
  if (!who) return page(400, "Signing in didn't work", ["Go back and start again."], undefined, over);
  if (print === "") {
    if (who.id !== ADMIN) return page(403, "This page isn't for you", ["To send bug reports, sign in from the game: TUNE, Settings."], undefined, over);
    return go("/#players", over, setCookie(ADMITTED, signer.sign("admin", { id: who.id }, A_WEEK), A_WEEK, "Strict"));
  }
  if (!isFingerprint(print)) return page(400, "That link is broken", ["Go back to the game and start again."], undefined, over);
  // Somebody could have sent them the link to get in as them. Their own game shows other letters then, or none.
  return page(200, `Does your game show ${code(print)}?`, [`You are signed in as ${who.name}.`, "If your game shows something else or you didn't come from the game, close this page."],
    { action: "/login/allow", note: signer.sign("game", { id: who.id, name: who.name, print }, TEN_MINUTES), button: "Yes, sign my game in" }, over);
}

async function allow(request: Request, store: Store, signer: Signer): Promise<Response> {
  const text = await request.text();
  const note = text.length < 2000 ? signer.open("game", new URLSearchParams(text).get("note") ?? "") : null;
  if (!note) return page(400, "That took too long", ["Go back to the game and start again."]);
  const player = await addPass(store, { id: note.id, name: note.name }, note.print);
  if (!player) return page(409, "That didn't work", ["Go back to the game and start again."]);
  if (player.state === "blocked") return page(403, "You can't send bug reports", ["You were blocked."]);
  return page(200, "You are signed in", ["Go back to the game.", ...(player.state === "waiting" ? ["Your bug reports are sent as soon as you have been approved."] : [])]);
}

/** GET, and POST {id, do: "approve" | "block" | "sign out"}. */
async function players(request: Request, store: Store, signer: Signer): Promise<Response> {
  if (signer.open("admin", cookie(request, ADMITTED))?.id !== ADMIN) return wrong(401, "Sign in again");
  if (request.method === "GET") return json(200, { players: (await allPlayers(store)).map((p) => ({ ...p, admin: p.id === ADMIN })) });
  const data = await read(request, 1000);
  if (typeof data?.id !== "string" || !/^[a-z]+-\d+$/.test(data.id)) return wrong(400, "Who?");
  if (data.do === "block" && data.id === ADMIN) return wrong(400, "That is you");
  const to = { approve: { state: "approved" }, block: { state: "blocked" }, "sign out": { passesFrom: new Date().toISOString() } } as const;
  if (!Object.hasOwn(to, data.do)) return wrong(400, "Do what?");
  return (await change(store, data.id, to[data.do as keyof typeof to])) ? json(200, {}) : wrong(404, "No such player");
}
