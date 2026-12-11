// Pure decisions: which job goes to which preferred label. No I/O here.

export class ConfigError extends Error {}

const NAME = /^[A-Za-z0-9_.-]+$/;

export function parseList(text) {
  const raw = (text ?? '').trim();
  if (raw.startsWith('[')) {
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new ConfigError(`Expected a JSON array of strings, got: ${raw}`);
    }
    if (!Array.isArray(parsed) || !parsed.every((item) => typeof item === 'string')) {
      throw new ConfigError(`Expected a JSON array of strings, got: ${raw}`);
    }
    return parsed.map((item) => item.trim()).filter(Boolean);
  }
  return raw
    .split(/[\n,]/)
    .map((item) => item.trim())
    .filter(Boolean);
}

export function readConfig(input) {
  const order = parseList(input('order'));
  if (order.length === 0) {
    throw new ConfigError('`order` is empty: list your runner labels, most preferred first.');
  }
  const labels = parseList(input('labels') || 'self-hosted');
  if (labels.length === 0) {
    throw new ConfigError('`labels` is empty: give the labels every job needs, such as `self-hosted, macOS`.');
  }
  const fallback = parseList(input('fallback'));
  const jobs = parseList(input('jobs'));
  if (new Set(jobs).size !== jobs.length) {
    throw new ConfigError('`jobs` has duplicate names: each job needs its own name.');
  }

  const org = (input('org') || '').trim();
  const repository = (input('repository') || '').trim();
  let scope;
  if (org) {
    if (!NAME.test(org)) throw new ConfigError(`\`org\` is not a valid organization name: ${org}`);
    scope = `orgs/${org}`;
  } else {
    const [owner, repo, ...rest] = repository.split('/');
    if (!owner || !repo || rest.length || !NAME.test(owner) || !NAME.test(repo)) {
      throw new ConfigError(`\`repository\` must look like owner/name, got: ${repository || '(empty)'}`);
    }
    scope = `repos/${owner}/${repo}`;
  }

  const apiUrl = (input('api-url') || 'https://api.github.com').trim().replace(/\/+$/, '');
  if (!apiUrl.startsWith('https://')) {
    throw new ConfigError('`api-url` must use https.');
  }

  return { order, labels, fallback, jobs: jobs.length ? jobs : ['default'], scope, apiUrl };
}

// Each idle runner takes at most one job; preferred labels are tried in order.
export function assign({ jobs, order, labels, fallback, runners }) {
  const required = labels.map((label) => label.toLowerCase());
  const used = new Set();
  const picks = [];
  for (const label of order) {
    const wanted = label.toLowerCase();
    for (const runner of runners) {
      if (used.has(runner.id) || !runner.online || runner.busy) continue;
      if (!runner.labels.has(wanted)) continue;
      if (!required.every((name) => runner.labels.has(name))) continue;
      used.add(runner.id);
      picks.push(label);
    }
  }
  return jobs.map((job, index) => {
    const label = picks[index] ?? '';
    return { job, label, runsOn: [...labels, ...(label ? [label] : fallback)] };
  });
}

// Per preferred label: how many matching runners are idle, busy or offline. Labels only, never runner names.
export function describe({ order, runners }) {
  return order.map((label) => {
    const wanted = label.toLowerCase();
    const matching = runners.filter((runner) => runner.labels.has(wanted));
    return {
      label,
      idle: matching.filter((runner) => runner.online && !runner.busy).length,
      busy: matching.filter((runner) => runner.online && runner.busy).length,
      offline: matching.filter((runner) => !runner.online).length,
    };
  });
}
