'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
let modules;
async function api() {
  return (modules ??= Promise.all([
    import('../../scripts/archive.mjs'),
    import('../../scripts/audit.mjs'),
    import('../../scripts/profiles.mjs'),
    import('../../scripts/install.mjs'),
  ]));
}
function temporary(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asw-distribution-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
function json(data) {
  return Buffer.from(JSON.stringify(data));
}
function installerZip(Z, files) {
  return Z.zip(files, {
    executableFiles: [...files.keys()].filter((name) =>
      /^com\.kotl3r\.deckshep\.sdPlugin\/bin\/(visible-pane|herdr-app-peer|deckshep-codex-hook-process|deckshep-mac-control-hook|DeckShep Dictation\.app\/Contents\/MacOS\/deckshep-dictation)$/.test(
        name,
      ),
    ),
  });
}
test('installer repair preserves helper bytes and executable mode through real ZIP extraction', async (t) => {
  const { files, Z, A, prefix } = await installerFiles(t);
  const { preserveInstallerHelperModes, verifyInstallerHelperModes } =
    await import('../../scripts/installer-modes.mjs');
  const original = Z.zip(files);
  assert.throws(() => A.auditInstaller(original), /helper must be executable/);
  const fixed = preserveInstallerHelperModes(original),
    modes = new Map();
  verifyInstallerHelperModes(fixed);
  assert.deepEqual(Z.unzip(fixed, { modes }), files);
  assert.equal(modes.get(prefix + 'bin/herdr-app-peer'), 0o100755);
  assert.equal(modes.get(prefix + 'bin/visible-pane'), 0o100755);
  assert.equal(modes.get(prefix + 'bin/deckshep-codex-hook-process'), 0o100755);
  assert.equal(modes.get(prefix + 'bin/deckshep-mac-control-hook'), 0o100755);
  assert.equal(modes.get(prefix + 'bin/plugin.js'), 0o100644);
  assert.throws(
    () => Z.zip(files, { executableFiles: ['missing'] }),
    /Missing executable/,
  );
  assert.throws(
    () => preserveInstallerHelperModes(Z.zip(new Map([['one', 'bytes']]))),
    /Missing executable/,
  );
  const directory = temporary(t),
    archive = path.join(directory, 'installer.zip');
  fs.writeFileSync(archive, fixed);
  require('node:child_process').execFileSync(
    '/usr/bin/unzip',
    ['-q', archive, '-d', path.join(directory, 'unpacked')],
    { stdio: 'pipe' },
  );
  for (const helper of [
    'herdr-app-peer',
    'visible-pane',
    'deckshep-codex-hook-process',
    'deckshep-mac-control-hook',
    'DeckShep Dictation.app/Contents/MacOS/deckshep-dictation',
  ])
    assert.equal(
      fs.statSync(path.join(directory, 'unpacked', prefix, 'bin', helper))
        .mode & 0o777,
      0o755,
    );
});
async function installerFiles(t) {
  const [Z, A, P] = await api(),
    directory = temporary(t),
    version = '1.3.4',
    prefix = A.PLUGIN + '/';
  const manifest = {
    ...require('../../com.kotl3r.deckshep.sdPlugin/manifest.json'),
    Version: version + '.0',
    CodePath: 'bin/plugin.js',
    Profiles: P.RELEASE_BACKENDS.map((backend) => ({
      Name: 'profiles/' + P.PROFILE_NAMES[backend],
      DeviceType: 0,
      Readonly: false,
      DontAutoSwitchWhenInstalled: true,
      AutoInstall: true,
    })),
  };
  const files = new Map(
    Object.entries({
      'manifest.json': json(manifest),
      'package.json': json({ version, license: 'Apache-2.0' }),
      'package-lock.json': json({
        version,
        packages: { '': { version, license: 'Apache-2.0' } },
      }),
      'config.json': json({
        backend: 'rex',
        allowClipboardFocus: false,
        herdr: { socketPath: '', titleIdentity: false },
      }),
      LICENSE: Buffer.from('Apache-2.0 fixture'),
      NOTICE: Buffer.from('Fixture notices'),
      'TRADEMARKS.md': Buffer.from('Fixture trademarks'),
      'THIRD-PARTY-NOTICES.md': Buffer.from('Fixture dependencies'),
      'bin/visible-pane': Buffer.from('fixture'),
      'bin/herdr-app-peer': Buffer.from('fixture'),
      'bin/deckshep-codex-hook-process': Buffer.from('fixture'),
      'bin/deckshep-mac-control-hook': Buffer.from('fixture'),
      'bin/DeckShep Dictation.app/Contents/Info.plist': Buffer.from('fixture'),
      'bin/DeckShep Dictation.app/Contents/MacOS/deckshep-dictation':
        Buffer.from('fixture'),
      'bin/plugin.js': Buffer.from('fixture'),
      'bin/doctor.js': Buffer.from('fixture'),
      'deckshep-claude-hook.js': Buffer.from('fixture'),
      'claude-hook.js': Buffer.from('fixture'),
      'configure-claude.js': Buffer.from('fixture'),
      'deckshep-codex-hook.js': Buffer.from('fixture'),
      'codex-hook.js': Buffer.from('fixture'),
      'configure-codex.js': Buffer.from('fixture'),
      'inspector.html': Buffer.from('fixture'),
      'inspector.js': Buffer.from('fixture'),
      'sdpi-components.js': Buffer.from('fixture'),
    }).map(([name, data]) => [prefix + name, data]),
  );
  for (const backend of P.RELEASE_BACKENDS)
    files.set(
      prefix + 'profiles/' + P.PROFILE_NAMES[backend] + '.streamDeckProfile',
      P.profileArchive(directory, backend, manifest.Version),
    );
  return { files, Z, A, P, prefix, version };
}
test('archive rejects private paths, home data, traversal, symlinks, duplicates, corruption and malformed headers', async () => {
  const [Z, A] = await api();
  for (const [name, data] of [
    ['x/state/cache.json', '{}'],
    ['x/.env.local', 'secret'],
    ['x/debug.log', ''],
    ['README.md', os.homedir()],
    ['x/node_modules/a', 'fixture'],
  ])
    assert.throws(() => A.auditArchive(Z.zip(new Map([[name, data]]))));
  for (const name of [
    '../outside',
    '/absolute',
    'C:/absolute',
    'x\\file',
    'x//file',
    'x/./file',
    'x/\0file',
  ])
    assert.throws(() => Z.zip(new Map([[name, '']])));
  const valid = Z.zip(
    new Map([
      ['one', 'fixture'],
      ['two', 'fixture'],
    ]),
  );
  const duplicate = Buffer.from(valid);
  for (
    let offset = 0;
    (offset = duplicate.indexOf('two', offset)) >= 0;
    offset += 3
  )
    duplicate.write('one', offset);
  assert.throws(() => Z.unzip(duplicate), /duplicate/);
  const symlink = Buffer.from(valid),
    central = symlink.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
  symlink.writeUInt32LE((0o120777 << 16) >>> 0, central + 38);
  assert.throws(() => Z.unzip(symlink), /Unsafe/);
  const corrupt = Buffer.from(valid);
  corrupt[33] ^= 1;
  assert.throws(() => Z.unzip(corrupt));
  assert.throws(() => Z.unzip(Buffer.from('not zip')));
});
test('installer requires safe defaults, exact entry points, profiles and consistent versions', async (t) => {
  const { files, Z, A, P, prefix } = await installerFiles(t);
  assert.equal(A.auditInstaller(installerZip(Z, files)).Version, '1.3.4.0');
  for (const replacement of [
    { allowClipboardFocus: true },
    { backend: 'herdr' },
    { claude: { enabled: true } },
    { herdr: { socketPath: '/tmp/private.sock', titleIdentity: true } },
    { experimental: { herdr: true } },
    { experimental: { herdrApp: true } },
    { experimental: { mac: true } },
    { herdrApp: { home: '/sample/app', focusRequestEnabled: true } },
    { herdrApp: { home: '', inputEnabled: true } },
    {
      herdrApp: { coreSocketPath: '/sample/core.sock', readbackEnabled: true },
    },
  ]) {
    const changed = new Map(files),
      config = {
        backend: 'rex',
        allowClipboardFocus: false,
        herdr: { socketPath: '', titleIdentity: false },
        ...replacement,
      };
    changed.set(prefix + 'config.json', json(config));
    assert.throws(() => A.auditInstaller(installerZip(Z, changed)));
  }
  for (const name of [
    'LICENSE',
    'NOTICE',
    'TRADEMARKS.md',
    'THIRD-PARTY-NOTICES.md',
  ]) {
    const missing = new Map(files);
    missing.delete(prefix + name);
    assert.throws(
      () => A.auditInstaller(installerZip(Z, missing)),
      /Missing plugin entry/,
    );
  }
  // Herdr TUI is still experimental: registering its profile is refused.
  const withHerdr = new Map(files),
    manifest = JSON.parse(withHerdr.get(prefix + 'manifest.json'));
  manifest.Profiles.push({
    ...manifest.Profiles[0],
    Name: 'profiles/' + P.PROFILE_NAMES.herdr,
  });
  withHerdr.set(prefix + 'manifest.json', json(manifest));
  withHerdr.set(
    prefix + 'profiles/' + P.PROFILE_NAMES.herdr + '.streamDeckProfile',
    P.profileArchive(temporary(t), 'herdr', manifest.Version),
  );
  assert.throws(
    () => A.auditInstaller(installerZip(Z, withHerdr)),
    /only the release profiles/,
  );
  const changed = new Map(files);
  changed.set(prefix + 'package.json', json({ version: '1.3.3' }));
  assert.throws(() => A.auditInstaller(installerZip(Z, changed)));
  // The old names too: the settings of existing users start them.
  for (const name of [
    'deckshep-claude-hook.js',
    'deckshep-codex-hook.js',
    'claude-hook.js',
    'codex-hook.js',
  ]) {
    const without = new Map(files);
    without.delete(prefix + name);
    assert.throws(
      () => A.auditInstaller(installerZip(Z, without)),
      /Missing plugin entry point/,
    );
  }
});
test('DeckShep profiles preserve their new IDs, UUID5 ActionIDs, version, scope and device binding', async (t) => {
  const [Z, A, P] = await api(),
    root = temporary(t),
    ids = [];
  // Independently calculated with Python uuid.uuid5(NAMESPACE_URL, ...).
  assert.equal(P.actionId(0, 'rex'), 'c74c571c-67a2-59ae-a0cb-d3425b4ec652');
  for (const backend of ['rex', 'herdr', 'herdr-app']) {
    const directory = P.profile(root, P.deviceTemplate, backend, '1.3.4.0'),
      data = () => Z.zip(Z.tree(directory, path.basename(directory) + '/'));
    A.auditProfile(data(), '1.3.4.0', backend);
    assert.throws(() => A.auditProfile(data(), '0.0.0.0', backend));
    assert.throws(() =>
      A.auditProfile(data(), '1.3.4.0', backend === 'rex' ? 'herdr' : 'rex'),
    );
    const file = path.join(
        directory,
        'Profiles',
        P.PAGE_IDS[backend],
        'manifest.json',
      ),
      page = JSON.parse(fs.readFileSync(file));
    ids.push(
      ...Object.values(page.Controllers[0].Actions).map((a) => a.ActionID),
    );
    page.Controllers[0].Actions['0,0'].Settings.profileScope = 'wrong';
    fs.writeFileSync(file, JSON.stringify(page));
    assert.throws(() => A.auditProfile(data(), '1.3.4.0', backend));
    P.profile(
      root,
      { Model: '20GBL9901', UUID: 'PRIVATE_DEVICE' },
      backend,
      '1.3.4.0',
    );
    assert.throws(() => A.auditProfile(data(), '1.3.4.0', backend));
  }
  assert.equal(new Set(ids).size, 45);
});
test('upgrade in temporary HOME adds Herdr App without a Herdr TUI profile or changing customized Rex keys, config or Claude hook records', async (t) => {
  const [Z, A, P, I] = await api(),
    root = temporary(t),
    home = path.join(root, 'home'),
    base = path.join(home, 'Library/Application Support/com.elgato.StreamDeck'),
    profiles = path.join(base, 'ProfilesV3'),
    existing = P.profile(
      profiles,
      { Model: '20GBL9901', UUID: 'device' },
      'rex',
      '1.3.4.0',
    ),
    page = path.join(existing, 'Profiles', P.PAGE_IDS.rex, 'manifest.json');
  fs.writeFileSync(page, '{"customized":"preserve exactly"}');
  const before = Z.tree(existing);
  const dest = path.join(base, 'Plugins', A.PLUGIN);
  fs.mkdirSync(path.join(dest, 'state'), { recursive: true });
  fs.writeFileSync(
    path.join(dest, 'config.json'),
    JSON.stringify({
      allowClipboardFocus: true,
      prompts: { review: 'custom' },
    }),
  );
  fs.writeFileSync(
    path.join(dest, 'state/claude-setup.json'),
    '{"owned":"preserve"}',
  );
  const source = path.join(root, 'checkout/dist', A.PLUGIN);
  fs.mkdirSync(path.join(source, 'bin/DeckShep Dictation.app/Contents/MacOS'), {
    recursive: true,
  });
  for (const name of [
    'manifest.json',
    'bin/visible-pane',
    'bin/herdr-app-peer',
    'bin/deckshep-codex-hook-process',
    'bin/deckshep-mac-control-hook',
    'bin/DeckShep Dictation.app/Contents/MacOS/deckshep-dictation',
    'bin/plugin.js',
    'deckshep-claude-hook.js',
    'claude-hook.js',
    'configure-claude.js',
    'deckshep-codex-hook.js',
    'codex-hook.js',
    'configure-codex.js',
  ])
    fs.writeFileSync(
      path.join(source, name),
      name === 'manifest.json' ? '{"Version":"1.3.4.0"}' : 'fixture',
    );
  fs.writeFileSync(
    path.join(source, 'config.json'),
    JSON.stringify({
      allowClipboardFocus: false,
      prompts: { review: 'default', tests: 'test' },
    }),
  );
  const result = I.installLocal({
    root: path.join(root, 'checkout'),
    home,
    processStatus: 1,
  });
  assert.deepEqual(Z.tree(existing), before);
  const config = JSON.parse(fs.readFileSync(path.join(dest, 'config.json')));
  assert.equal(config.allowClipboardFocus, true);
  assert.deepEqual(config.prompts, { review: 'custom', tests: 'test' });
  assert.equal(
    fs.readFileSync(path.join(dest, 'state/claude-setup.json'), 'utf8'),
    '{"owned":"preserve"}',
  );
  assert(fs.existsSync(path.join(dest, 'claude-hook.js')));
  assert(
    !fs.existsSync(path.join(profiles, P.PROFILE_IDS.herdr + '.sdProfile')),
  );
  assert(
    fs.existsSync(
      path.join(profiles, P.PROFILE_IDS['herdr-app'] + '.sdProfile'),
    ),
  );
  assert(fs.existsSync(result.backup));
  assert(!fs.existsSync(path.join(root, 'checkout/backups')));
  assert(fs.existsSync(path.join(profiles, P.PROFILE_IDS.mac + '.sdProfile')));
  // A build with an experimental profile installs it, and keeps other keys.
  const herdr = path.join(profiles, P.PROFILE_IDS.herdr + '.sdProfile');
  assert(!fs.existsSync(herdr));
  fs.writeFileSync(
    path.join(source, 'config.json'),
    JSON.stringify({ experimental: { herdr: true } }),
  );
  I.installLocal({
    root: path.join(root, 'checkout'),
    home,
    processStatus: 1,
  });
  assert.deepEqual(Z.tree(existing), before);
  assert(fs.existsSync(path.join(herdr, 'manifest.json')));
});
test('bundle rejects missing files and modified checksums', async () => {
  const [Z, A] = await api();
  assert.throws(() => A.verifyBundle(Z.zip(new Map([['SHA256SUMS', '']]))));
  const files = new Map(
    A.PAYLOAD.map((name) => [name, Buffer.from('fixture')]),
  );
  const sums = [...files]
    .map(([name, data]) => A.digest(data) + '  ' + name + '\n')
    .join('');
  files.set('README.md', Buffer.from('changed'));
  files.set('SHA256SUMS', Buffer.from(sums));
  assert.throws(() => A.verifyBundle(Z.zip(files)), /Checksum mismatch/);
});
test('unknown Stream Deck process state blocks installation', async () => {
  const [, , , I] = await api();
  I.requireStopped(1);
  for (const status of [0, 2, 3, -1, null])
    assert.throws(() => I.requireStopped(status));
});
test('upgrade merges customization and adds defaults while dropping obsolete focus authority', async () => {
  const [, , , I] = await api(),
    defaults = {
      allowClipboardFocus: false,
      herdr: { socketPath: '', titleIdentity: false },
      prompts: { review: 'default', tests: 'test' },
    },
    old = {
      allowClipboardFocus: true,
      herdr: { socketPath: '/tmp/local.sock' },
      prompts: { review: 'custom' },
      focusRoutingVerified: true,
    },
    result = I.mergedConfig(defaults, old);
  assert.equal(result.allowClipboardFocus, true);
  assert.deepEqual(result.herdr, {
    socketPath: '/tmp/local.sock',
    titleIdentity: false,
  });
  assert.deepEqual(result.prompts, { review: 'custom', tests: 'test' });
  assert(!('focusRoutingVerified' in result));
  assert.equal(defaults.allowClipboardFocus, false);
  assert.equal(I.mergedConfig(defaults, {}).allowClipboardFocus, false);
  assert.throws(
    () =>
      I.mergedConfig(
        defaults,
        JSON.parse('{"prompts":{"__proto__":{"polluted":true}}}'),
      ),
    /Unsafe/,
  );
  assert.equal({}.polluted, undefined);
});
test('device choice refuses missing or ambiguous targets', async () => {
  const [, , , I] = await api(),
    devices = { A: { UUID: 'A' }, B: { UUID: 'B' } };
  assert.deepEqual(I.selectDevice({ A: devices.A }), devices.A);
  assert.deepEqual(I.selectDevice(devices, 'B'), devices.B);
  for (const [candidates, choice] of [
    [{}, undefined],
    [devices, undefined],
    [devices, 'C'],
  ])
    assert.throws(() => I.selectDevice(candidates, choice));
});
test('streaming ZIP64 entry sizes are bounded and verified before decompression', async () => {
  const [Z] = await api(),
    original = Z.zip(new Map([['fixture', 'payload']]));
  const end = original.length - 22,
    central = original.readUInt32LE(end + 16),
    header = Buffer.from(original.subarray(central, end)),
    extra = Buffer.alloc(20);
  extra.writeUInt16LE(1);
  extra.writeUInt16LE(16, 2);
  extra.writeBigUInt64LE(BigInt(header.readUInt32LE(24)), 4);
  extra.writeBigUInt64LE(BigInt(header.readUInt32LE(20)), 12);
  header.writeUInt32LE(0xffffffff, 20);
  header.writeUInt32LE(0xffffffff, 24);
  header.writeUInt16LE(20, 30);
  const footer = Buffer.from(original.subarray(end));
  footer.writeUInt32LE(header.length + extra.length, 12);
  const archive = Buffer.concat([
    original.subarray(0, central),
    header,
    extra,
    footer,
  ]);
  assert.equal(Z.unzip(archive).get('fixture').toString(), 'payload');
  const tooLarge = Buffer.from(archive);
  tooLarge.writeBigUInt64LE(129000000n, central + header.length + 4);
  assert.throws(() => Z.unzip(tooLarge), /Unsafe/);
  const truncated = Buffer.from(archive);
  truncated.writeUInt16LE(8, central + header.length + 2);
  assert.throws(() => Z.unzip(truncated), /Truncated/);
});
test('release payload source files cannot follow a symbolic link into private data', async (t) => {
  const [Z] = await api(),
    directory = temporary(t),
    source = path.join(directory, 'source.md'),
    link = path.join(directory, 'README.md');
  fs.writeFileSync(source, 'fixture');
  fs.symlinkSync(source, link);
  assert.equal(Z.readRegular(source).toString(), 'fixture');
  assert.throws(() => Z.readRegular(link), /Unsafe release source/);
});

test('complete archives verify stable public-release provenance and reject stable private or dirty public-release metadata', async (t) => {
  const { files, Z, A, P, version } = await installerFiles(t);
  const directory = temporary(t);
  const payload = new Map(
    A.PAYLOAD.map((name) => [name, Buffer.from('fixture')]),
  );
  payload.set(A.INSTALLER, installerZip(Z, files));
  for (const [index, backend] of P.RELEASE_BACKENDS.entries())
    payload.set(
      A.PROFILES[index],
      P.profileArchive(directory, backend, version + '.0'),
    );
  const info = {
    tag: 'v' + version,
    packageVersion: version,
    pluginVersion: version + '.0',
    gitCommit: 'a'.repeat(40),
    workingTreeDirty: false,
    distribution: 'public-release',
  };
  const archive = () => {
    payload.set('BUILD-INFO.json', json(info));
    payload.set(
      'SHA256SUMS',
      Buffer.from(
        A.PAYLOAD.map(
          (name) => A.digest(payload.get(name)) + '  ' + name + '\n',
        ).join(''),
      ),
    );
    return Z.zip(payload);
  };
  assert.equal(A.verifyBundle(archive()).distribution, 'public-release');
  info.distribution = 'private-review';
  assert.throws(() => A.verifyBundle(archive()), /provenance/);
  info.distribution = 'public-release';
  info.workingTreeDirty = true;
  assert.throws(() => A.verifyBundle(archive()), /provenance/);
  info.tag = 'v' + version + '-beta.1';
  info.workingTreeDirty = false;
  delete info.distribution;
  assert.equal(A.verifyBundle(archive()).tag, info.tag);
});

test('deep release verification checks provenance, checksums, each helper slice, signatures and the packaged peer pin', async (t) => {
  const { verifyRelease } = await import('../../scripts/release.mjs');
  const { files, Z, A, P, prefix, version } = await installerFiles(t);
  const directory = temporary(t),
    tag = 'v' + version + '-beta.1',
    commit = 'a'.repeat(40);
  const payload = new Map(
    A.PAYLOAD.map((name) => [name, Buffer.from('fixture')]),
  );
  for (const [index, backend] of P.RELEASE_BACKENDS.entries())
    payload.set(
      A.PROFILES[index],
      P.profileArchive(directory, backend, version + '.0'),
    );
  const info = {
    tag,
    packageVersion: version,
    pluginVersion: version + '.0',
    gitCommit: commit,
    workingTreeDirty: false,
    distribution: 'private-review',
    helperArchitectures: ['arm64', 'x86_64'],
  };
  const peerHash = A.digest(files.get(prefix + 'bin/herdr-app-peer'));
  files.set(
    prefix + 'bin/plugin.js',
    Buffer.from('const peerPin = ' + JSON.stringify(peerHash)),
  );
  const file = path.join(directory, `deckshep-${tag.slice(1)}-macos.zip`);
  const write = () => {
    payload.set(A.INSTALLER, installerZip(Z, files));
    payload.set('BUILD-INFO.json', json(info));
    payload.set(
      'SHA256SUMS',
      Buffer.from(
        A.PAYLOAD.map(
          (name) => A.digest(payload.get(name)) + '  ' + name + '\n',
        ).join(''),
      ),
    );
    const bytes = Z.zip(payload);
    fs.writeFileSync(file, bytes);
    fs.writeFileSync(
      file + '.sha256',
      A.digest(bytes) + '  ' + path.basename(file) + '\n',
    );
    return A.digest(bytes);
  };
  const calls = [],
    run = (command, args) => {
      calls.push([command, args]);
      assert(fs.existsSync(args[0] === '--verify' ? args[2] : args[0]));
    };
  const hash = write(),
    receipt = verifyRelease(file, { tag, commit, sha256: hash, run });
  assert.equal(receipt.sha256, hash);
  assert.equal(receipt.gitCommit, commit);
  assert.equal(calls.length, 15);
  assert.equal(calls.filter(([command]) => command === 'codesign').length, 5);
  for (const [, args] of calls.filter(([command]) => command === 'lipo')) {
    assert.equal(args.length, 3);
    assert.equal(args[1], '-verify_arch');
  }
  for (const helper of [
    'visible-pane',
    'herdr-app-peer',
    'deckshep-codex-hook-process',
    'deckshep-mac-control-hook',
    'DeckShep Dictation.app/Contents/MacOS/deckshep-dictation',
  ])
    assert.deepEqual(
      calls
        .filter(
          ([command, args]) =>
            command === 'lipo' && args[0].endsWith('/' + helper),
        )
        .map(([, args]) => args[2]),
      ['arm64', 'x86_64'],
    );
  assert.equal(fs.existsSync(path.dirname(calls[0][1][0])), false);
  assert.throws(
    () => verifyRelease(file, { tag, commit: 'b'.repeat(40), run }),
    /provenance/,
  );
  assert.throws(
    () => verifyRelease(file, { tag, commit, sha256: '0'.repeat(64), run }),
    /checksum/,
  );
  assert.throws(
    () => verifyRelease(file, { tag, commit, release: true, run }),
    /provenance/,
  );
  assert.throws(
    () => verifyRelease(file, { tag, commit: 'short', run }),
    /exact tag/,
  );
  fs.writeFileSync(
    file + '.sha256',
    '0'.repeat(64) + '  ' + path.basename(file) + '\n',
  );
  assert.throws(() => verifyRelease(file, { tag, commit, run }), /checksum/);
  write();
  info.helperArchitectures = ['arm64'];
  write();
  assert.throws(() => verifyRelease(file, { tag, commit, run }), /provenance/);
  info.helperArchitectures = ['arm64', 'x86_64'];
  files.set(prefix + 'bin/herdr-app-peer', Buffer.from('modified helper'));
  write();
  assert.throws(() => verifyRelease(file, { tag, commit, run }), /peer helper/);
  files.set(prefix + 'bin/herdr-app-peer', Buffer.from('fixture'));
  write();
  const failedCalls = [];
  assert.throws(
    () =>
      verifyRelease(file, {
        tag,
        commit,
        run: (command, args) => {
          failedCalls.push([command, args]);
          if (command === 'codesign') throw Error('Invalid signature');
        },
      }),
    /Invalid signature/,
  );
  assert.equal(failedCalls.length, 3);
  assert.equal(fs.existsSync(path.dirname(failedCalls[0][1][0])), false);
});

test('release builds ship Rex, Herdr App and Mac navigation, with Herdr TUI only in explicit source previews', async () => {
  const [, A, P] = await api();
  const released = ['rex', 'herdr-app', 'mac'];
  assert.deepEqual([...P.RELEASE_BACKENDS], released);
  assert.deepEqual(A.PROFILES, [
    'Rex.streamDeckProfile',
    'Herdr App.streamDeckProfile',
    'Mac.streamDeckProfile',
  ]);
  assert.deepEqual(P.buildBackends(), released);
  assert.deepEqual(
    P.buildBackends({ herdr: false, herdrApp: false }),
    released,
  );
  assert.deepEqual(P.buildBackends({ herdrApp: true }), released);
  assert.deepEqual(P.buildBackends({ herdr: true }), [...released, 'herdr']);
  assert.deepEqual(P.buildBackends({ herdr: true, herdrApp: true }), [
    ...released,
    'herdr',
  ]);
  assert.deepEqual(P.buildBackends({ mac: true }), released);
  assert.equal(P.PROFILE_IDS.herdr, 'AB25F8CF-5D02-51A5-8904-F666E35A500A');
  assert.deepEqual(
    require('../../com.kotl3r.deckshep.sdPlugin/config.json').experimental,
    { herdr: false, herdrApp: false, mac: false },
  );
  const { applicationDependencies } = require('../../src/plugin/dependencies');
  const { experimentalHerdrApp, mac, rexEvents, ...others } =
    applicationDependencies();
  assert.equal(experimentalHerdrApp, true);
  assert.equal(typeof mac?.source, 'function');
  assert.equal(typeof rexEvents(() => {}).follow, 'function');
  assert.deepEqual(others, {});
});
