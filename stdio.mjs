import { createInterface } from 'node:readline';
import { openLocal } from './src/local.mjs';
import { rpc, toolRunner } from './src/mcp.mjs';

process.umask(0o077);
const session = openLocal(process.argv[2] || ':memory:');
const handler = { authenticate: () => session.actor, run: toolRunner(session.core) };
const input = createInterface({ input: process.stdin, crlfDelay: Infinity });
try {
  for await (const line of input) {
    let reply, request;
    try {
      request = JSON.parse(line);
      reply = await rpc(request, handler);
    } catch {
      reply = {
        jsonrpc: '2.0',
        id: request?.id ?? null,
        error: request
          ? { code: -32603, message: 'Local operation failed' }
          : { code: -32700, message: 'Parse error' },
      };
    }
    if (reply) process.stdout.write(JSON.stringify(reply) + '\n');
  }
} finally {
  session.close();
}
