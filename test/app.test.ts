import assert from "node:assert/strict";
import { test } from "node:test";
import { admin, game } from "../src/app.ts";
import type { GitHub } from "../src/github.ts";
import { A_DAY } from "../src/reports.ts";
import type { Store } from "../src/store.ts";

const ADMIN = "a-long-enough-admin-key";

function memory(): Store & { all: Map<string, { data: string; etag: string }> } {
  const all = new Map<string, { data: string; etag: string }>();
  let count = 0;
  return {
    all,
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
const part = (i: number, many: number): string =>
  `<!-- pixel-rpg recording ${i}/${many} -->\n<details><summary>Recording, part ${i} of ${many}</summary>\n\n\`\`\`\nQUJD\n\`\`\`\n\n</details>`;
const report = (id = "report-0001", more = {}) => ({ id, title: "[Bug] Stuck", body: "Help @someone", comments: [part(1, 2), part(2, 2)], ...more });

async function newPlayer(store: Store, name = "Ann"): Promise<{ key: string; id: string }> {
  const answer = await admin(call("POST", "/api/admin/keys", ADMIN, { name }), store, ADMIN);
  assert.equal(answer.status, 201);
  const { key, player } = (await answer.json()) as any;
  return { key, id: player.id };
}

test("only a key that was made and not revoked opens the server", async () => {
  const store = memory();
  const { github, asked } = pretend();
  const { key, id } = await newPlayer(store);
  assert.match(key, /^prpg_[a-z2-7]{32}$/);
  const me = await game(call("GET", "/api/me", key), store, github);
  assert.deepEqual(await me.json(), { name: "Ann" });
  for (const bad of ["", "x", key.slice(0, -1) + (key.endsWith("a") ? "b" : "a"), ADMIN, "prpg_../../keys"]) {
    assert.equal((await game(call("POST", "/api/bug-reports", bad, report()), store, github)).status, 401);
  }
  assert.equal((await admin(call("DELETE", "/api/admin/keys", ADMIN, { id }), store, ADMIN)).status, 200);
  assert.equal((await game(call("POST", "/api/bug-reports", key, report()), store, github)).status, 401);
  assert.equal(asked.length, 0);
});

test("a key is stored nowhere, only its hash", async () => {
  const store = memory();
  const { key } = await newPlayer(store);
  assert.ok(![...store.all].flat().some((kept) => JSON.stringify(kept).includes(key.slice(5))));
});

test("only the admin key makes, lists and revokes keys", async () => {
  const store = memory();
  const { key, id } = await newPlayer(store);
  for (const bad of ["", key, ADMIN + "x"]) {
    for (const [method, body] of [["GET"], ["POST", { name: "Eve" }], ["DELETE", { id }]] as [string, unknown?][]) {
      assert.equal((await admin(call(method, "/api/admin/keys", bad, body), store, ADMIN)).status, 401);
    }
  }
  // Not set up in Netlify: nobody gets in, whatever they send.
  assert.equal((await admin(call("GET", "/api/admin/keys", ""), store, "")).status, 503);
  const list = (await (await admin(call("GET", "/api/admin/keys", ADMIN), store, ADMIN)).json()) as any;
  assert.deepEqual(list.players.map((p: any) => p.name), ["Ann"]);
});

test("a report becomes an issue with its recording, and notifies nobody", async () => {
  const store = memory();
  const { github, asked } = pretend();
  const { key } = await newPlayer(store);
  const answer = await game(call("POST", "/api/bug-reports", key, report()), store, github, 0);
  assert.equal(answer.status, 201);
  assert.deepEqual(await answer.json(), { number: 7 });
  assert.deepEqual(asked.map(([path]) => path), ["issues", "issues/7/comments", "issues/7/comments"]);
  assert.deepEqual(asked[0]![1].labels, ["in-game bug"]);
  assert.ok(asked[0]![1].body.includes("**Ann**") && !asked[0]![1].body.includes("@someone"));
  assert.equal(asked[2]![1].body, part(2, 2));
});

test("trying again sends only what is missing", async () => {
  const store = memory();
  const { github, asked } = pretend([201, 201, 500]);
  const { key } = await newPlayer(store);
  const send = async (): Promise<number> => (await game(call("POST", "/api/bug-reports", key, report()), store, github, 0)).status;
  assert.equal(await send(), 502);
  asked.length = 0;
  assert.equal(await send(), 201);
  assert.deepEqual(asked, [["issues/7/comments", { body: part(2, 2) }]]);
  assert.equal(await send(), 200);
  assert.equal(asked.length, 1);
});

test("the same report twice at once is filed once", async () => {
  const store = memory();
  const { github, asked } = pretend();
  const { key } = await newPlayer(store);
  const both = await Promise.all([1, 2].map(() => game(call("POST", "/api/bug-reports", key, report()), store, github, 5)));
  assert.deepEqual(both.map((a) => a.status).sort(), [201, 409]);
  assert.equal(asked.filter(([path]) => path === "issues").length, 1);
});

test("a key has a limit a day, others go on", async () => {
  const store = memory();
  const { github } = pretend();
  const { key } = await newPlayer(store);
  const other = await newPlayer(store, "Ben");
  const send = async (who: string, i: number): Promise<number> =>
    (await game(call("POST", "/api/bug-reports", who, report(`report-${1000 + i}`, { comments: [] })), store, github, 0)).status;
  for (let i = 0; i < A_DAY; i++) assert.equal(await send(key, i), 201);
  assert.equal(await send(key, A_DAY), 429);
  assert.equal(await send(other.key, 0), 201);
});

test("anything that isn't a report from the game is turned down", async () => {
  const store = memory();
  const { github, asked } = pretend();
  const { key } = await newPlayer(store);
  const bad = [
    null, "x", report("short"), report("../../keys/x"), report(undefined, { title: "Buy this" }), report(undefined, { body: "x".repeat(60_001) }),
    report(undefined, { comments: ["Buy this"] }), report(undefined, { comments: [part(1, 2)] }), report(undefined, { comments: [part(1, 1) + "\nBuy this"] }),
    report(undefined, { body: "x".repeat(1_600_000) }),
  ];
  for (const data of bad) assert.equal((await game(call("POST", "/api/bug-reports", key, data), store, github)).status, 400);
  assert.equal((await game(call("GET", "/api/else", key), store, github)).status, 404);
  assert.equal(asked.length, 0);
});
