# jobstate

In-process Go state for jobs such as imports, reports or media generation.
An application supplies stable IDs and schedules execution itself. `Start`
returns an attempt number that workers pass to progress and completion calls,
so stale workers cannot finalize a restarted or canceled job. Watchers receive
the latest state; intermediate progress can be coalesced.

Persist `Snapshot()` in the host and pass the saved records to `Open()` to
restore them. Running jobs become interrupted and may be retried explicitly.
`Cancel` changes the job state; the caller still cancels its worker context.
This is not a scheduler or distributed queue, and it does not authenticate users.
Module: `github.com/ww028/docparse/jobstate`; Go 1.27.
