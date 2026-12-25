import type { Config, Context } from "@netlify/functions";
import { admin } from "../../src/app.ts";
import { storeFor } from "../storage.ts";

export default (request: Request, context: Context): Promise<Response> =>
  admin(request, storeFor(context), Netlify.env.get("ADMIN_KEY") ?? "");

export const config: Config = {
  path: "/api/admin/keys",
  rateLimit: { windowLimit: 20, windowSize: 60, aggregateBy: ["ip", "domain"] },
};
