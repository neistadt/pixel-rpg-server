import { createHash } from "node:crypto";
import { LETTERS, type Who } from "./login.ts";
import type { Store } from "./store.ts";

export type State = "waiting" | "approved" | "blocked";

/** Somebody who signed in from the game. Whoever signs in with something else later can still be the same player. */
export interface Player {
  /** Where they signed in and their number there, like github-123: unlike names and addresses it never changes. invite-123 if David
   * added them himself ([makeInvite] in invites.ts). */
  id: string;
  /** What they are called there. */
  name: string;
  /** What David calls them. */
  nickname?: string;
  state: State;
  made: string;
  /** Passes from before this don't count any more. */
  passesFrom?: string;
  /** David gave them the game's tools for testing (TUNE and the like). He has them himself anyway. */
  tools?: boolean;
}

/** What lets one phone in. The phone makes it up; the server only ever keeps its fingerprint, as the name of this. */
interface Pass {
  player: string;
  made: string;
  /** Day it was last used, or made. */
  used: string;
}

/** Days without use after which a pass has run out. */
export const UNUSED = 90;

/** David on GitHub. In the code, so that nothing that is stored can make somebody else the admin. */
export const ADMIN = "github-35015896";
const FORM = /^prpg_[a-z2-7]{32}$/;

export const nameOf = (player: Player): string => player.nickname ?? (player.id === ADMIN ? "David" : player.name);

/** Does the game show this player its tools for testing? It asks when somebody signs in and learns it again with every report. */
export const hasTools = (player: Player): boolean => player.state === "approved" && (player.id === ADMIN || player.tools === true);

const day = (time: Date): string => time.toISOString().slice(0, 10);
export const fingerprint = (pass: string): string => createHash("sha256").update(pass).digest("hex");
export const isFingerprint = (text: unknown): text is string => typeof text === "string" && /^[0-9a-f]{64}$/.test(text);

/** The four letters that the game shows for its pass too (`ReportPass.code` there). */
export const code = (print: string): string => [0, 2, 4, 6].map((i) => LETTERS[parseInt(print.slice(i, i + 2), 16) & 31]).join("");

/** The pass in "Authorization: Bearer <pass>", or "". */
export function bearer(request: Request): string {
  return /^Bearer (\S+)$/.exec(request.headers.get("authorization") ?? "")?.[1] ?? "";
}

export const playerAt = async (store: Store, id: string): Promise<{ data: Player; etag?: string } | null> =>
  store.getWithMetadata(`players/${id}`, { type: "json" });

/** Who a pass belongs to, whatever their state. Anything that can't be a pass is turned away without asking the store. */
export async function playerOf(store: Store, pass: string, now = new Date()): Promise<Player | null> {
  if (!FORM.test(pass)) return null;
  const at = `passes/${fingerprint(pass)}`;
  const found = await store.getWithMetadata(at, { type: "json" });
  if (!found) return null;
  const kept = found.data as Pass, today = day(now);
  if (kept.used < day(new Date(now.getTime() - UNUSED * 24 * 3600 * 1000))) return null;
  const player = (await playerAt(store, kept.player))?.data;
  if (!player || kept.made < (player.passesFrom ?? "")) return null;
  // Once a day is enough. If another request was faster, it wrote the same.
  if (kept.used < today) await store.setJSON(at, { ...kept, used: today } satisfies Pass, { onlyIfMatch: found.etag! });
  return player;
}

/** Lets the phone with this pass in as `who`. Null if the pass is somebody else's already. */
export async function addPass(store: Store, who: Who, print: string): Promise<Player | null> {
  const made = new Date().toISOString();
  const fresh: Player = { id: who.id, name: who.name, state: who.id === ADMIN ? "approved" : "waiting", made };
  await store.setJSON(`players/${who.id}`, fresh, { onlyIfNew: true });
  const player = (await change(store, who.id, { name: who.name }))!;
  if (player.state === "blocked") return player;
  const kept = await store.setJSON(`passes/${print}`, { player: who.id, made, used: made.slice(0, 10) } satisfies Pass, { onlyIfNew: true });
  if (kept.modified) return player;
  // The button tapped twice.
  const found = await store.getWithMetadata(`passes/${print}`, { type: "json" });
  return (found?.data as Pass | undefined)?.player === who.id ? player : null;
}

/** Null if there is no such player. */
export async function change(store: Store, id: string, to: Partial<Omit<Player, "id">>): Promise<Player | null> {
  for (let i = 0; i < 5; i++) {
    const found = await playerAt(store, id);
    if (!found) return null;
    const player = { ...found.data, ...to };
    if (JSON.stringify(player) === JSON.stringify(found.data)) return player;
    // Somebody else may have changed them in between: then look again.
    if ((await store.setJSON(`players/${id}`, player, { onlyIfMatch: found.etag! })).modified) return player;
  }
  throw new Error("The player kept changing");
}

export async function allPlayers(store: Store): Promise<Player[]> {
  const { blobs } = await store.list({ prefix: "players/" });
  const found = await Promise.all(blobs.map((b) => store.getWithMetadata(b.key, { type: "json" })));
  return found.flatMap((f) => (f ? [f.data as Player] : [])).sort((a, b) => b.made.localeCompare(a.made));
}

/** Counts one more of `what` today for this player. False if that is over `most`. */
export async function underLimit(store: Store, player: Player, what: string, most: number, now = new Date()): Promise<boolean> {
  const at = `uses/${player.id}/${what}/${day(now)}`;
  for (let i = 0; i < 5; i++) {
    const found = await store.getWithMetadata(at, { type: "json" });
    const count = Number(found?.data ?? 0);
    if (count >= most) return false;
    // Somebody else may have counted in between: then look again.
    const kept = await store.setJSON(at, count + 1, found?.etag ? { onlyIfMatch: found.etag } : { onlyIfNew: true });
    if (kept.modified) return true;
  }
  return false;
}
