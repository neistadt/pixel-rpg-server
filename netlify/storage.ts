import { getStore } from "@netlify/blobs";
import type { Context } from "@netlify/functions";
import type { Store } from "../src/store.ts";

/** Previews of pull requests get a store of their own: they never see or change the real players. */
export const storeFor = (context: Context): Store =>
  getStore({ name: context.deploy.context === "production" ? "server" : "server-preview", consistency: "strong" });
