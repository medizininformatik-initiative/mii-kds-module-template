# 0018. Validation without Simplifier; CI no longer commits fsh-generated

- Status: Accepted
- Date: 2026-12-18
- Last amended: 2026-12-18
- Supersedes: [0012](0012-fsh-generated-by-publication-path.md)

## Context

Every module's `validation.yml` called two reusable workflows: `ci_java_validation.yml` (SUSHI and the HL7 Java validator against SU-TermServ) and `ci_dotnet_validation.yml` (SUSHI, Firely Terminal and the Simplifier quality control through `FirelyTeam/firely-terminal-pipeline`). The .NET workflow:

- failed intermittently before validating anything: a step of the Firely action asks the GitHub API for the latest yq release without a token and stops when the answer carries no release (likely the rate limit for unauthenticated requests, not measured); it also installs an unpinned yq ([#137](https://github.com/medizininformatik-initiative/mii-kds-module-template/issues/137));
- ran its .NET validation as an expected failure (`EXPECTED_FAILS: VALIDATION_CONFORMANCE_DOTNET`), so it gated nothing, and a naming violation showed only in its log;
- needed Simplifier credentials in every module, although modules leave Simplifier in 2027;
- committed `fsh-generated/resources` to pull-request branches, switchable since [0012](0012-fsh-generated-by-publication-path.md). Only modules whose package Simplifier builds from the repository (Bake) need that commit.

What it added beyond the IG Publisher and the Java validator were the MII naming rules in each module's `qc/custom.rules.yaml`. The IG Publisher compiles FSH itself; no workflow of the template needs generated resources in the repository.

## Decision

- **Template 2.0.0 removes `ci_dotnet_validation.yml`** and the .NET jobs of `validation.yml`. Modules validate with the IG Publisher (`ci_build.yml`) and the HL7 Java validator (`ci_java_validation.yml`, unchanged; its future is decided in [#126](https://github.com/medizininformatik-initiative/mii-kds-module-template/issues/126)). Validation needs no Simplifier login.
- **CI no longer commits `fsh-generated/`.** The input `COMMIT_GENERATED` and the repository variable `COMMIT_FSH_GENERATED` are gone. A Simplifier Bake is not supported from 2.0.0: a module whose package Simplifier still builds from the repository commits `fsh-generated/` itself, or stays on template 1.x until it moves to the IG Publisher package. This supersedes 0012.
- **The MII naming rules move from the Firely quality control into `scripts/convention-check.mjs --artifacts`** (A1–A7, `skills/wiki-consistency-check/references/check-matrix.md` Section 1c). `ci_build.yml` runs them after SUSHI on `fsh-generated/resources`, writes the result to the job summary, publishes the preview anyway and fails the run in a separate job. The module values come from `sushi-config.yaml` instead of hand-filled placeholders. `name` and `title` are checked for the MII prefix only: the module part after it cannot be derived (the Molecular Tumor Board module, slug `mtb`, names its profiles `MII_PR_MTB_DE_…`). The ImplementationGuide's title stays with the metadata rule M4.
- Three rules of the old set are not ported, because the IG Publisher and the validator report them: `valid-ids` (`Resource_RES_ID_Malformed_*`), `valid-names` (the R4 invariant sdf-0) and `no-snapshot` (SUSHI writes no snapshot; the publisher regenerates it and reports `SNAPSHOT_EXISTING_PROBLEM`).
- `publish-simplifier.yml` stays: it publishes the IG Publisher package to the Simplifier registry, which is publication, not validation, and it is the only reader of the Simplifier secrets.

## Consequences

- Validation no longer depends on the Firely action's yq download and needs no Simplifier credentials.
- Naming violations become a failing check where they used to be log lines. A module may see a red *MII naming rules* job on its first 2.0.0 build; the summary names each resource.
- The name and title rules are weaker than a module's own `qc/custom.rules.yaml` was, which also checked the module name after the prefix.
- Modules migrate by hand, as the `BREAKING CHANGE` footer of the release says: remove the .NET jobs from `validation.yml`, delete `qc/custom.rules.yaml` and the variable `COMMIT_FSH_GENERATED`. Bake modules decide between committing `fsh-generated/` themselves and staying on 1.x.
- A module whose synced script predates the artifact pass skips the check with a notice until the next script sync ([0016](0016-three-channels-from-template-to-module.md)).
- The template's own `ig-publisher.yml` is a full copy of the build and does not call `ci_build.yml`, so the template's CI covers the rules only through unit tests.

## Evidence

[#137](https://github.com/medizininformatik-initiative/mii-kds-module-template/issues/137), [#126](https://github.com/medizininformatik-initiative/mii-kds-module-template/issues/126); `ci_dotnet_validation.yml` at v1.0.2 (`EXPECTED_FAILS: VALIDATION_CONFORMANCE_DOTNET`, `EndBug/add-and-commit`); [0011](0011-publication-paths.md) (Bake as a phase-out path), 0012; the artifact pass on `kerndatensatzmodul-mikrobiologie` `main`, 2026-12-18: 135 resources, one finding (A4, the value set `mii-vs-labor-laborergebnis-semiquantitativ` carries the Laboratory module's slug).

## Revisit when

[#126](https://github.com/medizininformatik-initiative/mii-kds-module-template/issues/126) decides the future of the Java validation, the wiki changes the MII prefix list, or the modules have left Simplifier (then `publish-simplifier.yml` goes too).

## Amendments

- 2026-12-18: The template's `ig-publisher.yml` calls `ci_build.yml` by local path ([0019](0019-template-calls-its-reusable-workflows-locally.md)), so the template's CI runs the naming rules, not only their unit tests.
