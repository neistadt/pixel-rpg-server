import type { GitHub } from "./github.ts";
import { allLines, lineOf, remove, setState, words } from "./inbox.ts";
import { A_WEEK, addPlayer, invited, makeInvite, readInvite, spend } from "./invites.ts";
import { challenge, cookie, type Provider, random, same, setCookie, type Signer, type Who } from "./login.ts";
import { page } from "./page.ts";
import { addPass, ADMIN, allPlayers, bearer, change, code, isFingerprint, isPrivate, nameOf, playerAt, playerOf } from "./players.ts";
import { endReader, isReader, makeReader, readerMade } from "./reader.ts";
import { fileReport, LONGEST, readReport, showFile, TYPES } from "./reports.ts";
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
  if (what === "GET /api/me") return json(200, { name: nameOf(player), state: player.state, private: isPrivate(player) });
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
const TEN_MINUTES = 600;

/** Where one can sign in. Google is missing until it is set up in Netlify. */
export type Providers = { github: Provider; google?: Provider };

/** For browsers: signing in (/login...) and the data of the players and reports pages (/api/admin/..., /api/reports...). Nothing before
 * the last step of signing in, and nothing without the admin's cookie, Claude's key or a code from David, touches the store: whoever just
 * wanders by costs next to nothing. */
export async function web(request: Request, store: Store, providers: Providers, signer: Signer): Promise<Response> {
  const url = new URL(request.url);
  if (/^\/api\/reports(\/|$)/.test(url.pathname)) return reports(request, url.pathname, store, signer);
  switch (`${request.method} ${url.pathname}`) {
    case "GET /login":
      return start(url, providers);
    case "GET /login/github":
      return comeBack(request, url, "github", providers, signer);
    case "GET /login/google":
      return comeBack(request, url, "google", providers, signer);
    case "POST /login/code":
      return withCode(request, store, signer);
    case "POST /login/allow":
      return allow(request, store, signer);
    case "GET /api/admin/players":
    case "POST /api/admin/players":
      return players(request, store, signer);
    case "POST /api/admin/key":
      return readerKey(request, store, signer);
  }
  return wrong(404, "Nothing here");
}

const back = (url: URL, where: string): string => `${url.origin}/login/${where}`;
const go = (to: string, ...cookies: string[]): Response =>
  new Response(null, { status: 303, headers: [["Location", to], ["Cache-Control", "no-store"], ...cookies.map((c): [string, string] => ["Set-Cookie", c])] });
const brokenLink = (cookie?: string): Response => page(400, "That link is broken", ["Go back to the game and start again."], { cookie });

/** ?game=<fingerprint of the phone's pass> from the game, which then asks how (&with=). Nothing from the admin's page: that is GitHub. */
function start(url: URL, providers: Providers): Response {
  const print = url.searchParams.get("game");
  if (print !== null && !isFingerprint(print)) return brokenLink();
  const where = print === null ? "github" : url.searchParams.get("with");
  if (print !== null && where === null) {
    return page(200, "Sign in to send bug reports and ideas", [], {
      links: [...(providers.google ? [[`/login?game=${print}&with=google`, "Sign in with Google"] as [string, string]] : []), [`/login?game=${print}&with=github`, "Sign in with GitHub"]],
      form: { action: "/login/code", hidden: { game: print }, field: { name: "code", label: "Or type the code you got from David" }, button: "Use the code" },
    });
  }
  const provider = where === "github" || where === "google" ? providers[where] : undefined;
  if (!provider) return brokenLink();
  const state = random(), verifier = random();
  return go(provider.page(back(url, where!), state, challenge(verifier)), setCookie(LOGIN, [where, state, verifier, print ?? ""].join("."), TEN_MINUTES, "Lax"));
}

async function comeBack(request: Request, url: URL, where: keyof Providers, providers: Providers, signer: Signer): Promise<Response> {
  const over = setCookie(LOGIN, "", 0, "Lax");
  const [began = "", state = "", verifier = "", print = ""] = cookie(request, LOGIN).split(".");
  const given = url.searchParams.get("code");
  // The browser that comes back has to be the one that left, and from where it went.
  const isOurs = given && began === where && state !== "" && same(state, url.searchParams.get("state") ?? "");
  const who = isOurs ? await providers[where]?.who(given, back(url, where), verifier) : null;
  if (!who) return page(400, "Signing in didn't work", ["Go back and start again."], { cookie: over });
  if (print === "") {
    if (who.id !== ADMIN) return page(403, "This page isn't for you", ["To send bug reports, sign in from the game: TUNE, Settings."], { cookie: over });
    return go("/#in", over, setCookie(ADMITTED, signer.sign("admin", { id: who.id }, A_WEEK), A_WEEK, "Strict"));
  }
  return isFingerprint(print) ? sameLetters(who, print, signer, { cookie: over }) : brokenLink(over);
}

/** Somebody could have sent them the link to get in as them. Their own game shows other letters then, or none. */
const sameLetters = (who: Who, print: string, signer: Signer, more: { cookie?: string; invite?: string }): Response =>
  page(200, `Does your game show ${code(print)}?`, [`You are signed in as ${who.name}.`, "If your game shows something else or you didn't come from the game, close this page."], {
    form: { action: "/login/allow", hidden: { note: signer.sign("game", { id: who.id, name: who.name, print, invite: more.invite }, TEN_MINUTES) }, button: "Yes, sign my game in" },
    cookie: more.cookie,
  });

async function form(request: Request): Promise<URLSearchParams> {
  const text = await request.text();
  return new URLSearchParams(text.length < 2000 ? text : "");
}

async function withCode(request: Request, store: Store, signer: Signer): Promise<Response> {
  const sent = await form(request);
  const print = sent.get("game");
  if (!isFingerprint(print)) return brokenLink();
  const invite = readInvite(signer, sent.get("code") ?? "");
  const player = invite ? await invited(store, invite) : null;
  if (!invite || !player) return page(400, "That code doesn't work", ["Go back and look at every letter again.", "A code works for one phone and for a week. David can make you a new one."]);
  return sameLetters({ id: player.id, name: player.name }, print, signer, { invite });
}

async function allow(request: Request, store: Store, signer: Signer): Promise<Response> {
  const note = signer.open("game", (await form(request)).get("note") ?? "");
  if (!note) return page(400, "That took too long", ["Go back to the game and start again."]);
  const isIn = note.invite === undefined || (await spend(store, note.invite, note.print));
  const player = isIn ? await addPass(store, { id: note.id, name: note.name }, note.print) : null;
  if (!player) return page(409, "That didn't work", ["Go back to the game and start again."]);
  if (player.state === "blocked") return page(403, "You can't send bug reports", ["You were blocked."]);
  return page(200, "You are signed in", ["Go back to the game.", ...(player.state === "waiting" ? ["Your reports are sent as soon as you have been approved."] : [])]);
}

const isAdmin = (request: Request, signer: Signer): boolean => signer.open("admin", cookie(request, ADMITTED))?.id === ADMIN;

/** GET, and POST {id, do: "approve" | "rename", name}, {id, do: "block" | "sign out" | "code"} or {do: "add", name}. */
async function players(request: Request, store: Store, signer: Signer): Promise<Response> {
  if (!isAdmin(request, signer)) return wrong(401, "Sign in again");
  if (request.method === "GET") {
    const [all, key] = await Promise.all([allPlayers(store), readerMade(store)]);
    return json(200, { players: all.map((p) => ({ ...p, name: nameOf(p), account: p.name, admin: p.id === ADMIN })), key });
  }
  const data = await read(request, 1000);
  const name = typeof data?.name === "string" ? data.name.trim() : "";
  const isNamed = name !== "" && name.length <= 40 && !/[\p{C}\n]/u.test(name);
  if (data?.do === "add") {
    if (!isNamed) return wrong(400, "What are they called?");
    const player = await addPlayer(store, name);
    return json(200, { code: await makeInvite(store, signer, player.id) });
  }
  if (typeof data?.id !== "string" || !/^[a-z]+-\d+$/.test(data.id)) return wrong(400, "Who?");
  if (data.do === "block" && data.id === ADMIN) return wrong(400, "That is you");
  if (data.do === "code") {
    // Nobody gets in with a code as somebody who has an account, David least of all.
    if (!data.id.startsWith("invite-") || !(await playerAt(store, data.id))) return wrong(400, "Only for players you added yourself");
    return json(200, { code: await makeInvite(store, signer, data.id) });
  }
  if (data.do === "rename" && !isNamed) return wrong(400, "What are they called?");
  const named = isNamed ? { nickname: name } : {};
  const to = { approve: { state: "approved", ...named }, rename: named, block: { state: "blocked" }, "sign out": { passesFrom: new Date().toISOString() } } as const;
  if (!Object.hasOwn(to, data.do)) return wrong(400, "Do what?");
  return (await change(store, data.id, to[data.do as keyof typeof to])) ? json(200, {}) : wrong(404, "No such player");
}

/** POST {do: "make" | "end"}: Claude's key to read the reports. It is shown this once. */
async function readerKey(request: Request, store: Store, signer: Signer): Promise<Response> {
  if (!isAdmin(request, signer)) return wrong(401, "Sign in again");
  const what = (await read(request, 1000))?.do;
  if (what === "make") return json(200, { key: await makeReader(store) });
  if (what !== "end") return wrong(400, "Do what?");
  await endReader(store);
  return json(200, {});
}

/** GET /api/reports, /api/reports/<number>, /api/reports/<number>/<file>: for the admin and for Claude's key. POST /api/reports/<number>
 * {do: "approve" | "decline" | "done" | "delete"}: for the admin alone. */
async function reports(request: Request, path: string, store: Store, signer: Signer): Promise<Response> {
  const admin = isAdmin(request, signer);
  if (!admin && (request.method !== "GET" || !(await isReader(store, request)))) return wrong(401, "Sign in again");
  const [, digits, file] = /^\/api\/reports(?:\/(\d{1,9})(?:\/([^/]+))?)?$/.exec(path) ?? [];
  const number = Number(digits ?? 0);
  if (request.method === "POST" && number > 0 && file === undefined) {
    const what = (await read(request, 1000))?.do;
    const states = { approve: "approved", decline: "declined", done: "done" } as const;
    if (what !== "delete" && !Object.hasOwn(states, what)) return wrong(400, "Do what?");
    const isDone = what === "delete" ? await remove(store, number) : await setState(store, number, states[what as keyof typeof states]);
    return isDone ? json(200, {}) : wrong(404, "No such report");
  }
  if (request.method !== "GET") return wrong(404, "Nothing here");
  if (path === "/api/reports") {
    const [lines, all] = await Promise.all([allLines(store), allPlayers(store)]);
    const names = new Map(all.map((p) => [p.id, nameOf(p)]));
    return json(200, { reports: lines.map(({ folder, ...line }) => ({ ...line, by: names.get(line.by) ?? line.by })) });
  }
  const line = number > 0 ? await lineOf(store, number) : undefined;
  if (!line) return wrong(404, "No such report");
  if (file === undefined) {
    const { folder, by, ...rest } = line;
    const player = (await playerAt(store, by))?.data;
    return json(200, { ...rest, by: player ? nameOf(player) : by, body: await words(store, line) });
  }
  const data = line.files.some((f) => f.name === file) ? await store.get(`private/${line.folder}/${file}`, { type: "arrayBuffer" }) : null;
  if (!data) return wrong(404, "No such file");
  return new Response(data, {
    headers: {
      "Content-Type": TYPES[file.slice(file.lastIndexOf(".") + 1)]!,
      // Never in a cache that others share.
      "Cache-Control": "private, no-store",
      "Content-Security-Policy": "default-src 'none'; sandbox",
      "X-Content-Type-Options": "nosniff",
      "X-Robots-Tag": "noindex",
    },
  });
}
