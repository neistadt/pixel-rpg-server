import { randomInt } from "node:crypto";
import { LETTERS, same, type Signer } from "./login.ts";
import { type Player, playerAt } from "./players.ts";
import type { Store } from "./store.ts";

/** A code that David gives to somebody he added himself, for one phone. For players without an account that can sign in. Twelve letters:
 * six made up, and six that only the server can work out from those, so that guesses never get to the store. */
interface Invite {
  player: string;
  until: string;
  /** The fingerprint of the pass it let in. */
  used?: string;
}

export const A_WEEK = 7 * 24 * 3600;
const KIND = "invite";

/** Somebody without an account anywhere: approved from the start, since David made them. */
export async function addPlayer(store: Store, name: string): Promise<Player> {
  const player: Player = { id: `invite-${randomInt(1e9, 1e10)}`, name, state: "approved", made: new Date().toISOString() };
  if (!(await store.setJSON(`players/${player.id}`, player, { onlyIfNew: true })).modified) throw new Error("That number is taken");
  return player;
}

export async function makeInvite(store: Store, signer: Signer, player: string): Promise<string> {
  const first = Array.from({ length: 6 }, () => LETTERS[randomInt(32)]).join("");
  const invite: Invite = { player, until: new Date(Date.now() + A_WEEK * 1000).toISOString() };
  if (!(await store.setJSON(`invites/${first}`, invite, { onlyIfNew: true })).modified) throw new Error("That code is taken");
  return (first + signer.letters(KIND, first)).replace(/(....)(?=.)/g, "$1-");
}

/** The first half of a code as somebody typed it, or null if it isn't one of ours. */
export function readInvite(signer: Signer, typed: string): string | null {
  const code = typed.toUpperCase().replace(/[\s-]/g, "");
  if (code.length !== 12 || [...code].some((c) => !LETTERS.includes(c))) return null;
  const first = code.slice(0, 6);
  return same(code.slice(6), signer.letters(KIND, first)) ? first : null;
}

const open = async (store: Store, first: string): Promise<{ data: Invite; etag?: string } | null> => {
  const found = await store.getWithMetadata(`invites/${first}`, { type: "json" });
  return found && found.data.until > new Date().toISOString() ? found : null;
};

/** Whom the code is for, if it is still good. */
export async function invited(store: Store, first: string): Promise<Player | null> {
  const invite = (await open(store, first))?.data;
  return invite && !invite.used ? ((await playerAt(store, invite.player))?.data ?? null) : null;
}

/** Uses the code up for the pass `print`. The button may be tapped twice. */
export async function spend(store: Store, first: string, print: string): Promise<boolean> {
  const found = await open(store, first);
  if (!found) return false;
  if (found.data.used) return found.data.used === print;
  return (await store.setJSON(`invites/${first}`, { ...found.data, used: print } satisfies Invite, { onlyIfMatch: found.etag! })).modified;
}
