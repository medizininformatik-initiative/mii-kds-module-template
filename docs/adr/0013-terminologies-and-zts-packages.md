# 0013. Terminologies come from SU-TermServ; ZTS packages only as dependencies

- Status: Accepted
- Date: 2026-11-13
- Last amended: 2026-12-18

## Context

Some FHIR packages exist only on the BfArM ZTS and are downloaded only after accepting BfArM's conditions, which forbid redistribution. The org variable `ZTS_ACCEPTED_DOWNLOAD_CONDITIONS` already lists `kbv.all.terminology.allergyintolerance` (needed by kerndatensatz-basis), without a record of who accepted.

## Decision

- Terminologies, licence-restricted ones in particular, are provided centrally by **SU-TermServ**. Modules and the pipeline do not fetch them as packages and never redistribute them (not in `fhir-package-store`, artifacts or caches).
- The ZTS action installs a package only when a module needs it as a **FHIR dependency**, directly or through a package it depends on, and it exists only on the ZTS.
- Every package in `ZTS_ACCEPTED_DOWNLOAD_CONDITIONS` is an acceptance of BfArM's conditions for the organisation and requires a **decision of the TF KDS**, recorded in a GitHub issue (package, version, reason, date, decision). The existing entry is recorded retroactively.

## Consequences

- Licence obligations stay with one provider.
- Adding a ZTS dependency needs lead time for the TF KDS decision.

## Evidence

[#56](https://github.com/medizininformatik-initiative/mii-kds-module-template/pull/56)–[#58](https://github.com/medizininformatik-initiative/mii-kds-module-template/pull/58); org variables inspected on 2026-12-18; the validation of kerndatensatzmodul-biobank after it adopted kerndatensatz-basis 2027.0.0, which stopped at `kbv.all.terminology.allergyintolerance#1.0.0` ([run 50308766516](https://github.com/medizininformatik-initiative/kerndatensatzmodul-biobank/actions/runs/50308766516)).

## Revisit when

Comparable structures are established in the NUM (move the decision there).

## Amendments

- 2026-12-18: Two packages are accepted. kerndatensatz-basis 2027.0.0 depends on `kbv.all.terminology.allergyintolerance#1.0.0` and on `bfarm.terminologien.icdo3#2019.0.0` (ICD-O-3 with its German translation supplement); both exist only on the ZTS, and `ZTS_ACCEPTED_DOWNLOAD_CONDITIONS` lists both (org variable last changed on 2026-12-16). A module that depends on kerndatensatz-basis needs them transitively, and the ZTS action reads only the module's own `sushi-config.yaml`; the org variable `ZTS_PACKAGES` therefore names both with their versions. The TF KDS decision record for `bfarm.terminologien.icdo3` is outstanding, as it is for the first entry (#83).
