# 0016. Three channels carry the template to a module

- Status: Accepted
- Date: 2026-12-11

## Context

[0006](0006-thin-callers-and-updates.md) pins a module's callers to a template release and rejects copy-and-sync for workflows. In practice the template reaches a module through three channels, and only the first is recorded:

1. **Called:** reusable workflows, pinned by the callers and raised by Dependabot.
2. **Synced:** `scripts/`, refreshed weekly by `sync-scripts.yml` from `main`, the state approved for release ([0003](0003-release-gate-and-back-merge.md)). Until the release commit lands, `main` can be ahead of the last tag.
3. **Scaffold:** `sushi-config.yaml`, `ig.ini`, `input/` and other files a module owns: copied once at creation; from then on the module's maintainers update them by hand, including changes the template announces. The template never touches them again.

A module that has not raised its pin therefore runs older workflows with newer scripts. The template already copes with this: `ci_build.yml` calls the module's scripts only if they exist. Scaffold changes, however, reach only new modules; existing modules would have to apply them by hand, and nothing tells them to.

The IG template is a separate way in: `ig.ini` loads it by URL, unpinned, as the deliberate exception recorded in [0004](0004-ig-template-by-url-with-vendored-fallback.md). This ADR does not change that.

## Decision

- Every file the template hands to a module is exactly one of: **called**, **synced** (overwritten, never edited in the module) or **scaffold** (owned by the module). `scripts/README.md` and `docs/workflows.md` name the class of each file.
- **Synced scripts follow the latest release tag** (`sync-scripts` resolves it instead of `--ref main`) and stay compatible with the workflow releases modules still pin: they tolerate missing inputs and read old and new formats. A reusable workflow that calls a synced script tolerates its absence.
- Scaffold changes reach existing modules through 0006's rule: a change that requires action in a module carries a `BREAKING CHANGE:` footer with the instruction.

## Consequences

- A script fix reaches every module with the next release, whether or not the module has raised its pin.
- `sync-scripts` changes from `--ref main` to the latest release tag.
- Compatibility is the template's work; tests cover the older formats a script still reads.
- A check that compares a module with its pinned release ([0017](0017-dependency-versions-one-owner-each.md)) reads that release from the callers' pin, so it works from the latest scripts.
- Scaffold changes stay manual, but each module learns about them in its Dependabot pull request.

## Evidence

[#67](https://github.com/medizininformatik-initiative/mii-kds-module-template/pull/67) (`sync-scripts`); the existence checks in `ci_build.yml`; open on 2026-12-11: [#54](https://github.com/medizininformatik-initiative/mii-kds-module-template/pull/54) (a script reads the old and the new release asset name), [#99](https://github.com/medizininformatik-initiative/mii-kds-module-template/pull/99), [#100](https://github.com/medizininformatik-initiative/mii-kds-module-template/pull/100) and [#101](https://github.com/medizininformatik-initiative/mii-kds-module-template/pull/101) (scaffold changes that reach only new modules); CI rollout to 17 modules, December 2026.

## Revisit when

Keeping scripts compatible with older workflow releases costs more than it saves; then synced files follow the release the callers pin.
