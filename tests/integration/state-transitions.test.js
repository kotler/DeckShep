'use strict';
// Every status change of an agent, and every way to reach one that needs the
// user, in one table per app. A row fails if a key shows the wrong state, if
// Attention misses an agent or keeps one that was seen, or if a route never
// counts as seeing the agent.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  desktopChats,
  herdrOnMac,
  herdrProfile,
  reasons,
  rexOnMac,
  rexProfile,
} = require('../helpers/agent-worlds');

const every = [
  'ready',
  'working',
  'approval',
  'question',
  'done',
  'error',
  'unknown',
];
const without = (...states) => every.filter((s) => !states.includes(s));
const elsewhere = ['another app', 'another agent'];
/** What each app can report, and where the user can come from. `waitsClear`:
 * a request leaves Attention once its agent was seen, as Mac keys work. */
const APPS = [
  {
    name: 'Claude app on Mac',
    open: desktopChats('claude'),
    // A chat without a status says so only while Show status is off.
    states: without('unknown'),
    from: elsewhere,
    waitsClear: true,
  },
  {
    name: 'Codex app on Mac',
    open: desktopChats('codex'),
    // Codex has no hook for a turn that failed.
    states: without('unknown', 'error'),
    from: elsewhere,
    waitsClear: true,
  },
  {
    name: 'Codex in Rex on Mac',
    open: rexOnMac('codex'),
    states: every,
    from: elsewhere,
    waitsClear: true,
  },
  {
    name: 'Claude in Rex on Mac',
    open: rexOnMac('claude'),
    states: every,
    from: elsewhere,
    waitsClear: true,
  },
  {
    name: 'Herdr App on Mac',
    open: herdrOnMac,
    // Herdr does not tell an approval from a question.
    states: without('approval'),
    from: elsewhere,
    waitsClear: true,
  },
  // These two profiles follow the selected agent, whichever app is in front.
  {
    name: 'Rex profile, Codex',
    open: rexProfile('codex'),
    states: every,
    from: ['another agent'],
  },
  {
    name: 'Rex profile, Claude',
    open: rexProfile('claude'),
    states: every,
    from: ['another agent'],
  },
  {
    name: 'Herdr App profile',
    open: herdrProfile,
    states: without('approval'),
    from: ['another agent'],
  },
];
const ROUTES = ['its own key', 'Next', 'Attention', 'hand'];

for (const { name, open, states, from, waitsClear } of APPS) {
  for (const before of states)
    test(`${name}: every change from ${before} shows on its key and on Attention`, async (t) => {
      const d = await open(t);
      await d.lookAway('another agent');
      for (const after of states.filter((state) => state !== before)) {
        for (const state of [before, after]) {
          await d.become(state);
          const label = `${before} to ${after}, now ${state}`;
          assert.equal(d.state(), state, label);
          assert.equal(d.attention(), reasons[state], label);
        }
      }
    });

  for (const place of from)
    for (const route of ROUTES)
      test(`${name}: from ${place} by ${route}, only what was seen clears`, async (t) => {
        for (const state of states.filter((state) => reasons[state])) {
          const d = await open(t);
          await d.lookAway(place);
          await d.become(state);
          assert.equal(d.state(), state);
          await d.routes[route]();
          await d.wait(1500);
          assert.ok(d.selected(), `${state}: reached`);
          await d.lookAway('another app');
          assert.equal(d.state(), state, `${state}: a glance is not enough`);
          assert.equal(d.attention(), reasons[state], state);

          await d.lookAway(place);
          await d.routes[route]();
          for (let n = 0; n < 3; n++) await d.wait(1500);
          const seen = state === 'done' ? 'ready' : state;
          assert.equal(d.state(), seen, `${state}: seen`);
          await d.lookAway('another app');
          assert.equal(d.state(), seen, `${state}: seen, then left`);
          const clears =
            state === 'done' || (waitsClear && reasons[state] === 'waiting');
          assert.equal(
            d.attention(),
            clears ? undefined : reasons[state],
            `${state}: Attention after it was seen`,
          );

          // The same state again is news.
          await d.become('working');
          await d.become(state);
          assert.equal(d.state(), state, `${state}: again`);
          assert.equal(d.attention(), reasons[state], `${state}: again`);
        }
      });

  test(`${name}: nothing clears while another agent is in view`, async (t) => {
    const d = await open(t);
    await d.lookAway('another agent');
    await d.become('done');
    for (let n = 0; n < 6; n++) await d.wait(2000);
    assert.equal(d.state(), 'done');
    assert.equal(d.attention(), 'done');
  });
}
