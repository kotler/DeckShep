const { AsyncLocalStorage } = require('node:async_hooks');

const { reasons } = require('./reasons.cjs');

const labels = {
  panes: 'session and pane reads',
  process: 'process checks',
  provider: 'provider records',
  box: 'message box reads',
  clipboard: 'clipboard checks',
  front: 'front check',
  added: 'added by this page',
};
/** Row three while an agent waits, by its caption: its position and action. */
const answers = {
  Approve: [10, 'approve'],
  Deny: [11, 'deny'],
  'Deny and stop': [14, 'denyAndStop'],
  'Option 1': [10, 'option1'],
  'Option 2': [11, 'option2'],
  'Option 3': [12, 'option3'],
  'Option 4': [13, 'option4'],
};
const names = {
  5: 'Next',
  6: 'Page',
  7: 'Collapse',
  8: 'Group',
  9: 'Attention',
  11: 'Queue',
  14: 'Interrupt',
};
const ms = (value) => Math.round(value) + ' ms';
function stats(values) {
  if (!values.length) return 'no samples';
  const sorted = values.toSorted((a, b) => a - b);
  const mid = (sorted.length - 1) / 2;
  return (
    'median ' +
    ms((sorted[Math.floor(mid)] + sorted[Math.ceil(mid)]) / 2) +
    ', slowest ' +
    ms(sorted.at(-1))
  );
}

// The hook reader and Claude registration wrap synchronous file reads around
// native calls. Charge each interval only to its innermost running step.
function snapshot(p, end) {
  const totals = Object.fromEntries(Object.keys(labels).map((k) => [k, 0]));
  const commands = [];
  const events = [];
  for (const step of p.steps.slice(0, p.count)) {
    const until = Math.min(step.end ?? end, end);
    events.push([step.start, step, true], [until, step, false]);
    if (step.rex && step.kind !== 'added') commands.push(until - step.start);
  }
  const running = new Set();
  let at = p.down,
    waiting = 0;
  for (const [time, step, start] of events.sort(([a], [b]) => a - b)) {
    const kind = [...running].at(-1)?.kind;
    if (kind) totals[kind] += time - at;
    else waiting += time - at;
    if (start) running.add(step);
    else running.delete(step);
    at = time;
  }
  return { total: end - p.down, totals, commands, waiting: waiting + end - at };
}

function report(now) {
  const storage = new AsyncLocalStorage();
  const presses = [];
  let active;
  const current = () => (storage.getStore() === active ? active : undefined);
  function begin(key, blank, caption) {
    if (active) throw Error('Key already down');
    const answer = answers[caption]?.[0] === key ? caption : undefined;
    const label =
      answer ??
      (key < 5 ? 'Agent key ' + (key + 1) : (names[key] ?? 'Key ' + (key + 1)));
    const kind =
      answer || key === 11 || key === 14
        ? label
        : key < 6 || key === 9
          ? 'Navigation'
          : undefined;
    active = {
      key,
      kind,
      label,
      answer: answers[answer]?.[1],
      down: now(),
      steps: [],
      writes: 0,
      acknowledged: 0,
      blank,
      held: 0,
      identities: [],
    };
    return active;
  }
  function step(kind, work, rex = false) {
    const p = current();
    if (!p) return work();
    const item = { kind, start: now(), rex };
    p.steps.push(item);
    const finish = () => {
      item.end = now();
    };
    try {
      const result = work();
      if (result?.then) return result.finally(finish);
      finish();
      return result;
    } catch (error) {
      finish();
      throw error;
    }
  }
  /** Time one whole read of a chat's identity, with its retries. */
  async function identity(work) {
    const p = current(),
      start = now();
    try {
      return await work();
    } finally {
      p?.identities.push(now() - start);
    }
  }
  function write() {
    const p = current();
    // Keep the synchronous gate short. Do the arithmetic after delivery.
    p.last = now();
    p.first ??= p.last - p.down;
    p.count = p.steps.length;
    p.writes++;
  }
  function note(reason) {
    const p = current();
    if (p) p.reason ??= reason;
  }
  function observe(error) {
    const p = current();
    if (!p) return;
    if (p.writes) p.failed = true;
    p.observedError = true;
    if (error?.code === 'REX_TIMEOUT') note('Rex timed out');
    else if (error?.message === 'Press changed' && now() - p.down > 2000)
      p.expired ??= now() - p.down;
    else note(reasons.get(error?.message));
  }
  function end(p) {
    const end = now();
    const elapsed = end - p.down;
    const { total, totals, commands, waiting } = snapshot(p, p.last ?? end);
    const nav = p.kind === 'Navigation';
    const sent =
      !p.failed &&
      p.acknowledged === (nav ? 3 : 1) &&
      p.acknowledged === p.writes;
    const outcome = !p.writes ? 'refused' : sent ? 'sent' : 'uncertain';
    if (
      !p.writes &&
      !p.blank &&
      !p.observedError &&
      !p.reason &&
      elapsed > 2000 &&
      p.changed
    )
      p.expired ??= elapsed;
    // MacRex checks age again immediately after an acknowledged activation.
    if (p.failed && p.activated > 2000 && !p.reason) p.expired ??= p.activated;
    const reason = p.expired
      ? 'Over the plugin’s 2 second limit at ' + ms(p.expired)
      : (p.reason ??
        (p.blank
          ? 'Blank key'
          : p.changed && !p.observedError
            ? p.change
              ? 'Key changed during the check: ' + p.change
              : p.steps.length
                ? 'Key changed, or a check without its own reason refused'
                : 'Key too new or changed'
            : 'Another check refused'));
    const details = Object.entries(labels).map(
      ([k, name]) => name + ' ' + ms(totals[k]),
    );
    const local = !p.kind && !p.blank && !p.writes && !p.failed;
    const text = [
      p.label +
        ' — ' +
        (local
          ? 'changed only this page.'
          : outcome +
            '. ' +
            (sent ? 'This does not prove the agent acted.' : reason + '.')),
      (p.writes ? 'To last write ' : 'To end ') +
        ms(total) +
        (nav && p.writes ? ', first write ' + ms(p.first) : '') +
        ', held ' +
        ms(p.held) +
        ', without page additions ' +
        ms(total - totals.added) +
        '.',
      commands.length +
        (commands.length === 1 ? ' Rex command, ' : ' Rex commands, ') +
        stats(commands) +
        '.',
      details.join(', ') + ', waiting and other ' + ms(waiting) + '.',
      ...(p.provider
        ? [
            p.provider +
              (p.identities.length
                ? ', ' +
                  p.identities.length +
                  ' chat identity reads, ' +
                  stats(p.identities)
                : '') +
              '.',
          ]
        : []),
    ].join('\n');
    presses.push({ text, kind: p.kind, writeMs: p.writes ? total : undefined });
    active = undefined;
  }
  function print(say) {
    for (const { text } of presses) say(text);
    for (const kind of [
      'Navigation',
      'Queue',
      'Interrupt',
      ...Object.keys(answers),
    ]) {
      const group = presses.filter((p) => p.kind === kind);
      if (answers[kind] && !group.length) continue;
      const values = group.flatMap((p) => p.writeMs ?? []);
      say(
        kind +
          ' — ' +
          group.length +
          (group.length === 1 ? ' press, ' : ' presses, ') +
          values.length +
          ' reached a write, ' +
          stats(values) +
          '.',
      );
    }
  }
  return {
    current,
    begin,
    step,
    identity,
    write,
    note,
    observe,
    end,
    print,
    presses,
    get active() {
      return active;
    },
    run: (p, work) => storage.run(p, work),
  };
}
module.exports = { report, stats };
