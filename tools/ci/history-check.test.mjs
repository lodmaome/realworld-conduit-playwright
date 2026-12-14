// @ts-check
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { newestEntryId, recordedNewRun } from './history-check.mjs';

const history = (/** @type {number[]} */ ...ids) =>
  ids.map((id) => `${JSON.stringify({ uuid: `run-${id}` })}\n`).join('');

describe('newestEntryId', () => {
  it('is the last entry, whatever the trailing newlines', () => {
    assert.equal(newestEntryId(history(1, 2)), 'run-2');
    assert.equal(newestEntryId(`${history(1, 2)}\n\n`), 'run-2');
  });

  it('is undefined when there is no history', () => {
    assert.equal(newestEntryId(''), undefined);
  });

  it('fails loudly on an entry it cannot identify', () => {
    assert.throws(() => newestEntryId('{"name":"x"}\n'), /no uuid/);
    assert.throws(() => newestEntryId('not json\n'), SyntaxError);
  });
});

describe('recordedNewRun', () => {
  it('accepts the first publish', () => {
    assert.equal(recordedNewRun('', history(1)), true);
  });

  it('accepts a history that grew', () => {
    assert.equal(recordedNewRun(history(1), history(1, 2)), true);
  });

  // The case that stopped publishing on 2026-11-22: full history, same length after the run.
  it('accepts a full history that dropped the oldest entry for the new one', () => {
    assert.equal(recordedNewRun(history(1, 2, 3), history(2, 3, 4)), true);
  });

  it('refuses a history the run did not add to', () => {
    assert.equal(recordedNewRun(history(1, 2), history(1, 2)), false);
    assert.equal(recordedNewRun(history(1, 2), history(2)), false);
  });

  it('refuses an emptied or never-written history', () => {
    assert.equal(recordedNewRun(history(1), ''), false);
    assert.equal(recordedNewRun('', ''), false);
  });
});
