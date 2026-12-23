// Throwaway trial for the Mac profile. See README.md in this folder.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline/promises';
import { createHash, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { updateHooks } from '../../../src/omarchy/setup.ts';

export const AUTHORIZATION = 'signed-in-desktop-apps';
const TITLES = { A: 'DeckShep trial A', B: 'DeckShep trial B' };
const WATCH_MS = 4000;
const APPS = {
  claude: {
    name: 'Claude',
    bundle: 'com.anthropic.claudefordesktop',
    executable: '/Applications/Claude.app/Contents/MacOS/Claude',
    link: (id) => 'claude://code/continue?session=' + id,
    missing: () => 'local_' + randomUUID(),
  },
  codex: {
    name: 'ChatGPT',
    bundle: 'com.openai.codex',
    executable: '/Applications/ChatGPT.app/Contents/MacOS/ChatGPT',
    link: (id) => 'codex://threads/' + id,
    missing: () => randomUUID(),
  },
};
const providers = Object.keys(APPS);
const ids = {
  claude: /^local_[A-Za-z0-9-]{1,64}$/,
  codex: /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/,
};
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const quote = (text) => "'" + text.replace(/'/g, "'\\''") + "'";
// One place decides the home folder, so a test can never fall back to the real one.
const home = () => {
  const value = process.env.HOME || os.homedir();
  if (process.env.NODE_TEST_CONTEXT && value === os.userInfo().homedir)
    throw Error('Tests must use a temporary home');
  return value;
};
const codexHome = () => process.env.CODEX_HOME || path.join(home(), '.codex');
export const stateDirectory = () =>
  path.join(home(), 'Library/Application Support/DeckShep/mac-profile-trial');
const stateFile = (name) => path.join(stateDirectory(), name);
const hookFile = (provider) =>
  provider === 'codex'
    ? path.join(codexHome(), 'hooks.json')
    : path.join(
        process.env.CLAUDE_CONFIG_DIR || path.join(home(), '.claude'),
        'settings.json',
      );
const hookCommand = (provider) =>
  [
    process.execPath,
    fileURLToPath(new URL('hook.mjs', import.meta.url)),
    provider,
    stateDirectory(),
  ]
    .map(quote)
    .join(' ');

function requireAuthorization() {
  if (
    process.env.CI ||
    process.env.ASW_LIVE !== '1' ||
    process.env.ASW_LIVE_AUTHORIZATION !== AUTHORIZATION
  )
    throw Error('This step needs explicit authorization. See README.md.');
}
/** Claude's local Code sessions. Only these fields leave the parser. */
export function claudeSessions() {
  const root = path.join(
    home(),
    'Library/Application Support/Claude/claude-code-sessions',
  );
  if (!fs.existsSync(root)) return [];
  return fs
    .readdirSync(root, { recursive: true, encoding: 'utf8' })
    .filter((file) => /(?:^|\/)local_[^/]+\.json$/.test(file))
    .flatMap((file) => {
      try {
        const data = JSON.parse(fs.readFileSync(path.join(root, file), 'utf8'));
        return ids.claude.test(data.sessionId)
          ? [
              {
                id: data.sessionId,
                cli: data.cliSessionId,
                title: data.title,
                focused: data.lastFocusedAt ?? 0,
              },
            ]
          : [];
      } catch {
        return []; // The app may be replacing this file.
      }
    });
}
function codexThreads() {
  const file = path.join(codexHome(), 'state_5.sqlite');
  if (!fs.existsSync(file)) return [];
  const names = Object.values(TITLES)
    .map((title) => `'${title}'`)
    .join(',');
  const out = execFileSync(
    '/usr/bin/sqlite3',
    [
      '-readonly',
      '-json',
      file,
      `select id, coalesce(nullif(name,''), title) as title from threads
       where name in (${names}) or title in (${names})`,
    ],
    { encoding: 'utf8', timeout: 5000 },
  );
  return JSON.parse(out || '[]');
}
/** The two trial chats, by exact title. Any other count refuses. */
export function trialChats(provider) {
  const all = provider === 'claude' ? claudeSessions() : codexThreads();
  return Object.entries(TITLES).map(([label, title]) => {
    const found = all.filter((chat) => chat.title === title);
    if (found.length !== 1 || !ids[provider].test(found[0].id))
      throw Error(
        `${APPS[provider].name}: found ${found.length} chats named "${title}", need 1`,
      );
    return { label, id: found[0].id, cli: found[0].cli };
  });
}
function readHooks(file) {
  try {
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.nlink !== 1 || stat.uid !== process.getuid())
      throw Error('Hook file is a link or is not yours. Nothing changed.');
    return { bytes: fs.readFileSync(file), mode: stat.mode & 0o777 };
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return { bytes: null, mode: 0o600 };
  }
}
function replace(file, bytes, mode) {
  const temporary = file + '.deckshep-trial-' + process.pid;
  fs.writeFileSync(temporary, bytes, { mode, flag: 'wx' });
  fs.renameSync(temporary, file);
}
const save = (name, value) =>
  replace(stateFile(name), JSON.stringify(value, null, 2) + '\n', 0o600);
const load = (name) => JSON.parse(fs.readFileSync(stateFile(name), 'utf8'));

export function hooksOn(selected = providers) {
  if (fs.existsSync(stateFile('installed.json')))
    throw Error('Trial hooks are already on. Run hooks-off first.');
  const chats = Object.fromEntries(selected.map((p) => [p, trialChats(p)]));
  const plans = selected.map((provider) => {
    const file = hookFile(provider);
    const { bytes, mode } = readHooks(file);
    const command = hookCommand(provider);
    const next = updateHooks(
      bytes ? JSON.parse(bytes.toString('utf8')) : {},
      provider,
      [command],
      command,
    );
    const installed = Buffer.from(JSON.stringify(next, null, 2) + '\n');
    return { provider, file, mode, command, bytes, installed };
  });
  fs.mkdirSync(stateDirectory(), { recursive: true, mode: 0o700 });
  fs.chmodSync(stateDirectory(), 0o700);
  save('trial.json', { chats });
  // Record everything needed to undo before the first real file changes.
  save(
    'installed.json',
    plans.map(({ provider, file, mode, command, bytes, installed }) => ({
      provider,
      file,
      mode,
      command,
      original: bytes ? bytes.toString('base64') : null,
      installed: hash(installed),
    })),
  );
  for (const { file, bytes, installed, mode } of plans) {
    const now = readHooks(file).bytes;
    if (bytes ? !now?.equals(bytes) : now)
      throw Error('A hook file changed during setup. Run hooks-off.');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    replace(file, installed, mode);
  }
  return plans.map(({ file }) => file);
}
/** Restores the exact original, or removes only our entries if it changed. */
export function hooksOff() {
  if (!fs.existsSync(stateFile('installed.json'))) return [];
  const results = load('installed.json').map((entry) => {
    const { bytes, mode } = readHooks(entry.file);
    const original =
      entry.original === null ? null : Buffer.from(entry.original, 'base64');
    if (!bytes) return [entry.file, 'already gone'];
    if (original?.equals(bytes)) return [entry.file, 'unchanged'];
    if (hash(bytes) === entry.installed) {
      if (original) replace(entry.file, original, mode);
      else fs.rmSync(entry.file);
      return [entry.file, 'restored exactly'];
    }
    const next = updateHooks(
      JSON.parse(bytes.toString('utf8')),
      entry.provider,
      [entry.command],
      null,
    );
    replace(entry.file, JSON.stringify(next, null, 2) + '\n', mode);
    return [entry.file, 'changed since setup: removed only the trial hooks'];
  });
  fs.rmSync(stateFile('installed.json'));
  return results;
}
export const scenarios = [
  ['front', 'B', 'Show chat A and leave the app in front.'],
  ['behind', 'A', 'Show chat B, then bring another app in front.'],
  ['minimized', 'B', 'Show chat A, then minimize the app window.'],
  ['other-space', 'A', 'Show chat B, then switch to a different Space.'],
  ['missing', null, 'Show chat A. The link will name a chat that is not real.'],
  ['archived', 'B', 'Archive chat B, then show chat A.'],
];
function systemPort() {
  const run = (file, args) =>
    execFileSync(file, args, { encoding: 'utf8', timeout: 5000 });
  return {
    running: (app) =>
      run('/bin/ps', ['-axo', 'comm=']).split('\n').includes(app.executable),
    front: () =>
      /"?(?:bundleID|CFBundleIdentifier)"?\s*=\s*"([^"]+)"/i.exec(
        run('/usr/bin/lsappinfo', [
          'info',
          '-only',
          'bundleid',
          run('/usr/bin/lsappinfo', ['front']).trim(),
        ]),
      )?.[1] ?? null,
    open: (app, link) => run('/usr/bin/open', ['-b', app.bundle, link]),
    sessions: claudeSessions,
    wait: delay,
    now: () => performance.now(),
    say: console.log,
  };
}
export async function jump(provider, ask, port = systemPort()) {
  const app = APPS[provider];
  const chats = trialChats(provider);
  const results = [];
  for (const [scenario, label, setup] of scenarios) {
    port.say(`\n${app.name} · ${scenario}\n  ${setup}`);
    const go = await ask(
      '  Press Return, then set that up within 8 seconds (s to skip): ',
    );
    if (go.trim().toLowerCase() === 's') continue;
    await port.wait(8000);
    // Opening a link would launch a closed app, which the design rules out.
    if (!port.running(app)) throw Error(`${app.name} is not running`);
    const target = chats.find((chat) => chat.label === label);
    const before = new Map(port.sessions().map((s) => [s.id, s.focused]));
    const result = {
      provider,
      scenario,
      target: label,
      frontBefore: port.front() === app.bundle,
      frontAfterMs: null,
      focusRecordMs: null,
      otherFocusRecords: 0,
    };
    const start = port.now();
    port.open(app, app.link(target?.id ?? app.missing()));
    const others = new Set();
    while (port.now() - start < WATCH_MS) {
      const elapsed = Math.round(port.now() - start);
      if (result.frontAfterMs === null && port.front() === app.bundle)
        result.frontAfterMs = elapsed;
      if (provider === 'claude')
        for (const session of port.sessions()) {
          if (session.focused === before.get(session.id)) continue;
          if (session.id === target?.id) result.focusRecordMs ??= elapsed;
          else others.add(session.id);
        }
      await port.wait(100);
    }
    result.otherFocusRecords = others.size;
    const seen = await ask('  Which chat is showing? (a, b, other, none): ');
    result.showing = ['a', 'b', 'other', 'none'].includes(
      seen.trim().toLowerCase(),
    )
      ? seen.trim().toLowerCase()
      : 'unclear';
    results.push(result);
    port.say('  ' + JSON.stringify(result));
  }
  return results;
}
export function summarizeEvents(text) {
  const groups = new Map();
  for (const line of text.split('\n').filter(Boolean)) {
    const e = JSON.parse(line);
    const key = [
      e.provider,
      e.chat ? 'chat ' + e.chat : 'another chat',
      e.event + (e.question ? ' (question)' : ''),
      ...(e.chat ? [e.matchedBy, e.ancestry.join(' < ') || 'no ancestry'] : []),
    ].join(' | ');
    groups.set(key, (groups.get(key) ?? 0) + 1);
  }
  return [...groups].map(([key, count]) => `${count} × ${key}`);
}
async function main([command, provider]) {
  if (provider !== undefined && !providers.includes(provider))
    throw Error('Choose claude or codex');
  const selected = provider ? [provider] : providers;
  if (command === 'check') {
    const port = systemPort();
    for (const p of selected) {
      let chats = 'both trial chats found';
      try {
        trialChats(p);
      } catch (error) {
        chats = error.message;
      }
      console.log(
        `${APPS[p].name}: ${port.running(APPS[p]) ? 'running' : 'not running'}; ${chats}`,
      );
      readHooks(hookFile(p));
    }
    console.log(
      'Trial hooks: ' +
        (fs.existsSync(stateFile('installed.json')) ? 'on' : 'off'),
    );
  } else if (command === 'hooks-on') {
    requireAuthorization();
    for (const file of hooksOn(selected)) console.log('Added hooks to ' + file);
  } else if (command === 'hooks-off') {
    for (const [file, outcome] of hooksOff())
      console.log(file + ': ' + outcome);
    console.log('Trial hooks are off.');
  } else if (command === 'events') {
    const file = stateFile('events.jsonl');
    console.log(
      fs.existsSync(file)
        ? summarizeEvents(fs.readFileSync(file, 'utf8')).join('\n')
        : 'No events recorded.',
    );
  } else if (command === 'jump' && provider) {
    requireAuthorization();
    const terminal = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
    });
    try {
      await jump(provider, (question) => terminal.question(question));
    } finally {
      terminal.close();
    }
  } else if (command === 'clean') {
    if (fs.existsSync(stateFile('installed.json')))
      throw Error('Run hooks-off first.');
    fs.rmSync(stateDirectory(), { recursive: true, force: true });
    console.log('Removed the trial records.');
  } else
    console.log(
      'Commands: check, jump <claude|codex>, hooks-on [claude|codex], events, hooks-off, clean. See README.md.',
    );
}
if (path.resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url))
  void main(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
