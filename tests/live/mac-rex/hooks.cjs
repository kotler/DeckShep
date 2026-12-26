// Claude's permission hook for the trial agents. It is in the settings of the trial
// folder, so no other Claude runs it, and it only believes this page.
const fs = require('node:fs');
const path = require('node:path');
const { openControlSocket } = require('../../../src/mac/control-socket');
const { Refusal } = require('../mac-desktop/machine.cjs');
const {
  at,
  build,
  senderCheck,
  setup,
  startedByShell,
  underTrustedShell,
} = require('../mac-desktop/controls.cjs');
const { trial } = require('./trial.cjs');

/** The same Mac, with this page's own hook, socket and record. */
const own = (mac) => ({
  ...mac,
  main: 'tests/live/mac-rex.cjs',
  controls: path.join(path.dirname(mac.controls), 'live-rex'),
  hookFiles: {
    claude: path.join(
      mac.home,
      'deckshep-rex-trial/.claude/settings.local.json',
    ),
  },
});

function hooks(mac) {
  const machine = own(mac);
  const target = setup(machine, 'claude');
  return {
    on: () => target.enabled(),
    /** `hooks-on` or `hooks-off`. */
    async change(on, say, make = build) {
      trial(mac.home);
      if (on) {
        say('Building the hook. This takes about 20 seconds.');
        await make(machine);
      }
      if (on || target.enabled()) {
        try {
          target.preview(on);
          target.apply();
        } catch {
          throw new Refusal('The trial folder settings could not be changed.');
        }
      }
      if (!on) fs.rmSync(at(machine).bin, { recursive: true, force: true });
      say(
        on
          ? 'Claude hooks are on in the trial folder. Start a new Claude there.'
          : 'Claude hooks are off in the trial folder.',
      );
    },
    open: (ports) =>
      openControlSocket(at(machine).socket, {
        ...ports,
        check: senderCheck(machine),
      }),
    /** The hook only believes a program that its shell started. */
    trusted: () => startedByShell(machine),
    restart: (args, signal) => underTrustedShell(machine, args, signal),
  };
}
module.exports = { hooks };
