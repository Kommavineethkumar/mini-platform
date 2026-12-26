// "Try the sample document": the PDF that comes with the Reader (written by sample/make.mjs), for a person who has none to hand.
// It stays out of the first load: a chunk of its own, read on the person's press. The file is plain ASCII, so it travels as text.
import file from "./reading-in-mini.pdf?raw";

export const sampleBytes = (): Uint8Array => new TextEncoder().encode(file);
