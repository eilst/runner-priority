import assert from 'node:assert/strict';
import { describe as group, test } from 'node:test';
import { ConfigError, assign, describe, parseList, readConfig } from '../src/pick.js';

function runner(id, labels, { online = true, busy = false } = {}) {
  return { id, online, busy, labels: new Set(labels.map((label) => label.toLowerCase())) };
}

const base = { labels: ['self-hosted', 'macOS'], fallback: [] };
const fleet = [
  runner(1, ['self-hosted', 'macOS', 'mac-studio']),
  runner(2, ['self-hosted', 'macOS', 'mac-mini']),
  runner(3, ['self-hosted', 'macOS', 'mac-intel']),
];
const order = ['mac-studio', 'mac-mini', 'mac-intel'];

group('parseList', () => {
  test('splits commas and newlines and drops blanks', () => {
    assert.deepEqual(parseList(' a, b\nc,,\n'), ['a', 'b', 'c']);
  });
  test('reads a JSON array', () => {
    assert.deepEqual(parseList('["a", "b"]'), ['a', 'b']);
  });
  test('refuses a JSON array that is not all strings', () => {
    assert.throws(() => parseList('[1, 2]'), ConfigError);
    assert.throws(() => parseList('[oops'), ConfigError);
  });
  test('empty input is an empty list', () => {
    assert.deepEqual(parseList(''), []);
    assert.deepEqual(parseList(undefined), []);
  });
});

group('assign', () => {
  test('one job goes to the most preferred idle runner', () => {
    const [only] = assign({ ...base, jobs: ['default'], order, runners: fleet });
    assert.equal(only.label, 'mac-studio');
    assert.deepEqual(only.runsOn, ['self-hosted', 'macOS', 'mac-studio']);
  });

  test('jobs fill runners in priority order, the rest fall back', () => {
    const result = assign({ ...base, fallback: ['ios'], jobs: ['a', 'b', 'c', 'd'], order, runners: fleet });
    assert.deepEqual(result.map((item) => item.label), ['mac-studio', 'mac-mini', 'mac-intel', '']);
    assert.deepEqual(result[3].runsOn, ['self-hosted', 'macOS', 'ios']);
  });

  test('busy and offline runners are skipped', () => {
    const runners = [
      runner(1, ['self-hosted', 'macos', 'mac-studio'], { busy: true }),
      runner(2, ['self-hosted', 'macos', 'mac-mini'], { online: false }),
      runner(3, ['self-hosted', 'macos', 'mac-intel']),
    ];
    const [only] = assign({ ...base, jobs: ['default'], order, runners });
    assert.equal(only.label, 'mac-intel');
  });

  test('a runner missing a required label is never picked', () => {
    const runners = [runner(1, ['self-hosted', 'linux', 'mac-studio']), runner(2, ['self-hosted', 'macOS', 'mac-mini'])];
    const [only] = assign({ ...base, jobs: ['default'], order, runners });
    assert.equal(only.label, 'mac-mini');
  });

  test('a label shared by several idle runners takes as many jobs as it has runners', () => {
    const runners = [runner(1, ['self-hosted', 'macOS', 'fast']), runner(2, ['self-hosted', 'macOS', 'fast'])];
    const result = assign({ ...base, jobs: ['a', 'b', 'c'], order: ['fast'], runners });
    assert.deepEqual(result.map((item) => item.label), ['fast', 'fast', '']);
  });

  test('a runner carrying two preferred labels takes only one job', () => {
    const runners = [runner(1, ['self-hosted', 'macOS', 'mac-studio', 'mac-mini'])];
    const result = assign({ ...base, jobs: ['a', 'b'], order, runners });
    assert.deepEqual(result.map((item) => item.label), ['mac-studio', '']);
  });

  test('labels match case-insensitively, as GitHub does', () => {
    const [only] = assign({ ...base, jobs: ['default'], order: ['MAC-Studio'], runners: fleet });
    assert.equal(only.label, 'MAC-Studio');
  });

  test('no runners means every job falls back', () => {
    const result = assign({ ...base, jobs: ['a', 'b'], order, runners: [] });
    assert.deepEqual(result.map((item) => item.runsOn), [base.labels, base.labels]);
  });
});

group('describe', () => {
  test('counts idle, busy and offline per label', () => {
    const runners = [
      runner(1, ['fast']),
      runner(2, ['fast'], { busy: true }),
      runner(3, ['fast'], { online: false }),
    ];
    assert.deepEqual(describe({ order: ['fast', 'typo'], runners }), [
      { label: 'fast', idle: 1, busy: 1, offline: 1 },
      { label: 'typo', idle: 0, busy: 0, offline: 0 },
    ]);
  });
});

group('readConfig', () => {
  const inputs = (values) => (name) => values[name] ?? '';

  test('defaults: one job, self-hosted, repository scope, public API', () => {
    const config = readConfig(inputs({ order: 'a', repository: 'octo/repo' }));
    assert.deepEqual(config.jobs, ['default']);
    assert.deepEqual(config.labels, ['self-hosted']);
    assert.equal(config.scope, 'repos/octo/repo');
    assert.equal(config.apiUrl, 'https://api.github.com');
  });

  test('org scope wins over repository', () => {
    const config = readConfig(inputs({ order: 'a', repository: 'octo/repo', org: 'octo' }));
    assert.equal(config.scope, 'orgs/octo');
  });

  test('refuses empty order, duplicate jobs, bad names and plain http', () => {
    assert.throws(() => readConfig(inputs({ repository: 'o/r' })), ConfigError);
    assert.throws(() => readConfig(inputs({ order: 'a', jobs: 'x,x', repository: 'o/r' })), ConfigError);
    assert.throws(() => readConfig(inputs({ order: 'a', repository: 'o/r/../x' })), ConfigError);
    assert.throws(() => readConfig(inputs({ order: 'a', org: '../admin' })), ConfigError);
    assert.throws(() => readConfig(inputs({ order: 'a', repository: 'o/r', 'api-url': 'http://ghe' })), ConfigError);
  });

  test('trims a trailing slash from the API URL', () => {
    const config = readConfig(inputs({ order: 'a', repository: 'o/r', 'api-url': 'https://ghe.example/api/v3/' }));
    assert.equal(config.apiUrl, 'https://ghe.example/api/v3');
  });
});
