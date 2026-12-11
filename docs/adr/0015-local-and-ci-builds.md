# 0015. Local builds and CI builds are both supported and must behave the same

- Status: Accepted
- Date: 2026-12-11

## Context

A module is built in CI (preview, validation, release, publication) and on the author's machine. CI gives every reviewer the same result and holds the SU-TermServ certificate; a local build gives feedback in minutes and uses no runner time. Today the two differ in ways nobody chose:

- **Toolchain.** CI pins IG Publisher and SUSHI (ADR 0007). The HL7 stock scripts and a bare `npx sushi` take the latest versions; the dev-container recipe carries a publisher version updated by hand.
- **Environment.** The dev container pins Java, Node, Ruby and Jekyll; a build on the host uses whatever is installed.
- **Terminology.** CI reaches SU-TermServ through a client-certificate proxy (ADR 0009). Locally there is none unless the author starts one by hand, so most local builds use `tx.fhir.org` and report different QA results.
- **FHIR settings and other steps.** CI completes `fhir-settings.json` at run time (ADR 0008) and runs ZTS packages, the comparison cache and module hooks. A local build does none of this.

The Laboratory and Microbiology modules carry their own `scripts/build-local.sh`; it breaks once `ig-publisher.yml` becomes a thin caller (ADR 0006).

## Decision

- **Both builds are supported.** The CI build is the reference for review, release and publication; when the two disagree, CI wins. The local build must be able to produce the same result, and a difference is a defect of the template.
- **Same tools.** `scripts/build-local.sh` reads the IG Publisher version, its checksum and the SUSHI version from the CI workflows: from the module's own workflow, or from `ci_build.yml` at the ref the module's callers pin. It keeps no copy of the versions, and an unreadable pin is an error, never a fallback to the latest version. Modules drop their own variants. The HL7 stock scripts are not a supported path.
- **Same environment.** The dev container is the supported local environment. A build on the host is possible, but the template makes no promise for it.
- **Same terminology.** The dev container can run the SU-TermServ proxy on `http://127.0.0.1:8090`, the address CI uses. It is optional. An author with a personal client certificate puts its information (paths of certificate and key, the key's password, optionally `SU_TERMSERV_HOST`) into a local `.env` file; a committed `.env.example` names the variables, and the certificate files are mounted read-only. Without a `.env` the local build uses `tx.fhir.org`, as CI does without a certificate. Secrets in CI stay GitHub secrets.
- **A `.env` is read only when git ignores it.** `build-local.sh` checks `git check-ignore -q .env` and otherwise stops with the line to add to `.gitignore`.
- **One source for shared logic.** Proxy start, host check, readiness check and the effective FHIR settings are one script that CI and the local build both run: the script of the proxy action `.github/actions/su-termserv-proxy/`. It is not copied into the modules.
- **Channels (ADR 0016).** `build-local.sh` and `.devcontainer/` are synced; the proxy script and the pins are called, read at the ref the module's callers pin; `.gitignore` and `.env.example` are scaffold. Because the synced script refuses a `.env` that is not ignored, a module without the scaffold change stays safe and needs no action.
- **Known gaps are listed.** `scripts/README.md` states what the local build does not do yet: ZTS packages, the comparison cache, module hooks, and the package-pin check of ADR 0017. Each gap is closed by running the CI step's own script locally.
- **CI only.** Release, publication and the commit of generated files never run locally.

## Consequences

- A QA report from a local build in the dev container is comparable with the CI report: with a certificate against SU-TermServ, without one against `tx.fhir.org`.
- The recipe no longer carries a publisher version of its own.
- `build-local.sh` reads every workflow form modules still have (full `ig-publisher.yml`, thin caller), because it reaches a module before the module raises its pin.
- A change to the build steps in `ci_build.yml` has to be checked against `build-local.sh`; until a test compares the two, this is a review duty.
- Results from a host build or the stock scripts are not a basis for review.

## Evidence

- [#102](https://github.com/medizininformatik-initiative/mii-kds-module-template/pull/102) (`build-local.sh`); [kerndatensatzmodul-labor#172](https://github.com/medizininformatik-initiative/kerndatensatzmodul-labor/pull/172) (the module's own script breaks with a thin caller).
- [#104](https://github.com/medizininformatik-initiative/mii-kds-module-template/pull/104), [#50](https://github.com/medizininformatik-initiative/mii-kds-module-template/issues/50) (proxy and FHIR settings as one tested script).
- [#106](https://github.com/medizininformatik-initiative/mii-kds-module-template/pull/106) (ADR 0016, channels; ADR 0017, the template release as a module's reference).
- Maintainer discussions of 2026-08-31 (proxy as a dev-container service with the author's own certificate) and 2026-12-11 (support both, keep them equal; certificate information in a local `.env`); review of this pull request (the `.env` guard).
- ADR [0006](0006-thin-callers-and-updates.md), [0007](0007-toolchain-pins-and-org-overrides.md), [0008](0008-fhir-settings-completed-at-run-time.md), [0009](0009-su-termserv-access.md), [0013](0013-terminologies-and-zts-packages.md).

## Revisit when

- GitHub offers a supported way to run a reusable workflow locally, or
- running the CI build in one container image for both becomes simpler than keeping two paths equal, or
- SU-TermServ no longer requires a client certificate.
