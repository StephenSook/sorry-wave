# Change freeze

This file says what may change on `main` near a submission close, decided before the window opens.

## Week 1 window

From **Saturday 2026-12-19 18:00 ET** until the Week 1 close (**Monday 2026-12-21 12:00 AM PT**, which is 03:00 ET).

## Allowed inside the window

Only changes that reduce or protect what the project claims:

1. **Claim-correcting:** text, numbers or labels that were wrong or overstated, so they match the shipped code and data.
2. **Guard-adding:** a new check that fails on a real violation, with a planted violation proving it can fail.
3. **Test-adding:** a test for behaviour that already ships.
4. **Docs:** README, `hackathon.md`, this file and other docs, when they describe what already ships.

A fix for a defect a visitor would hit on the live site is allowed when it changes nothing else. It ships as its own pull request, with its own test.

## Not allowed inside the window

- New features, new routes, new partner integrations, new stateful code.
- Dependency, toolchain or CI image upgrades.
- Schema changes, data reseeds or new environment flags in production, except turning an existing kill switch off.

## Every merge inside the window

- Goes through a pull request with the full CI suite green, verified on the merged commit's own check-runs, not on a watcher's exit code.
- Is followed by the live smoke suite against the deployed site.

## Deferred work

Anything held back by this freeze is written here with the reason, so it is picked up after the window closes.

| Date | Change held back | Reason |
| ---- | ---------------- | ------ |
