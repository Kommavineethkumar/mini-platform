import { test } from 'node:test';
import assert from 'node:assert/strict';
import { waitForNoClaim } from './claim-wait.mjs';

test('one empty sample does not get invalidated by a later metadata claim', async () => {
  const values = [null, { id: 'metadata' }];
  const oldRead = async () => values.shift();
  assert.equal(await oldRead(), null); // old polling loop breaks here
  assert.notEqual(await oldRead(), null); // old second read reports a false failure
  const after = [null, { id: 'metadata' }];
  const read = async () => after.shift();
  await waitForNoClaim(read, async () => {}, 1);
  assert.equal((await read()).id, 'metadata');
});

test('held run and held metadata claims both fail closed', async () => {
  for (const id of ['run_held', 'metadata'])
    await assert.rejects(waitForNoClaim(async () => ({ id }), async () => {}, 2), /claim remained/);
});
