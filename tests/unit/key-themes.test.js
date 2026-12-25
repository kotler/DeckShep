const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Resvg } = require('@resvg/resvg-js');
const { svg } = require('../../src/render/visuals');
const { textWidth } = require('../../src/render/metrics');
const { themeNames } = require('../../src/render/spec');

const {
  shepScenes,
  sheepScenes,
  SHEP_POSES,
} = require('../../src/render/shep');

const { cueFrames, CUE_FRAME_MS } = require('../../src/render/cues');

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
const MARKS = ['received', 'waiting', 'Checking', 'Pending'];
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
  ...Object.keys(LIVE).map((state) => agent(style, state, { badge: '' })),
  ...[...Object.keys(LIVE), undefined].map((state) =>
    control(style, { state, badge: 'selected', lines: ['Focus', 'off'] }),
  ),
  ...Object.keys(EMPTY).map((state) => slot(style, state)),
  ...['waiting', 'error', 'done'].map((kind) => attention(style, kind)),
  ...['#389ed7', '#28ad82', '#d34263', '#d19c30'].map((accent) =>
    control(style, { accent, hold: true }),
  ),
  // A key that is pressed in is a whole face, only smaller.
  ...MARKS.slice(1).flatMap((press) => [
    ...Object.keys(LIVE).flatMap((state) => [
      agent(style, state, { press }),
      agent(style, state, { press, badge: '', icon: 'claude-code' }),
    ]),
    ...['waiting', 'error', 'done'].map((kind) =>
      svg({
        style,
        icon: 'attention',
        lines: ['Waiting', '3 agents'],
        attention: { to: 'Deploy', kind, total: 3 },
        press,
      }),
    ),
    control(style, { press, accent: '#389ed7', hold: true }),
    control(style, { press, lines: ['Stop', 'next', 'step'] }),
  ]),
  control(style, { dim: true, lines: ['Queue', 'No message'] }),
  control(style, { icon: 'interrupt', lines: ['Page', '1/2', '2 off-page'] }),
];

/* What the deck shows: 72 x 72 pixels, measured one drawn element at a time. */
const pixels = (image) =>
  new Resvg(image, {
    fitTo: { mode: 'width', value: 72 },
    // Reading the system's fonts for each image takes minutes on a Mac.
    font: { loadSystemFonts: false },
  }).render().pixels;
/** The box around a line's capitals. It covers what the letters would. */
function textBox(element) {
  const value = (name) => new RegExp(` ${name}="([^"]*)"`).exec(element)[1];
  const [x, y, size] = ['x', 'y', 'font-size'].map((name) =>
    Number(value(name)),
  );
  const width = textWidth(
    Array.from(/>([^<]*)</.exec(element)[1]),
    size,
    value('font-weight') === 'bold',
  );
  const left = value('text-anchor') === 'middle' ? x - width / 2 : x;
  return `<rect x="${left}" y="${y - size * 0.72}" width="${width}" height="${size * 0.72}"/>`;
}
const linear = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const luminance = (r, g, b) =>
  0.2126 * linear(r / 255) +
  0.7152 * linear(g / 255) +
  0.0722 * linear(b / 255);
const ofHex = (hex) =>
  luminance(...[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)));
/** The lowest contrast between an element's colour and what lies behind it. */
function contrast(image, element, color) {
  const drawn = element.startsWith('<text') ? textBox(element) : element;
  const mask = pixels(
    image.slice(0, image.indexOf('>') + 1) + drawn + '</svg>',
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
        // An empty box would prove nothing.
        assert.ok(Number.isFinite(found), `nothing drawn for ${element}`);
        assert.ok(found >= 4.5, `${found.toFixed(2)} for ${element}`);
        checked++;
      }
    assert.ok(checked > 80, String(checked));
  });

  test(`${style}: state shapes have 3 to 1 contrast and differ from each other`, () => {
    const seen = new Map();
    for (const state of [...Object.keys(LIVE), ...Object.keys(EMPTY)]) {
      let glyph;
      for (const image of LIVE[state]
        ? [agent(style, state, { badge: '' }), agent(style, state)]
        : [slot(style, state)]) {
        [glyph] = image.match(
          new RegExp(`<g id="state-${state}"[^>]*>.*?</g>`),
        );
        const color = /(?:fill|stroke)="(#[0-9a-f]{6})"/.exec(glyph)[1];
        // The sign in the approval triangle is cut out in the key's own colour.
        const outline = glyph.replace(/<path d="M12 8\.6.*(?=<\/g>)/, '');
        const drawn = image.replace(glyph, outline);
        assert.ok(contrast(drawn, outline, color) >= 3, state);
      }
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
  test(`${style}: shows the title, the project and the state, whole`, () => {
    // Quiet mark has the project at the top, where Status band has the app.
    const band = style === 'band';
    for (const app of ['Rex', 'Herdr', 'Desktop']) {
      assert.deepEqual(
        texts(agent(style, 'working', { app })),
        band
          ? [app, 'Build', 'engine', 'Working']
          : ['engine', 'Build', 'Working'],
      );
      // Without a project, both name the app.
      assert.deepEqual(texts(agent(style, 'working', { app, project: '' })), [
        app,
        'Build',
        'Working',
      ]);
    }
    assert.deepEqual(
      texts(
        agent(style, 'working', { app: 'Herdr', modeCaption: 'Deck only' }),
      ),
      [band ? 'Herdr' : 'engine', 'Build', 'Deck only', 'Working'],
    );
    const long = {
      lines: ['Fix login', 'form errors', 'Working'],
      longTitle: true,
    };
    assert.deepEqual(texts(agent(style, 'working', long)), [
      band ? 'Rex' : 'engine',
      'Fix login',
      'form errors',
      'Working',
    ]);
  });

  test(`${style}: the provider's mark stands out on every key`, () => {
    // Beside the app in Status band, and behind the text in Quiet mark.
    const [scale, ratio] = style === 'band' ? ['1.333333', 4.5] : ['4.4', 2];
    for (const state of Object.keys(LIVE))
      for (const icon of ['codex', 'claude-code'])
        for (const badge of ['', 'selected']) {
          const image = agent(style, state, { icon, badge });
          const [mark] = new RegExp(
            `<g id="agent-mark-${icon}"[^>]*>.*?</g></g>`,
          ).exec(image);
          assert.doesNotMatch(mark, /opacity/);
          assert.ok(mark.includes(`scale(${scale})`));
          const color = /fill="(#[0-9a-f]{6})"/.exec(mark)[1];
          const alone = image.replace(/<g id="state-.*?<\/g>/, '');
          assert.ok(contrast(alone, mark, color) >= ratio, `${state} ${badge}`);
        }
  });

  if (style === 'quiet')
    test('quiet: the mark behind the text is centered on the key', () => {
      for (const icon of ['codex', 'claude-code']) {
        const image = agent(style, 'working', { icon });
        const [mark] = new RegExp(
          `<g id="agent-mark-${icon}"[^>]*>.*?</g></g>`,
        ).exec(image);
        const canvas = image.slice(0, image.indexOf('>') + 1);
        const all = pixels(canvas + mark + '</svg>');
        const side = Math.sqrt(all.length / 4);
        let [ink, x, y] = [0, 0, 0];
        for (let i = 0; i < all.length / 4; i++) {
          const alpha = all[i * 4 + 3];
          ink += alpha;
          x += alpha * ((i % side) + 0.5);
          y += alpha * (Math.floor(i / side) + 0.5);
        }
        // Within half a pixel of the middle.
        for (const middle of [x / ink, y / ink])
          assert.ok(Math.abs(middle - side / 2) < 0.5, `${icon} ${middle}`);
      }
    });

  test(`${style}: the selected key has a large dot that no other shape repeats`, () => {
    for (const state of Object.keys(LIVE)) {
      const plain = agent(style, state, { badge: '' });
      const selected = agent(style, state);
      assert.deepEqual(texts(plain), texts(selected));
      const [dot] = /<circle id="selected-agent"[^>]*>/.exec(selected);
      // Ten pixels wide, where the dot that was hard to see had six.
      assert.equal(/ r="(\d+)"/.exec(dot)[1], '10');
      assert.ok(contrast(selected, dot, '#f9fbff') >= 4.5, state);
      // The deck rounds a key's corners by about 20 units, more than the artwork does.
      // The dot is at least 3 pixels inside that curve, and inside the straight edges.
      const [x, y] = ['cx', 'cy'].map((name) =>
        Number(new RegExp(` ${name}="(\\d+)"`).exec(dot)[1]),
      );
      const curve = 20 - Math.hypot(Math.max(0, x - 122), Math.max(0, 22 - y));
      assert.ok(Math.min(curve, 142 - x, y - 2) - 10 >= 6, 'too near the edge');
      // It covers no text, even beside the longest app name or a long project.
      const canvas = selected.slice(0, selected.indexOf('>') + 1);
      const mark = pixels(canvas + dot + '</svg>');
      for (const project of ['', 'deckshep', 'project-files-and-notes']) {
        const [top] = /(?<=<g id="agent-app">)<text\b[^>]*>[^<]*<\/text>/.exec(
          agent(style, state, { app: 'Desktop', project }),
        );
        const name = pixels(canvas + textBox(top) + '</svg>');
        for (let i = 3; i < name.length; i += 4)
          assert.ok(
            name[i] < 128 || mark[i] < 128,
            `the dot touches ${project || 'the app name'}`,
          );
      }
    }
    // A group of both providers has no mark, but still has the dot.
    assert.match(
      agent(style, 'working', { icon: 'blank' }),
      /<circle id="selected-agent"/,
    );
  });

  test(`${style}: the selected key is brighter than every other key`, () => {
    for (const state of Object.keys(LIVE)) {
      const [plain, selected] = ['', 'selected'].map((badge) => {
        const all = pixels(
          agent(style, state, { badge }).replace(
            /<text\b[^>]*>[^<]*<\/text>/g,
            '',
          ),
        );
        let sum = 0;
        for (let i = 0; i < all.length; i += 4)
          sum += luminance(all[i], all[i + 1], all[i + 2]);
        return sum;
      });
      assert.ok(selected > plain * 1.5, `${state} ${selected / plain}`);
    }
  });

  test(`${style}: a message on the selected key keeps its dot and colour`, () => {
    const message = control(style, {
      icon: 'blank',
      lines: ['See', 'key', 'setup'],
      state: 'working',
      badge: 'selected',
      press: 'waiting',
    });
    assert.match(message, /<circle id="selected-agent"/);
    assert.match(message, /<stop stop-color="#1a72cc"/);
    assert.match(message, /id="press-arc"/);
    assert.doesNotMatch(control(style, {}), /selected-agent/);
  });

  test(`${style}: a press marks its key and keeps the title, state and dot`, () => {
    const plain = agent(style, 'done');
    const [top, ...kept] = texts(plain);
    const pressed = agent(style, 'done', { press: 'received' });
    assert.notEqual(pressed, plain);
    assert.equal(
      pressed.replace(/<g id="press-in"[^>]*>(.*)<\/g>/s, '$1'),
      plain,
    );
    const marks = /<path id="press-arc"[^>]*>/g;
    const waiting = agent(style, 'done', { press: 'waiting' });
    assert.equal(waiting.match(marks).length, 1);
    assert.equal(waiting.replace(marks, ''), plain);
    for (const press of ['Checking', 'Pending']) {
      const image = agent(style, 'done', { press });
      assert.notEqual(top, press);
      assert.deepEqual(texts(image), [press, ...kept]);
      assert.match(image, /<circle id="selected-agent"/);
      assert.doesNotMatch(image, marks);
      const key = control(style, { press, hold: true });
      assert.deepEqual(texts(key), [press, 'Model', 'gpt-6.3']);
    }
    // The arc takes the corner of the hold mark, and nothing turns.
    const next = control(style, { press: 'waiting', hold: true });
    assert.doesNotMatch(next, /hold-hint|rotate/);
  });

  test(`${style}: only the dots of a working agent move`, () => {
    const frames = [undefined, 0, 1, 2].map((workFrame) =>
      agent(style, 'working', { workFrame }),
    );
    assert.equal(new Set(frames).size, 4);
    const still = (image) => image.replace(/<g id="state-working".*?<\/g>/, '');
    assert.equal(new Set(frames.map(still)).size, 1);
    // The three dots keep their size and colour, so every frame reads the same.
    for (const image of frames) {
      const [shape] = /<g id="state-working".*?<\/g>/.exec(image);
      assert.equal(shape.match(/ r="3\.6" fill="#f9fbff"/g).length, 3);
    }
    assert.equal(
      agent(style, 'ready', { workFrame: 1 }),
      agent(style, 'ready'),
    );
  });

  test(`${style}: an agent with nothing to do is Idle`, () => {
    assert.equal(texts(agent(style, 'ready')).at(-1), 'Idle');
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

for (const style of THEMES)
  test(`${style}: Shep leaves the dot and every other mark of the key alone`, () => {
    for (const scene of [...shepScenes, ...sheepScenes])
      for (let pose = 0; pose < SHEP_POSES; pose++)
        for (const badge of ['', 'selected']) {
          const shep = { scene, pose };
          const plain = agent(style, 'working', { badge });
          const image = agent(style, 'working', { badge, shep });
          const at = image.indexOf('<g id="shep"');
          assert.equal(image.slice(0, at) + '</svg>', plain);
          assert.doesNotMatch(image.slice(at), /NaN|undefined|<text|href/);
          const drawn = pixels(image),
            before = pixels(plain);
          assert.notDeepEqual(drawn, before, `${scene} ${pose} shows nothing`);
          // The middle of the dot, at 62,10 on the deck's 72 pixels.
          const dot = (10 * 72 + 62) * 4;
          if (badge)
            assert.deepEqual(
              drawn.subarray(dot, dot + 4),
              before.subarray(dot, dot + 4),
            );
        }
    // The mark of a press, and any key but an agent's, never share it.
    const shep = { scene: 'wave', pose: 5 };
    for (const press of MARKS)
      assert.doesNotMatch(agent(style, 'working', { press, shep }), /"shep"/);
    assert.doesNotMatch(control(style, { shep }), /"shep"/);
  });

for (const style of THEMES)
  test(`${style}: a cue moves the whole key, and no text leaves it`, () => {
    const states = {
      waiting: ['question', 'approval'],
      error: ['error'],
      done: ['done'],
      arrived: ['question', 'approval', 'error', 'done'],
    };
    const check = (draw, cue) => {
      const plain = draw({}),
        image = draw({ cue });
      const [open, x, y, scale] = image.match(
        /<g id="cue-\w+" transform="translate\((\S+) (\S+)\) scale\((\S+)\)">/,
      );
      assert.equal(
        image.replace(open, '').replace('</g></svg>', '</svg>'),
        plain,
        'the face itself stays the same',
      );
      for (const [element] of plain.matchAll(/<text\b[^>]*>[^<]*<\/text>/g)) {
        const [left, top, width, height] = [
          ...textBox(element).matchAll(/="([^"]*)"/g),
        ].map(([, value]) => Number(value) * scale);
        const box = [left + +x, top + +y];
        box.push(box[0] + width, box[1] + height);
        assert.ok(
          box.every((edge) => edge >= 1 && edge <= 143),
          `${cue.kind} ${cue.frame}: ${box} for ${element}`,
        );
      }
      return image;
    };
    for (const [kind, count] of Object.entries(cueFrames)) {
      const seen = new Set();
      for (let frame = 0; frame < count; frame++) {
        const cue = { kind, frame };
        for (const state of states[kind])
          for (const badge of kind === 'arrived'
            ? ['selected']
            : ['', 'selected'])
            seen.add(
              check((extra) => agent(style, state, { badge, ...extra }), cue),
            );
        if (kind !== 'arrived')
          check(
            (extra) =>
              svg({
                style,
                icon: 'attention',
                lines: ['Waiting', '3 agents'],
                attention: { to: 'Deploy', kind, total: 3 },
                ...extra,
              }),
            cue,
          );
      }
      assert.ok(seen.size >= 3 * states[kind].length, `${kind} moves`);
      // Elgato's limit, and no longer than a second.
      assert.ok(CUE_FRAME_MS >= 100 && count * CUE_FRAME_MS <= 1000);
    }
    const cue = { kind: 'waiting', frame: 0 };
    for (const press of MARKS)
      assert.doesNotMatch(agent(style, 'question', { press, cue }), /"cue-/);
    assert.doesNotMatch(control(style, { cue }), /"cue-/);
  });

test("Shep's art matches its strips", () => {
  const { spawnSync } = require('node:child_process');
  const { status, stderr } = spawnSync(
    process.execPath,
    ['scripts/shep-art.mjs', '--check'],
    { cwd: require('node:path').join(__dirname, '../..'), encoding: 'utf8' },
  );
  assert.equal(status, 0, stderr);
});
