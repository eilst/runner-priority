// Action entry logic: read inputs, pick runners, write outputs and a job summary.

import { appendFileSync } from 'node:fs';
import { ConfigError, assign, describe, readConfig } from './pick.js';
import { RunnerListError, listRunners } from './github.js';

function escapeData(text) {
  return String(text).replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
}

function inputReader(env) {
  return (name) => env[`INPUT_${name.replace(/ /g, '_').toUpperCase()}`] ?? '';
}

function summarize({ assignments, status, reason }) {
  const lines = ['### Runner priority', ''];
  if (reason) lines.push(`> Every job uses the fallback: ${reason}.`, '');
  lines.push('| Job | Runs on | Preferred runner |', '| --- | --- | --- |');
  for (const { job, label, runsOn } of assignments) {
    lines.push(`| ${job} | \`${runsOn.join(', ')}\` | ${label ? `\`${label}\`` : 'none idle, fallback'} |`);
  }
  if (status.length) {
    lines.push('', '| Preferred label | Idle | Busy | Offline |', '| --- | --- | --- | --- |');
    for (const row of status) lines.push(`| \`${row.label}\` | ${row.idle} | ${row.busy} | ${row.offline} |`);
  }
  return `${lines.join('\n')}\n`;
}

export async function run({ env = process.env, log = console.log, fetchImpl = fetch } = {}) {
  const input = inputReader(env);
  let config;
  try {
    config = readConfig(input);
  } catch (error) {
    if (error instanceof ConfigError) {
      log(`::error title=runner-priority::${escapeData(error.message)}`);
      return 1;
    }
    throw error;
  }

  const token = input('token').trim();
  let runners = [];
  let reason = '';
  if (!token) {
    reason = 'no token was given';
    log(`::notice title=runner-priority::${escapeData(`No token, so every job uses the fallback labels.`)}`);
  } else {
    try {
      runners = await listRunners({ apiUrl: config.apiUrl, scope: config.scope, token, fetchImpl });
    } catch (error) {
      // Any failure here must still route the jobs, so it never fails the step.
      reason = error instanceof RunnerListError ? error.message : `unexpected error (${error.name})`;
      log(`::warning title=runner-priority::${escapeData(`${reason}; every job uses the fallback labels.`)}`);
    }
  }

  const assignments = assign({ ...config, runners });
  const status = token && !reason ? describe({ order: config.order, runners }) : [];
  for (const row of status) {
    if (row.idle + row.busy + row.offline === 0) {
      log(`::warning title=runner-priority::${escapeData(`No runner carries the label "${row.label}"; check the spelling in \`order\`.`)}`);
    }
  }
  for (const { job, runsOn } of assignments) log(`${job}: ${JSON.stringify(runsOn)}`);

  const first = assignments[0];
  const outputs = {
    'runs-on': JSON.stringify(first.runsOn),
    label: first.label,
    assignments: JSON.stringify(Object.fromEntries(assignments.map(({ job, runsOn }) => [job, runsOn]))),
  };
  if (env.GITHUB_OUTPUT) {
    appendFileSync(env.GITHUB_OUTPUT, Object.entries(outputs).map(([key, value]) => `${key}=${value}\n`).join(''));
  }
  if (env.GITHUB_STEP_SUMMARY) {
    appendFileSync(env.GITHUB_STEP_SUMMARY, summarize({ assignments, status, reason }));
  }
  return 0;
}
