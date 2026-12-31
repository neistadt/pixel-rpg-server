import { randomInt } from "node:crypto";
import { bearer, fingerprint } from "./players.ts";
import type { Store } from "./store.ts";

/** Claude's key: it handles the reports (David, Dec 31, 2026), but doesn't publish or erase them, and doesn't open the players. There is one
 * at most, and only its fingerprint is kept. */
const AT = "claude";
const FORM = /^prpgc_[a-z2-7]{32}$/;

/** Makes a new one, which ends the one before. */
export async function makeKey(store: Store): Promise<string> {
  const key = "prpgc_" + Array.from({ length: 32 }, () => "abcdefghijklmnopqrstuvwxyz234567"[randomInt(32)]).join("");
  await store.setJSON(AT, { print: fingerprint(key), made: new Date().toISOString() });
  return key;
}

export const endKey = (store: Store): Promise<void> => store.delete(AT);

/** When the key there is was made, or null. */
export const keyMade = async (store: Store): Promise<string | null> => (await store.getWithMetadata(AT, { type: "json" }))?.data.made ?? null;

/** Anything that can't be a key is turned away without asking the store. */
export async function isClaude(store: Store, request: Request): Promise<boolean> {
  const key = bearer(request);
  return FORM.test(key) && (await store.getWithMetadata(AT, { type: "json" }))?.data.print === fingerprint(key);
}
