// Make a PDF smaller (Labs): the pictures are worked on here, beside the window and not in it.
import { openJpeg } from "./canvas";
import { crunch, type Picture } from "./crunch";

const port = self as unknown as { onmessage: ((e: MessageEvent<{ picture: Picture; only?: string }>) => void) | null; postMessage: (answer: unknown, transfer?: Transferable[]) => void };
port.onmessage = ({ data: { picture, only } }) => {
  void crunch(picture, openJpeg, undefined, only).then(
    (done) => port.postMessage({ done }, [...new Set(done?.rungs.map(({ bytes }) => bytes.buffer as ArrayBuffer) ?? [])]),
    (error: unknown) => port.postMessage({ why: String(error) }),
  );
};
