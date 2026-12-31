import type { ReportState } from "./inbox.ts";
import type { Store } from "./store.ts";

/** What became of a report, oldest first: a comment, a new state, or that it was deleted or brought back. */
export interface Entry {
  at: string;
  by: "David" | "Claude";
  text?: string;
  did?: "deleted" | "restored";
  state?: ReportState;
  /** The build that fixed it. */
  build?: number;
}

export const LONGEST_COMMENT = 4000;
const MOST = 500;
const keyOf = (number: number): string => `talk/${number}`;

export const talkOf = async (store: Store, number: number): Promise<Entry[]> => (await store.getWithMetadata(keyOf(number), { type: "json" }))?.data ?? [];
export const endTalk = (store: Store, number: number): Promise<void> => store.delete(keyOf(number));

/** False if there is no more room. */
export async function say(store: Store, number: number, entry: Omit<Entry, "at">): Promise<boolean> {
  for (let i = 0; i < 10; i++) {
    const found = await store.getWithMetadata(keyOf(number), { type: "json" });
    const all: Entry[] = found?.data ?? [];
    if (all.length >= MOST) return false;
    const next = [...all, { at: new Date().toISOString(), ...entry }];
    // Somebody else may have said something in between: then look again.
    if ((await store.setJSON(keyOf(number), next, found?.etag ? { onlyIfMatch: found.etag } : { onlyIfNew: true })).modified) return true;
  }
  throw new Error("The comments kept changing");
}
