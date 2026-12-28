// The parts of a real room that Schedule asks every room for, for the tests that make small rooms of their own: nothing was refused
// there, and nothing kept.
const REST = { subscribe: () => () => {}, get: () => undefined };
const whole = (room: unknown): void => { if (room && typeof room === "object") for (const [k, v] of Object.entries(REST)) if (!(k in room)) Object.assign(room, { [k]: v }); };
/** `make` as it is, and every room it gives can be listened to, as a real one can. It answers at the same moment as before. */
export function hearing<A extends unknown[]>(make: (...a: A) => unknown): (...a: A) => unknown {
  return (...a) => {
    const room = make(...a);
    if (room instanceof Promise) room.then(whole, () => {}); else whole(room);
    return room;
  };
}
