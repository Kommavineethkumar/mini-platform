// Reads a Word, an Excel or a PowerPoint file away from the page (show/office.ts), so that a long one never holds the app up and one
// made to never finish is ended with its worker. It is built on its own and carried as text (tools/build-esbuild.mjs). It answers with
// words, and with the bytes of a picture when that is asked for; it fetches nothing.
import { officeReadError, readOfficeFile, type OfficeEngine, type OfficePart } from "../office";
import { xmlRoot } from "../xml";

/** What the page is told of a piece: a picture by its number, to ask for its bytes. */
export type SentPart = Exclude<OfficePart, { is: "picture" }> | { is: "picture"; alt: string; at: number };
export type Asked = { name: string; bytes: Uint8Array; chars: number; pieces: number } | { picture: number };
export type Told =
  | { is: "here" }
  | { is: "read"; kind: "word" | "sheet" | "slides"; cut: boolean; parts: SentPart[] }
  | { is: "failed"; words: string }
  | { is: "picture"; at: number; bytes: Uint8Array };

const MB = 1024 * 1024;
/** As much as the page's own reader takes (office.ts), and the elements of one part that there is room for. */
const PART = 20 * MB, TOTAL = 40 * MB, ELEMENTS = 1_000_000;

const scope = globalThis as unknown as { postMessage(told: Told, give?: Transferable[]): void; addEventListener(type: "message", fn: (e: MessageEvent<Asked>) => void): void };
const pictures: (() => Promise<Uint8Array>)[] = [];

async function read({ name, bytes, chars, pieces }: Exclude<Asked, { picture: number }>): Promise<void> {
  let left = false;
  const parts: SentPart[] = [];
  const engine: OfficeEngine = { xml: (text) => xmlRoot(text, ELEMENTS, () => { left = true; }) as unknown as Element | null, part: PART, total: TOTAL };
  try {
    const { kind, cutFrom } = await readOfficeFile({ name, size: bytes.length, arrayBuffer: () => Promise.resolve(bytes.buffer) }, chars, engine, (p) => {
      if (parts.length >= pieces) left = true;
      else if (p.is === "picture") parts.push({ is: "picture", alt: p.alt, at: pictures.push(p.read) - 1 });
      else parts.push(p);
    });
    scope.postMessage({ is: "read", kind, cut: left || Boolean(cutFrom), parts });
  } catch (e) {
    scope.postMessage({ is: "failed", words: officeReadError(e) });
  }
}

scope.addEventListener("message", ({ data }) => {
  if (!("picture" in data)) return void read(data);
  const at = data.picture;
  void Promise.resolve(pictures[at]?.()).catch(() => undefined).then((got) => {
    const bytes = got?.slice() ?? new Uint8Array();
    scope.postMessage({ is: "picture", at, bytes }, [bytes.buffer]);
  });
});
scope.postMessage({ is: "here" });
