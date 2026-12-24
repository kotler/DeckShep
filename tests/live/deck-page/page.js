const socket = new WebSocket(
  location.origin.replace('http:', 'ws:') + '/control',
);
const statusElement = document.getElementById('status');
const pending = new Map();
let sequence = 0;
let state;
let opened;
const ready = new Promise((resolve) => {
  opened = resolve;
});
async function invoke(method, key) {
  await ready;
  const id = ++sequence;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    socket.send(JSON.stringify({ id, method, key }));
  });
}
const attempt = (method, key) => {
  invoke(method, key).catch((error) => {
    statusElement.textContent = error.message;
  });
};
const buttons = Array.from({ length: 15 }, (_, key) => {
  const button = document.createElement('button');
  button.className = 'key';
  button.dataset.testid = 'key-' + Math.floor(key / 5) + '-' + (key % 5);
  button.append(document.createElement('img'));
  button.firstChild.alt = '';
  button.addEventListener('pointerdown', (event) => {
    button.setPointerCapture(event.pointerId);
    attempt('down', key);
  });
  button.addEventListener('pointerup', () => attempt('up', key));
  button.addEventListener('keydown', (event) => {
    if (event.repeat || (event.key !== 'Enter' && event.key !== ' ')) return;
    event.preventDefault();
    attempt('press', key);
  });
  document.getElementById('deck').append(button);
  return button;
});
function render(next) {
  state = next;
  for (const [key, { image, lines, dot }] of state.keys.entries()) {
    const button = buttons[key];
    if (button.firstChild.src !== image) button.firstChild.src = image;
    button.dataset.selected = String(dot);
    button.setAttribute(
      'aria-label',
      [...lines, ...(dot ? ['on screen'] : [])].join(' · ') || 'Empty key',
    );
  }
  statusElement.textContent = state.trouble ?? 'Connected to your apps';
  document.getElementById('presses').textContent = state.presses
    .map(
      ({ text, atMs, label, opened: chat, linkMs, shownMs, said, front }) =>
        text ??
        `+${(atMs / 1000).toFixed(1)} s  ` +
          (label || 'Blank key') +
          ': ' +
          (chat
            ? `opened ${chat}` +
              (linkMs === undefined ? '' : `, link ${linkMs} ms`) +
              `, on screen ${shownMs ?? '?'} ms`
            : `opened nothing, then showed ${said || 'nothing'}`) +
          (front ? `, in front: ${front}` : ''),
    )
    .join('\n');
}
socket.addEventListener('message', (event) => {
  const message = JSON.parse(event.data);
  render(message.state);
  opened();
  const request = pending.get(message.id);
  pending.delete(message.id);
  if (message.error) request?.reject(Error(message.error));
  else request?.resolve(message.state);
});
// A click here takes the front from the app, which a real deck never does.
for (const name of ['focus', 'blur'])
  window.addEventListener(name, () => attempt(name));
if (document.hasFocus()) attempt('focus');
socket.addEventListener('close', () => {
  statusElement.textContent = 'The live deck has ended';
  for (const button of buttons) button.disabled = true;
  for (const { reject } of pending.values()) reject(Error('Disconnected'));
  pending.clear();
});
window.deck = {
  ready,
  press: (row, col) => invoke('press', row * 5 + col),
  down: (row, col) => invoke('down', row * 5 + col),
  up: (row, col) => invoke('up', row * 5 + col),
  keys: () => structuredClone(state.keys),
  presses: () => structuredClone(state.presses),
};
