import type { GitHub } from "./github.ts";
import { allPlayers, bearer, isAdmin, LONGEST_NAME, makeKey, playerOf, revokeKey } from "./keys.ts";
import { fileReport, LONGEST, readReport } from "./reports.ts";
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

/** For the game, with a player's key: GET /api/me, POST /api/bug-reports. */
export async function game(request: Request, store: Store, github: GitHub, pause?: number): Promise<Response> {
  const player = await playerOf(store, bearer(request));
  if (!player) return wrong(401, "Unknown key");
  const what = `${request.method} ${new URL(request.url).pathname}`;
  if (what === "GET /api/me") return json(200, { name: player.name });
  if (what === "POST /api/bug-reports") {
    const report = readReport(await read(request, LONGEST));
    if (typeof report === "string") return wrong(400, report);
    const answer = await fileReport(report, player, store, github, pause);
    return json(answer.status, answer.body);
  }
  return wrong(404, "Nothing here");
}

/** For the keys page, with the admin key: GET, POST {name} and DELETE {id} on /api/admin/keys. */
export async function admin(request: Request, store: Store, adminKey: string): Promise<Response> {
  if (adminKey.length < 20) return wrong(503, "Set ADMIN_KEY in Netlify to at least 20 characters");
  if (!isAdmin(bearer(request), adminKey)) return wrong(401, "Wrong admin key");
  if (request.method === "GET") return json(200, { players: await allPlayers(store) });
  const data = await read(request, 1000);
  if (request.method === "POST") {
    const name = typeof data?.name === "string" ? data.name.replace(/[^\p{L}\p{N} ._-]/gu, "").trim().slice(0, LONGEST_NAME) : "";
    return name === "" ? wrong(400, "Who is it for?") : json(201, await makeKey(store, name));
  }
  if (request.method === "DELETE") return (await revokeKey(store, String(data?.id))) ? json(200, {}) : wrong(404, "No such key");
  return wrong(405, "Not that way");
}
