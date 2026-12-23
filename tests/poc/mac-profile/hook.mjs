// Trial recorder. Runs for every Claude and Codex event while installed, so it
// stays silent, never fails the agent and stores no prompt, path or chat ID.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const [, , provider, directory] = process.argv;
const events = /^[A-Za-z]{1,40}$/;
const questions = [
  'AskUserQuestion',
  'request_user_input',
  'request_user_input_async',
  'functions.request_user_input_async',
];

/** Names the kind of each ancestor process without storing its path. */
function role(command) {
  if (command === '/Applications/Claude.app/Contents/MacOS/Claude')
    return 'claude-app';
  if (command === '/Applications/ChatGPT.app/Contents/MacOS/ChatGPT')
    return 'codex-app';
  if (command.startsWith('/Applications/ChatGPT.app/'))
    return path.basename(command) === 'codex'
      ? 'codex-app-worker'
      : 'codex-app-helper';
  if (command.startsWith('/Applications/Claude.app/'))
    return 'claude-app-helper';
  const name = path.basename(command);
  if (name === 'codex') return 'codex-other';
  if (name === 'claude')
    return command.includes('/Application Support/Claude/')
      ? 'claude-app-worker'
      : 'claude-other';
  return 'other';
}
function ancestry() {
  const rows = execFileSync('/bin/ps', ['-axo', 'pid=,ppid=,comm='], {
    encoding: 'utf8',
    timeout: 2000,
    maxBuffer: 8 << 20,
  });
  const processes = new Map();
  for (const line of rows.split('\n')) {
    const match = /^\s*(\d+)\s+(\d+)\s+(.+?)\s*$/.exec(line);
    if (match)
      processes.set(Number(match[1]), {
        parent: Number(match[2]),
        role: role(match[3]),
      });
  }
  const roles = [];
  let pid = process.ppid;
  for (let depth = 0; depth < 10 && pid > 1; depth++) {
    const entry = processes.get(pid);
    if (!entry) break;
    roles.push(entry.role);
    pid = entry.parent;
  }
  return roles;
}
try {
  const input = JSON.parse(fs.readFileSync(0, 'utf8'));
  const trial = JSON.parse(
    fs.readFileSync(path.join(directory, 'trial.json'), 'utf8'),
  );
  const host = process.env.CLAUDE_CODE_HOST_SESSION_ID;
  const chat = (trial.chats[provider] ?? []).find(
    (c) =>
      c.id === input.session_id ||
      (provider === 'claude' && (c.id === host || c.cli === input.session_id)),
  );
  const event = events.test(input.hook_event_name)
    ? input.hook_event_name
    : 'invalid';
  const record = chat
    ? {
        provider,
        event,
        chat: chat.label,
        at: Date.now(),
        question: questions.includes(input.tool_name),
        matchedBy: chat.id === input.session_id ? 'session' : 'host-or-cli',
        subagent: Boolean(input.agent_id),
        ancestry: ancestry(),
      }
    : { provider, event, chat: null };
  fs.appendFileSync(
    path.join(directory, 'events.jsonl'),
    JSON.stringify(record) + '\n',
    { mode: 0o600 },
  );
} catch {
  /* The trial must never disturb an agent. */
}
