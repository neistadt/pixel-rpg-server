import { createHash } from "node:crypto";
import { keep, type Kind } from "./inbox.ts";
import { type Player, underLimit } from "./players.ts";
import type { Store } from "./store.ts";

/** Something that goes along with a report: the screen, the recording, the game's state... */
export interface File {
  name: string;
  data: Uint8Array<ArrayBuffer>;
}

/** A bug report or an idea as the game writes it (`BugReport` in the pixel-rpg repository). */
export interface Report {
  /** Made up by the game, the same whenever it tries again, so that nothing is filed twice. */
  id: string;
  kind: Kind;
  /** Without its prefix. */
  title: string;
  /** Has a line FILES where the picture and the links go. */
  body: string;
  files: File[];
}

export const PREFIXES: Record<Kind, string> = { bug: "[Bug] ", idea: "[Idea] " };
export const A_DAY = 30;
export const FILES = "<!-- files -->";
/** A whole request, in characters: a report with its files is about 400 thousand. Netlify takes 6 million. */
export const LONGEST = 4_000_000;
const MOST_FILES = 8;
export const NAME = /^[a-z0-9_-]{1,40}\.(webp|run|json|txt)$/;
/** Nothing that a browser would run. */
export const TYPES: Record<string, string> = {
  webp: "image/webp", run: "application/octet-stream", json: "text/plain; charset=utf-8", txt: "text/plain; charset=utf-8",
};
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;
/** Longer than the server may take for one report: after that somebody else can go on with it. */
const BUSY_FOR = 70_000;
/** Build 1405 still sent the recording as the text of comments for GitHub. */
const PART = /^<!-- pixel-rpg recording (\d+)\/(\d+) -->\n<details><summary>Recording, part \d+ of \d+<\/summary>\n\n```\n([A-Za-z0-9+/=]{1,60000})\n```\n\n<\/details>$/;
const IN_COMMENTS = /The last \d+ seconds and the world around the hero are in the comments below[^\n]*/;

/** How far a report came. */
interface Progress {
  number: number;
  busyUntil: number;
}

export type Answer = { status: number; body: Record<string, unknown> };
const no = (status: number, error: string): Answer => ({ status, body: { error } });

/** The report in a request's JSON, or what is wrong with it. */
export function readReport(data: any): Report | string {
  if (typeof data !== "object" || data === null) return "Not a report";
  const { id, title } = data;
  let { body, files } = data;
  if (typeof id !== "string" || !/^[A-Za-z0-9-]{8,64}$/.test(id)) return "Bad id";
  if (typeof title !== "string" || title.length > 220 || /[\r\n]/.test(title)) return "Bad title";
  const kind = (Object.keys(PREFIXES) as Kind[]).find((k) => title.startsWith(PREFIXES[k]));
  if (!kind) return "Bad title";
  if (typeof body !== "string" || body.length > 60_000) return "Bad text";
  if (Array.isArray(data.comments)) {
    const parts = data.comments.map((part: unknown) => (typeof part === "string" ? PART.exec(part) : null));
    if (parts.some((p: RegExpExecArray | null, i: number) => !p || Number(p[1]) !== i + 1 || Number(p[2]) !== parts.length)) return "Bad recording";
    files = parts.length > 0 ? { "bug.run": parts.map((p: RegExpExecArray) => p[3]).join("") } : {};
    body = body.replace(IN_COMMENTS, FILES);
  }
  if (typeof files !== "object" || files === null || Object.keys(files).length > MOST_FILES) return "Bad files";
  const read: File[] = [];
  for (const [name, text] of Object.entries(files)) {
    if (!NAME.test(name) || typeof text !== "string" || !BASE64.test(text)) return "Bad files";
    const bytes = Buffer.from(text, "base64");
    if (name.endsWith(".webp") && (bytes.toString("latin1", 0, 4) !== "RIFF" || bytes.toString("latin1", 8, 12) !== "WEBP")) return "Bad picture";
    read.push({ name, data: new Uint8Array(bytes) });
  }
  return { id, kind, title: title.slice(PREFIXES[kind].length), body, files: read };
}

/** The folder of a report's files: the same when it is sent again, and it says nothing about who sent it. */
const folderOf = (player: Player, report: Report): string => createHash("sha256").update(`${player.id}/${report.id}`).digest("hex").slice(0, 32);

/** A file of a published report, for whoever has its link: the issues are public too. It never changes, so Netlify's cache keeps it and hardly
 * ever has to ask here again. */
export async function showFile(path: string, store: Store): Promise<Response> {
  // Addresses that somebody just tries out never get to the store.
  const [, folder = "", name = ""] = /^\/reports\/([0-9a-f]{32})\/([^/]+)$/.exec(path) ?? [];
  const data = NAME.test(name) ? await store.get(`files/${folder}/${name}`, { type: "arrayBuffer" }) : null;
  if (!data) return new Response("Nothing here", { status: 404, headers: { "Cache-Control": "no-store" } });
  return new Response(data, {
    headers: {
      "Content-Type": TYPES[name.slice(name.lastIndexOf(".") + 1)]!,
      "Cache-Control": "public, max-age=31536000, immutable",
      "Netlify-CDN-Cache-Control": "public, durable, max-age=31536000, immutable",
      // Whatever is put behind a question mark is the same file.
      "Netlify-Vary": "query=none",
      // Nor does a release change it.
      "Netlify-Cache-ID": "report-files",
      "Content-Security-Policy": "default-src 'none'; sandbox",
      "X-Content-Type-Options": "nosniff",
      "X-Robots-Tag": "noindex",
    },
  });
}

/** Keeps the report and its files, unless that was done before. Nothing leaves this server until David publishes it (publish.ts). */
export async function fileReport(report: Report, player: Player, store: Store): Promise<Answer> {
  const at = `reports/${player.id}/${report.id}`;
  const found = await store.getWithMetadata(at, { type: "json" });
  const progress: Progress = found?.data ?? { number: 0, busyUntil: 0 };
  if (progress.number > 0) return { status: 200, body: { number: progress.number } };
  if (progress.busyUntil > Date.now()) return no(409, "This report is being sent already");
  if (!found && !(await underLimit(store, player, "reports", A_DAY))) return no(429, `No more than ${A_DAY} reports a day`);
  const claimed = await store.setJSON(at, { number: 0, busyUntil: Date.now() + BUSY_FOR } satisfies Progress, found?.etag ? { onlyIfMatch: found.etag } : { onlyIfNew: true });
  if (!claimed.modified) return no(409, "This report is being sent already");

  let number = 0;
  try {
    number = await keep(store, report, player, folderOf(player, report));
    return { status: 201, body: { number } };
  } catch (error) {
    console.error("The report could not be kept", error);
    return no(502, "The report could not be kept");
  } finally {
    await store.setJSON(at, { number, busyUntil: 0 } satisfies Progress);
  }
}
