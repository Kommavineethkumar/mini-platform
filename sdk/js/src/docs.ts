type DocumentCaller = {
  cap<T = unknown>(capability: string, op: string, args?: unknown): Promise<T>;
};

/** Select candidate keys from a declared document collection. Re-read the values and check the full query.
 * `undefined` means the host has no usable index for these terms and the caller should search its storage directly.
 * The host returns keys in storage order. An empty array is a complete answer.
 */
export async function indexedSearchKeys(
  caller: DocumentCaller,
  collection: string,
  terms: readonly string[],
  expectedWorkspace?: string,
): Promise<string[] | undefined> {
  let term = "";
  for (const word of terms) {
    if (word.length >= 3 && word.length <= 256 && word.length > term.length && !/[^!-~]/.test(word)) term = word;
  }
  if (!term) return undefined;

  try {
    const args = expectedWorkspace === undefined ? { collection, term } : { collection, term, expectedWorkspace };
    const result = await caller.cap<{ keys?: string[] | null }>("storage.docs", "search", args);
    const keys = result?.keys;
    return Array.isArray(keys) && keys.every((key) => typeof key === "string") ? keys : undefined;
  } catch (error) {
    if (missingDocsOp(error, "search")) return undefined;
    throw error;
  }
}

export type DocumentOrder = "pinnedFirst" | "updated" | "pinnedOnly";

type DocumentListRow = { key: string; pinned: boolean; updatedAt: number };

/** Notes in index order, including cutoff ties, and the total for the filter.
 * Check each row's rank when fetching its value. `undefined` requests a storage scan.
 */
export async function indexedDocumentList(
  caller: DocumentCaller,
  order: DocumentOrder,
  limit: number,
): Promise<{ rows: DocumentListRow[]; total: number } | undefined> {
  try {
    const result = await caller.cap<{ rows?: DocumentListRow[] | null; total?: number | null }>(
      "storage.docs", "list", { collection: "notes", order, limit },
    );
    const { rows, total } = result ?? {};
    if (!Array.isArray(rows) || rows.length > 500 || typeof total !== "number" || !Number.isSafeInteger(total)
        || total < rows.length || rows.length < Math.min(limit, total)
        || !rows.every((row) => row && typeof row.key === "string" && row.key.startsWith("note:")
          && typeof row.pinned === "boolean" && Number.isFinite(row.updatedAt)
          && (order !== "pinnedOnly" || row.pinned))
        || new Set(rows.map((row) => row.key)).size !== rows.length) return undefined;
    return { rows, total };
  } catch (error) {
    if (missingDocsOp(error, "list")) return undefined;
    throw error;
  }
}

function missingDocsOp(error: unknown, op: "search" | "list"): boolean {
  const message = error instanceof Error ? error.message : "";
  return message === "Unknown capability storage.docs."
    || message.startsWith(`Unknown capability op storage.docs/${op}`)
    || message === `storage.docs has no operation ${op}.`;
}
