# 0016. Three channels carry the template to a module, all at the module's pinned release

- Status: Accepted
- Date: 2026-12-11

## Context

[0006](0006-thin-callers-and-updates.md) pins a module's callers to a template release and rejects copy-and-sync for workflows. In practice the template reaches a module through three channels, and only the first is recorded:

1. **Called:** reusable workflows, pinned by the callers and raised by Dependabot.
2. **Synced:** `scripts/`, refreshed by `sync-scripts.yml` from `main`, unpinned ([#67](https://github.com/medizininformatik-initiative/mii-kds-module-template/pull/67)).
3. **Scaffold:** `sushi-config.yaml`, `ig.ini`, `input/` and other files a module owns, copied once and never updated.

So a module's workflows and scripts can come from different template states ([#54](https://github.com/medizininformatik-initiative/mii-kds-module-template/pull/54): the workflow writes the release asset name, a script reads it), and scaffold changes reach only new modules ([#99](https://github.com/medizininformatik-initiative/mii-kds-module-template/pull/99)–[#101](https://github.com/medizininformatik-initiative/mii-kds-module-template/pull/101)).

The IG template is a fourth, separate way in: `ig.ini` loads it by URL from `ig-template-mii-kds`, unpinned, as the deliberate exception recorded in [0004](0004-ig-template-by-url-with-vendored-fallback.md). This ADR does not change that.

## Decision

- Every file the template hands to a module is exactly one of: **called**, **synced** (overwritten, never edited in the module) or **scaffold** (owned by the module). `scripts/README.md` and `docs/workflows.md` name the class of each file.
- **Synced files follow the release the callers pin**, not `main`; a module without callers follows the latest release. The drift check on a pull request compares `scripts/` with that release, so the Dependabot pull request that raises the pin fails it until the matching scripts are committed (`scripts/sync-scripts.sh --ref vX.Y.Z`). Whether the sync workflow commits them to that pull request itself is left to the implementation.
- A scaffold change every module needs carries a `BREAKING CHANGE:` footer with the instruction, as 0006 requires for workflows.

## Consequences

- A module runs one template release at a time; checks that compare a module with "its" release ([0017](0017-dependency-versions-one-owner-each.md)) have a single reference.
- `sync-scripts` changes from `--ref main` to the pinned release.
- Scaffold changes stay manual, but each module learns about them in its Dependabot pull request.

## Evidence

[#67](https://github.com/medizininformatik-initiative/mii-kds-module-template/pull/67), [#54](https://github.com/medizininformatik-initiative/mii-kds-module-template/pull/54), [#99](https://github.com/medizininformatik-initiative/mii-kds-module-template/pull/99)–[#101](https://github.com/medizininformatik-initiative/mii-kds-module-template/pull/101); CI rollout to 17 modules, December 2026.

## Revisit when

A module needs local changes to a synced script, or scaffold changes become frequent enough to need a tool.
