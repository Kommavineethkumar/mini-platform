// "Look inside a database file" (Labs, `labsDatabase`): which files are SQLite databases. No imports.

const NAME = /\.(?:db|db3|sqlite|sqlite3|sqlitedb|s3db)$/i;
export const isDatabaseName = (name: string): boolean => NAME.test(name);
/** Every SQLite file begins with these 16 bytes, whatever it is called. */
export const isDatabaseStart = (start: string): boolean => start.startsWith("SQLite format 3\0");
