// @ts-check
// What to do about a nightly run: the decisions, as pure functions. The GitHub calls and the CLI
// are in nightly-alert.mjs. See docs/adr/0018-nightly-failure-alert.md.

export const ISSUE_TITLE = 'The nightly run is failing';
export const RUNS_LISTED = 15;

/**
 * @typedef {{ name: string, conclusion: string | null }} Step
 * @typedef {{ name: string, conclusion: string | null, steps?: Step[] }} Job
 * @typedef {{ id: number, conclusion: string | null, created_at: string, html_url: string }} Run
 * @typedef {{ run: Run, failing: string }} RedRun
 */

const BROKEN = ['failure', 'timed_out', 'startup_failure'];
const UNFINISHED = [...BROKEN, 'cancelled'];

/**
 * A run cancelled before any step ran was superseded in the queue and says nothing. One cancelled
 * part-way, which is how a job that hits its time limit ends, did not finish and counts as broken.
 *
 * @param {string | null} conclusion
 * @param {Job[]} jobs
 * @returns {'red' | 'green' | 'neutral'}
 */
export function verdict(conclusion, jobs) {
  if (conclusion === 'success') return 'green';
  if (
    BROKEN.includes(conclusion ?? '') ||
    jobs.some((job) => BROKEN.includes(job.conclusion ?? ''))
  ) {
    return 'red';
  }
  const started = jobs.some((job) => job.steps?.some((step) => step.conclusion !== 'skipped'));
  return conclusion === 'cancelled' && started ? 'red' : 'neutral';
}

/**
 * Where a run broke, as `job: step`, so two causes with the same red cross can be told apart.
 * @param {Job[]} jobs
 */
export function failingSteps(jobs) {
  const places = jobs
    .filter((job) => UNFINISHED.includes(job.conclusion ?? ''))
    .flatMap((job) => {
      const steps = (job.steps ?? []).filter((s) => UNFINISHED.includes(s.conclusion ?? ''));
      return steps.length ? steps.map((s) => `${job.name}: ${s.name}`) : [job.name];
    });
  return places.join(', ') || 'no job ran';
}

const day = (/** @type {string} */ iso) => iso.slice(0, 10);
const MARKER = /<!-- failing: (.*?) -->/;

/** The failing place recorded in an issue body, to notice when the cause moves. @param {string} body */
export const recordedFailing = (body) => MARKER.exec(body)?.[1];

/**
 * @param {object} input
 * @param {RedRun[]} input.listed  Newest first, at most RUNS_LISTED.
 * @param {number} input.total     Red runs since the last green one.
 * @param {boolean} input.more     True when the history fetched ran out before a green run.
 * @param {string | undefined} input.since  Date of the oldest red run counted.
 */
export function renderBody({ listed, total, more, since }) {
  const newest = listed[0];
  if (!newest) throw new Error('No red run to report');
  const count = `${more ? 'at least ' : ''}${total} run${total === 1 ? '' : 's'}`;
  return [
    `The nightly run has failed ${count} in a row${since ? `, since ${day(since)}` : ''}.`,
    `The latest failed at **${newest.failing}**: ${newest.run.html_url}`,
    '',
    'Read the failing step of each run before assuming one cause:',
    '',
    '| Date | Failed at | Run |',
    '| --- | --- | --- |',
    ...listed.map(
      (r) => `| ${day(r.run.created_at)} | ${r.failing} | [${r.run.id}](${r.run.html_url}) |`,
    ),
    ...(total > listed.length ? [`| earlier | ${total - listed.length} more | |`] : []),
    '',
    'This issue is updated after each failed night, and closed when a nightly run passes.',
    '',
    `<!-- failing: ${newest.failing} -->`,
  ].join('\n');
}
