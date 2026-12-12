// For tests: runs a page script in happy-dom the way a page would, as a global (indirect) eval, so it sees only the page's globals.
export const runScript = <T = unknown>(script: string): T => (0, eval)(script) as T;
