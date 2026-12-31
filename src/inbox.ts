import { ADMIN, type Player } from "./players.ts";
import { FILES, type Report } from "./reports.ts";
import type { Store } from "./store.ts";
import { endTalk } from "./talk.ts";

export type Kind = "bug" | "idea";
/** "fixed": in a build, and he hasn't seen it yet; "done": he has. */
export const STATES = ["new", "approved", "progress", "fixed", "done", "declined"] as const;
export type ReportState = (typeof STATES)[number];

/** One line of the reports page. The words are in words/<folder>, the files in private/<folder>/. No link leads there. */
export interface Line {
  number: number;
  /** On GitHub, if David published it. */
  issue?: number;
  /** Until then it is being published (ms). */
  busyUntil?: number;
  folder: string;
  kind: Kind;
  title: string;
  /** The player's id: their name may change. */
  by: string;
  made: string;
  build: number;
  state: ReportState;
  /** The build that has it, once it is fixed. */
  fixedIn?: number;
  /** When it was deleted. */
  deleted?: string;
  files: { name: string; size: number }[];
}

/** All lines in one place, so that opening the page reads one thing and not one for each report. */
interface Inbox {
  /** The last number given away. Deleted ones aren't used again. */
  last: number;
  lines: Line[];
}
const AT = "inbox";

const read = async (store: Store): Promise<{ data: Inbox; etag?: string }> =>
  (await store.getWithMetadata(AT, { type: "json" })) ?? { data: { last: 0, lines: [] } };

export const allLines = async (store: Store): Promise<Line[]> => (await read(store)).data.lines;
export const lineOf = async (store: Store, number: number): Promise<Line | undefined> => (await allLines(store)).find((l) => l.number === number);

async function update<T>(store: Store, how: (inbox: Inbox) => T): Promise<T> {
  for (let i = 0; i < 10; i++) {
    const { data, etag } = await read(store);
    const said = how(data);
    // Somebody else may have changed it in between: then look again.
    if ((await store.setJSON(AT, data, etag ? { onlyIfMatch: etag } : { onlyIfNew: true })).modified) return said;
  }
  throw new Error("The inbox kept changing");
}

/** Keeps a report. David's own need no approval. Returns its number, the same one if it is here already. */
export async function keep(store: Store, report: Report, player: Player, folder: string): Promise<number> {
  await Promise.all([
    store.setJSON(`words/${folder}`, report.body),
    ...report.files.map((f) => store.set(`private/${folder}/${f.name}`, f.data.buffer)),
  ]);
  return update(store, (inbox) => {
    const here = inbox.lines.find((l) => l.folder === folder)?.number;
    if (here) return here;
    inbox.lines.push({
      number: ++inbox.last, folder, kind: report.kind, title: report.title, by: player.id, made: new Date().toISOString(),
      build: Number(/^\| Build \| (\d{1,9}) \|$/m.exec(report.body)?.[1] ?? 0), state: player.id === ADMIN ? "approved" : "new",
      files: report.files.map((f) => ({ name: f.name, size: f.data.length })),
    });
    return inbox.last;
  });
}

/** What the player wrote, and what the game added below it: a table, and what happened last. */
export async function words(store: Store, line: Line): Promise<{ words: string; details: string }> {
  const body = String((await store.getWithMetadata(`words/${line.folder}`, { type: "json" }))?.data ?? "").replace(FILES, "");
  const at = body.lastIndexOf("\n| | |\n");
  return at < 0 ? { words: body.trim(), details: "" } : { words: body.slice(0, at).trim(), details: body.slice(at).trim() };
}

/** Changes a line if `may` says so. Returns it as it was, or undefined if it isn't there or may not. */
export const changeLine = (store: Store, number: number, to: Partial<Line>, may: (line: Line) => boolean = () => true): Promise<Line | undefined> =>
  update(store, (inbox) => {
    const line = inbox.lines.find((l) => l.number === number);
    if (!line || !may(line)) return undefined;
    const before = { ...line };
    Object.assign(line, to);
    return before;
  });

/** Days that a deleted report can still be brought back. */
export const IN_BIN = 30;

/** Deletes a report so that it can be brought back. False if there is none. */
export const bin = async (store: Store, number: number): Promise<boolean> =>
  (await changeLine(store, number, { deleted: new Date().toISOString() }, (l) => !l.deleted)) !== undefined;
export const unbin = async (store: Store, number: number): Promise<boolean> => (await changeLine(store, number, { deleted: undefined }, (l) => l.deleted !== undefined)) !== undefined;

/** Leaves nothing of a deleted report. Its words and files go first: if that fails the line is still there to try again. What was
 * published stays public. */
export async function erase(store: Store, number: number): Promise<boolean> {
  const line = await lineOf(store, number);
  if (!line?.deleted) return false;
  await Promise.all([`words/${line.folder}`, ...line.files.map((f) => `private/${line.folder}/${f.name}`)].map((key) => store.delete(key)));
  await endTalk(store, number);
  await update(store, (inbox) => void (inbox.lines = inbox.lines.filter((l) => l.number !== number)));
  return true;
}

/** Erases what was deleted long ago. Whoever opens the list next does it, so nothing has to run on its own. */
export async function eraseOld(store: Store, now = new Date()): Promise<void> {
  const until = new Date(now.getTime() - IN_BIN * 24 * 3600 * 1000).toISOString();
  for (const line of await allLines(store)) if (line.deleted && line.deleted < until) await erase(store, line.number);
}
