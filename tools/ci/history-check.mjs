// @ts-check
// Did report generation record this run in Allure's history? Line count can't answer that:
// history is capped (historyLimit in allurerc.mjs), so once full it drops the oldest entry for
// every new one and stays the same length. The newest entry's uuid answers it at any size.

/**
 * The uuid of the newest (last) entry, or undefined when there is no history yet.
 * @param {string} text  history.jsonl
 * @returns {string | undefined}
 */
export function newestEntryId(text) {
  const last = text
    .split('\n')
    .filter((line) => line.trim() !== '')
    .at(-1);
  if (last === undefined) return undefined;
  const { uuid } = JSON.parse(last);
  if (typeof uuid !== 'string') throw new Error('The newest history entry has no uuid');
  return uuid;
}

/**
 * @param {string} before  history.jsonl before generating, '' on the first publish
 * @param {string} after   history.jsonl after generating
 * @returns {boolean}
 */
export function recordedNewRun(before, after) {
  const newest = newestEntryId(after);
  return newest !== undefined && newest !== newestEntryId(before);
}
