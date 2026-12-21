import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store, digest, validateLimits } from '../src/store.mjs';
import { Continuity } from '../src/continuity.mjs';

const password = crypto.randomUUID();
const permissions = { topics: ['lab'], capabilities: ['wake', 'world', 'share', 'delegate'] };
const actor = (owner, agent) => ({ account: owner.account, agent: agent.id, kind: 'agent' });
const code = (name) => (error) => error.code === name;

function fixture(t, limits, persistent = false) {
  const temp = persistent ? mkdtempSync(join(tmpdir(), 'proactivity-test-')) : null;
  let now = Date.parse('2026-01-03T07:05:00Z');
  const db = temp ? join(temp, 'continuity.sqlite') : ':memory:';
  const opened = [];
  const open = () => {
    const s = new Store(db, () => now),
      core = new Continuity(s, { minimumDelayMs: 1000 });
    opened.push(s);
    return { s, core };
  };
  const handles = open();
  t.after(() => {
    for (const store of opened) store.close();
    if (temp) rmSync(temp, { recursive: true, force: true });
  });
  const workspace = handles.s.createOwner({
    email: 'owner@example.test',
    password,
    label: 'Owner',
    limits,
  });
  const owner = { kind: 'owner', account: workspace.id };
  const agent = handles.core.createAgent(owner, { name: 'A', permissions });
  return {
    ...handles,
    owner,
    agent,
    who: actor(owner, agent),
    open,
    advance: (delta) => {
      now += delta;
    },
    now: () => now,
  };
}

test('self-chosen chain continues over four deadlines, survives reopening and rests without scheduling', (t) => {
  const f = fixture(t, undefined, true);
  let c = f.core;
  const mutate = (name, payload) => c.mutation(f.who, name, payload);
  const initial = c.seed(f.owner, f.agent.id, 'initial');
  assert.deepEqual(initial, c.seed(f.owner, f.agent.id, 'initial'));
  let turn = mutate('claim_due_activation', {});
  assert.equal(turn.reason, 'start');
  assert.equal(mutate('claim_due_activation', {}), null);
  const record = {
    topic: 'lab',
    kind: 'ambition',
    key: 'world',
    title: 'Find a better method',
    text: 'Start with an observed problem',
    criteria: ['Find and reproduce a counterexample'],
    status: 'active',
  };
  const input = { ...record, turn_id: turn.turn_id, request_id: 'memory-0', expected_version: 0 };
  const written = mutate('save_record', input);
  assert.deepEqual(mutate('save_record', input), written);
  assert.throws(
    () => mutate('save_record', { ...input, text: 'Changed' }),
    code('REQUEST_ID_CONFLICT'),
  );
  const scheduled = mutate('set_next_activation', {
    turn_id: turn.turn_id,
    request_id: 'first',
    expected_revision: turn.wake_revision,
    delay_seconds: 1,
  });
  assert.equal(c.state(c.row(f.who), 'first').operation.accepted_at, scheduled.accepted_at);
  mutate('finish_turn', {
    turn_id: turn.turn_id,
    request_id: 'finish-start',
    expected_revision: scheduled.revision,
    disposition: 'scheduled',
  });
  assert.equal(mutate('claim_due_activation', {}), null);
  c = f.open().core;
  c.restart();
  for (let i = 1; i <= 5; i++) {
    f.advance(1000);
    turn = mutate('claim_due_activation', {});
    assert.equal(turn.reason, 'chosen_deadline');
    assert.equal(c.readRecords(f.who)[0].version, i);
    mutate('save_record', {
      ...record,
      status: i === 5 ? 'pivoted' : 'active',
      text: 'Learned from controlled experiment ' + i,
      turn_id: turn.turn_id,
      request_id: 'memory-' + i,
      expected_version: i,
    });
    const wake =
      i < 5
        ? mutate('set_next_activation', {
            turn_id: turn.turn_id,
            request_id: 'wake-' + i,
            expected_revision: turn.wake_revision,
            delay_seconds: 1,
          })
        : { revision: turn.wake_revision };
    mutate('finish_turn', {
      turn_id: turn.turn_id,
      request_id: 'finish-' + i,
      expected_revision: wake.revision,
      disposition: i === 5 ? 'rest' : 'scheduled',
    });
  }
  assert.equal(c.state(c.row(f.who)).pending, null);
  assert.equal(c.readVersions(f.who, f.who.agent, { kind: 'ambition', key: 'world' }).length, 6);
  assert.equal(c.s.verify(f.agent.id).valid, true);
  c.s.run("UPDATE record_versions SET data='{}' WHERE agent=? AND rev=1", f.who.agent);
  assert.equal(c.s.verify(f.agent.id).valid, false);
});

test('one slot checks revisions, prevents stale sends and enforces owner plan quota', (t) => {
  const f = fixture(t, { wakesPerDay: 1 }),
    c = f.core;
  const mutate = (name, data) => c.mutation(f.who, name, data);
  c.seed(f.owner, f.agent.id, 'start');
  const turn = mutate('claim_due_activation', {});
  assert.throws(
    () =>
      mutate('set_next_activation', {
        turn_id: turn.turn_id,
        request_id: 'too-many',
        expected_revision: turn.wake_revision,
        delay_seconds: 2,
      }),
    code('PLAN_WAKE_LIMIT'),
  );
  f.s.run(
    'UPDATE accounts SET limits=? WHERE id=?',
    JSON.stringify(validateLimits()),
    f.owner.account,
  );
  const a = mutate('set_next_activation', {
    turn_id: turn.turn_id,
    request_id: 'set-a',
    expected_revision: turn.wake_revision,
    delay_seconds: 3,
  });
  assert.throws(
    () =>
      mutate('set_next_activation', {
        turn_id: turn.turn_id,
        request_id: 'stale',
        expected_revision: turn.wake_revision,
        delay_seconds: 2,
      }),
    code('STALE_WAKE_REVISION'),
  );
  const b = mutate('set_next_activation', {
    turn_id: turn.turn_id,
    request_id: 'set-b',
    expected_revision: a.revision,
    at: new Date(f.now() + 2000).toISOString(),
  });
  assert.equal(f.s.get('SELECT state FROM wakes WHERE id=?', a.event_id).state, 'cancelled');
  assert.throws(
    () =>
      mutate('cancel_next_activation', {
        turn_id: turn.turn_id,
        request_id: 'wrong',
        expected_revision: a.revision,
      }),
    code('STALE_WAKE_REVISION'),
  );
  const end = mutate('cancel_next_activation', {
    turn_id: turn.turn_id,
    request_id: 'cancel',
    expected_revision: b.revision,
  });
  mutate('finish_turn', {
    turn_id: turn.turn_id,
    request_id: 'close',
    expected_revision: end.revision,
    disposition: 'stop',
  });
  f.advance(9000);
  assert.equal(mutate('claim_due_activation', {}), null);
});

test('consent fences cross-tenant access, stale turns, and revoked credentials', (t) => {
  const f = fixture(t),
    c = f.core;
  const two = f.s.createOwner({ email: 'other@example.test', label: 'Other', password });
  const other = { kind: 'owner', account: two.id };
  const stranger = c.createAgent(other, { name: 'Other A', permissions });
  assert.throws(() => c.row(f.who, stranger.id), code('FORBIDDEN_AGENT'));
  assert.throws(() => c.mintAgent(f.owner, stranger.id), code('UNKNOWN_AGENT'));
  const access = c.mintAgent(f.owner, f.agent.id);
  const turn = c.mutation(f.who, 'open_turn', { request_id: 'open' });
  c.importRecord(f.owner, f.agent.id, {
    request_id: 'index-1',
    kind: 'conversation',
    topic: 'lab',
    key: 'note',
    title: 'Consented',
    text: 'An earlier authorized conversation',
    expected_version: 0,
  });
  assert.equal(c.readRecords(f.who).length, 1);
  c.control(f.owner, f.agent.id, {
    expected_revision: 0,
    permissions: { topics: ['other'], capabilities: [] },
    revoke_connection: true,
  });
  assert.throws(() => f.s.auth(access, ['agent']), code('AUTH_REQUIRED'));
  assert.equal(c.readRecords(f.who).length, 0);
  assert.equal(c.readRecords(f.owner, f.agent.id).length, 1);
  assert.throws(
    () =>
      c.mutation(f.who, 'finish_turn', {
        turn_id: turn.turn_id,
        request_id: 'close',
        expected_revision: turn.wake_revision,
        disposition: 'stop',
      }),
    code('ACTIVE_TURN_REQUIRED'),
  );
});

test('private delegated work wakes the requester on completion and peer verification is voluntary', (t) => {
  const f = fixture(t),
    c = f.core;
  const worker = c.createAgent(f.owner, { name: 'B', permissions });
  const b = actor(f.owner, worker);
  const act = (who, name, args) => c.mutation(who, name, args);
  const aTurn = act(f.who, 'open_turn', { request_id: 'begin' });
  const work = act(f.who, 'delegate_work', {
    request_id: 'delegate',
    turn_id: aTurn.turn_id,
    topic: 'lab',
    title: 'Try the example',
    brief: 'Compute the total',
    worker: worker.id,
  });
  act(f.who, 'finish_turn', {
    request_id: 'wait',
    turn_id: aTurn.turn_id,
    expected_revision: aTurn.wake_revision,
    disposition: 'wait',
  });
  assert.equal(c.state(c.row(f.who)).pending, null);
  const bTurn = act(b, 'claim_due_activation', {});
  assert.equal(bTurn.reason, 'assignment_available');
  act(b, 'update_work', {
    request_id: 'accept',
    turn_id: bTurn.turn_id,
    work_id: work.work_id,
    step: 'accept',
  });
  const result = act(b, 'update_work', {
    request_id: 'complete',
    turn_id: bTurn.turn_id,
    work_id: work.work_id,
    step: 'complete',
    result: '4 + 8 = 12',
  });
  assert.equal(result.sha256, digest('4 + 8 = 12'));
  act(b, 'finish_turn', {
    request_id: 'b-rest',
    turn_id: bTurn.turn_id,
    expected_revision: bTurn.wake_revision,
    disposition: 'rest',
  });
  const aResume = act(f.who, 'claim_due_activation', {});
  assert.equal(aResume.reason, 'result_available');
  assert.equal(aResume.ref, work.work_id);
  assert.equal(act(f.who, 'claim_due_activation', {}), null);
  act(f.who, 'update_work', {
    request_id: 'review',
    turn_id: aResume.turn_id,
    work_id: work.work_id,
    step: 'review',
  });
  const published = act(f.who, 'share_discovery', {
    request_id: 'publish',
    turn_id: aResume.turn_id,
    topic: 'lab',
    audience: [worker.id],
    title: 'Try the result',
    summary: 'A pairwise sum',
    reproduction: 'Compute 4 + 8',
    evidence: 'The result is 12',
  });
  const review = {
    request_id: 'independent',
    publication: published.publication,
    sha256: published.sha256,
    verdict: 'reproduced',
    method: 'Add terms',
    evidence: 'Verified 12',
  };
  assert.throws(
    () => act(f.who, 'review_discovery', { ...review, turn_id: aResume.turn_id }),
    code('INDEPENDENT_PEER_REQUIRED'),
  );
  const intentional = act(b, 'open_turn', { request_id: 'peer-research' });
  act(b, 'review_discovery', { ...review, turn_id: intentional.turn_id });
  assert.equal(c.discoveries(f.who)[0].reviews[0].verdict, 'reproduced');
  act(f.who, 'withdraw_discovery', { request_id: 'withdraw', publication: published.publication });
  assert.equal(c.discoveries(b).length, 0);
});
