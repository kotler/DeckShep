'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { state } = require('../../src/domain/identity');

const HOUR = 3_600_000;
const now = Date.parse('2026-12-24T12:00:00Z');
const agent = { app: 'codex', pid: 7, name: 'codex' };
const record = (status, hours, owner = {}) => ({
  app: 'codex',
  owner: { pid: 7, name: 'codex', ...owner },
  updated_at: new Date(now - hours * HOUR).toISOString(),
  state: status,
});
const read = (records, keep) =>
  state(records, agent, now, 24 * HOUR, keep).state;

test('A status older than the limit is unknown unless the caller keeps settled ones', () => {
  for (const status of ['idle', 'done']) {
    assert.equal(read([record(status, 23)]), status);
    assert.equal(read([record(status, 25)]), 'unknown');
    assert.equal(read([record(status, 25)], true), status);
  }
  for (const status of ['working', 'blocked', 'error'])
    assert.equal(read([record(status, 25)], true), 'unknown');
});

test('A kept status is the last one of the same process, and any current one wins', () => {
  const kept = (...records) => read(records, true);
  assert.equal(kept(record('done', 90), record('idle', 30)), 'idle');
  assert.equal(kept(record('idle', 90), record('done', 30)), 'done');
  assert.equal(kept(record('idle', 90), record('working', 30)), 'unknown');
  assert.equal(kept(record('done', 30), record('idle', 1)), 'idle');
  assert.equal(kept(record('idle', 30, { pid: 8 })), 'unknown');
  assert.equal(kept(record('idle', 30, { name: 'other' })), 'unknown');
  assert.equal(kept(record('idle', -1)), 'unknown', 'a time in the future');
});
