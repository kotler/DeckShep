const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Resvg } = require('@resvg/resvg-js');
const { svg } = require('../../src/render/visuals');
const { themeNames } = require('../../src/render/spec');

const THEMES = Object.keys(themeNames);
const LIVE = {
  ready: 'Ready',
  working: 'Working',
  background: 'Bg task',
  question: 'Asking',
  approval: 'Approve',
  done: 'Done',
  error: 'Error',
  unknown: 'Unknown',
};
const EMPTY = { closed: 'Closed', empty: 'No agent', offline: 'Offline' };
const agent = (style, state, extra = {}) =>
  svg({
    style,
    agent: true,
    icon: 'codex',
    lines: ['Build', 'Rex', LIVE[state]],
    app: 'Rex',
    project: 'engine',
    state,
    badge: 'selected',
    ...extra,
  });
const slot = (style, state) =>
  svg({ style, agent: true, icon: 'empty', lines: [EMPTY[state]], state });
const control = (style, extra) =>
  svg({ style, icon: 'model', lines: ['Model', 'gpt-6.3'], ...extra });
const attention = (style, kind, extra = {}) =>
  svg({
    style,
    icon: 'attention',
    lines: ['Waiting', '3 agents'],
    attention: { to: 'Deploy', kind, total: 3, ...extra },
  });
const texts = (image) =>
  [...image.matchAll(/<text\b[^>]*>([^<]*)<\/text>/g)].map((m) => m[1]);
const faces = (style) => [
  ...['codex', 'claude-code', 'blank'].flatMap((icon) =>
    Object.keys(LIVE).map((state) => agent(style, state, { icon })),
  ),
  ...Object.keys(LIVE).map((state) =>
    agent(style, state, { app: 'Herdr', modeCaption: 'Deck only' }),
  ),
  ...Object.keys(LIVE).map((state) =>
    agent(style, state, { badge: '', muted: true }),
  ),
  ...Object.keys(EMPTY).map((state) => slot(style, state)),
  ...['waiting', 'error', 'done'].map((kind) => attention(style, kind)),
  ...['#389ed7', '#28ad82', '#d34263', '#d19c30'].map((accent) =>
    control(style, { accent, hold: true }),
  ),
  control(style, { dim: true, lines: ['Queue', 'No message'] }),
  control(style, { icon: 'interrupt', lines: ['Page', '1/2', '2 off-page'] }),
];

/* What the deck shows: 72 x 72 pixels, measured one drawn element at a time. */
const pixels = (image) =>
  new Resvg(image, {
    fitTo: { mode: 'width', value: 72 },
    // Reading the system's fonts is slow, so only do it for text.
    font: {
      loadSystemFonts: image.includes('<text'),
      defaultFontFamily: 'Arial',
    },
  }).render().pixels;
const linear = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const luminance = (r, g, b) =>
  0.2126 * linear(r / 255) +
  0.7152 * linear(g / 255) +
  0.0722 * linear(b / 255);
const ofHex = (hex) =>
  luminance(...[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)));
/** The lowest contrast between an element's colour and what lies behind it. */
function contrast(image, element, color) {
  const mask = pixels(
    image.slice(0, image.indexOf('>') + 1) + element + '</svg>',
  );
  const behind = pixels(
    image.replace(element, '').replace(/<text\b[^>]*>[^<]*<\/text>/g, ''),
  );
  const ink = ofHex(color);
  let lowest = Infinity;
  for (let i = 0; i < mask.length; i += 4) {
    if (mask[i + 3] < 128) continue;
    const back = luminance(behind[i], behind[i + 1], behind[i + 2]);
    const [light, dark] = ink > back ? [ink, back] : [back, ink];
    lowest = Math.min(lowest, (light + 0.05) / (dark + 0.05));
  }
  return lowest;
}

for (const style of THEMES) {
  test(`${style}: text has 4.5 to 1 contrast on every face`, () => {
    let checked = 0;
    for (const image of faces(style))
      for (const [element, color] of image.matchAll(
        /<text\b[^>]*fill="(#[0-9a-f]{6})"[^>]*>[^<]*<\/text>/g,
      )) {
        const found = contrast(image, element, color);
        // Without a usable font nothing is drawn, which would prove nothing.
        assert.ok(Number.isFinite(found), `nothing drawn for ${element}`);
        assert.ok(found >= 4.5, `${found.toFixed(2)} for ${element}`);
        checked++;
      }
    assert.ok(checked > 80, String(checked));
  });

  test(`${style}: state shapes have 3 to 1 contrast and differ from each other`, () => {
    const seen = new Map();
    for (const state of [...Object.keys(LIVE), ...Object.keys(EMPTY)]) {
      const image = LIVE[state] ? agent(style, state) : slot(style, state);
      const [glyph] = image.match(
        new RegExp(`<g id="state-${state}"[^>]*>.*?</g>`),
      );
      const color = /(?:fill|stroke)="(#[0-9a-f]{6})"/.exec(glyph)[1];
      // The sign in the approval triangle is cut out in the key's own colour.
      const outline = glyph.replace(/<path d="M12 8\.6.*(?=<\/g>)/, '');
      const drawn = image.replace(glyph, outline);
      assert.ok(contrast(drawn, outline, color) >= 3, state);
      const shape = glyph
        .replace(/<g[^>]*>/, '')
        .replaceAll(/#[0-9a-f]{6}/g, '');
      assert.ok(!seen.has(shape), `${state} looks like ${seen.get(shape)}`);
      seen.set(shape, state);
    }
  });

  test(`${style}: text is never below 20 units and never needs outside colour`, () => {
    for (const image of [
      ...faces(style),
      agent(style, 'working', {
        lines: ['A very long agent title', 'and its second line', 'Working'],
        longTitle: true,
      }),
      attention(style, 'waiting', { to: 'A very long destination' }),
      control(style, { lines: ['Approve for me every single time'] }),
    ]) {
      const sizes = [...image.matchAll(/font-size="([\d.]+)"/g)];
      for (const [, size] of sizes) assert.ok(Number(size) >= 20, size);
      assert.doesNotMatch(image, /undefined|currentColor|NaN/);
      assert.equal((image.match(/<svg\b/g) ?? []).length, 1);
    }
  });

  test(`${style}: an agent that needs permission says Approval, not Approve`, () => {
    assert.ok(texts(agent(style, 'approval')).includes('Approval'));
    assert.ok(!texts(agent(style, 'approval')).includes('Approve'));
    // The key that answers keeps its verb.
    assert.deepEqual(
      texts(control(style, { icon: 'permissions', lines: ['Approve'] })),
      ['Approve'],
    );
  });

  test(`${style}: stays still while the state pulses`, () => {
    assert.equal(
      agent(style, 'working', { pulse: 0.2 }),
      agent(style, 'working', { pulse: 0 }),
    );
  });

  test(`${style}: Attention names its destination, reason and total`, () => {
    assert.deepEqual(texts(attention(style, 'error')), [
      'Go to',
      'Deploy',
      'Error',
      '3 total',
    ]);
    // A caller that names no destination keeps its own words.
    assert.deepEqual(
      texts(
        control(style, { icon: 'attention', lines: ['Waiting', '1 agent'] }),
      ),
      ['Waiting', '1 agent'],
    );
  });

  test(`${style}: keeps the marks that say what a key does`, () => {
    assert.match(agent(style, 'ready'), /id="selected-agent"/);
    assert.doesNotMatch(agent(style, 'ready', { badge: '' }), /selected-agent/);
    assert.match(control(style, { hold: true }), /id="hold-hint"/);
    assert.match(control(style, { busyFrame: 1 }), /id="busy-ring"/);
    assert.deepEqual(texts(control(style, { lines: [], icon: 'blank' })), []);
    assert.doesNotMatch(control(style, { lines: [] }), /control-rail/);
  });

  test(`${style}: untrusted titles cannot add markup`, () => {
    const image = agent(style, 'ready', {
      lines: ['<b>&', '\u202e<i>', 'Ready'],
      app: '<a>',
      project: '<p>',
    });
    assert.doesNotMatch(image, /<[abip]>|\u202e/);
  });

  test(`${style}: Herdr App faces keep their mode caption`, () => {
    const spec = {
      agent: true,
      icon: 'codex',
      lines: ['Build', 'engine', 'Ready'],
      state: 'ready',
      appNavigation: true,
      modeCaption: 'Deck only',
    };
    const image = svg({ ...spec, style });
    assert.ok(texts(image).includes('Deck only'));
    assert.equal(image, svg({ ...spec, style: 'signal' }));
  });
}

for (const style of THEMES) {
  test(`${style}: shows the app, the title, the project and the state, whole`, () => {
    for (const app of ['Rex', 'Herdr', 'Desktop'])
      assert.deepEqual(texts(agent(style, 'working', { app })), [
        app,
        'Build',
        'engine',
        'Working',
      ]);
    // Deck only and the second line of a title each take the project's place.
    assert.deepEqual(
      texts(
        agent(style, 'working', { app: 'Herdr', modeCaption: 'Deck only' }),
      ),
      ['Herdr', 'Build', 'Deck only', 'Working'],
    );
    const long = {
      lines: ['Fix login', 'form errors', 'Working'],
      longTitle: true,
    };
    assert.deepEqual(texts(agent(style, 'working', long)), [
      'Rex',
      'Fix login',
      'form errors',
      'Working',
    ]);
  });

  test(`${style}: the mark is solid, and the selected key has a white top`, () => {
    for (const state of Object.keys(LIVE))
      for (const icon of ['codex', 'claude-code']) {
        const plain = agent(style, state, { icon, badge: '' });
        const selected = agent(style, state, { icon });
        const mark = (image) =>
          new RegExp(`<g id="agent-mark-${icon}"[^>]*>.*?</g></g>`).exec(
            image,
          )[0];
        assert.doesNotMatch(mark(plain) + mark(selected), /opacity/);
        // The mark is 34 units wide, so 17 pixels on a key.
        assert.match(mark(plain), /scale\(1\.416667\)/);
        // White on the key's colour, and the key's colour on the white top.
        for (const image of [plain, selected]) {
          const color = /fill="(#[0-9a-f]{6})"/.exec(mark(image))[1];
          assert.ok(contrast(image, mark(image), color) >= 4.5, state);
        }
        const brightness = (image) => {
          const all = pixels(image);
          let white = 0;
          for (let i = 0; i < all.length; i += 4)
            if (all[i] > 240 && all[i + 1] > 240 && all[i + 2] > 240) white++;
          return white;
        };
        // More than a seventh of the key changes, so it shows at a glance.
        assert.ok(brightness(selected) - brightness(plain) > (72 * 72) / 7);
      }
    // A group of both providers has no mark, but is still marked as selected.
    assert.match(
      agent(style, 'working', { icon: 'blank' }),
      /<rect id="selected-agent"/,
    );
  });

  test(`${style}: other keys dim only while they need nothing`, () => {
    const calm = ['ready', 'working', 'background', 'unknown'];
    for (const state of Object.keys(LIVE)) {
      const full = agent(style, state, { badge: '' });
      const muted = agent(style, state, { badge: '', muted: true });
      assert.equal(muted !== full, calm.includes(state), state);
      assert.deepEqual(texts(muted), texts(full));
      // The selected key never dims, whatever a caller says.
      assert.equal(agent(style, state, { muted: true }), agent(style, state));
    }
  });

  test(`${style}: a message on the selected key keeps its white top clear`, () => {
    const message = control(style, {
      icon: 'blank',
      lines: ['See', 'key', 'setup'],
      badge: 'selected',
      busyFrame: 1,
    });
    assert.match(message, /<rect id="selected-agent"/);
    assert.match(message, /id="busy-ring"[^>]*stroke="#101822"/);
    assert.doesNotMatch(control(style, {}), /selected-agent/);
  });
}

test('other styles draw exactly as before when theme fields are present', () => {
  const spec = {
    agent: true,
    icon: 'codex',
    lines: ['Build', 'Rex', 'Working'],
    state: 'working',
    color: '#145ba0',
  };
  const themed = { app: 'Rex', project: 'engine' };
  for (const style of ['signal', 'classic'])
    assert.equal(svg({ ...spec, ...themed, style }), svg({ ...spec, style }));
});
