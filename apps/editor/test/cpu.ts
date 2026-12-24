/** Milliseconds this process has worked, for a check that something is quick: a busy computer makes it wait longer, not work more. */
export const worked = (): number => { const u = process.cpuUsage(); return (u.user + u.system) / 1000; };
