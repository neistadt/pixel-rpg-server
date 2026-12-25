import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/** Somebody as the place where they signed in knows them. */
export interface Who {
  id: string;
  name: string;
}

/** A place to sign in. Google would be another one of these. */
export interface Provider {
  /** Its page that asks "is that you?" and comes back to `back` with a code. */
  page(back: string, state: string, challenge: string): string;
  /** Who the code stands for. Null if it is no good. */
  who(code: string, back: string, verifier: string): Promise<Who | null>;
}

/** Sign in with GitHub. It is asked for no permission at all (no scope), and what it hands out is used once and forgotten. */
export function gitHubLogin(id: string, secret: string): Provider {
  const ask = async (url: string, init: RequestInit): Promise<any> => {
    const answer = await fetch(url, { ...init, redirect: "error", signal: AbortSignal.timeout(10_000) });
    return answer.ok ? answer.json() : null;
  };
  return {
    page: (back, state, challenge) =>
      "https://github.com/login/oauth/authorize?" +
      new URLSearchParams({ client_id: id, redirect_uri: back, state, code_challenge: challenge, code_challenge_method: "S256" }),
    who: async (code, back, verifier) => {
      const headers = { Accept: "application/json", "User-Agent": "pixel-rpg-server" };
      const form = new URLSearchParams({ client_id: id, client_secret: secret, code, redirect_uri: back, code_verifier: verifier });
      const token = (await ask("https://github.com/login/oauth/access_token", { method: "POST", headers, body: form }))?.access_token;
      if (typeof token !== "string") return null;
      const user = await ask("https://api.github.com/user", { headers: { ...headers, Authorization: `Bearer ${token}` } });
      return Number.isSafeInteger(user?.id) && typeof user.login === "string" ? { id: `github-${user.id}`, name: user.login } : null;
    },
  };
}

export const random = (): string => randomBytes(32).toString("base64url");
export const challenge = (verifier: string): string => createHash("sha256").update(verifier).digest("base64url");

export function same(a: string, b: string): boolean {
  return timingSafeEqual(createHash("sha256").update(a).digest(), createHash("sha256").update(b).digest());
}

/** Notes the server hands to a browser and believes when they come back, because nobody else can sign them. `kind` keeps one
 * sort from passing for another. */
export class Signer {
  readonly #secret: string;

  constructor(secret: string) {
    this.#secret = secret;
  }

  #mark(kind: string, text: string): string {
    return createHmac("sha256", this.#secret).update(`pixel-rpg-server ${kind} ${text}`).digest("base64url");
  }

  sign(kind: string, data: object, seconds: number): string {
    const text = Buffer.from(JSON.stringify({ ...data, until: Date.now() + seconds * 1000 })).toString("base64url");
    return `${text}.${this.#mark(kind, text)}`;
  }

  /** What was signed, or null if it wasn't by us, was for something else, or is too old. */
  open(kind: string, note: string): any {
    const [text = "", mark = ""] = note.split(".");
    if (!same(mark, this.#mark(kind, text))) return null;
    const data = JSON.parse(Buffer.from(text, "base64url").toString());
    return data.until > Date.now() ? data : null;
  }
}

export function cookie(request: Request, name: string): string {
  for (const one of (request.headers.get("cookie") ?? "").split("; ")) if (one.startsWith(name + "=")) return one.slice(name.length + 1);
  return "";
}

/** `__Host-` names can only be set by this very site, over https. */
export const setCookie = (name: string, value: string, seconds: number, site: "Lax" | "Strict"): string =>
  `${name}=${value}; Path=/; Max-Age=${seconds}; Secure; HttpOnly; SameSite=${site}`;
