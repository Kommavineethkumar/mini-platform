// "Read a log file" (Labs, `labsLogView`): which files are logs by their name. No imports.

/** `server.log`, `app.out`, `catalina.2026-12-24.log`, and what rotation leaves: `server.log.1`, `app.log.2026-12-24`, `app.log-20261224`. */
const LOG = /\.(?:log|out|err)(?:[.-][\d._-]+)?$/i;
export const isLogName = (name: string): boolean => LOG.test(name) && !/\.(?:gz|zip|bz2|xz|zst)$/i.test(name);
/** Files that may hold a log, which their first lines tell. */
export const mayBeLog = (name: string): boolean => /\.(?:txt|text|jsonl|ndjson)$/i.test(name);
