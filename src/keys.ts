import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { Store } from "./store.ts";

/** Somebody who may use the server. Their key itself is never stored, only its hash, which is their id. */
export interface Player {
  id: string;
  name: string;
  made: string;
  revoked: boolean;
}

/** How every player's key begins: the game tells them from GitHub's by it. */
export const BEGINS = "prpg_";
const FORM = /^prpg_[a-z2-7]{32}$/;
const LETTERS = "abcdefghijklmnopqrstuvwxyz234567";
export const LONGEST_NAME = 40;

const hash = (text: string): string => createHash("sha256").update(text).digest("hex");

/** 160 random bits. */
function newKey(): string {
  let bits = 0, value = 0, out = "";
  for (const byte of randomBytes(20)) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out += LETTERS[(value >> bits) & 31];
    }
    value &= (1 << bits) - 1;
  }
  return BEGINS + out;
}

/** The key in "Authorization: Bearer <key>", or "". */
export function bearer(request: Request): string {
  return /^Bearer (\S+)$/.exec(request.headers.get("authorization") ?? "")?.[1] ?? "";
}

export async function playerOf(store: Store, key: string): Promise<Player | null> {
  if (!FORM.test(key)) return null;
  const found = await store.getWithMetadata(`keys/${hash(key)}`, { type: "json" });
  const player = found?.data as Player | undefined;
  return player && !player.revoked ? player : null;
}

/** The key is in the answer and nowhere else. */
export async function makeKey(store: Store, name: string): Promise<{ key: string; player: Player }> {
  const key = newKey();
  const player: Player = { id: hash(key), name, made: new Date().toISOString(), revoked: false };
  await store.setJSON(`keys/${player.id}`, player, { onlyIfNew: true });
  return { key, player };
}

export async function revokeKey(store: Store, id: string): Promise<boolean> {
  if (!/^[0-9a-f]{64}$/.test(id)) return false;
  const found = await store.getWithMetadata(`keys/${id}`, { type: "json" });
  if (!found) return false;
  await store.setJSON(`keys/${id}`, { ...found.data, revoked: true });
  return true;
}

export async function allPlayers(store: Store): Promise<Player[]> {
  const { blobs } = await store.list({ prefix: "keys/" });
  const found = await Promise.all(blobs.map((b) => store.getWithMetadata(b.key, { type: "json" })));
  return found.flatMap((f) => (f ? [f.data as Player] : [])).sort((a, b) => a.made.localeCompare(b.made));
}

/** Takes as long whether or not the beginning is right. */
export function isAdmin(key: string, adminKey: string): boolean {
  return timingSafeEqual(createHash("sha256").update(key).digest(), createHash("sha256").update(adminKey).digest());
}

/** Counts one more of `what` today for this player. False if that is over `most`. */
export async function underLimit(store: Store, player: Player, what: string, most: number, now = new Date()): Promise<boolean> {
  const at = `uses/${player.id}/${what}/${now.toISOString().slice(0, 10)}`;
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
