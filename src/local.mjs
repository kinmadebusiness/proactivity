import { randomUUID } from 'node:crypto';
import { Store } from './store.mjs';
import { Continuity } from './continuity.mjs';

// One trusted local user per fresh database. Access follows file permissions.
export function openLocal(path, clock = Date.now) {
  const store = new Store(path, clock);
  const core = new Continuity(store);
  function prepare() {
    const current = store.get('SELECT account,id FROM agents LIMIT 1');
    if (current) return current;
    const account = store.createOwner({
      email: 'local@example.test',
      label: 'Local',
      password: randomUUID(),
    }).id;
    const { id } = core.createAgent(
      { kind: 'owner', account },
      {
        name: 'Researcher',
        permissions: { topics: ['lab'], capabilities: ['wake'] },
      },
    );
    return { account, id };
  }
  let agent;
  try {
    agent = prepare();
  } catch (error) {
    store.close();
    throw error;
  }
  const actor = { kind: 'agent', account: agent.account, agent: agent.id };
  return { core, actor, close: () => store.close() };
}
