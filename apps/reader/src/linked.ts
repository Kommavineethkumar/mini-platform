// "Linked items" for the PDF in front (developer/linked-items.md): a PDF of this workspace goes by the key of its record in the library,
// which is as short for a long path as for a short one. One picked from the computer, the sample and a review have no record, and no key.
import { useEffect } from "preact/hooks";
import { mini, type MiniShared } from "@mini/sdk";
import { mineKey } from "@mini/sdk/linked";
import { docKey, type DocRecord } from "./core";
import { storage } from "./shelf/keep";

const api = (): Partial<MiniShared> | undefined => (mini as { shared?: MiniShared }).shared; // an older Mini has none

export function useLinkable(path: string, title: string): void {
  useEffect(() => { api()?.linkable?.(path && title ? { key: mineKey(docKey(path)), title } : null); }, [path, title]);
  useEffect(() => () => { api()?.linkable?.(null); }, []);
}

/** The path of the PDF that `id` names here, or undefined when the library has none by it. Throws when storage does not answer. */
export async function linkedPath(id: string, workspace: string | undefined): Promise<string | undefined> {
  const path = workspace ? (await storage()?.get<Partial<DocRecord>>(id, workspace))?.path : undefined;
  return typeof path === "string" && docKey(path) === id ? path : undefined;
}
