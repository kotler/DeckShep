// Runs the built plugin in a private Hyprland, with stand-in agents. Nothing in
// it can reach the user's desktop, home folder, session services or network.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { Refusal } = require('./browser.cjs');

const run = promisify(execFile);
const repo = path.resolve(__dirname, '../../..');
const PARTS = ['navigation', 'terminals', 'apps'];
const LIMIT_S = 75;
const TOOLS = [
  ...['bwrap', 'prlimit', 'timeout', 'cc', 'sway', 'Hyprland', 'hyprctl'],
  ...['foot', 'footclient', 'flock', 'ss'],
];
const RENDER = '/dev/dri';

function requirements() {
  if (process.platform !== 'linux') throw new Refusal('This needs Linux.');
  const missing = TOOLS.filter((name) => !fs.existsSync('/usr/bin/' + name));
  if (missing.length)
    throw new Refusal('Install these first: ' + missing.join(', ') + '.');
  const node = fs.existsSync(RENDER)
    ? fs.readdirSync(RENDER).find((name) => /^renderD\d+$/.test(name))
    : undefined;
  if (!node) throw new Refusal('This needs a GPU render node.');
  return path.join(RENDER, node);
}
/** The whole boundary. Only `out` is writable, and only a render node of the
 * GPU is present, which cannot change what a screen shows. */
function boundary({ render, plugin, tools, out, part }) {
  const node = path.dirname(path.dirname(fs.realpathSync(process.execPath)));
  const uid = process.getuid();
  const readonly = (from, to = from) => ['--ro-bind', from, to];
  return [
    // One byte: no crash report on the user's desktop if a stand-in crashes.
    ...['--core=1:1', 'timeout', '-k', '3', String(LIMIT_S), 'bwrap'],
    ...['--unshare-user', '--unshare-pid', '--unshare-net', '--unshare-ipc'],
    ...['--die-with-parent', '--new-session'],
    ...readonly('/usr'),
    ...['--symlink', 'usr/lib', '/lib', '--symlink', 'usr/lib', '/lib64'],
    ...['--symlink', 'usr/bin', '/bin'],
    ...readonly('/etc'),
    ...readonly('/sys'),
    ...['--proc', '/proc', '--dev', '/dev', '--dev-bind', render, render],
    ...['--tmpfs', '/run', '--dir', `/run/user/${uid}`],
    ...['--chmod', '0700', `/run/user/${uid}`],
    ...['--tmpfs', '/tmp', '--tmpfs', '/home'],
    ...['--dir', '/tmp/standin', '--chmod', '0700', '/tmp/standin'],
    // Room for stand-ins where the desktop apps' packages are installed.
    ...['/usr/lib/chatgpt', '/usr/lib/claude-desktop'].flatMap((dir) =>
      fs.existsSync(dir) ? ['--tmpfs', dir] : [],
    ),
    ...(node === '/usr' ? [] : readonly(node, '/node')),
    ...readonly(path.join(repo, 'node_modules'), '/repo/node_modules'),
    ...readonly(path.join(repo, 'tests/live'), '/repo/tests/live'),
    ...readonly(plugin, '/plugin'),
    ...readonly(tools, '/tools'),
    ...['--bind', out, '/out', '--clearenv'],
    ...Object.entries({
      PATH: (node === '/usr' ? '' : '/node/bin:') + '/usr/bin',
      HOME: '/tmp/standin',
      XDG_CONFIG_HOME: '/tmp/standin/.config',
      XDG_RUNTIME_DIR: `/run/user/${uid}`,
      LANG: 'C.UTF-8',
      SANDBOX_PART: part,
    }).flatMap(([name, value]) => ['--setenv', name, value]),
    ...['node', '/repo/tests/live/omarchy-desktop/inside.cjs'],
  ];
}
async function sandbox({ build, only }) {
  const render = requirements();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'deckshep-sandbox-'));
  try {
    const tools = path.join(dir, 'tools');
    fs.mkdirSync(tools);
    const source = (name) => path.join(__dirname, name);
    const [plugin] = await Promise.all([
      build(path.join(dir, 'plugins')),
      run('/usr/bin/cc', ['-O1', '-o', tools + '/agent', source('agent.c')]),
      run('/usr/bin/cc', [
        ...['-shared', '-fPIC', '-o', tools + '/xdg-shell.so'],
        source('xdg-shell.c'),
      ]),
    ]);
    // Each part has a desktop of its own, so they can run at once.
    const parts = await Promise.all(
      (only ? [only] : PARTS).map(async (part) => {
        const out = path.join(dir, part);
        fs.mkdirSync(out);
        const args = boundary({ render, plugin, tools, out, part });
        const failed = await run('/usr/bin/prlimit', args).then(
          () => false,
          () => true,
        );
        let results = [];
        try {
          results = JSON.parse(fs.readFileSync(out + '/results.json'));
        } catch {
          // The part ended before its first result. That is a failure below.
        }
        const group = part[0].toUpperCase() + part.slice(1);
        const told = results.some(({ outcome }) => outcome === 'fail');
        if ((failed && !told) || !results.length)
          results.push({
            item: 'the run finished',
            outcome: 'fail',
            note: `it stopped early, or took over ${LIMIT_S} seconds`,
          });
        return results.map((result) => ({ group, ...result }));
      }),
    );
    return parts.flat();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
module.exports = { PARTS, boundary, sandbox };
