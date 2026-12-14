// @ts-check
// Opens, updates or closes one issue according to how a nightly CI run ended.
//
//   node tools/ci/nightly-alert.mjs --run <id>              act on that run
//   node tools/ci/nightly-alert.mjs --run <id> --dry-run    print what it would do
//   --rehearsal   work on a separately titled issue, so a rehearsal never touches a real alert
//
// Needs GITHUB_REPOSITORY, and GITHUB_TOKEN with issues: write and actions: read.
// Exit codes: 0 done, 2 the check could not run (never read that as "the night was fine").
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import {
  ISSUE_TITLE,
  RUNS_LISTED,
  failingSteps,
  recordedFailing,
  renderBody,
  verdict,
} from './nightly.mjs';

/** @typedef {(path: string, options?: { method: string, body: object }) => Promise<any>} Api */

/**
 * The unbroken stretch of red scheduled runs ending at `run`.
 * @param {Api} api  Paths are relative to the repository.
 * @param {any} run
 * @param {string} branch
 */
async function redStreak(api, run, branch) {
  const history = await api(
    `/actions/workflows/${run.workflow_id}/runs?event=schedule&branch=${branch}&status=completed&per_page=100`,
  );
  const earlier = history.workflow_runs.filter(
    (/** @type {any} */ r) => r.id !== run.id && r.created_at < run.created_at,
  );
  earlier.sort((/** @type {any} */ a, /** @type {any} */ b) =>
    a.created_at < b.created_at ? 1 : -1,
  );

  /** @type {import('./nightly.mjs').RedRun[]} */
  const listed = [];
  let total = 0;
  let since;
  let foundGreen = false;
  for (const candidate of [run, ...earlier]) {
    if (candidate.conclusion === 'success') {
      foundGreen = true;
      break;
    }
    if (candidate.conclusion === 'skipped') continue;
    // Jobs are needed to list a run, and to tell a superseded cancellation from a broken one.
    if (listed.length < RUNS_LISTED || candidate.conclusion === 'cancelled') {
      const { jobs } = await api(`/actions/runs/${candidate.id}/jobs?per_page=100`);
      if (verdict(candidate.conclusion, jobs) !== 'red') continue;
      if (listed.length < RUNS_LISTED) listed.push({ run: candidate, failing: failingSteps(jobs) });
    }
    total += 1;
    since = candidate.created_at;
  }
  const more = !foundGreen && history.total_count > history.workflow_runs.length;
  return { listed, total, since, more };
}

/**
 * @param {object} input
 * @param {Api} input.api
 * @param {string} input.runId
 * @param {string} input.owner     Assigned to the issue, so that GitHub notifies them.
 * @param {string} [input.branch]
 * @param {boolean} [input.rehearsal]
 * @param {boolean} [input.dryRun]
 * @returns {Promise<{ action: 'open' | 'update' | 'close' | 'none', summary: string, body?: string }>}
 */
export async function alert({ api, runId, owner, branch = 'main', rehearsal, dryRun }) {
  const title = rehearsal ? `${ISSUE_TITLE} (rehearsal)` : ISSUE_TITLE;
  const run = await api(`/actions/runs/${runId}`);
  const { jobs } = await api(`/actions/runs/${runId}/jobs?per_page=100`);
  const state = verdict(run.conclusion, jobs);
  if (state === 'neutral') {
    return { action: 'none', summary: `Run ${runId} ended "${run.conclusion}": it says nothing.` };
  }

  const open = await api('/issues?state=open&per_page=100');
  const issue = open.find((/** @type {any} */ i) => i.title === title && !i.pull_request);
  /** @param {string} path @param {string} method @param {object} body */
  const write = async (path, method, body) => {
    if (!dryRun) await api(path, { method, body });
  };

  if (state === 'green') {
    if (!issue) return { action: 'none', summary: `Run ${runId} passed and no alert is open.` };
    await write(`/issues/${issue.number}/comments`, 'POST', {
      body: `The run passed: ${run.html_url}`,
    });
    await write(`/issues/${issue.number}`, 'PATCH', { state: 'closed', state_reason: 'completed' });
    return { action: 'close', summary: `Run ${runId} passed: closed #${issue.number}.` };
  }

  const streak = await redStreak(api, run, branch);
  const body = renderBody(streak);
  if (!issue) {
    await write('/issues', 'POST', { title, body, assignees: [owner] });
    return { action: 'open', summary: `Run ${runId} failed: opened "${title}".`, body };
  }
  await write(`/issues/${issue.number}`, 'PATCH', { body });
  // Editing a body notifies nobody, so a failure that moves gets a comment.
  const before = recordedFailing(issue.body ?? '');
  const now = recordedFailing(body);
  if (before && before !== now) {
    await write(`/issues/${issue.number}/comments`, 'POST', {
      body: `The failure moved, from **${before}** to **${now}**: ${run.html_url}`,
    });
  }
  return { action: 'update', summary: `Run ${runId} failed: updated #${issue.number}.`, body };
}

/** @returns {Api} */
function githubApi(/** @type {string} */ repository, /** @type {string} */ token) {
  return async (path, options) => {
    const response = await fetch(`https://api.github.com/repos/${repository}${path}`, {
      method: options?.method ?? 'GET',
      body: options ? JSON.stringify(options.body) : undefined,
      headers: {
        accept: 'application/vnd.github+json',
        'user-agent': 'nightly-alert',
        'x-github-api-version': '2022-11-28',
        authorization: `Bearer ${token}`,
      },
    });
    if (!response.ok) {
      throw new Error(`GitHub answered ${response.status} for ${options?.method ?? 'GET'} ${path}`);
    }
    return response.json();
  };
}

async function main() {
  const { values } = parseArgs({
    options: {
      run: { type: 'string' },
      'dry-run': { type: 'boolean', default: false },
      rehearsal: { type: 'boolean', default: false },
    },
  });
  const repository = process.env.GITHUB_REPOSITORY;
  const token = process.env.GITHUB_TOKEN;
  if (!repository || !token) throw new Error('GITHUB_REPOSITORY and GITHUB_TOKEN are required');
  if (!values.run || !/^\d+$/.test(values.run)) throw new Error('--run <run id> is required');

  const result = await alert({
    api: githubApi(repository, token),
    runId: values.run,
    owner: /** @type {string} */ (repository.split('/')[0]),
    dryRun: values['dry-run'],
    rehearsal: values.rehearsal,
  });
  const text = `${values['dry-run'] ? '(dry run) ' : ''}${result.summary}`;
  console.log(result.body ? `${text}\n\n${result.body}` : text);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${text}\n`);
}

// Run only when executed directly, so the tests can import alert().
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main().catch((error) => {
    console.error(`nightly-alert: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(2);
  });
}
