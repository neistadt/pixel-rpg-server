import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { game, HOME, web } from "../src/app.ts";
import type { GitHub } from "../src/github.ts";
import { eraseOld, IN_BIN } from "../src/inbox.ts";
import { challenge, googleLogin, type Provider, Signer, type Who, whoInToken } from "../src/login.ts";
import { ADMIN, addPass, code, fingerprint, playerOf, UNUSED } from "../src/players.ts";
import { A_DAY } from "../src/reports.ts";
import type { Store } from "../src/store.ts";

function memory(): Store & { all: Map<string, { data: string; etag: string }>; files: Map<string, ArrayBuffer> } {
  const all = new Map<string, { data: string; etag: string }>();
  const files = new Map<string, ArrayBuffer>();
  let count = 0;
  return {
    all,
    files,
    getWithMetadata: async (key) => {
      const found = all.get(key);
      return found ? { data: JSON.parse(found.data), etag: found.etag } : null;
    },
    setJSON: async (key, data, options) => {
      const now = all.get(key);
      if (options && "onlyIfNew" in options && now) return { modified: false };
      if (options && "onlyIfMatch" in options && now?.etag !== options.onlyIfMatch) return { modified: false };
      const etag = `"${++count}"`;
      all.set(key, { data: JSON.stringify(data), etag });
      return { modified: true, etag };
    },
    get: async (key) => files.get(key) ?? null,
    set: async (key, data) => files.set(key, data),
    delete: async (key) => void (all.delete(key), files.delete(key)),
    list: async ({ prefix }) => ({ blobs: [...all.keys()].filter((key) => key.startsWith(prefix)).map((key) => ({ key })) }),
  };
}

/** Answers with `codes` in turn, then always 201. */
function pretend(codes: number[] = []): { asked: [string, any][]; github: GitHub } {
  const asked: [string, any][] = [];
  return { asked, github: async (path, body) => (asked.push([path, body]), { status: codes.shift() ?? 201, data: { number: 7 } }) };
}

const call = (method: string, path: string, key: string, body?: unknown): Request =>
  new Request(`https://server.test${path}`, { method, headers: { Authorization: `Bearer ${key}` }, body: body === undefined ? undefined : JSON.stringify(body) });
const base64 = (text: string): string => Buffer.from(text, "latin1").toString("base64");
const PICTURE = "RIFF\x04\0\0\0WEBPpicture";
const FILES = { "bug.run": base64("recording"), "screen.webp": base64(PICTURE), "state.json": base64("{}") };
const report = (id = "report-0001", more = {}) => ({ id, title: "[Bug] Stuck", body: "Help @someone\n\n<!-- files -->\n\nFacts", files: FILES, ...more });

let passes = 0;
const newPass = (): string => "prpg_" + String(++passes).replace(/[0189]/g, (c) => "abcd"["0189".indexOf(c)]!).padStart(32, "z");

/** His reports become issues. */
async function davidsPass(store: Store): Promise<string> {
  const key = newPass();
  await addPass(store, DAVID, fingerprint(key));
  return key;
}

async function newPlayer(store: Store, name = "Ann", state = "approved"): Promise<{ key: string; id: string }> {
  const key = newPass(), id = `github-${name.length * 1000 + name.charCodeAt(0)}`;
  await addPass(store, { id, name }, fingerprint(key));
  if (state !== "waiting") await store.setJSON(`players/${id}`, { id, name, state, made: "2026-12-25T00:00:00.000Z" });
  return { key, id };
}

/** Asks for the reports with a key, as Claude does. */
const reading = (store: Store, key: string, path: string, method = "GET"): Promise<Response> =>
  web(call(method, path, key, method === "GET" ? undefined : { do: "comment", text: "x" }), store, {} as any, SIGNER, pretend().github);

/** Fails the test when anything is asked of it. */
const untouchable = new Proxy({}, { get: (_, what) => assert.fail(`The store was asked: ${String(what)}`) }) as Store;
const SIGNER = new Signer("a secret for the tests");
const HERE = HOME;

/** A browser at the server, with GitHub and Google played by `who`. */
function browser(store: Store, who: Who | null, signer = SIGNER, where: "github" | "google" = "github", github = pretend().github) {
  const cookies = new Map<string, string>();
  let sent = "";
  const provider: Provider = {
    page: (back, state, mark) => ((sent = mark), `https://github.test/?${new URLSearchParams({ back, state })}`),
    who: async (given, back, verifier) => (given === "good" && back === `${HERE}/login/${where}` && challenge(verifier) === sent ? who : null),
  };
  const visit = async (path: string, init: RequestInit = {}): Promise<Response> => {
    const headers = { Cookie: [...cookies].map(([name, value]) => `${name}=${value}`).join("; ") };
    const answer = await web(new Request(HERE + path, { ...init, headers }), store, { github: provider, google: provider }, signer, github);
    for (const line of answer.headers.getSetCookie()) {
      assert.match(line, /^__Host-.*; Path=\/; .*Secure; HttpOnly; SameSite=(Lax|Strict)$/);
      const [, name, value] = /^([^=]+)=([^;]*)/.exec(line)!;
      if (value === "") cookies.delete(name!);
      else cookies.set(name!, value!);
    }
    return answer;
  };
  const signIn = async (print?: string): Promise<Response> => {
    const away = await visit(print === undefined ? "/login" : `/login?game=${print}&with=${where}`);
    const state = new URL(away.headers.get("location")!).searchParams.get("state")!;
    return visit(`/login/${where}?code=good&state=${state}`);
  };
  const post = (path: string, body: string): Promise<Response> => visit(path, { method: "POST", body });
  return { cookies, visit, signIn, post };
}

const noteIn = async (answer: Response): Promise<string> => /name="note" value="([^"]+)"/.exec(await answer.text())![1]!;
const DAVID = { id: ADMIN, name: "David" };
const ANN = { id: "github-7", name: "Ann" };

test("just looking around never touches the store", async () => {
  for (const bad of ["", "x", "prpg_short", "prpg_../../players"]) {
    assert.equal((await game(call("POST", "/api/bug-reports", bad, report()), untouchable)).status, 401);
  }
  for (const who of [null, ANN, DAVID]) {
    // All of signing in up to the last button.
    await browser(untouchable, who).signIn();
    await browser(untouchable, who).signIn(fingerprint(newPass()));
  }
  const b = browser(untouchable, ANN);
  for (const path of ["/", "/login?game=x", `/login?game=${fingerprint(newPass())}&with=x`, "/login/github", "/login/google?code=good&state=x", "/login/github?code=good&state=", "/wp-admin"]) assert.ok((await b.visit(path)).status >= 400);
  assert.equal((await b.visit(`/login?game=${fingerprint(newPass())}`)).status, 200);
  const all = ["/login/allow", "/login/code", "/api/admin/players", "/api/admin/key", "/api/reports", "/api/reports/1"];
  for (const path of all) assert.ok((await b.post(path, "note=x.y")).status >= 400);
  for (const code of ["", "ABCD-EFGH-JKLM", "../../players", "A".repeat(500)]) {
    assert.equal((await b.post("/login/code", String(new URLSearchParams({ game: fingerprint(newPass()), code })))).status, 400);
  }
  for (const path of ["/api/admin/players", "/api/reports", "/api/reports/1", "/api/reports/1/screen.webp"]) {
    assert.equal((await b.visit(path)).status, 401);
    // Keys that can't be one.
    for (const key of ["x", "prpgc_short", newPass()]) assert.equal((await reading(untouchable, key, path)).status, 401);
  }
});

test("the first page is a plain file that asks the server nothing", () => {
  const read = (path: string): string => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
  for (const file of readdirSync(new URL("../netlify/functions", import.meta.url))) {
    const paths = /path: \[(.*)\]/.exec(read(`netlify/functions/${file}`))![1]!.split(", ").map((p) => JSON.parse(p) as string);
    // What scrapers try first (David, Dec 25): none of our code runs for these.
    for (const guess of ["/", "/index", "/index.html", "/index.php", "/admin", "/admin/", "/admin/login", "/administrator", "/wp-admin", "/wp-login.php", "/user", "/api",
      "/api/users", "/api/admin", "/.env", "/config", "/dashboard", "/signin", "/reports"]) {
      assert.ok(!paths.some((path) => (path.endsWith("/*") ? guess.startsWith(path.slice(0, -1)) : guess === path)), guess);
    }
    for (const path of paths) assert.match(path, /^\/(api|login|reports)(\/[a-z-]+)*(\/\*)?$/);
  }
  // The only call on opening it is behind the mark that signing in leaves in the browser.
  assert.match(read("public/page.js"), /\nif \(localStorage\.getItem\(SIGNED_IN\)\) \{[^}]*await show\("reports"\);\n\}\n$/);
  assert.equal(read("public/page.js").match(/^(await|void|show|ask)\b/gm), null);
});

test("signing in from the game: wait, be approved, be blocked", async () => {
  const store = memory();
  const pass = newPass(), print = fingerprint(pass);
  const send = async (id: string): Promise<number> => (await game(call("POST", "/api/bug-reports", pass, report(id)), store)).status;
  const me = async (): Promise<any> => (await game(call("GET", "/api/me", pass), store)).json();
  const ann = browser(store, ANN);
  const question = await ann.signIn(print);
  assert.ok((await question.clone().text()).includes(`Does your game show ${code(print)}?`));
  assert.equal(await send("report-0001"), 401);
  const note = await noteIn(question);
  for (let i = 0; i < 2; i++) assert.equal((await ann.post("/login/allow", `note=${note}`)).status, 200);
  assert.deepEqual(await me(), { name: "Ann", state: "waiting", tools: false });
  assert.equal(await send("report-0001"), 403);

  const david = browser(store, DAVID);
  assert.equal((await david.signIn()).headers.get("location"), "/#in");
  const act = async (id: string, what: string): Promise<number> => (await david.post("/api/admin/players", JSON.stringify({ id, do: what }))).status;
  const list = (await (await david.visit("/api/admin/players")).json()) as any;
  assert.deepEqual(list.players.map((p: any) => [p.name, p.state, p.admin]), [["Ann", "waiting", false]]);
  assert.equal(await act(ANN.id, "approve"), 200);
  assert.equal(await send("report-0001"), 201);
  assert.equal(await act(ANN.id, "block"), 200);
  assert.equal(await send("report-0002"), 403);
  assert.equal((await ann.post("/login/allow", `note=${note}`)).status, 403);
  for (const [id, what, status] of [["github-8", "approve", 404], [ADMIN, "block", 400], [ANN.id, "toString", 400], ["../passes/x", "block", 400]] as const) {
    assert.equal(await act(id, what), status);
  }
});

test("the dev tools are for David and whom he gives them", async () => {
  const store = memory();
  const tools = async (key: string): Promise<unknown> => {
    const me = await (await game(call("GET", "/api/me", key), store)).json();
    const sent = await (await game(call("POST", "/api/bug-reports", key, report()), store)).json();
    assert.equal(sent.tools ?? false, me.tools, "a report says the same");
    return me.tools;
  };
  assert.equal(await tools(await davidsPass(store)), true);
  const ann = await newPlayer(store);
  assert.equal(await tools(ann.key), false);
  const b = browser(store, DAVID);
  await b.signIn();
  const act = async (what: string): Promise<number> => (await b.post("/api/admin/players", JSON.stringify({ id: ann.id, do: what }))).status;
  assert.equal(await act("tools"), 200);
  assert.equal(await tools(ann.key), true);
  // David's page says who has them.
  const { players } = await (await b.visit("/api/admin/players")).json();
  assert.deepEqual(players.map((p: any) => [p.admin, p.tools]).sort(), [[false, true], [true, true]]);
  assert.equal(await act("no tools"), 200);
  assert.equal(await tools(ann.key), false);
  await act("tools");
  await act("block");
  assert.equal(await tools(ann.key), false);
});

test("signing out all phones ends the passes there are, not new ones", async () => {
  const store = memory();
  const { key, id } = await newPlayer(store);
  const status = async (pass: string): Promise<number> => (await game(call("GET", "/api/me", pass), store)).status;
  assert.equal(await status(key), 200);
  await new Promise((go) => setTimeout(go, 5));
  const david = browser(store, DAVID);
  await david.signIn();
  assert.equal((await david.post("/api/admin/players", JSON.stringify({ id, do: "sign out" }))).status, 200);
  assert.equal(await status(key), 401);
  await new Promise((go) => setTimeout(go, 5));
  const again = newPass();
  await addPass(store, { id, name: "Ann" }, fingerprint(again));
  assert.equal(await status(again), 200);
});

test("a pass runs out when nobody uses it", async () => {
  const store = memory();
  const { key } = await newPlayer(store);
  const after = (days: number): Date => new Date(Date.now() + days * 24 * 3600 * 1000);
  assert.ok(await playerOf(store, key, after(UNUSED - 1)));
  // From that use on it has as long again.
  assert.ok(await playerOf(store, key, after(2 * UNUSED - 2)));
  assert.equal(await playerOf(store, key, after(3 * UNUSED)), null);
});

test("only David gets to the players, however somebody tries", async () => {
  const store = memory();
  const { id } = await newPlayer(store, "Eve", "waiting");
  const eve = browser(store, { id, name: "David" });
  assert.equal((await eve.signIn()).status, 403);
  // A note signed for signing the game in, one signed by somebody else, one that ran out, one that was changed.
  const good = SIGNER.sign("admin", { id: ADMIN }, 60);
  const fakes = [
    "", "x", SIGNER.sign("game", { id: ADMIN }, 60), new Signer("other").sign("admin", { id: ADMIN }, 60), SIGNER.sign("admin", { id: ADMIN }, -1),
    SIGNER.sign("admin", { id }, 60), "x" + good, good + "x",
  ];
  for (const fake of fakes) {
    eve.cookies.set("__Host-admin", fake);
    assert.equal((await eve.visit("/api/admin/players")).status, 401);
    assert.equal((await eve.post("/api/admin/players", JSON.stringify({ id, do: "approve" }))).status, 401);
  }
  eve.cookies.set("__Host-admin", good);
  assert.equal((await eve.visit("/api/admin/players")).status, 200);
});

test("a sign-in only ends in the browser where it began", async () => {
  const store = memory();
  const one = browser(store, DAVID), other = browser(store, DAVID);
  const state = new URL((await one.visit("/login")).headers.get("location")!).searchParams.get("state");
  assert.equal((await other.visit(`/login/github?code=good&state=${state}`)).status, 400);
  await other.visit("/login");
  assert.equal((await other.visit(`/login/github?code=good&state=${state}`)).status, 400);
  assert.equal((await one.visit(`/login/github?code=bad&state=${state}`)).status, 400);
  // Used up by the first try.
  assert.equal((await one.visit(`/login/github?code=good&state=${state}`)).status, 400);
});

test("a pass can't move to somebody else, and is stored nowhere", async () => {
  const store = memory();
  const { key } = await newPlayer(store);
  assert.equal(await addPass(store, { id: "github-9", name: "Eve" }, fingerprint(key)), null);
  assert.ok(![...store.all].flat().some((kept) => JSON.stringify(kept).includes(key.slice(5))));
});

test("the letters are the ones the game shows", () => {
  // The game's test (test_bug_report.gd) has the same ones.
  assert.equal(code(fingerprint("prpg_abcdefghijklmnopqrstuvwxyz234567")), "3V6Y");
});

test("signing in under an old address goes on at the new one", async () => {
  const print = fingerprint(newPass());
  for (const query of ["", `?game=${print}`, `?game=${print}&with=google`]) {
    const answer = await web(new Request(`https://pixel-rpg-server.netlify.app/login${query}`), untouchable, {} as any, SIGNER, pretend().github);
    assert.deepEqual([answer.status, answer.headers.get("location"), answer.headers.get("set-cookie")], [303, `${HOME}/login${query}`, null]);
  }
  // Nothing in the address decides where to.
  const odd = await web(new Request("https://pixel-rpg-server.netlify.app//evil.test/login"), untouchable, {} as any, SIGNER, pretend().github);
  assert.equal(odd.status, 404);
});

test("names are shown as text", async () => {
  const answer = await browser(memory(), { id: "github-9", name: "<script>x</script>" }).signIn(fingerprint(newPass()));
  assert.ok(!(await answer.text()).includes("<script"));
});

test("trying again keeps it once", async () => {
  const store = memory();
  const { key } = await newPlayer(store);
  const set = store.set;
  store.set = async () => assert.fail("The store is down");
  const send = async (): Promise<number> => (await game(call("POST", "/api/bug-reports", key, report()), store)).status;
  assert.equal(await send(), 502);
  store.set = set;
  assert.deepEqual([await send(), await send()], [201, 200]);
});

test("the recording that build 1405 still puts in comments becomes a file", async () => {
  const store = memory();
  const key = await davidsPass(store);
  const part = (i: number, text: string): string =>
    `<!-- pixel-rpg recording ${i}/2 -->\n<details><summary>Recording, part ${i} of 2</summary>\n\n\`\`\`\n${text}\n\`\`\`\n\n</details>`;
  const old = { ...report(), files: undefined, body: "Help\n\nThe last 32 seconds and the world around the hero are in the comments below (2). `x` gets them." };
  const send = async (comments: string[]): Promise<number> => (await game(call("POST", "/api/bug-reports", key, { ...old, comments }), store)).status;
  assert.equal(await send([part(1, "UklG")]), 400);
  assert.equal(await send([part(1, "UklG"), part(2, "RgAA")]), 201);
  assert.deepEqual([...store.files.values()].map((f) => Buffer.from(f).toString("latin1")), ["RIFF\0\0"]);
  assert.ok(![...store.all.values()].some((kept) => kept.data.includes("comments below")));
});

test("the same report twice at once is filed once", async () => {
  const store = memory();
  const key = await davidsPass(store);
  const both = await Promise.all([1, 2].map(() => game(call("POST", "/api/bug-reports", key, report()), store)));
  assert.deepEqual(both.map((a) => a.status).sort(), [201, 409]);
});

test("a player has a limit a day, others go on", async () => {
  const store = memory();
  const { key } = await newPlayer(store);
  const other = await newPlayer(store, "Ben");
  const send = async (who: string, i: number): Promise<number> =>
    (await game(call("POST", "/api/bug-reports", who, report(`report-${1000 + i}`, { files: {} })), store)).status;
  for (let i = 0; i < A_DAY; i++) assert.equal(await send(key, i), 201);
  assert.equal(await send(key, A_DAY), 429);
  assert.equal(await send(other.key, 0), 201);
});

test("anything that isn't a report from the game is turned down", async () => {
  const store = memory();
  const { key } = await newPlayer(store);
  const bad = [
    null, "x", report("short"), report("../../players/x"), report(undefined, { title: "Buy this" }), report(undefined, { body: "x".repeat(60_001) }),
    report(undefined, { files: null }), report(undefined, { files: { "page.html": "QUJD" } }), report(undefined, { files: { "../x.txt": "QUJD" } }),
    report(undefined, { files: { "x.txt": "not base64" } }), report(undefined, { files: { "screen.webp": "QUJD" } }), report(undefined, { comments: ["Buy this"] }),
    report(undefined, { files: Object.fromEntries([..."abcdefghi"].map((c) => [`${c}.txt`, "QUJD"])) }), report(undefined, { body: "x".repeat(4_100_000) }),
  ];
  for (const data of bad) assert.equal((await game(call("POST", "/api/bug-reports", key, data), store)).status, 400);
  assert.equal((await game(call("GET", "/api/else", key), store)).status, 404);
});

/** Ann, approved, with one report here, and David's browser. */
async function withReport(codes: number[] = [], files: object = FILES) {
  const store = memory();
  const { github, asked } = pretend(codes);
  const { key, id } = await newPlayer(store);
  const send = (one: object): Promise<Response> => game(call("POST", "/api/bug-reports", key, one), store);
  const body = "Help <b>me</b>\n\n<!-- files -->\n\n| | |\n|---|---|\n| Build | 1431 |";
  assert.deepEqual(await (await send(report("report-0001", { body, files }))).json(), { number: 1, tools: false });
  const david = browser(store, DAVID, SIGNER, "github", github);
  await david.signIn();
  const list = async (): Promise<any[]> => ((await (await david.visit("/api/reports")).json()) as any).reports;
  const act = async (path: string, what: object): Promise<any> => (await david.post(path, JSON.stringify(what))).json();
  return { store, asked, key, id, send, david, list, act, body };
}

test("a report stays here, for David alone", async () => {
  const { store, asked, key, id, send, david, list, act, body } = await withReport();
  assert.equal(asked.length, 0);
  // Sent again it is the same one, also if the server forgot how far it came.
  assert.deepEqual(await (await send(report("report-0001", { body }))).json(), { number: 1, tools: false });
  store.all.delete(`reports/${id}/report-0001`);
  assert.deepEqual(await (await send(report("report-0001", { body }))).json(), { number: 1, tools: false });
  assert.deepEqual(await (await send(report("report-0002", { title: "[Idea] A dragon", files: {} }))).json(), { number: 2, tools: false });
  await act("/api/admin/players", { id, do: "rename", name: "Annie" });
  const all = await list();
  assert.deepEqual(all.map((r) => [r.number, r.kind, r.title, r.by, r.build, r.state]), [[1, "bug", "Stuck", "Annie", 1431, "new"], [2, "idea", "A dragon", "Annie", 0, "new"]]);
  // The folder's name is nobody's business.
  assert.ok(!JSON.stringify(all).includes("folder"));
  const one = (await (await david.visit("/api/reports/1")).json()) as any;
  assert.deepEqual([one.words, one.details], ["Help <b>me</b>", "| | |\n|---|---|\n| Build | 1431 |"]);
  const picture = await david.visit("/api/reports/1/screen.webp");
  assert.equal(Buffer.from(await picture.arrayBuffer()).toString("latin1"), PICTURE);
  assert.equal(picture.headers.get("cache-control"), "private, no-store");
  assert.equal(picture.headers.get("netlify-cdn-cache-control"), null);
  // Not under the address that anybody may read, not even with the folder's name.
  for (const at of store.files.keys()) {
    assert.match(at, /^private\//);
    assert.equal((await game(new Request(`${HERE}/reports/${at.slice(8)}`), store)).status, 404);
  }
  // Neither the player who sent it nor another one gets to it.
  const other = await newPlayer(store, "Ben");
  const eve = browser(store, ANN);
  await eve.signIn();
  for (const path of ["/api/reports", "/api/reports/1", "/api/reports/1/bug.run"]) {
    for (const pass of [key, other.key]) assert.equal((await reading(store, pass, path)).status, 401);
    assert.equal((await eve.visit(path)).status, 401);
    assert.equal((await eve.post(path, '{"do":"delete"}')).status, 401);
  }
  for (const path of ["/api/reports/3", "/api/reports/0", "/api/reports/1/other.txt", "/api/reports/x", "/api/reports/1/"]) assert.equal((await david.visit(path)).status, 404);
});

test("David decides about a report, and deleting leaves nothing", async () => {
  const { store, send, david, list, act } = await withReport();
  const seen = async (): Promise<unknown[]> => (({ state, fixedIn }) => [state, fixedIn])((await list())[0]);
  const steps = [["approved"], ["progress"], ["fixed", 1500], ["done", undefined, 1500], ["progress"], ["fixed"], ["declined"]] as const;
  for (const [state, build, kept] of steps) {
    assert.deepEqual(await act("/api/reports/1", { do: "state", state, build }), {});
    assert.deepEqual(await seen(), [state, build ?? kept]);
  }
  await act("/api/reports/1", { do: "comment", text: " Only near <b>walls</b> " });
  const { talk } = (await (await david.visit("/api/reports/1")).json()) as any;
  assert.deepEqual(talk.map((e: any) => [e.by, e.text ?? e.state, e.build]), [...steps.map(([state, build]) => ["David", state, build]), ["David", "Only near <b>walls</b>", undefined]]);
  const bad = [{ do: "state" }, { do: "state", state: "gone" }, { do: "state", state: "fixed", build: "x" }, { do: "state", state: "done", build: 5 }, { do: "comment" }, { do: "comment", text: " " }, { do: "comment", text: "x".repeat(4001) }];
  for (const body of bad) assert.equal((await david.post("/api/reports/1", JSON.stringify(body))).status, 400);
  assert.equal((await david.post("/api/reports/9", '{"do":"comment","text":"x"}')).status, 404);
  assert.equal((await david.post("/api/reports/1", '{"do":"toString"}')).status, 400);
  assert.equal((await david.post("/api/reports/9", '{"do":"state","state":"approved"}')).status, 404);
  // Deleted it can still come back, but not be changed.
  assert.equal((await david.post("/api/reports/1", '{"do":"erase"}')).status, 404);
  assert.deepEqual(await act("/api/reports/1", { do: "delete" }), {});
  assert.ok((await list())[0].deleted);
  assert.equal((await david.post("/api/reports/1", '{"do":"state","state":"done"}')).status, 404);
  assert.equal((await david.post("/api/reports/1", JSON.stringify(CHOICE))).status, 409);
  assert.deepEqual(await act("/api/reports/1", { do: "restore" }), {});
  assert.equal((await list())[0].deleted, undefined);
  await act("/api/reports/1", { do: "delete" });
  const after = (days: number): Date => new Date(Date.now() + days * 24 * 3600 * 1000);
  await eraseOld(store, after(IN_BIN - 1));
  assert.equal((await list()).length, 1);
  await eraseOld(store, after(IN_BIN + 1));
  assert.deepEqual(await list(), []);
  assert.equal(store.files.size, 0);
  assert.ok(![...store.all.keys()].some((key) => /^(words|talk)\//.test(key)));
  // The phone that didn't hear back doesn't bring it back, and its number isn't used again.
  assert.equal((await send(report("report-0001"))).status, 200);
  assert.deepEqual(await list(), []);
  assert.equal(((await (await send(report("report-0002"))).json()) as any).number, 2);
});

const CHOICE = { do: "publish", title: "Stuck boar", words: "Help @someone", picture: true, details: true };

test("nothing goes to GitHub until David publishes it, then only what he chose", async () => {
  const { store, asked, send, david, list, act } = await withReport();
  assert.equal(asked.length, 0);
  assert.deepEqual(await act("/api/reports/1", { ...CHOICE, details: false }), { issue: 7 });
  assert.equal(asked.length, 1);
  const { title, body, labels } = asked[0]![1];
  assert.deepEqual([asked[0]![0], title, labels], ["issues", "[Bug] Stuck boar", ["in-game bug"]]);
  // Not who sent it, not what they wrote before he changed it, nobody notified, no other file.
  for (const secret of ["Ann", "github-", "me</b>", "@someone", "1431", "bug.run", "state.json"]) assert.ok(!body.includes(secret), secret);
  assert.ok(body.includes("Report 1, from a player, published by David."));
  const link = /<img src="([^"]+)"/.exec(body)![1]!;
  const picture = await game(new Request(link), store);
  assert.equal(Buffer.from(await picture.arrayBuffer()).toString("latin1"), PICTURE);
  assert.match(picture.headers.get("netlify-cdn-cache-control")!, /durable/);
  for (const other of ["bug.run", "state.json"]) assert.equal((await game(new Request(link.replace("screen.webp", other)), store)).status, 404);
  // Addresses that somebody just tries never get to the store.
  const good = new URL(link).pathname;
  for (const path of [good.replace(/s\/./, "s/x"), good.replace(/[^/]+$/, "page.html"), "/reports/", "/reports/index.html", "/reports/admin/x.txt", good + "/z"]) {
    assert.equal((await game(new Request(HERE + path), untouchable)).status, 404);
  }
  assert.deepEqual((await list()).map((r) => [r.issue, r.state]), [[7, "approved"]]);
  // Only once.
  assert.equal((await david.post("/api/reports/1", JSON.stringify(CHOICE))).status, 409);
  await send(report("report-0002"));
  const both = await Promise.all([1, 2].map(() => david.post("/api/reports/2", JSON.stringify(CHOICE))));
  assert.deepEqual(both.map((a) => a.status).sort(), [200, 409]);
  assert.equal(asked.length, 2);
  for (const bad of [{ title: "" }, { title: "a\nb" }, { words: 5 }, { picture: "yes" }, { details: undefined }]) {
    assert.equal((await david.post("/api/reports/2", JSON.stringify({ ...CHOICE, ...bad }))).status, 400);
  }
});

test("David's own reports are private too, approved, and say that they are his when published", async () => {
  const { store, asked, list, act } = await withReport([500]);
  const key = await davidsPass(store);
  assert.deepEqual(await (await game(call("POST", "/api/bug-reports", key, report("report-0009", { title: "[Idea] Boats", body: "Go @far\n\n<!-- files -->\n\n| | |\n|---|---|\n| Build | 1500 |" })), store)).json(), { number: 2, tools: true });
  assert.equal(asked.length, 0);
  assert.deepEqual((await list()).map((r) => [r.number, r.by, r.admin, r.state]), [[1, "Ann", false, "new"], [2, "David", true, "approved"]]);
  // GitHub fails first; then it can be tried again.
  assert.match((await act("/api/reports/2", CHOICE)).error, /500/);
  assert.deepEqual(await act("/api/reports/2", CHOICE), { issue: 7 });
  const { body, labels } = asked[1]![1];
  assert.deepEqual(labels, ["in-game idea", "from David"]);
  assert.ok(body.includes("| Build | 1500 |") && body.includes("bug.run") && body.endsWith("Report 2, from David."));
});

test("David's sign-in lasts a month from each visit, Claude gets none", async () => {
  const { store, act, david } = await withReport();
  const { key } = await act("/api/admin/key", { do: "make" });
  assert.equal((await reading(store, key, "/api/reports")).headers.get("set-cookie"), null);
  david.cookies.set("__Host-admin", SIGNER.sign("admin", { id: ADMIN }, 60));
  const line = (await david.visit("/api/reports")).headers.get("set-cookie")!;
  assert.match(line, /^__Host-admin=.*Max-Age=2592000;/);
  const { until } = SIGNER.open("admin", david.cookies.get("__Host-admin")!);
  assert.ok(until > Date.now() + 29 * 24 * 3600 * 1000);
});

test("two reports at once both arrive", async () => {
  const { send, list } = await withReport();
  const both = await Promise.all([2, 3, 4].map((i) => send(report(`report-000${i}`))));
  assert.deepEqual(both.map((a) => a.status), [201, 201, 201]);
  assert.deepEqual((await list()).map((r) => r.number).sort(), [1, 2, 3, 4]);
});

test("Claude's key handles the reports and nothing else", async () => {
  const { store, asked, act, david } = await withReport();
  const { key } = await act("/api/admin/key", { do: "make" });
  const claude = (what: object, path = "/api/reports/1"): Promise<Response> => web(call("POST", path, key, what), store, {} as any, SIGNER, pretend().github);
  for (const path of ["/api/reports", "/api/reports/1", "/api/reports/1/bug.run"]) assert.equal((await reading(store, key, path)).status, 200);
  for (const what of [{ do: "state", state: "progress" }, { do: "comment", text: "Found it" }, { do: "state", state: "fixed", build: 1500 }, { do: "delete" }]) assert.equal((await claude(what)).status, 200);
  assert.equal((await claude({ do: "erase" })).status, 403);
  assert.equal((await claude({ do: "restore" })).status, 200);
  assert.equal((await claude(CHOICE)).status, 403);
  assert.equal(asked.length, 0);
  // David sees what it did.
  const { talk } = (await (await david.visit("/api/reports/1")).json()) as any;
  assert.deepEqual(talk.map((e: any) => [e.by, e.state ?? e.text ?? e.did]), [["Claude", "progress"], ["Claude", "Found it"], ["Claude", "fixed"], ["Claude", "deleted"], ["Claude", "restored"]]);
  for (const path of ["/api/admin/players", "/api/admin/key"]) assert.equal((await claude({ do: "add", name: "Eve" }, path)).status, 401);
  assert.equal((await reading(store, key, "/api/admin/players")).status, 401);
  assert.equal((await game(call("POST", "/api/bug-reports", key, report()), store)).status, 401);
  assert.ok(![...store.all].flat().some((kept) => JSON.stringify(kept).includes(key.slice(6))));
  const next = (await act("/api/admin/key", { do: "make" })).key;
  assert.equal((await reading(store, key, "/api/reports")).status, 401);
  assert.equal((await reading(store, next, "/api/reports")).status, 200);
  await act("/api/admin/key", { do: "end" });
  assert.equal((await reading(store, next, "/api/reports")).status, 401);
});

test("a code from David lets one phone in, once", async () => {
  const store = memory();
  const david = browser(store, DAVID);
  await david.signIn();
  const manage = async (what: object): Promise<any> => (await david.post("/api/admin/players", JSON.stringify(what))).json();
  const { code: given } = await manage({ do: "add", name: "Max" });
  assert.match(given, /^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
  const me = async (pass: string): Promise<any> => (await game(call("GET", "/api/me", pass), store)).json();
  const enter = (pass: string, typed: string): Promise<Response> => browser(store, null).post("/login/code", String(new URLSearchParams({ game: fingerprint(pass), code: typed })));
  const allow = async (question: Response): Promise<number> => (await browser(store, null).post("/login/allow", `note=${await noteIn(question)}`)).status;

  const pass = newPass(), late = newPass();
  // As somebody types it.
  const question = await enter(pass, ` ${given.toLowerCase().replaceAll("-", " ")} `);
  assert.ok((await question.clone().text()).includes(`Does your game show ${code(fingerprint(pass))}?`));
  const second = await enter(late, given);
  assert.equal(await allow(question.clone()), 200);
  assert.equal(await allow(question), 200);
  assert.deepEqual(await me(pass), { name: "Max", state: "approved", tools: false });
  // Used up, also for who had got to the question before.
  assert.equal(await allow(second), 409);
  assert.equal((await enter(late, given)).status, 400);
  assert.equal((await enter(late, given.slice(0, -1) + (given.endsWith("A") ? "B" : "A"))).status, 400);

  // Another phone is the same player.
  const max = ((await (await david.visit("/api/admin/players")).json()) as any).players[0];
  assert.equal(await allow(await enter(late, (await manage({ id: max.id, do: "code" })).code)), 200);
  assert.equal((await me(late)).name, "Max");
  // Nobody becomes David with a code, or anybody else who has an account.
  await addPass(store, DAVID, fingerprint(newPass()));
  await addPass(store, ANN, fingerprint(newPass()));
  for (const id of [ADMIN, ANN.id, "invite-1"]) assert.equal((await manage({ id, do: "code" })).code, undefined);
  for (const name of ["", " ", "x".repeat(41), "a\nb", 5]) assert.equal((await manage({ do: "add", name })).code, undefined);

  // After a week it is over.
  const old = (await manage({ id: max.id, do: "code" })).code;
  const at = `invites/${old.replace(/-/g, "").slice(0, 6)}`;
  const kept = (await store.getWithMetadata(at, { type: "json" }))!.data;
  await store.setJSON(at, { ...kept, until: new Date(Date.now() - 1000).toISOString() });
  assert.equal((await enter(newPass(), old)).status, 400);
});

test("signing in with Google: wait, and be called what David says", async () => {
  const store = memory();
  const pass = newPass(), max = browser(store, { id: "google-123", name: "Maximilian" }, SIGNER, "google");
  assert.equal((await max.post("/login/allow", `note=${await noteIn(await max.signIn(fingerprint(pass)))}`)).status, 200);
  const david = browser(store, DAVID);
  await david.signIn();
  assert.equal((await david.post("/api/admin/players", JSON.stringify({ id: "google-123", do: "approve", name: "Max" }))).status, 200);
  assert.deepEqual(await (await game(call("GET", "/api/me", pass), store)).json(), { name: "Max", state: "approved", tools: false });
  // David's page opens with GitHub only, and an answer from Google doesn't end what began at GitHub.
  const state = new URL((await david.visit("/login")).headers.get("location")!).searchParams.get("state");
  assert.equal((await david.visit(`/login/google?code=good&state=${state}`)).status, 400);
});

test("what Google says counts only if it is meant for us", () => {
  const token = (more: object = {}): string =>
    `x.${Buffer.from(JSON.stringify({ iss: "https://accounts.google.com", aud: "us", sub: "123", exp: 2000, given_name: "Max", name: "Max M", ...more })).toString("base64url")}.x`;
  assert.deepEqual(whoInToken(token(), "us", 1_000_000), { id: "google-123", name: "Max" });
  assert.deepEqual(whoInToken(token({ given_name: undefined }), "us", 1_000_000), { id: "google-123", name: "Max M" });
  for (const bad of [token({ aud: "them" }), token({ iss: "https://evil.test" }), token({ exp: 999 }), token({ exp: undefined }), token({ sub: "../x" }), token({ sub: undefined }), "x", "", undefined, `x.${btoa("null")}.x`]) {
    assert.equal(whoInToken(bad, "us", 1_000_000), null);
  }
  const asks = new URL(googleLogin("us", "secret").page(`${HERE}/login/google`, "s", "c")).searchParams;
  // Never their address.
  assert.equal(asks.get("scope"), "openid profile");
});

test("without Google set up nobody is sent there", async () => {
  const print = fingerprint(newPass());
  const provider = { page: () => "https://github.test/", who: async () => null };
  const at = (path: string): Promise<Response> => web(new Request(HERE + path), untouchable, { github: provider }, SIGNER, pretend().github);
  const text = await (await at(`/login?game=${print}`)).text();
  assert.ok(text.includes("GitHub") && !text.includes("Google"));
  assert.equal((await at(`/login?game=${print}&with=google`)).status, 400);
  assert.equal((await at("/login/google?code=good&state=")).status, 400);
});
