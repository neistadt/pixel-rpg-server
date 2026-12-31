/** What the server remembers. Netlify Blobs in real life (its Store fits this), a Map in the tests. */
export interface Store {
  getWithMetadata(key: string, options: { type: "json" }): Promise<{ data: any; etag?: string } | null>;
  setJSON(key: string, data: unknown, options?: { onlyIfNew: true } | { onlyIfMatch: string }): Promise<{ modified: boolean; etag?: string }>;
  /** Files. */
  get(key: string, options: { type: "arrayBuffer" }): Promise<ArrayBuffer | null>;
  set(key: string, data: ArrayBuffer): Promise<unknown>;
  delete(key: string): Promise<void>;
  list(options: { prefix: string }): Promise<{ blobs: { key: string }[] }>;
}
