// A single observation decides success; a later metadata claim is not the earlier run claim.
export async function waitForNoClaim(read, sleep, attempts = 100) {
  let value;
  for (let i = 0; i < attempts; i++) {
    value = await read();
    if (value === null) return;
    await sleep(100);
  }
  throw new Error(`claim remained: ${JSON.stringify(value)}`);
}
