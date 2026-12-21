import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { replay } from '../demo.mjs';

test('restart, one claim, explicit stop', async () =>
  assert.equal((await replay()).afterRestart, 50));
test('stdio exposes the offline tool set', () => {
  const input =
    ['initialize', 'tools/list', 'tools/call']
      .map((method, id) =>
        JSON.stringify({
          jsonrpc: '2.0',
          id,
          method,
          params: id === 2 ? { name: 'get_state', arguments: {} } : {},
        }),
      )
      .join('\n') + '\n';
  const p = spawnSync(process.execPath, [fileURLToPath(new URL('../stdio.mjs', import.meta.url))], {
    input,
    encoding: 'utf8',
  });
  assert.equal(p.status, 0, p.stderr);
  const [init, list, state] = p.stdout
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l).result);
  assert.equal(init.serverInfo.name, 'proactivity');
  assert(list.tools.some((t) => t.name === 'set_next_activation'));
  assert.equal(state.isError, false);
});
