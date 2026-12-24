/** Work done by this process so far, in ms: what a test about speed measures, since on a busy computer the clock also counts the waiting. */
export const worked = (): number => { const u = process.cpuUsage(); return (u.user + u.system) / 1_000; };
