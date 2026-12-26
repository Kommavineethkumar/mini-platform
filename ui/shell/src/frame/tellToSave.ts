// "Save now", for a document whose app has already changed underneath it. The host ties an app's access to the installed copy, so
// the moment a new version is in, whatever the old document still sends is refused, and with it the save it was just asked for.
// It therefore gets a fresh token first (the bridge's own `token` message), and only then `lifecycle discarding`.
import { api } from "../api/client";
import { post, type FrameCtx } from "./bridge";

/** A host that is slow to answer doesn't hold up the new version: the document is told anyway, and can still keep something itself. */
const TOKEN_MS = 1000;

/** Resolves once the running document has been told; the caller then gives it its time to save. Never throws. */
export async function tellToSave(ctx: FrameCtx, viewId: string, surface?: string): Promise<void> {
  let late: ReturnType<typeof setTimeout> | undefined;
  const fresh = api.appToken(ctx.appId, { id: viewId, instance: ctx.itemId, surface, context: ctx.context }).then((r) => r.token, () => undefined);
  const token = await Promise.race([fresh, new Promise<undefined>((r) => { late = setTimeout(() => r(undefined), TOKEN_MS); })]);
  clearTimeout(late);
  if (token) post(ctx, { type: "token", token });
  post(ctx, { type: "lifecycle", state: "discarding" });
}
