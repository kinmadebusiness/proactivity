import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openLocal } from './src/local.mjs';
import { toolRunner } from './src/mcp.mjs';

export async function replay() {
  const dir = mkdtempSync(join(tmpdir(), 'continuity-demo-'));
  const file = join(dir, 'agent.sqlite');
  let now = Date.UTC(2026, 0, 1),
    session;
  const connect = () => {
    session = openLocal(file, () => now);
    const run = toolRunner(session.core);
    return (tool, args = {}) => run(session.actor, tool, args);
  };
  try {
    let call = connect();
    const first = await call('open_turn', { request_id: 'start' });
    const save = {
      turn_id: first.turn_id,
      request_id: 'first-result',
      topic: 'lab',
      kind: 'memory',
      key: 'subtotal',
      title: 'Subtotal',
      text: String(7 * 6),
      expected_version: 0,
    };
    const receipt = await call('save_record', save);
    assert.deepEqual(await call('save_record', save), receipt);
    const wake = await call('set_next_activation', {
      turn_id: first.turn_id,
      request_id: 'schedule',
      expected_revision: first.wake_revision,
      delay_seconds: 90,
    });
    await call('finish_turn', {
      request_id: 'pause',
      turn_id: first.turn_id,
      expected_revision: wake.revision,
      disposition: 'scheduled',
    });
    session.close();
    session = null;
    call = connect();
    now += 89000;
    assert.equal(await call('claim_due_activation'), null);
    now += 1000;
    const next = await call('claim_due_activation');
    assert.equal(next.reason, 'chosen_deadline');
    assert.equal(await call('claim_due_activation'), null);
    const [saved] = await call('read_records', { key: 'subtotal' });
    const result = Number(saved.text) + 8;
    assert.equal(result, 50);
    await call('finish_turn', {
      turn_id: next.turn_id,
      request_id: 'done',
      expected_revision: next.wake_revision,
      disposition: 'stop',
    });
    assert.equal((await call('get_state')).pending, null);
    return {
      saved: Number(saved.text),
      afterRestart: result,
      delaySeconds: 90,
      clock: 'simulated',
      pending: null,
    };
  } finally {
    session?.close();
    rmSync(dir, { recursive: true, force: true });
  }
}
if (import.meta.main) console.log(await replay());
