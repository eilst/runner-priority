import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { run } from '../src/main.js';

const TOKEN = 'ghp_fake_token_value_for_tests';

function setup(inputs) {
  const dir = mkdtempSync(join(tmpdir(), 'runner-priority-'));
  const output = join(dir, 'output');
  const summary = join(dir, 'summary');
  writeFileSync(output, '');
  writeFileSync(summary, '');
  const env = { GITHUB_OUTPUT: output, GITHUB_STEP_SUMMARY: summary, INPUT_REPOSITORY: 'octo/repo' };
  for (const [name, value] of Object.entries(inputs)) env[`INPUT_${name.toUpperCase()}`] = value;
  const lines = [];
  return {
    env,
    log: (line) => lines.push(line),
    lines,
    outputs: () =>
      Object.fromEntries(
        readFileSync(output, 'utf8')
          .trim()
          .split('\n')
          .filter(Boolean)
          .map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]),
      ),
    summary: () => readFileSync(summary, 'utf8'),
  };
}

function api(pages) {
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({ url, options });
    const page = Number(new URL(url).searchParams.get('page'));
    const body = pages[page - 1];
    if (typeof body === 'number') return new Response('{}', { status: body });
    return new Response(JSON.stringify(body), { status: 200 });
  };
  return { calls, fetchImpl };
}

const studio = { id: 1, name: 'secret-host-name', status: 'online', busy: false, labels: [{ name: 'self-hosted' }, { name: 'mac-studio' }] };
const mini = { id: 2, name: 'another-host', status: 'online', busy: false, labels: [{ name: 'self-hosted' }, { name: 'mac-mini' }] };

test('routes jobs by priority and writes all three outputs', async () => {
  const ctx = setup({ order: 'mac-studio, mac-mini', jobs: 'ios, android, web', fallback: 'macOS', token: TOKEN });
  const { fetchImpl } = api([{ total_count: 2, runners: [studio, mini] }]);
  assert.equal(await run({ env: ctx.env, log: ctx.log, fetchImpl }), 0);
  const out = ctx.outputs();
  assert.equal(out.label, 'mac-studio');
  assert.deepEqual(JSON.parse(out['runs-on']), ['self-hosted', 'mac-studio']);
  assert.deepEqual(JSON.parse(out.assignments), {
    ios: ['self-hosted', 'mac-studio'],
    android: ['self-hosted', 'mac-mini'],
    web: ['self-hosted', 'macOS'],
  });
});

test('never puts runner names or the token in logs, outputs or summary', async () => {
  const ctx = setup({ order: 'mac-studio', token: TOKEN });
  const { fetchImpl } = api([{ total_count: 1, runners: [studio] }]);
  await run({ env: ctx.env, log: ctx.log, fetchImpl });
  const everything = [ctx.lines.join('\n'), JSON.stringify(ctx.outputs()), ctx.summary()].join('\n');
  assert.ok(!everything.includes('secret-host-name'));
  assert.ok(!everything.includes(TOKEN));
});

test('sends the token only in the Authorization header to the given API', async () => {
  const ctx = setup({ order: 'mac-studio', token: TOKEN, 'api-url': 'https://ghe.example/api/v3' });
  const { calls, fetchImpl } = api([{ total_count: 1, runners: [studio] }]);
  await run({ env: ctx.env, log: ctx.log, fetchImpl });
  assert.equal(calls.length, 1);
  assert.ok(calls[0].url.startsWith('https://ghe.example/api/v3/repos/octo/repo/actions/runners?'));
  assert.ok(!calls[0].url.includes(TOKEN));
  assert.equal(calls[0].options.headers.Authorization, `Bearer ${TOKEN}`);
});

test('reads every page of a large fleet', async () => {
  const many = Array.from({ length: 100 }, (_, index) => ({ ...mini, id: index + 10, busy: true }));
  const ctx = setup({ order: 'mac-studio', token: TOKEN });
  const { calls, fetchImpl } = api([
    { total_count: 101, runners: many },
    { total_count: 101, runners: [studio] },
  ]);
  await run({ env: ctx.env, log: ctx.log, fetchImpl });
  assert.equal(calls.length, 2);
  assert.equal(ctx.outputs().label, 'mac-studio');
});

test('without a token every job falls back and the step succeeds', async () => {
  const ctx = setup({ order: 'mac-studio', fallback: 'macOS' });
  const { calls, fetchImpl } = api([]);
  assert.equal(await run({ env: ctx.env, log: ctx.log, fetchImpl }), 0);
  assert.equal(calls.length, 0);
  assert.deepEqual(JSON.parse(ctx.outputs()['runs-on']), ['self-hosted', 'macOS']);
  assert.equal(ctx.outputs().label, '');
  assert.match(ctx.lines.join('\n'), /::notice/);
});

for (const status of [401, 403, 404, 500]) {
  test(`an API ${status} falls back with a warning and the step succeeds`, async () => {
    const ctx = setup({ order: 'mac-studio', token: TOKEN });
    const { fetchImpl } = api([status]);
    assert.equal(await run({ env: ctx.env, log: ctx.log, fetchImpl }), 0);
    assert.deepEqual(JSON.parse(ctx.outputs()['runs-on']), ['self-hosted']);
    assert.match(ctx.lines.join('\n'), new RegExp(`::warning.*${status}`));
  });
}

test('a network failure or malformed body falls back', async () => {
  for (const fetchImpl of [
    async () => {
      throw new TypeError('fetch failed');
    },
    async () => new Response('not json', { status: 200 }),
    async () => new Response('{"runners": "nope"}', { status: 200 }),
    async () => new Response('{"total_count": 1, "runners": [{"id": 1, "labels": 7}]}', { status: 200 }),
  ]) {
    const ctx = setup({ order: 'mac-studio', token: TOKEN });
    assert.equal(await run({ env: ctx.env, log: ctx.log, fetchImpl }), 0);
    assert.deepEqual(JSON.parse(ctx.outputs()['runs-on']), ['self-hosted']);
  }
});

test('warns about a preferred label no runner carries', async () => {
  const ctx = setup({ order: 'mac-studio, mac-stuido', token: TOKEN });
  const { fetchImpl } = api([{ total_count: 1, runners: [studio] }]);
  await run({ env: ctx.env, log: ctx.log, fetchImpl });
  assert.match(ctx.lines.join('\n'), /::warning.*mac-stuido/);
});

test('a configuration mistake fails the step with a clear error', async () => {
  const ctx = setup({ order: '' });
  assert.equal(await run({ env: ctx.env, log: ctx.log, fetchImpl: api([]).fetchImpl }), 1);
  assert.match(ctx.lines.join('\n'), /::error.*order/);
});

test('the job summary shows the choice and the fleet by label', async () => {
  const ctx = setup({ order: 'mac-studio, mac-mini', token: TOKEN });
  const { fetchImpl } = api([{ total_count: 2, runners: [{ ...studio, busy: true }, mini] }]);
  await run({ env: ctx.env, log: ctx.log, fetchImpl });
  const summary = ctx.summary();
  assert.match(summary, /\| default \| `self-hosted, mac-mini` \| `mac-mini` \|/);
  assert.match(summary, /\| `mac-studio` \| 0 \| 1 \| 0 \|/);
});
