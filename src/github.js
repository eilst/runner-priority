// Reads the self-hosted runner list from the GitHub REST API.

const PAGE_SIZE = 100;
const MAX_PAGES = 50;
const TIMEOUT_MS = 15_000;

export class RunnerListError extends Error {}

function hint(status) {
  if (status === 401) return 'the token is invalid or expired';
  if (status === 403 || status === 404) {
    return 'the token cannot read self-hosted runners here (repository runners need "Administration: Read-only", organization runners need "Self-hosted runners: Read-only")';
  }
  return 'unexpected response';
}

export async function listRunners({ apiUrl, scope, token, fetchImpl = fetch }) {
  const runners = [];
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const url = `${apiUrl}/${scope}/actions/runners?per_page=${PAGE_SIZE}&page=${page}`;
    let response;
    try {
      response = await fetchImpl(url, {
        headers: {
          Accept: 'application/vnd.github+json',
          Authorization: `Bearer ${token}`,
          'X-GitHub-Api-Version': '2022-11-28',
          'User-Agent': 'runner-priority',
        },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (error) {
      throw new RunnerListError(`could not reach the GitHub API (${error.name})`);
    }
    if (!response.ok) {
      throw new RunnerListError(`GitHub API answered ${response.status}: ${hint(response.status)}`);
    }
    let body;
    try {
      body = await response.json();
    } catch {
      throw new RunnerListError('GitHub API returned a body that is not JSON');
    }
    if (!Array.isArray(body?.runners)) {
      throw new RunnerListError('GitHub API returned no runner list');
    }
    for (const item of body.runners) {
      runners.push({
        id: item.id,
        online: item.status === 'online',
        busy: Boolean(item.busy),
        labels: new Set((item.labels ?? []).map((label) => String(label.name).toLowerCase())),
      });
    }
    if (body.runners.length < PAGE_SIZE || runners.length >= (body.total_count ?? 0)) break;
  }
  return runners;
}
