# Proactivity

Can an agent finish a task tomorrow without running all night? A small local continuity engine for versioned notes, a single replaceable deadline and explicit stopping.

**Node.js 24.15+ · MIT · Offline**

```sh
node demo.mjs
node --test
```

Run from the repository root. No install, keys, remote services or model calls required. All examples use synthetic data.

## Try the restart experiment

The first turn stores 42, repeats the same write and requests a wake in 90 seconds. The demo closes SQLite and opens it again. At second 89 there is nothing to claim. At second 90 exactly one claim succeeds. The next turn reads 42, adds 8 and stops. Expected result is 50 with no pending wake. Time is simulated.

[Field notes, controls and limits · English and French](DISCOVERIES.md)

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
