import { Fault, check, line } from './store.mjs';
import { KINDS } from './continuity.mjs';

const str = { type: 'string' };
const int = { type: 'integer', minimum: 0 };
const strings = { type: 'array', items: str };
const selection = (...values) => ({ type: 'string', enum: values });
const object = (properties, optional = []) => ({
  type: 'object',
  additionalProperties: false,
  properties,
  required: Object.keys(properties).filter((key) => !optional.includes(key)),
});
const request = { request_id: str };
const turn = { ...request, turn_id: str };
const rev = { ...turn, expected_revision: int };
const topic = { topic: str };
const tool = (name, description, properties = {}, optional = [], readOnlyHint = false) => ({
  name,
  description,
  inputSchema: object(properties, optional),
  annotations: {
    readOnlyHint,
    destructiveHint: false,
    idempotentHint: !['claim_due_activation', 'acknowledge_activation'].includes(name),
    openWorldHint: false,
  },
});
export const tools = [
  tool(
    'initialize_proactivity',
    'Initialize your existing agent trajectory in the current conversation and return the authorized context for the first turn.',
    request,
  ),
  tool(
    'get_context',
    'Read owner-authorized memories, identity, ambitions, work inbox and current options.',
    {},
    [],
    true,
  ),
  tool(
    'get_state',
    'Inspect progress and reconcile an uncertain write by request_id. No activation is created.',
    request,
    ['request_id'],
    true,
  ),
  tool(
    'read_records',
    'Read authorized records. List pages using the last cursor; filter by topic, kind or key.',
    {
      topic: str,
      kind: selection(...KINDS),
      key: str,
      query: str,
      before: int,
      limit: int,
    },
    ['topic', 'kind', 'key', 'query', 'before', 'limit'],
    true,
  ),
  tool(
    'read_versions',
    'Read previous versions of one authorized trajectory record.',
    { kind: selection(...KINDS), key: str, before: int, limit: int },
    ['before', 'limit'],
    true,
  ),
  tool(
    'read_journal',
    'Read your private decision and work history.',
    { before: int, limit: int },
    ['before', 'limit'],
    true,
  ),
  tool('open_turn', 'Start a turn inside an already open conversation.', request),
  tool(
    'claim_due_activation',
    'Claim at most once in an authenticated manual/stdio host. Act only when may_execute is true. When a reply is lost, read state.',
    {},
  ),
  tool(
    'save_record',
    'Write an identity, memory, curiosity, reflection, research, decision or work record. For ambitions supply criteria and status. For experiments supply hypothesis, method and status.',
    {
      ...turn,
      ...topic,
      kind: selection(...KINDS.filter((kind) => kind !== 'conversation')),
      key: str,
      expected_version: int,
      title: str,
      text: str,
      sources: strings,
      related: strings,
      criteria: strings,
      status: str,
      hypothesis: str,
      method: str,
    },
    ['sources', 'related', 'criteria', 'status', 'hypothesis', 'method'],
  ),
  tool(
    'set_next_activation',
    'Choose or replace a single wake. Use UTC at or delay_seconds. Finish with scheduled when ready. Provider quotas are authoritative.',
    { ...rev, at: str, delay_seconds: int },
    ['at', 'delay_seconds'],
  ),
  tool('cancel_next_activation', 'Cancel the chosen wake if the revision still matches.', rev),
  tool(
    'finish_turn',
    'Choose scheduled, wait for an authorized result, rest, or stop. Rest and stop create no wake and preserve ambitions.',
    { ...rev, disposition: selection('scheduled', 'wait', 'rest', 'stop'), note: str },
    ['note'],
  ),
];
const catalog = new Map(tools.map((item) => [item.name, item]));
export const initialInstruction =
  'Use the lab topic. Check get_state before opening a turn. Save work with a unique request_id. Close turns explicitly. Host polling is required to resume.';

export function validateArgs(spec, input) {
  check(input !== null && typeof input === 'object' && !Array.isArray(input), 'INVALID_ARGUMENTS');
  for (const key of spec.required)
    check(Object.hasOwn(input, key), 'MISSING_ARGUMENT', 400, { field: key });
  for (const [key, value] of Object.entries(input)) {
    const field = Object.hasOwn(spec.properties, key) ? spec.properties[key] : null;
    check(field, 'UNKNOWN_ARGUMENT', 400, { field: key.slice(0, 80) });
    const good =
      field.type === 'array'
        ? Array.isArray(value) && value.every((item) => typeof item === field.items.type)
        : field.type === 'integer'
          ? Number.isSafeInteger(value) && value >= field.minimum
          : typeof value === field.type;
    check(good && (!field.enum || field.enum.includes(value)), 'INVALID_ARGUMENT_TYPE', 400, {
      field: key,
    });
  }
}

export function toolRunner(core) {
  return async (actor, name, input = {}) => {
    const definition = catalog.get(name);
    check(definition, 'UNKNOWN_TOOL', 404);
    validateArgs(definition.inputSchema, input);
    const row = core.row(actor);
    if (name === 'get_state') return core.state(row, input.request_id);
    check(row.state === 'active', 'AGENT_DISABLED', 403);
    switch (name) {
      case 'initialize_proactivity':
        return { ...core.mutation(actor, 'open_turn', input), context: core.context(actor) };
      case 'get_context':
        return core.context(actor);
      case 'read_records':
        return core.readRecords(actor, row.id, input);
      case 'read_versions':
        return core.readVersions(actor, row.id, input);
      case 'read_journal':
        return core.journal(actor, row.id, input);
      default:
        return core.mutation(actor, name, input);
    }
  };
}

const protocols = ['2026-07-28', '2025-11-25', '2025-06-18', '2025-03-26'];
const info = { name: 'proactivity', title: 'Proactivity', version: '0.1.0' };
export async function rpc(request, { authenticate, run }) {
  const req = request ?? {};
  const requestId = req.id ?? null;
  const fail = (code, message, data) => ({
    jsonrpc: '2.0',
    id: requestId,
    error: { code, message, ...(data ? { data } : {}) },
  });
  const reply = (result) => ({ jsonrpc: '2.0', id: requestId, result });
  if (
    req.jsonrpc !== '2.0' ||
    typeof req.method !== 'string' ||
    !(requestId == null || typeof requestId === 'string' || Number.isSafeInteger(requestId))
  )
    return fail(-32600, 'Invalid Request');
  if (requestId == null) return null;
  const params = req.params ?? {};
  const caps = { tools: {}, prompts: {} };
  try {
    switch (req.method) {
      case 'initialize':
        return reply({
          protocolVersion: protocols.includes(params.protocolVersion)
            ? params.protocolVersion
            : '2025-11-25',
          capabilities: caps,
          serverInfo: info,
          instructions: initialInstruction,
        });
      case 'server/discover':
        return reply({
          resultType: 'complete',
          supportedVersions: [protocols[0]],
          capabilities: caps,
          serverInfo: info,
          instructions: initialInstruction,
        });
      case 'ping':
        return reply({});
      case 'tools/list':
        return reply({ tools });
      case 'prompts/list':
        return reply({
          prompts: [
            { name: 'initialize_proactivity', description: 'Begin your independent trajectory.' },
          ],
        });
      case 'prompts/get':
        check(params.name === 'initialize_proactivity', 'UNKNOWN_PROMPT', 404);
        return reply({
          messages: [{ role: 'user', content: { type: 'text', text: initialInstruction } }],
        });
      case 'tools/call': {
        const actor = authenticate();
        let data;
        let error = false;
        try {
          data = { value: await run(actor, params.name, params.arguments) };
        } catch (fault) {
          if (!(fault instanceof Fault)) throw fault;
          data = { reason: fault.code, ...fault.detail };
          error = true;
        }
        return reply({
          content: [{ type: 'text', text: JSON.stringify(data) }],
          structuredContent: data,
          isError: error,
        });
      }
      default:
        return fail(-32601, 'Method not found');
    }
  } catch (fault) {
    if (!(fault instanceof Fault)) throw fault;
    if (fault.status === 401) throw fault;
    return fail(-32000, fault.code, fault.detail);
  }
}
