import type { GitHub } from "./github.ts";
import { type Player, underLimit } from "./players.ts";
import type { Store } from "./store.ts";

/** A bug report as the game writes it (`BugReport` in the pixel-rpg repository). */
export interface Report {
  /** Made up by the game, the same whenever it tries again, so that nothing is filed twice. */
  id: string;
  title: string;
  body: string;
  /** The recording as text, in parts GitHub takes as comments. */
  comments: string[];
}

export const TITLE_PREFIX = "[Bug] ";
export const LABEL = "in-game bug";
export const A_DAY = 30;
/** A whole request, in characters: a report with its recording is about 270 thousand. */
export const LONGEST = 1_500_000;
const MOST_PARTS = 12;
/** Longer than the server may take for one report: after that somebody else can go on with it. */
const BUSY_FOR = 70_000;
const PART = /^<!-- pixel-rpg recording (\d+)\/(\d+) -->\n<details><summary>Recording, part \d+ of \d+<\/summary>\n\n```\n[A-Za-z0-9+/=]{1,60000}\n```\n\n<\/details>$/;

/** How far a report came. */
interface Progress {
  number: number;
  commented: number;
  done: boolean;
  busyUntil: number;
}

export type Answer = { status: number; body: Record<string, unknown> };
const no = (status: number, error: string): Answer => ({ status, body: { error } });

/** The report in a request's JSON, or what is wrong with it. */
export function readReport(data: any): Report | string {
  if (typeof data !== "object" || data === null) return "Not a report";
  const { id, title, body, comments } = data;
  if (typeof id !== "string" || !/^[A-Za-z0-9-]{8,64}$/.test(id)) return "Bad id";
  if (typeof title !== "string" || !title.startsWith(TITLE_PREFIX) || title.length > 220 || /[\r\n]/.test(title)) return "Bad title";
  if (typeof body !== "string" || body.length > 60_000) return "Bad text";
  if (!Array.isArray(comments) || comments.length > MOST_PARTS) return "Bad recording";
  for (const [i, part] of comments.entries()) {
    const found = typeof part === "string" ? PART.exec(part) : null;
    if (!found || Number(found[1]) !== i + 1 || Number(found[2]) !== comments.length) return "Bad recording";
  }
  return { id, title, body, comments };
}

/** Nobody on GitHub gets a notification because a player typed their name. */
const quiet = (text: string): string => text.replaceAll("@", "@\u200b");

/** Files the report, or what is left of it. */
export async function fileReport(report: Report, player: Player, store: Store, github: GitHub, pause = 1000): Promise<Answer> {
  const at = `reports/${player.id}/${report.id}`;
  const found = await store.getWithMetadata(at, { type: "json" });
  let progress: Progress = found?.data ?? { number: 0, commented: 0, done: false, busyUntil: 0 };
  if (progress.done) return { status: 200, body: { number: progress.number } };
  if (progress.busyUntil > Date.now()) return no(409, "This report is being sent already");
  if (!found && !(await underLimit(store, player, "reports", A_DAY))) return no(429, `No more than ${A_DAY} reports a day`);
  progress = { ...progress, busyUntil: Date.now() + BUSY_FOR };
  const claimed = await store.setJSON(at, progress, found?.etag ? { onlyIfMatch: found.etag } : { onlyIfNew: true });
  if (!claimed.modified) return no(409, "This report is being sent already");

  const keep = (): Promise<unknown> => store.setJSON(at, progress);
  try {
    if (progress.number === 0) {
      const body = `${quiet(report.body)}\n\nReported by **${quiet(player.name)}**, through the server.`;
      const answer = await github("issues", { title: quiet(report.title), body, labels: [LABEL] });
      if (answer.status !== 201) return refused(answer.status);
      progress.number = Number(answer.data.number);
      await keep();
    }
    while (progress.commented < report.comments.length) {
      await new Promise((go) => setTimeout(go, pause));
      const answer = await github(`issues/${progress.number}/comments`, { body: report.comments[progress.commented] });
      if (answer.status !== 201) return refused(answer.status);
      progress.commented++;
      await keep();
    }
    progress.done = true;
    return { status: 201, body: { number: progress.number } };
  } catch (error) {
    console.error("GitHub could not be reached", error);
    return no(502, "GitHub could not be reached");
  } finally {
    progress.busyUntil = 0;
    await keep();
  }
}

function refused(status: number): Answer {
  console.error(`GitHub answered ${status}`);
  return no(502, `GitHub answered ${status}`);
}
