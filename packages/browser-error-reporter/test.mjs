import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createErrorReporter } from './dist/index.js';

test('deduplicates within a window, enforces a total cap and omits raw details', () => {
  const events = [];
  let time = 100;
  const reporter = createErrorReporter({
    send: event => { events.push(event); },
    getRoute: () => '/orders/:id?hidden=value#fragment',
    clock: () => time,
    maxReports: 2,
    dedupeWindowMs: 10,
  });
  const error = new Error('private message');
  assert.equal(reporter.report(error), true);
  assert.equal(reporter.report(error), false);
  time += 10;
  assert.equal(reporter.report(error), true);
  assert.equal(reporter.report(new Error('different')), false);
  assert.equal(events.length, 2);
  assert.equal(events[0].route, '/orders/:id');
  assert.equal(events[0].fingerprint, events[1].fingerprint);
  assert.doesNotMatch(JSON.stringify(events), /private message|hidden=value|fragment|"stack"/);
});

test('global listeners can be uninstalled', () => {
  const events = [];
  const target = new EventTarget();
  const uninstall = createErrorReporter({ send: event => { events.push(event); } }).install(target);
  const rejection = new Event('unhandledrejection');
  Object.defineProperty(rejection, 'reason', { value: new Error('private rejection') });
  target.dispatchEvent(rejection);
  uninstall();
  target.dispatchEvent(rejection);
  assert.deepEqual(events.map(event => event.source), ['unhandledrejection']);
});
