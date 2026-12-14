// @ts-check
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { alert } from './nightly-alert.mjs';
import {
  ISSUE_TITLE,
  RUNS_LISTED,
  failingSteps,
  recordedFailing,
  renderBody,
  verdict,
} from './nightly.mjs';

/** @param {string} step @param {string} [conclusion] */
const job = (step, conclusion = 'failure') => ({
  name: 'Tests',
  conclusion,
  steps: [
    { name: 'Set up', conclusion: 'success' },
    { name: step, conclusion },
    { name: 'Later', conclusion: 'skipped' },
  ],
});

describe('verdict', () => {
  it('reads success as green and any broken job as red', () => {
    assert.equal(verdict('success', []), 'green');
    assert.equal(verdict('failure', [job('Run tests')]), 'red');
    assert.equal(verdict('startup_failure', []), 'red');
    assert.equal(verdict('timed_out', []), 'red');
    assert.equal(verdict('cancelled', [job('Publish')]), 'red');
  });

  it('counts a run cancelled part-way, which is how a hung job ends', () => {
    assert.equal(verdict('cancelled', [job('Run tests', 'cancelled')]), 'red');
  });

  it('ignores a run superseded before anything ran', () => {
    assert.equal(verdict('cancelled', []), 'neutral');
    assert.equal(verdict('cancelled', [{ name: 'Tests', conclusion: 'cancelled' }]), 'neutral');
    assert.equal(verdict('skipped', []), 'neutral');
    assert.equal(verdict(null, []), 'neutral');
  });
});

describe('failingSteps', () => {
  it('names the job and step', () => {
    assert.equal(failingSteps([job('Start the application')]), 'Tests: Start the application');
  });

  it('names the job when it has no failed step, and says when nothing ran', () => {
    assert.equal(failingSteps([{ name: 'Tests', conclusion: 'failure' }]), 'Tests');
    assert.equal(failingSteps([]), 'no job ran');
  });
});

/** @param {number} id @param {string} conclusion */
const run = (id, conclusion) => ({
  id,
  conclusion,
  workflow_id: 1,
  created_at: `2026-11-${String(id).padStart(2, '0')}T03:00:00Z`,
  html_url: `https://example.test/runs/${id}`,
});

describe('renderBody', () => {
  const listed = [{ run: run(9, 'failure'), failing: 'Tests: Start' }];

  it('states the length, the start and the latest failure, and records it', () => {
    const body = renderBody({ listed, total: 3, more: false, since: '2026-11-07T03:00:00Z' });
    assert.match(body, /failed 3 runs in a row, since 2026-11-07/);
    assert.match(body, /\| earlier \| 2 more \| \|/);
    assert.equal(recordedFailing(body), 'Tests: Start');
  });

  it('says "at least" when the history ran out before a green run', () => {
    assert.match(
      renderBody({ listed, total: 1, more: true, since: undefined }),
      /at least 1 run in/,
    );
  });
});

/**
 * A fake repository: scheduled runs by id, the failing step of each, and the open issues.
 * @param {{ runs: ReturnType<typeof run>[], steps?: Record<number, string>, issues?: any[] }} state
 */
function github({ runs, steps = {}, issues = [] }) {
  /** @type {{ method: string, path: string, body: any }[]} */
  const writes = [];
  /** @type {import('./nightly-alert.mjs').Api} */
  const api = async (path, options) => {
    if (options) {
      writes.push({ method: options.method, path, body: options.body });
      return {};
    }
    if (path.startsWith('/issues?')) return issues;
    if (path.startsWith('/actions/workflows/')) {
      return { total_count: runs.length, workflow_runs: runs };
    }
    const [, id, jobs] = /^\/actions\/runs\/(\d+)(\/jobs)?/.exec(path) ?? [];
    const found = runs.find((r) => r.id === Number(id));
    if (!found) throw new Error(`unexpected ${path}`);
    if (!jobs) return found;
    return { jobs: found.conclusion === 'success' ? [] : [job(steps[found.id] ?? 'Run tests')] };
  };
  return { api, writes };
}
const open = (/** @type {number} */ number, /** @type {string} */ body, title = ISSUE_TITLE) => ({
  number,
  title,
  body,
});

describe('alert', () => {
  const runs = [run(1, 'success'), run(2, 'failure'), run(3, 'failure'), run(4, 'failure')];

  it('opens an assigned issue listing the runs since the last green one', async () => {
    const hub = github({ runs, steps: { 2: 'Publish', 4: 'Start' } });
    const result = await alert({ api: hub.api, runId: '4', owner: 'me' });
    assert.equal(result.action, 'open');
    assert.equal(hub.writes.length, 1);
    const [{ body }] = hub.writes;
    assert.deepEqual(body.assignees, ['me']);
    assert.equal(body.title, ISSUE_TITLE);
    assert.match(body.body, /failed 3 runs in a row, since 2026-11-02/);
    assert.match(body.body, /Tests: Publish/);
    assert.doesNotMatch(body.body, /runs\/1\)/);
  });

  it('stops counting at the last green run, however red it was before', async () => {
    const hub = github({
      runs: [run(1, 'failure'), run(2, 'success'), run(3, 'failure'), run(4, 'failure')],
    });
    const result = await alert({ api: hub.api, runId: '4', owner: 'me' });
    assert.match(result.body ?? '', /failed 2 runs in a row, since 2026-11-03/);
    assert.doesNotMatch(result.body ?? '', /runs\/1\)/);
  });

  it('judges the run it is given, not newer ones', async () => {
    const hub = github({ runs });
    const result = await alert({ api: hub.api, runId: '2', owner: 'me' });
    assert.match(result.body ?? '', /failed 1 run in a row/);
  });

  it('updates the open issue quietly while the failure stays put', async () => {
    const hub = github({ runs, issues: [open(7, '<!-- failing: Tests: Run tests -->')] });
    assert.equal((await alert({ api: hub.api, runId: '4', owner: 'me' })).action, 'update');
    assert.deepEqual(
      hub.writes.map((w) => `${w.method} ${w.path}`),
      ['PATCH /issues/7'],
    );
  });

  it('comments when the failure moves to another step', async () => {
    const hub = github({ runs, issues: [open(7, '<!-- failing: Tests: Publish -->')] });
    await alert({ api: hub.api, runId: '4', owner: 'me' });
    assert.equal(hub.writes[1]?.path, '/issues/7/comments');
    assert.match(
      hub.writes[1]?.body.body,
      /from \*\*Tests: Publish\*\* to \*\*Tests: Run tests\*\*/,
    );
  });

  it('closes the issue with a comment once a run passes', async () => {
    const hub = github({ runs, issues: [open(7, '')] });
    assert.equal((await alert({ api: hub.api, runId: '1', owner: 'me' })).action, 'close');
    assert.deepEqual(hub.writes[1]?.body, { state: 'closed', state_reason: 'completed' });
  });

  it('does nothing for a green night with no alert open', async () => {
    const hub = github({ runs });
    assert.equal((await alert({ api: hub.api, runId: '1', owner: 'me' })).action, 'none');
    assert.equal(hub.writes.length, 0);
  });

  it('writes nothing on a dry run', async () => {
    const hub = github({ runs });
    await alert({ api: hub.api, runId: '4', owner: 'me', dryRun: true });
    assert.equal(hub.writes.length, 0);
  });

  it('keeps a rehearsal away from the real alert', async () => {
    const hub = github({ runs, issues: [open(7, '')] });
    assert.equal(
      (await alert({ api: hub.api, runId: '1', owner: 'me', rehearsal: true })).action,
      'none',
    );
    await alert({ api: hub.api, runId: '4', owner: 'me', rehearsal: true });
    assert.equal(hub.writes[0]?.body.title, `${ISSUE_TITLE} (rehearsal)`);
  });

  it('lists a bounded number of runs but counts them all', async () => {
    const many = Array.from({ length: 25 }, (_, i) => run(i + 1, i === 0 ? 'success' : 'failure'));
    const result = await alert({ api: github({ runs: many }).api, runId: '25', owner: 'me' });
    assert.match(result.body ?? '', /failed 24 runs/);
    assert.match(result.body ?? '', new RegExp(`\\| earlier \\| ${24 - RUNS_LISTED} more`));
  });

  it('lets an API error through, so a broken check is never read as a good night', async () => {
    const api = async () => {
      throw new Error('GitHub answered 403');
    };
    await assert.rejects(alert({ api, runId: '4', owner: 'me' }), /403/);
  });
});
