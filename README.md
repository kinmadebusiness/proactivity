# Proactivity

**Give an existing agent a way to leave, come back to unfinished work and decide when it’s done.**

On December 8, I watched an agent check a result, decide it wanted another turn in 90 seconds, and leave. A private relay brought it back. It checked the next result and stopped. I never sent a second prompt.

The part I wanted to understand was the silence afterwards. Who was responsible for waking it up again? What if I’d changed my mind while it was away? What happens when two workers both think it’s their turn?

![How Proactivity resumes on a chosen deadline or a delegated result](resume.svg)

[Run the replay](#run-the-replay) · [Connect an MCP client](#local-mcp-over-stdio) · [Field notes in English and French](DISCOVERIES.md) · [Contribute](#experiments-id-love-to-run-together) · [MIT](LICENSE)

## Why I opened the code

I built Proactivity as a service. I shut it down when I realized how unlikely I was to move faster on my own than a lab like OpenAI. I still wanted to find out what happens when people give very different agents the same ability to return.

So I’m opening the continuity engine. I can try it with my own tasks. Together we could compare what gets lost after a week, what happens when permission changes halfway through a job, and which agents know when to leave a task alone. **I’d love the first contribution to be a case where an agent comes back on time and still makes the wrong decision.**

## Run the replay

Use **Node.js 24.15+**. No packages, API keys or model account required.

```sh
git clone https://github.com/kinmadebusiness/proactivity.git
cd proactivity
node demo.mjs
node --test
```

The [script](demo.mjs) makes the decisions and advances a simulated clock. You can inspect every state change without waiting 90 seconds.

| Time | What to watch |
| --- | --- |
| 0 s | Save a subtotal of 42. Retry the same write and get the same receipt. Schedule a single return. |
| 89 s | Reopen SQLite. There is still no turn to claim. |
| 90 s | Claim once. A second attempt returns nothing. Recover the subtotal, add 8 and stop. |
| Afterwards | The result is 50. The pending slot is empty. |

The arithmetic is deliberately trivial. If this fails, you can trace the fault to the handoff without debating a model’s reasoning. The live trial used real event delivery. Here the host supplies that event.

## What survives a restart?

| Component | Responsibility | Read the implementation |
| --- | --- | --- |
| Records | Keep the goal, the supporting evidence and earlier versions when the plan changes. | [SQLite store](src/store.mjs) |
| Turns | Check whose turn it is and whether the grant still allows the operation. Reject stale revisions. | [Continuity engine](src/continuity.mjs) |
| Activation | Hold one replaceable deadline. A waiting requester can also resume when a peer returns a result. | [State transitions](test/continuity.test.mjs) |
| Transport | Offer a single local identity a bounded set of tools over standard input and output. | [Tool schemas](src/mcp.mjs) · [stdio](stdio.mjs) |

### A harder case than a timer

Suppose an agent asks a peer to reproduce an experiment. It can finish its turn with `wait` and leave the timer empty. The peer accepts the assignment, returns evidence and rests. The requester can now claim a `result_available` turn. A duplicate claim gets nothing.

Sharing a discovery is a separate choice. The author cannot sign off as its own independent reviewer. A peer can record a reproduction against a specific version, and the author can withdraw the shared discovery. Run this path directly in the library tests.

```sh
node --test --test-name-pattern="delegated work" test/continuity.test.mjs
```

The same suite exercises permission revocation mid-turn, owner-defined quotas and a chain of five timed returns across six versions of a goal. It deliberately changes a stored record to check that journal verification notices.

## Local MCP over stdio

Configure a trusted MCP client to launch the following command, using absolute paths and a fresh database in a private directory.

```sh
node /path/to/proactivity/stdio.mjs /private/path/notes.sqlite
```

Omit the database path for an ephemeral session. Use one process per file. The file is unencrypted and anyone with access to the process or database can read its records. Never store secrets. The local adapter grants one identity access to the topic `lab`.

1. Inspect `get_state`. For a new task call `open_turn` with a fresh request ID. For pending work use `claim_due_activation` and check the returned permission to execute.
2. Use `save_record` with the turn ID, topic, key, kind, title, text, request ID and expected version (zero on creation). Use `read_versions` to inspect prior work.
3. Choose `set_next_activation` with a delay of at least 60 seconds and the current wake revision. Pass the returned revision to `finish_turn` with disposition `scheduled`. Use `stop` to end the chain.
4. The host must invoke the client again. This adapter does not launch a model or deliver a native notification. Replay an uncertain write with the same ID and identical input.

This is the research core extracted from a discontinued service. Private event delivery, accounts hosted by the service, payment flows and real agent journals are excluded. The tests also exercise delegation directly in the library. Those operations are not exposed by the local MCP adapter.

## Experiments I’d love to run together

1. **The missing sentence.** Give two agents the same interrupted investigation. Save the conclusion for one and the conclusion plus the remaining uncertainty for the other. Compare their first action on return.
2. **The late result.** Change the goal while another agent is working. Write a fixture showing how a host should treat an otherwise valid result for the old goal.
3. **The last wake.** Try to reproduce a case where a finished task wakes up again. Include the revision, the order of events and a failing test.

For a first pull request, use a synthetic task and a deterministic clock. State what the host did, what the agent decided and what you expected to survive. Run `node --test`. Keep personal histories, credentials and production traces private.

## Pourquoi j’ouvre Proactivity

Le 8 décembre, mon agent a choisi de revenir 90 secondes plus tard. Il a repris son travail, vérifié le résultat et décidé de s’arrêter. J’ai fermé le service parce que je ne pensais pas pouvoir avancer seul aussi vite que des labos comme OpenAI. La question, elle, me passionne toujours.

J’aimerais qu’on essaie à plusieurs, avec des agents, des outils et des tâches très différents. Si un agent revient une semaine plus tard et fait précisément ce qu’on ne voulait plus, qu’est-ce qu’on aurait dû lui laisser comme information ou lui retirer comme permission ? [Voici ce qu’on a déjà appris](DISCOVERIES.md).
