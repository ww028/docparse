# Bounded HTML tree builder

Internal HTML5 tree construction, generated from `golang.org/x/net/html`
v0.41.0 under its BSD license. Tokenization and public Node types still use the
upstream package. Only the tree builder and its private helpers are copied.

The generator instruments all node constructors, formatting clones, parser
functions and loops, and text concatenation. `Parse` enforces allocation count,
aggregate allocation bytes, stack depth and work steps before continuing.
Budget exhaustion unwinds only the current parser and returns `ErrLimit`.
There is no unbounded public parser entry point.

Run `go generate ./internal/boundedhtml` from `pageparse/`. Generated files are
committed so builds require no generation step. The generator downloads the pinned tree builder source separately from the
runtime x/net dependency. Changing its source version: dependency upgrades require reviewing upstream changes,
regenerating, and checking allocation coverage and HTML compatibility tests.
