const { AsyncLocalStorage } = require('node:async_hooks');
const { LaunchServices } = require('../../../src/mac/system');

const browsers = new Set([
  'com.google.Chrome',
  'com.google.Chrome.beta',
  'com.google.Chrome.canary',
  'com.apple.Safari',
  'org.mozilla.firefox',
  'com.microsoft.edgemac',
  'com.brave.Browser',
  'company.thebrowser.Browser',
]);

// Reuse exactly the launch reported to the real check. A second query
// could turn an error or an app switch into a successful substitution.
function browser({ serial, info }) {
  if (
    !serial ||
    !info ||
    info.match(/ ASN:0x/g)?.length !== 1 ||
    !info.split('\n', 1)[0].includes(' ' + serial + ':')
  )
    return;
  const bundles = [...info.matchAll(/^\s+bundleID="([^"]+)"/gm)];
  const pids = [...info.matchAll(/^\s+pid = (\d+)\b/gm)];
  if (
    bundles.length !== 1 ||
    !browsers.has(bundles[0][1]) ||
    pids.length !== 1 ||
    !(Number(pids[0][1]) > 0)
  )
    return;
  return [serial, pids[0][1], bundles[0][1]].join('/');
}

function foreground(run, log, now) {
  const clients = new Set();
  const samples = new AsyncLocalStorage();
  const system = new LaunchServices(async (file, args, options) => {
    const out = await log.step('front', () => run(file, args, options));
    if (args[0] === 'info')
      Object.assign(samples.getStore(), { serial: args.at(-1), info: out });
    return out;
  });
  let last = -Infinity,
    focus,
    epoch = 0,
    sampling = false;
  async function check() {
    const sample = {},
      started = now(),
      generation = epoch;
    const real = await samples.run(sample, () => system.rexInFront());
    if (real) {
      if (generation === epoch && !clients.size) last = started;
      return true;
    }
    const p = log.active;
    if (
      !focus ||
      generation !== epoch ||
      (p?.kind === 'Navigation' && p.writes)
    )
      return false;
    return log.step('added', () => {
      const launch = browser(sample);
      if (!launch) return false;
      focus.launch ??= launch;
      return launch === focus.launch;
    });
  }
  return {
    page(client, hasFocus) {
      const had = clients.size > 0;
      if (hasFocus) clients.add(client);
      else clients.delete(client);
      if (had === !!clients.size) return;
      epoch++;
      focus = clients.size && now() - last <= 1500 ? {} : undefined;
      last = -Infinity;
    },
    async sample() {
      if (sampling || clients.size || log.active) return;
      sampling = true;
      try {
        await check();
      } finally {
        sampling = false;
      }
    },
    async rexInFront() {
      const result = await check();
      const p = log.current();
      if (!result && p) {
        if (p.kind !== 'Navigation' || p.writes) log.note('Not in front');
        if (p.writes) p.failed = true;
      }
      return result;
    },
  };
}
module.exports = { foreground };
