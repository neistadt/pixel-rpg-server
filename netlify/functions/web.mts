import type { Config, Context } from "@netlify/functions";
import { web } from "../../src/app.ts";
import { gitHubLogin, googleLogin, Signer } from "../../src/login.ts";
import { storeFor } from "../storage.ts";

export default async (request: Request, context: Context): Promise<Response> => {
  const id = Netlify.env.get("GITHUB_LOGIN_ID") ?? "", secret = Netlify.env.get("GITHUB_LOGIN_SECRET") ?? "";
  if (id === "" || secret.length < 20) return new Response("Signing in isn't set up in Netlify yet (see the readme)", { status: 503 });
  const googleId = Netlify.env.get("GOOGLE_LOGIN_ID") ?? "", googleSecret = Netlify.env.get("GOOGLE_LOGIN_SECRET") ?? "";
  const google = googleId !== "" && googleSecret !== "" ? googleLogin(googleId, googleSecret) : undefined;
  // A new secret from GitHub signs the admin out as well, and ends the codes that weren't used yet.
  return web(request, storeFor(context), { github: gitHubLogin(id, secret), google }, new Signer(secret));
};

// Never "/": the first page is a plain file, so that visitors cost nothing.
export const config: Config = {
  path: ["/login", "/login/github", "/login/google", "/login/code", "/login/allow", "/api/admin/players", "/api/admin/key", "/api/reports", "/api/reports/*"],
  rateLimit: { windowLimit: 60, windowSize: 60, aggregateBy: ["ip", "domain"] },
};
