// Stands in for the plugin in the control hook's tests, as bin/plugin.js of a
// temporary plugin folder. Ends when its input closes.
const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');

const [, , file, mode, detail] = process.argv;
process.stdin.resume().on('end', () => process.exit(0));
const say = (value) => process.stdout.write(JSON.stringify(value) + '\n');

if (mode === 'real') void real(JSON.parse(detail));
else
  net
    .createServer((socket) => {
      let received = '';
      let answered = false;
      socket.on('error', () => {});
      socket.on('close', () => say({ received }));
      socket.on('data', (data) => {
        received += data;
        if (answered || mode === 'silent') return;
        answered = true;
        if (mode === 'drop') return socket.destroy();
        const lines = JSON.parse(detail);
        socket.write(lines.shift());
        if (lines.length) setTimeout(() => socket.write(lines.shift()), 700);
      });
    })
    .listen(file, () => say('ready'));

/** The plugin's own code, with Claude's processes made up around the hook. */
async function real({ root, hashes, output }) {
  const { openControlSocket } = require(root + '/src/mac/control-socket.ts');
  const { nativeSenderCheck } = require(root + '/src/mac/control-sender.ts');
  const { processes } = require(root + '/src/mac/workers.ts');
  const app = '/Applications/Claude.app/Contents/';
  const start = '1';
  const check = nativeSenderCheck({
    bin: fs.realpathSync(path.dirname(process.argv[1])),
    ...hashes,
    list: async () => {
      const facts = await processes();
      for (const fact of facts.values())
        if (fact.command.endsWith('/deckshep-mac-control-hook'))
          fact.parent = 9000001;
      const add = (pid, parent, command) =>
        facts.set(pid, { pid, parent, start, command });
      add(9000001, 9000002, app + 'Resources/claude');
      add(9000002, 1, app + 'MacOS/Claude');
      return facts;
    },
  });
  await openControlSocket(file, {
    wants: ({ name }) => name === 'PermissionRequest',
    check,
    request: async (request) => {
      const { provider, name, session, chat, sender } = request;
      say({
        provider,
        name,
        session,
        chat,
        sender,
        raw: request.raw.toString(),
        result: await request.answer(output),
      });
    },
  });
  say('ready');
}
