import type { GitHub } from "./github.ts";
import { changeLine, type Kind, type Line, words } from "./inbox.ts";
import { ADMIN } from "./players.ts";
import { type Answer, PREFIXES } from "./reports.ts";
import type { Store } from "./store.ts";
import { say } from "./talk.ts";

/** What David lets out of a report. He sees the words before and can change them; who sent it is never added. */
export interface Choice {
  title: string;
  words: string;
  picture: boolean;
  /** The recording and the other files, the table and what happened last. */
  details: boolean;
}

const LABELS: Record<Kind, string> = { bug: "in-game bug", idea: "in-game idea" };
const FROM_DAVID = "from David";
/** Longer than GitHub and the store may take. */
const BUSY_FOR = 70_000;
const no = (status: number, error: string): Answer => ({ status, body: { error } });
const isPicture = (name: string): boolean => name.endsWith(".webp");

/** Nobody on GitHub gets a notification because a player typed their name. */
const quiet = (text: string): string => text.replaceAll("@", "@\u200b");

export function readChoice(data: any): Choice | null {
  const { title, words, picture, details } = data ?? {};
  if (typeof title !== "string" || title.trim() === "" || title.length > 220 || /[\r\n]/.test(title)) return null;
  if (typeof words !== "string" || words.length > 30_000 || typeof picture !== "boolean" || typeof details !== "boolean") return null;
  return { title: title.trim(), words, picture, details };
}

/** Files a report as an issue, once. Only the files that were chosen get a public address. It counts as approved from then on.
 * `origin`: the server's own address. */
export async function publish(store: Store, github: GitHub, number: number, choice: Choice, origin: string): Promise<Answer> {
  const line = await changeLine(store, number, { busyUntil: Date.now() + BUSY_FOR }, (l) => !l.issue && !l.deleted && !(l.busyUntil && l.busyUntil > Date.now()));
  if (!line) return no(409, "It is published already, or not there any more");
  let done: Partial<Line> = {};
  try {
    const files = line.files.filter((f) => (isPicture(f.name) ? choice.picture : choice.details));
    for (const { name } of files) {
      const data = await store.get(`private/${line.folder}/${name}`, { type: "arrayBuffer" });
      if (!data) return no(502, `${name} is missing`);
      await store.set(`files/${line.folder}/${name}`, data);
    }
    const link = (name: string): string => `${origin}/reports/${line.folder}/${name}`;
    const body = [
      quiet(choice.words),
      ...files.filter((f) => isPicture(f.name)).map((f) => `<img src="${link(f.name)}" height="500" alt="${f.name}">`),
      ...(files.length > 0 ? [`Files: ${files.map((f) => `[${f.name}](${link(f.name)}) (${Math.ceil(f.size / 1000)} KB)`).join(", ")}`] : []),
      ...(choice.details ? [quiet((await words(store, line)).details)] : []),
      `Report ${number}, ${line.by === ADMIN ? "from David" : "from a player, published by David"}.`,
    ].filter((part) => part !== "").join("\n\n");
    const labels = [LABELS[line.kind], ...(line.by === ADMIN ? [FROM_DAVID] : [])];
    const answer = await github("issues", { title: quiet(PREFIXES[line.kind] + choice.title), body, labels });
    if (answer.status !== 201) {
      console.error(`GitHub answered ${answer.status}`);
      return no(502, `GitHub answered ${answer.status}`);
    }
    done = { issue: Number(answer.data.number), ...(line.state === "new" || line.state === "declined" ? { state: "approved" } : {}) };
    await say(store, number, { by: "David", text: `Published as GitHub #${done.issue}`, ...(done.state ? { state: done.state } : {}) });
    return { status: 200, body: { issue: done.issue } };
  } finally {
    await changeLine(store, number, { ...done, busyUntil: 0 });
  }
}
