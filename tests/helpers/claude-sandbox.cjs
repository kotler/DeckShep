'use strict';
// A real Claude Code in a sandbox: an empty home, a pretend API on loopback and
// a private terminal. It holds no account, chat or file of the person running
// it, so its screens can be kept as test input. It is not a live test: it never
// reaches Rex, an installed Claude or the network.
const { spawn } = require('node:child_process'),
  { createHash } = require('node:crypto'),
  fs = require('node:fs'),
  http = require('node:http'),
  os = require('node:os'),
  path = require('node:path'),
  { setTimeout: delay } = require('node:timers/promises');
const { Terminal } = require('@xterm/headless');

// Built at run time so that no scanner mistakes it for a credential.
const KEY = ['sk', 'ant', 'api03', 'x'.repeat(80)].join('-');

/** The key names DeckShep passes to `rex send-key`, as a terminal sends them. */
const KEYS = {
  'alt+p': '\x1bp',
  'shift+tab': '\x1b[Z',
  enter: '\r',
  escape: '\x1b',
  tab: '\t',
  space: ' ',
  s: 's',
  up: '\x1b[A',
  down: '\x1b[B',
  right: '\x1b[C',
  left: '\x1b[D',
  'ctrl+x': '\x18',
  'ctrl+s': '\x13',
};

// Node has no terminal of its own. Closing standard input ends Claude, so a
// crashed run leaves nothing behind.
const TERMINAL = `
import fcntl, os, pty, select, signal, struct, sys, termios
rows, columns = int(sys.argv[1]), int(sys.argv[2])
pid, fd = pty.fork()
if pid == 0:
    fcntl.ioctl(0, termios.TIOCSWINSZ, struct.pack("HHHH", rows, columns, 0, 0))
    os.execv(sys.argv[3], sys.argv[3:])
while True:
    ready = select.select([0, fd], [], [])[0]
    if 0 in ready:
        keys = os.read(0, 65536)
        if not keys:
            break
        os.write(fd, keys)
    if fd in ready:
        try:
            screen = os.read(fd, 65536)
        except OSError:
            break
        if not screen:
            break
        os.write(1, screen)
os.kill(pid, signal.SIGKILL)
os.waitpid(pid, 0)
`;

/** Answers every model request from a script; `hold` leaves the turn running. */
async function pretendApi(turns) {
  const results = [],
    open = new Set();
  const server = http.createServer((request, response) => {
    let body = '';
    request.on('data', (chunk) => (body += chunk));
    request.on('end', () => {
      if (!/^\/v1\/messages(?:\?|$)/.test(request.url || '')) {
        response.writeHead(404, { 'content-type': 'application/json' });
        response.end('{"type":"error","error":{"type":"not_found_error"}}');
        return;
      }
      const message = JSON.parse(body);
      for (const part of message.messages.at(-1)?.content || [])
        if (part.type === 'tool_result') results.push(part);
      // Side requests, such as a chat title, carry no tools.
      const step = message.tools?.length
        ? (turns.shift() ?? { text: 'Done.' })
        : { text: 'Sandbox chat' };
      const send = (type, data) =>
        response.write(
          `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`,
        );
      response.writeHead(200, { 'content-type': 'text/event-stream' });
      send('message_start', {
        message: {
          id: 'msg_sandbox',
          type: 'message',
          role: 'assistant',
          model: message.model,
          content: [],
          stop_reason: null,
          stop_sequence: null,
          usage: { input_tokens: 1, output_tokens: 1 },
        },
      });
      // Several calls in one message are asked for one after the other.
      const parts = step.calls ?? [step];
      for (const [index, part] of parts.entries()) {
        send('content_block_start', {
          index,
          content_block: part.tool
            ? {
                type: 'tool_use',
                id: 'toolu_sandbox' + (index || ''),
                name: part.tool,
                input: {},
              }
            : { type: 'text', text: '' },
        });
        send('content_block_delta', {
          index,
          delta: part.tool
            ? {
                type: 'input_json_delta',
                partial_json: JSON.stringify(part.input),
              }
            : { type: 'text_delta', text: part.text },
        });
        if (part.hold) {
          open.add(response);
          return;
        }
        send('content_block_stop', { index });
      }
      send('message_delta', {
        delta: {
          stop_reason: parts[0].tool ? 'tool_use' : 'end_turn',
          stop_sequence: null,
        },
        usage: { output_tokens: 1 },
      });
      send('message_stop', {});
      response.end();
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    results,
    close() {
      for (const response of open) response.destroy();
      server.closeAllConnections();
      server.close();
    },
  };
}

async function openClaude({
  binary,
  args = [],
  turns = [],
  columns = 100,
  rows = 40,
  settings,
}) {
  const home = fs.realpathSync(
      fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-claude-')),
    ),
    work = path.join(home, 'work');
  fs.mkdirSync(work);
  fs.mkdirSync(path.join(home, '.claude'));
  fs.writeFileSync(
    path.join(home, '.claude.json'),
    JSON.stringify({
      hasCompletedOnboarding: true,
      theme: 'dark',
      customApiKeyResponses: { approved: [KEY.slice(-20)], rejected: [] },
      projects: {
        [work]: {
          hasTrustDialogAccepted: true,
          hasCompletedProjectOnboarding: true,
        },
      },
    }),
  );
  if (settings)
    fs.writeFileSync(
      path.join(home, '.claude/settings.json'),
      JSON.stringify(settings),
    );
  const api = await pretendApi([...turns]);
  const child = spawn(
    'python3',
    ['-c', TERMINAL, String(rows), String(columns), binary, ...args],
    {
      cwd: work,
      // Nothing is inherited: a developer's account variables stay outside.
      env: {
        HOME: home,
        TMPDIR: home,
        PATH: '/usr/bin:/bin:/usr/sbin:/sbin',
        SHELL: '/bin/sh',
        TERM: 'xterm-256color',
        COLORTERM: 'truecolor',
        // Claude draws its own cursor in a terminal it does not know. DeckShep
        // needs the terminal's, which Claude shows in Rex.
        CLAUDE_CODE_NATIVE_CURSOR: '1',
        LANG: 'en_US.UTF-8',
        ANTHROPIC_API_KEY: KEY,
        ANTHROPIC_BASE_URL: api.url,
        CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
        DISABLE_AUTOUPDATER: '1',
      },
      stdio: ['pipe', 'pipe', 'ignore'],
    },
  );
  let exited = false;
  const gone = new Promise((resolve) =>
    child.once('close', () => {
      exited = true;
      resolve();
    }),
  );
  child.on('error', () => {});
  child.stdin.on('error', () => {});
  const terminal = new Terminal({
    rows,
    cols: columns,
    allowProposedApi: true,
  });
  let hidden = false,
    painted = Date.now();
  for (const [final, value] of [
    ['h', false],
    ['l', true],
  ])
    terminal.parser.registerCsiHandler({ prefix: '?', final }, (params) => {
      if (params.includes(25)) hidden = value;
      return false;
    });
  child.stdout.on('data', (chunk) => {
    painted = Date.now();
    terminal.write(chunk);
  });
  terminal.onData((reply) => child.stdin.write(reply));

  const line = (row) =>
    terminal.buffer.active.getLine(terminal.buffer.active.baseY + row);
  /** The same facts the Rex reader takes from its viewport. */
  function view() {
    const text = Array.from({ length: rows }, (_, row) =>
      line(row).translateToString(true),
    )
      .join('\n')
      .trimEnd();
    const { cursorX, cursorY } = terminal.buffer.active;
    const suffix = [];
    for (let x = 2; x < columns; x++) {
      const cell = line(cursorY).getCell(x);
      if (cell.getChars().trim()) suffix.push(cell);
    }
    return {
      text,
      cursor: hidden ? null : { row: cursorY + 1, column: cursorX + 1 },
      ...(!hidden &&
      cursorX === 2 &&
      suffix.length &&
      suffix.every((cell) => cell.isDim())
        ? { dimmedCursorSuffix: true }
        : {}),
      hash: createHash('sha256').update(text).digest('hex'),
    };
  }
  /** Wait until the screen shows what `ready` looks for and stops moving. */
  async function until(ready, what, { timeout = 15000, quiet = 150 } = {}) {
    for (const end = Date.now() + timeout; Date.now() < end;) {
      if (exited) throw Error(`Claude closed while waiting for ${what}`);
      const now = view();
      if (Date.now() - painted > quiet && ready(now)) return now;
      await delay(30);
    }
    throw Object.assign(Error(`No ${what}`), { screen: view().text });
  }
  return {
    api,
    /** Changes on every run, so recordings leave it out. */
    folder: path.basename(home),
    view,
    until,
    press(...keys) {
      for (const key of keys) {
        if (!KEYS[key]) throw Error(`No sandbox key ${key}`);
        child.stdin.write(KEYS[key]);
      }
    },
    /** What Claude says about itself in its own folder. */
    registration() {
      try {
        const folder = path.join(home, '.claude/sessions');
        const [file] = fs.globSync('[0-9]*.json', { cwd: folder });
        const record = fs.readFileSync(path.join(folder, file), 'utf8');
        return { ...JSON.parse(record), pid: Number.parseInt(file, 10) };
      } catch {
        return undefined;
      }
    },
    paste: (text) => child.stdin.write(`\x1b[200~${text}\x1b[201~`),
    async close() {
      api.close();
      child.stdin.end();
      await gone;
      terminal.dispose();
      fs.rmSync(home, { recursive: true, force: true, maxRetries: 5 });
    },
  };
}

module.exports = { openClaude };
