// The read-only check. Its notes hold counts and yes or no, and nothing else.
const fs = require('node:fs');
const path = require('node:path');
const { hookEvents } = require('../../../src/agents/shared/desktop-status');
const { HookStatus, desktopStatusEnabled } = require('../../../src/mac/status');
const { LaunchServices } = require('../../../src/mac/system');
const { readOwned } = require('../../../src/platform/owned-files');
const { APPS } = require('./machine.cjs');
const { chatReader, claudeRecords } = require('./records.cjs');

const pass = (item, note) => ({ item, outcome: 'pass', note });
const fail = (item, note) => ({ item, outcome: 'fail', note });
const unsure = (item, note) => ({ item, outcome: 'unsure', note });

/** The real app lookup leaves out an app without saying why, so note which
 * apps reached the signature check. */
async function runningApps(machine) {
  const checked = { claude: 0, codex: 0 };
  let listed = 0;
  const system = new LaunchServices(async (file, args, options) => {
    if (file.endsWith('/codesign')) {
      const provider = Object.keys(APPS).find((name) =>
        args.some((arg) => arg.includes(`"${APPS[name].bundle}"`)),
      );
      if (provider) checked[provider]++;
    }
    const output = await machine.run(file, args, options);
    if (args[0] === 'front')
      listed = new Set(
        output
          .split('\n')
          .slice(1)
          .join('\n')
          .match(/ASN:0x[0-9a-f]+-0x\w+/g),
      ).size;
    return output;
  });
  const apps = await system.apps();
  return (provider) => {
    const item = 'App running and signed';
    if (apps.some((app) => app.provider === provider)) return pass(item);
    if (checked[provider] > 1) return fail(item, 'two copies are running');
    if (checked[provider])
      return fail(item, 'the signature is not the one expected');
    return fail(
      item,
      listed > checked.claude + checked.codex
        ? 'not running, or macOS describes it in a new way'
        : 'not running',
    );
  };
}
async function chatRecords(machine, provider, wait) {
  const item = 'Chat records',
    screen = 'Chat on screen can be read';
  let list, records;
  try {
    list = await chatReader(machine, provider).list();
    if (provider === 'claude') {
      records = claudeRecords(machine.claudeRoot);
      if (records.recent) {
        // Claude may have been replacing one.
        await wait(500);
        records = claudeRecords(machine.claudeRoot);
      }
    }
  } catch {
    return [
      fail(item, 'could not be read'),
      fail(screen, 'the records could not be read'),
    ];
  }
  const { chats, shown } = list;
  const counts =
    `${chats.length} listed` +
    (records
      ? `, ${records.read} records read, ${records.unreadable} unreadable (${records.recent} from the last day)`
      : '');
  const listed = records?.recent
    ? fail(item, counts)
    : chats.length
      ? pass(item, counts)
      : unsure(item, counts + '. Start a local coding chat');
  if (shown === undefined) return [listed, fail(screen, 'no')];
  if (shown === null)
    return [
      listed,
      records?.read && !records.focused
        ? fail(screen, 'no record says when it was shown')
        : unsure(screen, 'none is shown. Show a local coding chat'),
    ];
  return [
    listed,
    chats.some(({ id }) => id === shown)
      ? pass(screen, 'yes')
      : unsure(screen, 'yes, but it is not a listed chat. Show another one'),
  ];
}
function hooks(machine, provider) {
  const item = 'Hooks installed';
  if (!fs.existsSync(path.join(machine.plugin, provider + '-hook.js')))
    return [fail(item, 'DeckShep is not installed in Stream Deck')];
  if (!desktopStatusEnabled(provider, machine.state))
    return [fail(item, 'Show status is off')];
  const events = hookEvents[provider];
  let found = 0;
  try {
    const setup = JSON.parse(
      readOwned(path.join(machine.state, provider + '-setup.json')).toString(),
    );
    const command = provider === 'claude' ? setup.commands.hook : setup.command;
    const settings = JSON.parse(
      readOwned(machine.hookFiles[provider], false, 1048576).toString(),
    );
    if (command)
      found = events.filter((event) =>
        settings.hooks?.[event]?.some((entry) =>
          entry.hooks?.some(
            (hook) => hook.type === 'command' && hook.command === command,
          ),
        ),
      ).length;
  } catch {
    return [fail(item, 'the setup could not be read')];
  }
  const note = `${found} of ${events.length} events`;
  const reported = 'Hooks have reported';
  let heard = false;
  try {
    heard = new HookStatus(machine.state, machine.processes).heard(provider);
  } catch {
    // Records that cannot be read have reported nothing.
  }
  return [
    found === events.length ? pass(item, note) : fail(item, note),
    heard
      ? pass(reported, 'yes')
      : unsure(
          reported,
          'not since Show status was turned on. ' +
            (provider === 'codex'
              ? 'Trust them with /hooks in the Codex CLI, then send a prompt'
              : 'Send a prompt'),
        ),
  ];
}
async function check(machine, providers, wait) {
  let app;
  try {
    app = await runningApps(machine);
  } catch {
    app = () => fail('App running and signed', 'macOS did not list its apps');
  }
  const results = [];
  for (const provider of providers)
    for (const result of [
      app(provider),
      ...(await chatRecords(machine, provider, wait)),
      ...hooks(machine, provider),
    ])
      results.push({ group: APPS[provider].name, ...result });
  return results;
}
module.exports = { check };
