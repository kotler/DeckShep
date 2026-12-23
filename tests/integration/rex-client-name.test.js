'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Bridge } = require('../../src/app/session');
const defaults = require('../../com.kotl3r.deckshep.sdPlugin/config.json');

const app = (name, overrides = {}) => ({
  client_id: name,
  info: { kind: 'app', platform: 'macos', name },
  connection_state: 'connected',
  session_ids: ['s'],
  ...overrides,
});
const select = (...clients) =>
  new Bridge(defaults, async () => ({ clients })).client();

test('accepts the stable and beta Rex app clients', async () => {
  for (const name of ['Rex', 'Rex Beta'])
    assert.equal((await select(app(name))).client_id, name);
});

test('refuses unknown, disconnected and ambiguous Rex clients', async () => {
  const refused = /Rex app ambiguous or offline/;
  for (const name of ['Rex Nightly', 'rex', '', undefined])
    await assert.rejects(select(app(name)), refused);
  await assert.rejects(
    select(app('Rex', { connection_state: 'disconnected' })),
    refused,
  );
  await assert.rejects(
    select(
      app('Rex', { info: { kind: 'cli', platform: 'macos', name: 'Rex' } }),
    ),
    refused,
  );
  await assert.rejects(select(app('Rex'), app('Rex Beta')), refused);
});
