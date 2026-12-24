// Only exact plugin messages have a public explanation. Native errors can
// include private arguments or records. Never echo an unrecognized message.
const reasons = new Map();
function register(reason, ...messages) {
  for (const message of messages) reasons.set(message, reason);
}
register('Message box empty', 'Type a message first');
register(
  'Message box changed',
  'Typed message changed; press again',
  'Claude turn or input changed',
  'Claude view changed',
  'Rex view changed',
  'Composer changed while reading',
);
register(
  'Already submitted',
  'Already submitted; check Claude',
  'Already submitted; check Codex',
  'Interrupt already requested',
);
register(
  'Agent no longer working',
  'Agent is not running',
  'Claude is not running',
  'Claude turn ended',
  'Run ended; no input sent',
  'Run ended; no interrupt sent',
  'Interrupt only while working',
  'No agent turn to interrupt',
  'Run is not accepting direct input',
  'Only background terminals remain',
);
register('Claude screen not recognised', 'Check Claude activity');
register('Visible-pane checks off', 'Enable pane checks');
register(
  'Agent changed',
  'Agent closed',
  'Agent process changed',
  'Agent pane changed',
  'Rex agent changed',
  'Rex status changed',
  'Rex pane changed',
  'Rex client changed',
  'Rex title changed',
  'Selected chat changed',
  'Agent started a new turn',
  'Claude turn changed',
  'Reselect Claude agent',
  'Reselect agent on deck',
  'Claude session changed; reselect',
  'Agent state changed; press again',
  'Chat binding changed',
  'Codex hook changed; reselect',
  'Codex identity changed; reselect',
  'Run metadata changed; press again',
  'Focus or process changed',
);
register(
  'Provider record missing',
  'No footer ID',
  'Codex hook proof unavailable',
  'Chat metadata loading; try again',
);
register(
  'Key too new or changed',
  'Controls updating; press again',
  'Controls changed; press again',
  'Profile changed; press again',
  'Press changed',
);
register(
  'Write not allowed',
  'Unsupported terminal command',
  'Input permit expired',
  'Input target changed',
  'Rex target changed',
);

module.exports = { reasons };
