# 0019. The template calls its reusable workflows by local path

- Status: Accepted
- Date: 2026-12-18

## Context

Modules build through a thin `ig-publisher.yml` that calls `ci_build.yml` ([0006](0006-thin-callers-and-updates.md)). The template's own `ig-publisher.yml` was a 694-line copy of the build, and the first-run bootstrap kept it. New modules therefore started with the copy instead of a caller, each change to `ci_build.yml` had to be repeated in the copy, and the template's CI never ran `ci_build.yml`: the MII naming rules [0018](0018-validation-without-simplifier.md) added to it ran in no template build.

A comparison of the two files step by step found nothing in the copy that `ci_build.yml` lacks. The template-only steps (self-check substitution, comparison demo, root index of `gh-pages`) are in `ci_build.yml` with the same repository-name guard.

The template's other callers (`validation.yml`, `sync-scripts.yml`, `sync-ig-template.yml`) called their reusable workflows by full path at a release commit. The template's CI therefore ran the last release of those workflows, not the version in a pull request. The pins in `main` always name an older release than the files around them: a commit cannot name its own release, and Dependabot raises the pins only after the release.

## Decision

- **The template's `ig-publisher.yml` is the thin caller every module has**: triggers, permissions, the `gh-pages-writes` concurrency group, `secrets: inherit`. There is one implementation of the preview build, `ci_build.yml`.
- **In the template, every caller of a workflow this repository hosts calls it by local path** (`uses: ./.github/workflows/ci_build.yml`). A push builds with the reusable workflow of the same commit, so a pull request is built and previewed with its own version, and a caller and its reusable workflow change in the same pull request.
- **The first-run bootstrap pins these calls in a new module** to the commit of the template release the module was created from: the version in `.release-please-manifest.json`, and the commit its tag names in the template repository (`git ls-remote`). It writes `@<commit-SHA> # vX.Y.Z`, which Dependabot raises like every pin. `--apply` resolves the commit before it changes anything and stops when it cannot; it removes no workflow that a kept workflow still calls by local path.
- Rejected: a template-only self-test workflow that calls the reusable workflows by local path on pull requests, next to a pinned `ig-publisher.yml`. It builds every pull request twice, needs a new `ci_build.yml` input so that a `pull_request` run does not publish to `branches/<number>/merge/` and comment nowhere, and leaves the template's own preview on the last release.
- Rejected: copying the pin from another caller of the template. Offline, but that pin names an older release than the files the module received.

## Consequences

- New modules start with the same caller as existing ones; `ci_build.yml` is the only place to change the preview build.
- The template's CI runs `ci_build.yml` from the pull request, including the MII naming rules. `ci_sync_ig_template.yml` also runs in its own version.
- `ci_java_validation.yml` still does not run in the template: the validation jobs skip there, because SUSHI cannot compile the placeholder scaffold and the reusable workflow has no step for the self-check substitution. `ci_sync_scripts.yml` skips in the template by design.
- `--apply` of the bootstrap needs network access to github.com, as the branch setup through `gh` already does.
- The template pins none of its own reusable workflows. Its Dependabot group for `mii-kds-module-template*` matters in modules, and in the template only for action pins.
- Existing modules are not affected: they already have their own callers.

## Evidence

[#138](https://github.com/medizininformatik-initiative/mii-kds-module-template/pull/138) (naming rules only in `ci_build.yml`); the comparison of `ig-publisher.yml` and `ci_build.yml` on the branch of #138: the jobs differ only by the hooks, the package cache, the naming-rule step and job, the existence check for `seed-comparison-cache.sh` and the inlined nginx configuration; the 37-line caller of `kerndatensatzmodul-mikrobiologie`; `scripts/first-run-bootstrap.test.mjs`, which runs the bootstrap against this repository's workflows.

## Revisit when

A module has to be created without network access, or the reusable workflows move to a repository of their own.
