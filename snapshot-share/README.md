# snapshot-share

Immutable JSON snapshots for reports, travel plans and read-only previews.
The application creates a snapshot from data it has already selected for
sharing. The returned reference is a bearer capability: anyone holding it
can read until expiry or revocation. `Read` returns only timestamps and the
snapshot data. `Revoke` requires the original owner identifier, which must
come from the application's authenticated identity.

The local directory is single-process. Expiry is saved at creation and
`Prune` removes expired records. Hosts handle authorization, link delivery,
rate limiting and policy for the public fields.
Module: `github.com/ww028/docparse/snapshot-share`; Go 1.27.
