import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { game, web } from "../src/app.ts";
import type { GitHub } from "../src/github.ts";
import { challenge, type Provider, Signer, type Who } from "../src/login.ts";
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

async function newPlayer(store: Store, name = "Ann", state = "approved"): Promise<{ key: string; id: string }> {
  const key = newPass(), id = `github-${name.length * 1000 + name.charCodeAt(0)}`;
  await addPass(store, { id, name }, fingerprint(key));
  if (state !== "waiting") await store.setJSON(`players/${id}`, { id, name, state, made: "2026-12-25T00:00:00.000Z" });
  return { key, id };
}

/** Fails the test when anything is asked of it. */
const untouchable = new Proxy({}, { get: (_, what) => assert.fail(`The store was asked: ${String(what)}`) }) as Store;
const SIGNER = new Signer("a secret for the tests");
const HERE = "https://server.test";

/** A browser at the server, with GitHub played by `who`. */
function browser(store: Store, who: Who | null, signer = SIGNER) {
  const cookies = new Map<string, string>();
  let sent = "";
  const provider: Provider = {
    page: (back, state, mark) => ((sent = mark), `https://github.test/?${new URLSearchParams({ back, state })}`),
    who: async (given, back, verifier) => (given === "good" && back === `${HERE}/login/github` && challenge(verifier) === sent ? who : null),
  };
  const visit = async (path: string, init: RequestInit = {}): Promise<Response> => {
    const headers = { Cookie: [...cookies].map(([name, value]) => `${name}=${value}`).join("; ") };
    const answer = await web(new Request(HERE + path, { ...init, headers }), store, provider, signer);
    for (const line of answer.headers.getSetCookie()) {
      assert.match(line, /^__Host-.*; Path=\/; .*Secure; HttpOnly; SameSite=(Lax|Strict)$/);
      const [, name, value] = /^([^=]+)=([^;]*)/.exec(line)!;
      if (value === "") cookies.delete(name!);
      else cookies.set(name!, value!);
    }
    return answer;
  };
  const signIn = async (print?: string): Promise<Response> => {
    const away = await visit(print === undefined ? "/login" : `/login?game=${print}`);
    const state = new URL(away.headers.get("location")!).searchParams.get("state")!;
    return visit(`/login/github?code=good&state=${state}`);
  };
  const post = (path: string, body: string): Promise<Response> => visit(path, { method: "POST", body });
  return { cookies, visit, signIn, post };
}

const noteIn = async (answer: Response): Promise<string> => /name="note" value="([^"]+)"/.exec(await answer.text())![1]!;
const DAVID = { id: ADMIN, name: "David" };
const ANN = { id: "github-7", name: "Ann" };

test("just looking around never touches the store", async () => {
  const { github } = pretend();
  for (const bad of ["", "x", "prpg_short", "prpg_../../players"]) {
    assert.equal((await game(call("POST", "/api/bug-reports", bad, report()), untouchable, github)).status, 401);
  }
  for (const who of [null, ANN, DAVID]) {
    // All of signing in up to the last button.
    await browser(untouchable, who).signIn();
    await browser(untouchable, who).signIn(fingerprint(newPass()));
  }
  const b = browser(untouchable, ANN);
  for (const path of ["/", "/login?game=x", "/login/github", "/login/github?code=good&state=", "/wp-admin"]) assert.ok((await b.visit(path)).status >= 400);
  for (const path of ["/login/allow", "/api/admin/players"]) assert.ok((await b.post(path, "note=x.y")).status >= 400);
  assert.equal((await b.visit("/api/admin/players")).status, 401);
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
  // The only call on opening it is behind the mark that signing in leaves.
  assert.match(read("public/page.js"), /if \(location\.hash === "#players"\) \{[^}]*await show\(\);\n\}\n$/);
});

test("signing in from the game: wait, be approved, be blocked", async () => {
  const store = memory();
  const { github, asked } = pretend();
  const pass = newPass(), print = fingerprint(pass);
  const send = async (id: string): Promise<number> => (await game(call("POST", "/api/bug-reports", pass, report(id)), store, github)).status;
  const me = async (): Promise<any> => (await game(call("GET", "/api/me", pass), store, github)).json();
  const ann = browser(store, ANN);
  const question = await ann.signIn(print);
  assert.ok((await question.clone().text()).includes(`Does your game show ${code(print)}?`));
  assert.equal(await send("report-0001"), 401);
  const note = await noteIn(question);
  for (let i = 0; i < 2; i++) assert.equal((await ann.post("/login/allow", `note=${note}`)).status, 200);
  assert.deepEqual(await me(), { name: "Ann", state: "waiting" });
  assert.equal(await send("report-0001"), 403);

  const david = browser(store, DAVID);
  assert.equal((await david.signIn()).headers.get("location"), "/#players");
  const act = async (id: string, what: string): Promise<number> => (await david.post("/api/admin/players", JSON.stringify({ id, do: what }))).status;
  const list = (await (await david.visit("/api/admin/players")).json()) as any;
  assert.deepEqual(list.players.map((p: any) => [p.name, p.state, p.admin]), [["Ann", "waiting", false]]);
  assert.equal(await act(ANN.id, "approve"), 200);
  assert.equal(await send("report-0001"), 201);
  assert.equal(await act(ANN.id, "block"), 200);
  assert.equal(await send("report-0002"), 403);
  assert.equal((await ann.post("/login/allow", `note=${note}`)).status, 403);
  assert.equal(asked.filter(([path]) => path === "issues").length, 1);
  for (const [id, what, status] of [["github-8", "approve", 404], [ADMIN, "block", 400], [ANN.id, "toString", 400], ["../passes/x", "block", 400]] as const) {
    assert.equal(await act(id, what), status);
  }
});

test("signing out all phones ends the passes there are, not new ones", async () => {
  const store = memory();
  const { github } = pretend();
  const { key, id } = await newPlayer(store);
  const status = async (pass: string): Promise<number> => (await game(call("GET", "/api/me", pass), store, github)).status;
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

test("names are shown as text", async () => {
  const answer = await browser(memory(), { id: "github-9", name: "<script>x</script>" }).signIn(fingerprint(newPass()));
  assert.ok(!(await answer.text()).includes("<script"));
});

test("a report becomes one issue with its picture and files, and notifies nobody", async () => {
  const store = memory();
  const { github, asked } = pretend();
  const { key, id } = await newPlayer(store);
  const answer = await game(call("POST", "/api/bug-reports", key, report()), store, github);
  assert.equal(answer.status, 201);
  assert.deepEqual(await answer.json(), { number: 7 });
  assert.deepEqual(asked.map(([path]) => path), ["issues"]);
  const { labels, body } = asked[0]![1] as { labels: string[]; body: string };
  assert.deepEqual(labels, ["in-game bug"]);
  assert.ok(body.includes("**Ann**") && !body.includes("@someone") && !body.includes("<!-- files") && !body.includes(id));
  assert.match(body, /\n<img src="https:\/\/server\.test\/reports\/[0-9a-f-]+\/screen\.webp"[^\n]*\n\nFiles: .*\n\nFacts/);
  const links = [...body.matchAll(/\]\((https:[^)]+)\)/g)].map((m) => m[1]!);
  assert.equal(links.length, 3);
  for (const link of links) {
    // Anybody may look, like at the issue.
    const file = await game(new Request(link), store, github);
    assert.equal(await file.text(), Buffer.from(FILES[link.split("/").at(-1) as keyof typeof FILES], "base64").toString("latin1"));
    assert.match(file.headers.get("content-type")!, /^(image\/webp|application\/octet-stream|text\/plain; charset=utf-8)$/);
    assert.match(file.headers.get("netlify-cdn-cache-control")!, /durable/);
  }
  // Addresses that somebody just tries never get to the store.
  const good = new URL(links[0]!).pathname;
  for (const path of [good.replace(/s\/./, "s/x"), good.replace(/[^/]+$/, "page.html"), "/reports/", "/reports/index.html", "/reports/admin/x.txt", good + "/z"]) {
    assert.equal((await game(new Request(HERE + path), untouchable, github)).status, 404);
  }
  assert.equal((await game(new Request(HERE + good.replace(/[^/]+$/, "other.txt")), store, github)).status, 404);
});

test("trying again files it once", async () => {
  const store = memory();
  const { github, asked } = pretend([500]);
  const { key } = await newPlayer(store);
  const send = async (): Promise<number> => (await game(call("POST", "/api/bug-reports", key, report()), store, github)).status;
  assert.deepEqual([await send(), await send(), await send()], [502, 201, 200]);
  assert.equal(asked.length, 2);
  assert.equal(asked[0]![1].body, asked[1]![1].body);
});

test("the recording that build 1405 still puts in comments becomes a file", async () => {
  const store = memory();
  const { github, asked } = pretend();
  const { key } = await newPlayer(store);
  const part = (i: number, text: string): string =>
    `<!-- pixel-rpg recording ${i}/2 -->\n<details><summary>Recording, part ${i} of 2</summary>\n\n\`\`\`\n${text}\n\`\`\`\n\n</details>`;
  const old = { ...report(), files: undefined, body: "Help\n\nThe last 32 seconds and the world around the hero are in the comments below (2). `x` gets them." };
  const send = async (comments: string[]): Promise<number> => (await game(call("POST", "/api/bug-reports", key, { ...old, comments }), store, github)).status;
  assert.equal(await send([part(1, "UklG")]), 400);
  assert.equal(await send([part(1, "UklG"), part(2, "RgAA")]), 201);
  assert.deepEqual([...store.files.values()].map((f) => Buffer.from(f).toString("latin1")), ["RIFF\0\0"]);
  assert.ok(asked[0]![1].body.includes("bug.run") && !asked[0]![1].body.includes("comments below"));
});

test("the same report twice at once is filed once", async () => {
  const store = memory();
  const { github, asked } = pretend();
  const { key } = await newPlayer(store);
  const both = await Promise.all([1, 2].map(() => game(call("POST", "/api/bug-reports", key, report()), store, github)));
  assert.deepEqual(both.map((a) => a.status).sort(), [201, 409]);
  assert.equal(asked.filter(([path]) => path === "issues").length, 1);
});

test("a player has a limit a day, others go on", async () => {
  const store = memory();
  const { github } = pretend();
  const { key } = await newPlayer(store);
  const other = await newPlayer(store, "Ben");
  const send = async (who: string, i: number): Promise<number> =>
    (await game(call("POST", "/api/bug-reports", who, report(`report-${1000 + i}`, { files: {} })), store, github)).status;
  for (let i = 0; i < A_DAY; i++) assert.equal(await send(key, i), 201);
  assert.equal(await send(key, A_DAY), 429);
  assert.equal(await send(other.key, 0), 201);
});

test("anything that isn't a report from the game is turned down", async () => {
  const store = memory();
  const { github, asked } = pretend();
  const { key } = await newPlayer(store);
  const bad = [
    null, "x", report("short"), report("../../players/x"), report(undefined, { title: "Buy this" }), report(undefined, { body: "x".repeat(60_001) }),
    report(undefined, { files: null }), report(undefined, { files: { "page.html": "QUJD" } }), report(undefined, { files: { "../x.txt": "QUJD" } }),
    report(undefined, { files: { "x.txt": "not base64" } }), report(undefined, { files: { "screen.webp": "QUJD" } }), report(undefined, { comments: ["Buy this"] }),
    report(undefined, { files: Object.fromEntries([..."abcdefghi"].map((c) => [`${c}.txt`, "QUJD"])) }), report(undefined, { body: "x".repeat(4_100_000) }),
  ];
  for (const data of bad) assert.equal((await game(call("POST", "/api/bug-reports", key, data), store, github)).status, 400);
  assert.equal((await game(call("GET", "/api/else", key), store, github)).status, 404);
  assert.equal(asked.length, 0);
});
