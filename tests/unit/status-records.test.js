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
const read = (records, rests) =>
  state(records, agent, now, 24 * HOUR, rests).state;

test('A status older than the limit is unknown, or idle for an agent that rests', () => {
  for (const status of ['idle', 'done']) {
    assert.equal(read([record(status, 23)]), status);
    assert.equal(read([record(status, 25)]), 'unknown');
    assert.equal(read([record(status, 25)], true), 'idle');
  }
  for (const status of ['working', 'blocked', 'error'])
    assert.equal(read([record(status, 25)], true), 'unknown');
});

test('Only the last report of the same process counts, and any current one wins', () => {
  const rests = (...records) => read(records, true);
  assert.equal(rests(record('done', 90), record('idle', 30)), 'idle');
  assert.equal(rests(record('working', 90), record('done', 30)), 'idle');
  assert.equal(rests(record('idle', 90), record('working', 30)), 'unknown');
  assert.equal(rests(record('idle', 30), record('done', 1)), 'done');
  assert.equal(rests(record('idle', 30, { pid: 8 })), 'unknown');
  assert.equal(rests(record('idle', 30, { name: 'other' })), 'unknown');
  assert.equal(rests(record('idle', -1)), 'unknown', 'a time in the future');
});
