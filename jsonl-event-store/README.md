# jsonl-event-store

Single-process JSONL storage for local logs and small Go services. `Open`
accepts a directory and a retention policy in UTC days. Use `Append(at, value)`
to record an event, `Recent(day, limit)` to read the bounded tail in write
order, and `Prune(now)` to apply retention. The caller owns event validation
and redaction. The store is not a multi-process, indexed or durable database.

Module: `github.com/ww028/docparse/jsonl-event-store`. Requires Go 1.27.
