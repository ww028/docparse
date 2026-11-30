# Browser error reporter

A framework-independent browser collector. Pass your own `send` callback and
optionally a route **template** provider. The module will not call an endpoint
implicitly, include the error message or stack, or look up your current URL.
A fingerprint helps deduplicate recurring errors. Treat report data according
to your own privacy requirements; fingerprints are not anonymization.

```ts
import { createErrorReporter } from '@ww028/browser-error-reporter';

const reporter = createErrorReporter({
  send: report => { console.info(report); },
  getRoute: () => '/orders/:id',
});
const uninstall = reporter.install();
```

Source preview: build and test from the repository with `npm ci && npm test`.
