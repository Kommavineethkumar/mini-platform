import type { ExtensionContribution } from "@mini/types";
import type { CapCaller } from "./caps";

type Subscribe = (event: string, refresh: () => void) => () => void;

/** Use the same authenticated app client as other SDK operations. No caller id comes from the package. */
export function makeExtensions(client: Pick<CapCaller, "request">, subscribe: Subscribe) {
  const list = (point: string) =>
    client.request<ExtensionContribution[]>("GET", `/api/v1/extensions?point=${encodeURIComponent(point)}`);

  return {
    list,
    async call<T = unknown>(point: string, id: string, call: string, input: unknown = {}): Promise<T> {
      const result = await client.request<{ output: T }>("POST", "/api/v1/extensions/call", { point, id, call, input });
      return result.output;
    },
    /** Immediately list the point, then refresh after installs, context changes and reconnects.
     * A failed refresh (including an older Mini) removes all controls until the next successful read. */
    watch(point: string, listener: (items: ExtensionContribution[]) => void): () => void {
      let generation = 0;
      let closed = false;
      const refresh = () => {
        if (closed) return;
        const current = ++generation;
        const deliver = (items: ExtensionContribution[]) => {
          if (!closed && current === generation) listener(items);
        };
        void list(point).then(deliver, () => deliver([])).catch((error) => console.error("[mini] add-on listener failed", error));
      };
      const off = ["extensions.changed", "context.changed", "events.lagged", "hello"].map((type) => subscribe(type, refresh));
      refresh();
      return () => {
        if (closed) return;
        closed = true;
        for (const unsubscribe of off) unsubscribe();
      };
    },
  };
}
