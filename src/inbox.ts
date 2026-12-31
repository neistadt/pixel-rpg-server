import type { Player } from "./players.ts";
import type { Report } from "./reports.ts";
import type { Store } from "./store.ts";

export type Kind = "bug" | "idea";
export const STATES = ["new", "approved", "declined", "done"] as const;
export type ReportState = (typeof STATES)[number];

/** One line of the reports page. David's own reports have an `issue` on GitHub, where all the rest of them is. Everybody else's have a
 * `number` and are kept here: the words in words/<folder>, the files in private/<folder>/. No link leads there. */
export interface Line {
  number?: number;
  issue?: number;
  folder: string;
  kind: Kind;
  title: string;
  /** The player's id: their name may change. */
  by: string;
  made: string;
  build: number;
  state: ReportState;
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

const lineFor = (report: Report, player: Player, folder: string): Line => ({
  folder, kind: report.kind, title: report.title, by: player.id, made: new Date().toISOString(),
  build: Number(/^\| Build \| (\d{1,9}) \|$/m.exec(report.body)?.[1] ?? 0), state: "new",
  files: report.files.map((f) => ({ name: f.name, size: f.data.length })),
});

/** Keeps a private report. Returns its number, the same one if it is here already. */
export async function keep(store: Store, report: Report, player: Player, folder: string): Promise<number> {
  await Promise.all([
    store.setJSON(`words/${folder}`, report.body),
    ...report.files.map((f) => store.set(`private/${folder}/${f.name}`, f.data.buffer)),
  ]);
  return update(store, (inbox) => {
    const here = inbox.lines.find((l) => l.folder === folder)?.number;
    if (here) return here;
    inbox.lines.push({ number: ++inbox.last, ...lineFor(report, player, folder) });
    return inbox.last;
  });
}

/** Remembers that a report became an issue. */
export const note = (store: Store, report: Report, player: Player, folder: string, issue: number): Promise<void> =>
  update(store, (inbox) => void inbox.lines.push({ issue, ...lineFor(report, player, folder) }));

export const words = async (store: Store, line: Line): Promise<string> =>
  String((await store.getWithMetadata(`words/${line.folder}`, { type: "json" }))?.data ?? "");

/** False if there is no such private report. */
export const setState = (store: Store, number: number, state: ReportState): Promise<boolean> =>
  update(store, (inbox) => {
    const line = inbox.lines.find((l) => l.number === number);
    if (line) line.state = state;
    return line !== undefined;
  });

/** Its words and files go first: if that fails the line is still there to try again. */
export async function remove(store: Store, number: number): Promise<boolean> {
  const line = await lineOf(store, number);
  if (!line) return false;
  await Promise.all([`words/${line.folder}`, ...line.files.map((f) => `private/${line.folder}/${f.name}`)].map((key) => store.delete(key)));
  await update(store, (inbox) => void (inbox.lines = inbox.lines.filter((l) => l.number !== number)));
  return true;
}
