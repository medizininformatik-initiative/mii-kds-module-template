# 0007. Fixed toolchain pins; org variables only as a visible switch

- Status: Accepted (transitional)
- Date: 2026-11-27
- Last amended: 2026-12-18

## Context

The template pins IG Publisher, SUSHI and the Java validator. Org variables (`SUSHI_VERSION`, `JAVA_VALIDATOR_VERSION`) override the template's fallbacks, invisibly: the template promised validator 6.10.4 while every module ran 6.9.11. Org variables are not visible outside the organisation.

## Decision

- The template pins fixed versions: IG Publisher 3.0.11, SUSHI 3.21.1, validator fallback 7.0.8 and `Gefyra/fhir-pkg-tool` v0.5.0 (on 2026-12-18; the workflow files are authoritative).
- `fhir-pkg-tool` generates the snapshots that dependency packages lack ([0010](0010-repairing-upstream-packages-in-ci.md)). It is pinned as an action by commit SHA, with the same pin in every workflow that runs it (validation, preview, release, publication), so that all builds of a module work on the same snapshots. It has no override variable.
- Org variables remain only as a **deliberate switch**, e.g. to move all modules to a new validator at once and back. Every run writes to its job summary which version it used and where it came from (template default or variable). The variables currently set are listed in `docs/workflows.md`.
- The validator moves to 7.x only after a comparison run (6.10.4 vs 7.0.8 per module) and the modules' review of new findings, planned for January 2027; until then `JAVA_VALIDATOR_VERSION` stays on 6.x (6.9.11 on 2026-12-18; raising it to 6.10.4 is pending).

## Consequences

- No hidden divergence between what the template says and what runs.
- Changing an org variable needs the documentation updated in the same step.
- The version variables reach only the validation; preview, release and publication use the pin in the workflow file. Until 2026-12-18 `SUSHI_VERSION` was 3.21.0, so the validation compiled with 3.21.0 and the builds with 3.21.1. It is 3.21.1 now and has to follow each SUSHI bump of the template, or be deleted.
- A module's copies of `module-release.yml` and `go-publish.yml` carry the `fhir-pkg-tool` pin themselves; a Dependabot update in the module can move it away from the pin of the reusable workflows.

## Evidence

[#70](https://github.com/medizininformatik-initiative/mii-kds-module-template/pull/70), [#97](https://github.com/medizininformatik-initiative/mii-kds-module-template/pull/97) (IG Publisher 3.0.11), [#140](https://github.com/medizininformatik-initiative/mii-kds-module-template/pull/140) (`fhir-pkg-tool` in every build); org variables inspected on 2026-11-27 and 2026-12-18.

## Revisit when

After the validator switch: check whether the version variables are still needed; delete them if not.

## Amendments

- 2026-12-18: The pins named in the decision follow the workflow files (IG Publisher 3.0.7 → 3.0.11). `fhir-pkg-tool` is listed as part of the pinned toolchain since every build runs it (#140). The validator variable is recorded with its actual value, 6.9.11, instead of the intended 6.10.4. `SUSHI_VERSION` was raised from 3.21.0 to 3.21.1, the template pin.
