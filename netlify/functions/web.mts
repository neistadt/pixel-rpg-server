import type { Config, Context } from "@netlify/functions";
import { web } from "../../src/app.ts";
import { gitHubLogin, Signer } from "../../src/login.ts";
import { storeFor } from "../storage.ts";

export default async (request: Request, context: Context): Promise<Response> => {
  const id = Netlify.env.get("GITHUB_LOGIN_ID") ?? "", secret = Netlify.env.get("GITHUB_LOGIN_SECRET") ?? "";
  if (id === "" || secret.length < 20) return new Response("Signing in isn't set up in Netlify yet (see the readme)", { status: 503 });
  // A new secret from GitHub signs the admin out as well.
  return web(request, storeFor(context), gitHubLogin(id, secret), new Signer(secret));
};

// Never "/": the first page is a plain file, so that visitors cost nothing.
export const config: Config = {
  path: ["/login", "/login/github", "/login/allow", "/api/admin/players"],
  rateLimit: { windowLimit: 20, windowSize: 60, aggregateBy: ["ip", "domain"] },
};
