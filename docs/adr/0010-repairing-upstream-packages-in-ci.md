# 0010. Upstream packages that are unusable as published are repaired in CI

- Status: Accepted (transitional)
- Date: 2026-11-27
- Last amended: 2026-12-18

## Context

Some dependency packages cannot be used as published, and the fix is someone else's release. ISiK ships differential-only profiles that SUSHI and the validator cannot load, and so does `de.einwilligungsmanagement`; `de.ihe-d.terminology#3.0.1` contains a packed `.git` directory with duplicate tarball entries, which IG Publisher 3.0.x refuses; through `kerndatensatz.medikation` and `.dokument` it reaches seven BOM modules.

## Decision

- Foreign packages are never changed in a registry. They are repaired only in the CI package cache. A missing snapshot is generated there by `fhir-pkg-tool`, for every dependency that lacks one; any other repair is a cleaned copy from the MII `fhir-package-store`, pre-installed explicitly and by name.
- Each repair is listed here with its problem, mechanism and exit event:

| Repair | Problem | Mechanism | Remove when |
|---|---|---|---|
| Missing snapshots | differential-only profiles: ISiK (none of 178 in `de.gematik.isik#6.0.0`) and `de.einwilligungsmanagement` (#40) | `fhir-pkg-tool` before SUSHI in every build that runs it: the reusable validation (`SNAPSHOT_DEPENDENCIES`), the preview, the release and the publication (`ENABLE_SNAPSHOT_DEPENDENCIES`, #40). The pin is recorded in [0007](0007-toolchain-pins-and-org-overrides.md) | gematik and `de.einwilligungsmanagement` ship their packages with snapshots |
| IHE-D duplicates | `de.ihe-d.terminology#3.0.1` with duplicate entries and `.git` | pre-install the cleaned copy from `fhir-package-store` (`FHIR_PACKAGES_PREINSTALL`) | IHE-D 4.0.0 is in a registry, medikation and dokument have switched, **and** an ISiK release no longer depends on 3.0.1 |

- The `fhir-package-store` no longer supplies snapshots. Its hand-made ISiK snapshots differ from the generated ones in 171 of 178 profiles, and `fhir-pkg-tool` leaves a package that carries snapshots unchanged, so a build that loads them through `package-cache-repository` does not use the snapshots the validation uses. The input is no longer needed for snapshots: a module drops it (kardiologie), and likewise its own `fhir-pkg-tool` call in `pre-sushi-command` (PathologieBefund, v0.3.0), when it raises its pin to the release that carries #140.
- A new repair is an amendment to this ADR, not a new ADR.

## Consequences

- Builds keep working while upstream fixes are pending.
- `kerndatensatz-complete` can detect at each BOM update whether a repair is still needed.
- The release and the publication of a module run the snapshot step only after the module has taken over the template's `module-release.yml` and `go-publish.yml`; until then a module whose dependencies lack snapshots validates and previews green and fails at the release tag.

## Evidence

[#46](https://github.com/medizininformatik-initiative/mii-kds-module-template/pull/46), [#52](https://github.com/medizininformatik-initiative/mii-kds-module-template/pull/52), [#80](https://github.com/medizininformatik-initiative/mii-kds-module-template/pull/80), [#140](https://github.com/medizininformatik-initiative/mii-kds-module-template/pull/140); [#40](https://github.com/medizininformatik-initiative/mii-kds-module-template/issues/40) (`de.einwilligungsmanagement`, release of the Consent module); the release build of kerndatensatz-kardiologie `v2027.0.0` that failed on `ISiKRaucherStatus` ([run 50322465816](https://github.com/medizininformatik-initiative/kerndatensatz-kardiologie/actions/runs/50322465816)); IHE-D 4.x assessment of 2026-11-27 (same canonicals, but not in a registry; ISiK 6.0.0 still pulls 3.0.1).

## Revisit when

The exit event of a listed repair has happened.

## Amendments

- 2026-12-18: Snapshots are generated in every build that runs SUSHI and no longer come from the `fhir-package-store` (#140). The repair is named after the problem instead of after ISiK, because `de.einwilligungsmanagement` has it too (#40). The store keeps the IHE-D copy.
