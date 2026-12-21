# Local guard results

These are local runs. Red runs used temporary test inputs.
Each green run used the project files without that fixture. Counts describe
one run and can change as files change. The two history checks name the
commit they covered. CI also reads the remote repository description and
runs a browser job.

## lint

`npm run lint` runs ESLint with zero warnings allowed.

- Red, exit 1. Added `const unused = 1;` to a new `src/planted.ts`, then
  removed the file. Output included
  `1:7  error  'unused' is assigned a value but never used  @typescript-eslint/no-unused-vars`.
- Green, exit 0. ESLint checked 108 files.

## format:check

`npm run format:check` checks the tree against Prettier's formatting rules.

- Red, exit 1. Added a heading with extra spaces in `docs/planted.md`,
  then removed the file. Output included `[warn] docs/planted.md`.
- Green, exit 0. Prettier considered 178 paths after ignores. This count
  includes paths for which Prettier has no parser.

## typecheck

`npm run typecheck` checks the build projects and then the backend.

- Red, exit 2. Assigned a string to a number in a new `src/planted.ts`,
  then removed the file. Output included
  `src/planted.ts(1,14): error TS2322: Type 'string' is not assignable to type 'number'.`
- Green, exit 0. The build listed three project files. The backend compiler
  reported 283 files, including library declarations.

## npm test

`npm test` runs the Vitest suites once and fails on a broken assertion.

- Red, exit 1. Added `expect(1).toBe(2)` in `data/planted.test.ts`, then
  removed the file. Output included
  `AssertionError: expected 1 to be 2 // Object.is equality`.
- Green, exit 0. All 823 tests in 29 files passed.

## npm run build

`npm run build` compiles the projects and produces the site. A supplied
release must be a full commit ID.

- Red, exit 1. Ran `env VITE_SENTRY_RELEASE=bad npm run build`. The setting
  expired with the command. Output included
  `Error: VITE_SENTRY_RELEASE is "bad", not a full 40-character commit SHA`.
- Green, exit 0. Vite processed 463 modules.

## check:bundle

`npm run check:bundle` checks the build's initial JavaScript, optional chunks,
two distinct WOFF2 fonts and the fields in `status.json`. The initial code
must exclude the 3D libraries. The optional deferred and machine chunks have
gzip limits of 60 KB and 280 KB.

- Red, exit 1. Added a test file named `dist/assets/test.woff` to a copy of
  the build, then removed it. Output included
  `FAIL: font that is not woff2: assets/test.woff`.
- Green, exit 0. One initial chunk used 104.4 KB gzip of 185 KB. Two fonts
  used 63,964 of 63,964 bytes. One status file passed. The self-test passed
  30 cases.

## check:text

`npm run check:text` rejects long dashes in user-facing text and documentation,
including encoded forms. It requires at least five files.

- Red, exit 1. Added the decimal HTML entity for character 8212 at column
  six in `docs/planted.md`, then removed the file. Output included
  `FAIL: dash at docs/planted.md:1:6`.
- Green, exit 0. The check walked 73 files. The self-test passed eight cases.

## check:claims

`npm run check:claims` checks partner declarations, vendor names in public
text and environment names against shipped code and documented exceptions.

- Red, exit 1. Added `examplefixture` to the partner list in `hackathon.md`,
  then restored the saved contents. Output included
  `FAIL: partner "examplefixture" has no evidence rule in scripts/check-claims.mjs`.
- Green, exit 0. The check read 71 shipped files and 13 environment names.
  It counted 137 vendor mentions on 27 surfaces. The self-test passed
  34 cases. The remote About text was unavailable offline. CI passes it
  with `--about-file`.
- Declared variables, added 2026-12-21. `convex/convex.config.ts` declares every
  variable `convex/` reads and no others, each optional, so a new clone deploys
  with none set. Red, exit 1, on the config before it declared any:
  `FAIL: convex/convex.config.ts has no env block`.
- A file that runs in Node, and every file it loads, must read `process.env`,
  not Convex's typed `env`. `convex/clerk.ts` loads `convex/limits.ts`, so both do.
  On a local backend, 2026-12-21, a Node action's typed `SW_PAUSE` stayed empty
  after the variable was set, while `process.env` had the new value. Queries,
  mutations and actions outside Node saw each change at once. The self-test
  covers both.

## check:public

`npm run check:public` checks tracked and non-ignored untracked files for
private paths, credential patterns, private crash rows and non-public settings
in the production environment file. It requires app source and at least 20
files by default.

- Red, exit 1. Added an untracked test file named `CRITERIA.md`, then
  removed it. Output included
  `FAIL: private planning file would be published: CRITERIA.md`.
- Green, exit 0. The check walked 210 files. The self-test passed ten cases.

## check:banned

`npm run check:banned` checks app, backend and kernel files plus the package
manifest. It rejects retired token calls, obsolete streaming options and a
disallowed dependency. At least one app source file must be present.

- Red, exit 1. Added `formatTurns: true` in a new `src/planted.ts`, then
  removed the file. Output included `check-banned: banned call path above.`
- Green, exit 0. The check scanned 109 files. The self-test passed four cases.

## check:workflows

`npm run check:workflows` checks deployment triggers and access to secrets.
It requires pinned actions, the locked browser image and positive job timeouts
where supported.

- Red, exit 1. Changed the live job timeout from 4 to 0 in
  `.github/workflows/live.yml`, then restored its original bytes. Output included
  `check-workflows: live.yml: job live needs timeout-minutes (a positive number, about 4 times its measured run time), so a hung job cannot burn the default 6 hours`.
- Green, exit 0. The check read three workflow files, 13 jobs and 23
  `uses:` lines. The self-test passed 31 cases.

For each of the six checks above, run `npm run check:NAME -- --selftest`
with the corresponding name to repeat its built-in tests.

## Commit trailers

The `commit-trailers` job rejects prohibited attribution in commit messages.
I ran the job's Bash block from `.github/workflows/ci.yml` locally with
`EVENT_NAME=push`, empty `PUSH_BEFORE`, `PUSH_AFTER=HEAD` and a temporary
`RUNNER_TEMP`. It counts commits, runs `git log --format='%H%n%B' HEAD`
and applies the job's exact `grep -n -i -E` expression.

- Red, exit 1. Appended a test line containing the first forbidden pattern
  in uppercase to the grep input stream. The input expired with the process.
  No test commit was created. Output included
  `Found co-author or generated-with line(s) above. Remove them from the commit messages.`
- Green, exit 0. The unchanged block checked 181 commits reachable from
  `94a5f7c`. The underlying grep returned 1 for no match.

## Gitleaks

The secret scan looks for credential patterns. I used the local CLI with
redaction. The hosted action was not run.

- Red, exit 1. Staged only `dummy.txt` containing an inert test pattern in a
  disposable copy. Ran
  `/opt/homebrew/bin/gitleaks git --pre-commit --staged --redact --no-banner .`
  and discarded the copy. The scan read about 55 bytes and printed
  `WRN leaks found: 1` after the timestamp.
- Green, exit 0. Ran
  `/opt/homebrew/bin/gitleaks git --redact --no-banner --timeout 45 --log-opts=HEAD .`
  at `94a5f7c`. It scanned 159 commits and printed `no leaks found`.
- A separate run without the HEAD limit exited 1 across local refs. Those
  matches remain unverified. The clean result covers only the history above.

## Rust geometry tests

`~/.cargo/bin/cargo test --manifest-path kernel/Cargo.toml --locked` checks
the geometry kernel with locked dependencies.

- Red, exit 101. Added a failing equality assertion to `kernel/tests/planted.rs`,
  ran the command with `--test planted`, then removed the file.
  Output included `test test_fixture ... FAILED`.
- Green, exit 0. All 36 tests passed.

## WebAssembly bytes

`bash scripts/wasm-sha.sh` compares the rebuilt module with the committed
module and its recorded digest.

- Red, exit 1. Replaced the digest in `convex/kernel/sorry_kernel.wasm.sha256`
  with 64 zeroes, then restored its original bytes. Output included `mismatch`.
- Green, exit 0. All three digests agreed for one 18,521-byte module.
  Output included `match`.

## Browser tests

`npm run e2e` runs the local app and backend checks in Playwright.
The browser suite and its planted failure were deferred to the coordinator
because the local ports are shared. The new `e2e/sentry.spec.ts` uses an
in-memory transport. No browser result is claimed here.

## Missing input

Each row is a separate local command in a temporary checkout or empty Git
repository. Missing tracked paths were omitted with sparse checkout. The
status column gives `git status --porcelain` after the command. Each started
clean. The file list, sizes and modification times also stayed unchanged
outside Git metadata and linked dependencies. Messages are output excerpts.
`<root>` replaces the temporary checkout path.

### Seed and build inputs

| Command                                             | Missing input          | Exit | Output                                                                            | Status |
| --------------------------------------------------- | ---------------------- | ---: | --------------------------------------------------------------------------------- | ------ |
| `npm run seed`                                      | Local deployment       |    1 | `seed: no local Convex deployment`                                                | empty  |
| `npm run seed -- --dry-run`                         | Data directory         |    1 | `seed: ENOENT: no such file or directory, scandir '<root>/data/corners'`          | empty  |
| `npm run seed -- --dry-run`                         | One corner             |    1 | `seed: missing corner file: <root>/data/corners/nyc-atlantic-flatbush.json`       | empty  |
| `npm run seed -- --dry-run --data-dir missing`      | Named data directory   |    1 | `scandir '<root>/missing/corners'`                                                | empty  |
| `npm run seed -- --dry-run --private-dir ../absent` | Named private folder   |    1 | `seed: missing private folder:` followed by the absolute path ending in `/absent` | empty  |
| `npm run seed:prod -- --dry-run`                    | No such npm script     |    1 | `npm error Missing script: "seed:prod"`                                           | empty  |
| `npm run lint -- missing.ts`                        | Source file            |    2 | `No files matching the pattern "missing.ts" were found.`                          | empty  |
| `npm run format -- missing.md`                      | Document               |    2 | `[error] No files matching the pattern were found: "missing.md".`                 | empty  |
| `npm run format:check -- missing.md`                | Document               |    2 | `[error] No files matching the pattern were found: "missing.md".`                 | empty  |
| `npm run typecheck`                                 | Project config         |    1 | `error TS5083: Cannot read file '<root>/tsconfig.json'.`                          | empty  |
| `npm run build`                                     | Project config         |    1 | `error TS5083: Cannot read file '<root>/tsconfig.json'.`                          | empty  |
| `npm test -- --project data`                        | Data tests             |    1 | `No test files found, exiting with code 1`                                        | empty  |
| `npm run test:watch -- --run --project data`        | Data tests, single run |    1 | `No test files found, exiting with code 1`                                        | empty  |

Private Georgia rows remain optional when using the public defaults.
Before the fix, the explicit missing folder and missing corner cases
each exited 0. The table shows the repeat runs after the fix.

### Repository checks

| Command                                            | Missing input                       | Exit | Output                                                                            | Status |
| -------------------------------------------------- | ----------------------------------- | ---: | --------------------------------------------------------------------------------- | ------ |
| `npm run check:bundle`                             | Build statistics                    |    1 | `FAIL: .bundle-stats/chunks.json is missing. Run npm run build first.`            | empty  |
| `npm run check:bundle`                             | Entry referenced by test statistics |    1 | `check-bundle: ENOENT: no such file or directory, open 'dist/missing.js'`         | empty  |
| `npm run check:workflows`                          | Workflow folder                     |    1 | `check-workflows: ENOENT: no such file or directory, scandir '.github/workflows'` | empty  |
| `npm run check:workflows`                          | Lockfile                            |    1 | `check-workflows: ENOENT: no such file or directory, open 'package-lock.json'`    | empty  |
| `npm run check:claims`                             | Partner list                        |    1 | `check-claims: ENOENT: no such file or directory, open 'hackathon.md'`            | empty  |
| `npm run check:claims -- --about-file missing.txt` | Local description                   |    1 | `FAIL: --about-file missing.txt does not exist, so the About text was not read`   | empty  |
| `npm run check:text`                               | Text inputs                         |    1 | `FAIL: walked 0 files, fewer than the floor of 5.`                                | empty  |
| `npm run check:public`                             | App source                          |    1 | `FAIL: no source files under src/.`                                               | empty  |
| `npm run check:banned`                             | App source                          |    1 | `FAIL: no source files under src/.`                                               | empty  |
| `bash <repo>/scripts/check-public.sh`              | Empty Git tree                      |    1 | `FAIL: walked 0 files, fewer than the floor of 20.`                               | empty  |
| `bash <repo>/scripts/check-banned.sh`              | Empty Git tree                      |    1 | `FAIL: no files to scan.`                                                         | empty  |
| `node <repo>/scripts/check-text.mjs`               | Empty Git tree                      |    1 | `FAIL: walked 0 files, fewer than the floor of 5.`                                | empty  |

The last three commands used absolute script paths from an empty repository.
Before the source checks were added, the public and banned checks both
returned 0 when only unrelated files or the package manifest remained.

### Deployment and data tools

| Command                                                             | Missing input    | Exit | Output                                                                                                                                  | Status |
| ------------------------------------------------------------------- | ---------------- | ---: | --------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| `npm run deploy`                                                    | Deployment key   |    1 | `CONVEX_DEPLOY_KEY is not set`                                                                                                          | empty  |
| `bash scripts/deploy.sh`                                            | Deployment key   |    1 | `CONVEX_DEPLOY_KEY is not set`                                                                                                          | empty  |
| `npm run sentry:sourcemaps`                                         | Upload token     |    1 | `SENTRY_AUTH_TOKEN is not set`                                                                                                          | empty  |
| `bash scripts/sentry-sourcemaps.sh`                                 | Upload token     |    1 | `SENTRY_AUTH_TOKEN is not set`                                                                                                          | empty  |
| `bash scripts/check-live-status.sh`                                 | Expected commit  |    1 | `SHA is not set (the commit the live site must serve)`                                                                                  | empty  |
| `bash scripts/wasm-sha.sh`                                          | Committed module |    1 | `<root>/convex/kernel/sorry_kernel.wasm is missing or empty`                                                                            | empty  |
| `python3 scripts/data/bake_osm.py --all --from-raw`                 | Raw map          |    2 | `REFUSED: raw Overpass file missing or empty: <root>/data/raw/osm/ga-chastain-frey.json`                                                | empty  |
| `python3 scripts/data/bake_nyc.py --from-raw`                       | Corner           |    2 | `REFUSED: corner file for nyc-atlantic-flatbush not found: <root>/data/corners/nyc-atlantic-flatbush.json`                              | empty  |
| `python3 scripts/data/bake_chicago.py --from-raw`                   | Corner           |    2 | `REFUSED: corner file for chi-halsted-roosevelt not found: <root>/data/corners/chi-halsted-roosevelt.json`                              | empty  |
| `python3 scripts/data/bake_nyc.py --from-raw --raw-dir missing`     | Raw rows         |    2 | `REFUSED: raw file missing: missing/nyc-atlantic-flatbush/crashes.json`                                                                 | empty  |
| `python3 scripts/data/bake_chicago.py --from-raw --raw-dir missing` | Raw rows         |    2 | `REFUSED: raw file missing: missing/chi-halsted-roosevelt/crashes.json`                                                                 | empty  |
| `python3 scripts/data/bake_gdot.py --box absent.json`               | Box file         |    2 | `REFUSED: box file not found: absent.json`                                                                                              | empty  |
| `python3 scripts/data/verify_private.py --box absent.json`          | Box file         |    2 | `REFUSED: box file not found: absent.json`                                                                                              | empty  |
| `python3 scripts/data/recount.py --all`                             | Corner           |    1 | `ga-chastain-frey: cannot recount: FileNotFoundError: [Errno 2] No such file or directory: '<root>/data/corners/ga-chastain-frey.json'` | empty  |

### Missing executables

These commands used a checkout without installed dependencies. The npm
script shell restricted PATH to `/usr/bin:/bin` after checking that the
three tools were absent there. This tests only the missing executable.
No server, browser, installer or live check started.

| Command               | Exit | Output                                   | Status |
| --------------------- | ---: | ---------------------------------------- | ------ |
| `npm run dev`         |  127 | `/bin/sh: vite: command not found`       | empty  |
| `npm run dev:backend` |  127 | `/bin/sh: convex: command not found`     | empty  |
| `npm run preview`     |  127 | `/bin/sh: vite: command not found`       | empty  |
| `npm run e2e:install` |  127 | `/bin/sh: playwright: command not found` | empty  |
| `npm run e2e:live`    |  127 | `/bin/sh: playwright: command not found` | empty  |

The local browser suite was excluded. Dependency installation was excluded
because it writes files and can require network access.
