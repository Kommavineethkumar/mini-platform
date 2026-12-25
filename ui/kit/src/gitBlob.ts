// git's name for a text: the same bytes have the same id in every repository. Terminal tells by it whether a file reads as git has it,
// and the Editor that a text git shows is the one that was meant. Import it as "@mini/kit/src/gitBlob" (it is not in index.ts).

/** git's own id of these bytes as a file. */
export async function blobId(bytes: Uint8Array): Promise<string> {
  const head = new TextEncoder().encode(`blob ${bytes.length}\0`), all = new Uint8Array(head.length + bytes.length);
  all.set(head); all.set(bytes, head.length);
  return [...new Uint8Array(await crypto.subtle.digest("SHA-1", all))].map((b) => b.toString(16).padStart(2, "0")).join("");
}
