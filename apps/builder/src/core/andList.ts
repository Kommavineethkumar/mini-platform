// A list in words. On its own, so that the worker can use it: touch.ts brings Mini's kit, which only a page can load.

/** "Vault", "Vault and Files", "Vault, Files and Git". */
export const andList = (xs: readonly string[]): string => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);
