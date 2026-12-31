import type { Config, Context } from "@netlify/functions";
import { game } from "../../src/app.ts";
import { storeFor } from "../storage.ts";

export default (request: Request, context: Context): Promise<Response> =>
  game(request, storeFor(context));

// One function for all paths, because every function's rate limit counts towards the plan's few.
export const config: Config = {
  path: ["/api/me", "/api/bug-reports", "/reports/*"],
  rateLimit: { windowLimit: 30, windowSize: 60, aggregateBy: ["ip", "domain"] },
};
