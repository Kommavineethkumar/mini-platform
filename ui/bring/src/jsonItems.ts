// The things in one long JSON list, one at a time, from a stream: an export can be hundreds of megabytes, and reading it whole
// would hold it in memory three times over. Each thing is cut out by its brackets and only then read as JSON.
import { FileRefusal } from "./text";

const damaged = (): FileRefusal => new FileRefusal("This file is damaged, so it could not be opened.", "damaged");

/** One thing of the list, or why it was passed over: larger than the limit, or not JSON. */
export type JsonItem = { value: unknown } | { skipped: "too-big" | "damaged" };

const QUOTE = 34, BACKSLASH = 92, OPEN = 91, CLOSE = 93, OPEN_BRACE = 123, CLOSE_BRACE = 125;

/** The objects and lists directly inside a JSON list. Plain words and numbers in it are passed over. Refuses what is no list or is cut short. */
export async function* jsonItems(stream: ReadableStream<Uint8Array>, each: number): AsyncGenerator<JsonItem> {
  const reader = stream.getReader(), utf8 = new TextDecoder();
  let depth = 0, inText = false, escaped = false, ended = false;
  let parts: Uint8Array[] = [], size = 0;
  const cut = (): JsonItem => {
    if (size > each) return { skipped: "too-big" };
    const text = parts.map((p) => utf8.decode(p, { stream: true })).join("") + utf8.decode();
    try { return { value: JSON.parse(text) as unknown }; } catch { return { skipped: "damaged" }; }
  };
  try {
    for (;;) {
      const next = await reader.read();
      if (next.done) break;
      const chunk = next.value;
      // Where the thing that is being read starts in this chunk.
      let from = depth > 1 ? 0 : -1;
      for (let i = 0; i < chunk.length; i++) {
        const b = chunk[i] as number;
        if (inText) {
          if (escaped) escaped = false;
          else if (b === BACKSLASH) escaped = true;
          else if (b === QUOTE) inText = false;
          continue;
        }
        if (b === QUOTE) {
          if (!depth) throw damaged();
          inText = true;
        } else if (b === OPEN || b === OPEN_BRACE) {
          if (!depth && (b !== OPEN || ended)) throw new FileRefusal("This file does not hold a list, so there is nothing to bring in.", "damaged");
          if (depth === 1) from = i;
          depth++;
        } else if (b === CLOSE || b === CLOSE_BRACE) {
          if (!depth) throw damaged();
          depth--;
          if (depth === 1) {
            size += i + 1 - from;
            if (size <= each) parts.push(chunk.subarray(from, i + 1));
            const item = cut();
            parts = [];
            size = 0;
            from = -1;
            yield item;
          } else if (depth === 0) ended = true;
        }
      }
      if (from >= 0) {
        size += chunk.length - from;
        // Over the limit the rest is only counted through, not kept.
        if (size <= each) parts.push(chunk.slice(from)); else parts = [];
      }
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  if (!ended) throw damaged();
}
