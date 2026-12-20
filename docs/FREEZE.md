# Change freeze

This file says what may change on `main` near a submission close, decided before the window opens.

## 2026-12-20: the Week 1 freeze was lifted early

The Week 1 rules below did not hold for the whole window. On the night of 2026-12-19 to 2026-12-20 three changes merged that those rules do not allow:

- **#145, the daily crash-record refresh.** It adds new Chicago and New York crash records once a day and gives every count its day. It includes a schema change. Why: the counts came from one download and would have gone stale.
- **#150, the same day line in the phone apps.** The iOS and Android corner screens say which day a count is from. Why: the apps must say what the site says.
- **#152, the right road user in a reading.** A cyclist beside a parked truck is no longer saved as the truck. Why: a saved story named the wrong road user.

Each one had every CI check green on its pull request and on its merge commit, and each was reviewed before it merged.

## The policy now

- A change reaches `main` only through a pull request with the full CI suite green, checked again on the merge commit.
- The final freeze starts on 2027-01-13. From then on, only the changes listed under "Allowed inside the window" may merge.

## Week 1 window (as first written)

From **Saturday 2026-12-19 18:00 ET** until the Week 1 close (**Monday 2026-12-21 12:00 AM PT**, which is 03:00 ET).

## Allowed inside the window

Only changes that reduce or protect what the project claims:

1. **Claim-correcting:** text, numbers or labels that were wrong or overstated, so they match the shipped code and data.
2. **Guard-adding:** a new check that fails on a real violation, with a planted violation proving it can fail.
3. **Test-adding:** a test for behavior that already ships.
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
