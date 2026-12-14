# 0018: Alert on a failed nightly run with one tracking issue

- Status: Accepted
- Date: 2026-12-14

## Context

The nightly run is the only thing that exercises the project when nothing is being pushed, and twice it
stayed red for weeks without being noticed: 22 scheduled runs from 2026-10-15, and 21 from 2026-11-22
([0002](0002-pin-upstream-app-versions.md), amendments). The second time the cause changed part-way, from
the publish step to the application not starting, and the cross looked the same throughout.

GitHub can email a user about failed workflow runs, depending on that user's notification settings. Those
settings were not inspected, so why no email led to action is not known.

## Decision

A separate workflow, `nightly-alert.yml`, runs when a scheduled CI run on `main` completes.

- **A failed night** opens one issue, "The nightly run is failing", assigned to the repository owner so
  that GitHub notifies them. Later failures update it: how many runs in a row, since when, and a table of
  where each failed.
- **A failure that moves** to another job or step adds a comment, because editing an issue body notifies
  nobody.
- **A passing nightly run** closes the issue.
- **Red** means a failed or timed-out job, or a run cancelled after steps had started (how a job that hits
  its time limit ends). A run cancelled before anything ran was superseded in the queue and is ignored.
- **A check that cannot run fails**, so an API error is never read as a good night.

The decisions are pure functions (`tools/ci/nightly.mjs`); the GitHub calls are in
`tools/ci/nightly-alert.mjs`. A manual dispatch judges any run id against a separately titled rehearsal
issue, dry by default.

## Alternatives

- **A job inside `ci.yml`.** Rejected: it cannot report a run whose workflow failed to start.
- **A new issue per failed night.** Rejected: 21 issues would have been noise.
- **A third-party notification action or chat webhook.** Rejected: a new dependency and a secret, for
  something GitHub issues already do.
- **Relying on GitHub's email.** Rejected: it is per-user configuration this repository cannot state or
  check.

## Evidence

- 18 unit tests against a fake API. Three deliberate breakages (writing on a dry run, counting a
  superseded run, counting past a green run) must each fail a test. The third passed at first: every
  example had its green run as the oldest, so a test with red before green was added.
- A dry run against real history, judging run 49137495653, reported 21 failed runs since 2026-11-22: 4 at
  "Start the application" and then, further back, "Publish the report". That matches the count made by
  hand in 0002.
- **Rehearsed on GitHub the same day**, on one issue (#6), from past runs. Judging 48342277022 (a publish
  failure) opened it, assigned to the owner; judging 49137495653 (the application not starting) updated it
  and commented that the failure had moved; judging 49282807479 (a pass) closed it with a comment. The CI
  run for the push that added this workflow also triggered it, and the job was skipped as it should be for
  anything but a scheduled run.

## Limits

- **It cannot report a run that never happens.** GitHub disables scheduled workflows in a repository with
  no activity for 60 days, which would stop the nightly run, this alert's trigger and the pin-drift check.
- **`workflow_run` only fires from the default branch**, so the trigger itself cannot be tried on a branch.
  Only a real scheduled run exercises it; a manual dispatch exercises everything after the trigger.
- Assignment notifies according to the owner's GitHub settings, like any other issue.
