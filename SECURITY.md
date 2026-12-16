# Security

## Reporting

Please open a GitHub issue that says only "security report" and how to reach you, without
details. I will reply and move the conversation somewhere private.

## Threats and how each is handled

Each row names the check that proves the control works. A row is added only when its check
exists and runs.

| Threat                                                             | Control                                                                                                                                      | Proved by                                                                                                                    |
| ------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| A key is committed to this public repository                       | gitleaks on every push and pull request; the pre-publish guard fails on credential-shaped strings, real env files and private planning files | CI job "Secret scan (gitleaks)"; `bash scripts/check-public.sh --selftest` plants each case and expects a failure            |
| The pre-publish guard walks nothing and reports clean              | The guard fails when it walks fewer than 20 files                                                                                            | `scripts/check-public.sh --selftest`, case "walk below the file floor fails"                                                 |
| A server secret reaches the browser bundle                         | `.env.production` may hold only `VITE_` names; server secrets live in Convex environment variables                                           | `scripts/check-public.sh --selftest`, case ".env.production with a non-VITE name fails"                                      |
| Source maps expose the full source to visitors                     | Maps are uploaded to Sentry and then deleted before the site is uploaded                                                                     | `e2e-live/smoke.spec.ts` asserts the entry bundle has no `sourceMappingURL` and its `.map` path returns 404                  |
| Crash rows from an agency publish before reuse terms are confirmed | Georgia DOT rows are kept out of the repository; only manifests and hashes are committed                                                     | `scripts/check-public.sh --selftest`, case "planted Georgia records.json fails"                                              |
| What a person said, or a plate in it, reaches Sentry               | Every error, breadcrumb, span, log and trace header is scrubbed of the live transcript and its digit-bearing tokens; speech keys are removed | `src/sentry.test.ts` sends real envelopes through a capture transport and asserts neither the sentence nor the plate appears |
| A streaming token leaks through a socket URL in a breadcrumb       | Breadcrumbs whose URL starts with `ws://` or `wss://` are dropped                                                                            | `src/sentry.test.ts`, case "drops a breadcrumb for a streaming socket"                                                       |
