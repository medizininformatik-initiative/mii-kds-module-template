# 0015. Local builds and CI builds are both supported and must behave the same

- Status: Accepted
- Date: 2026-12-11

## Context

A module is built in two places: in CI (preview, validation, release, publication) and on the author's machine. Both are in daily use. CI gives every reviewer the same result and holds the SU-TermServ certificate; a local build gives feedback in minutes, works on several branches at once and does not use GitHub runner time.

Today the two differ in ways nobody chose:

- **Toolchain.** CI pins IG Publisher and SUSHI (ADR 0007). The HL7 stock scripts (`_build.sh`, `_genonce.sh`) and a bare `npx sushi` take the latest versions. The recipe `first-build-in-devcontainer.md` carries a publisher version that is updated by hand.
- **Environment.** The dev container pins Java, Node, Ruby and Jekyll. A build on the host uses whatever is installed there.
- **Terminology.** CI reaches SU-TermServ through a client-certificate proxy (ADR 0009). Locally there is no proxy unless the author starts one by hand, so most local builds expand value sets against `tx.fhir.org` and report different QA results.
- **FHIR settings.** CI completes the module's `fhir-settings.json` at run time (ADR 0008). A local build passes the repository file as it is.
- **Other CI steps.** ZTS packages (ADR 0013), the comparison cache and the module hooks of `ci_build.yml` run in CI only.

Modules have started to close the gap on their own: the Laboratory and Microbiology modules carry a `scripts/build-local.sh` that reads the pins from `ig-publisher.yml`, and it breaks once that file becomes a thin caller (ADR 0006).

## Decision

- **Both builds are supported.** The CI build is the reference: review, release and publication rely on it, and when the two disagree, CI wins. The local build must be able to produce the same result, and a difference between the two is a defect of the template, not something an author has to live with.
- **Same tools.** The local build reads the IG Publisher version, its checksum and the SUSHI version from the CI workflows: from the module's own workflow, or from `ci_build.yml` at the ref the module's caller pins. That is the template release the module follows for its dependency versions as well (ADR 0017, proposed in [#106](https://github.com/medizininformatik-initiative/mii-kds-module-template/pull/106)), so a module has one reference for the toolchain and the packages, locally and in CI. The local build keeps no copy of the versions. A pin that cannot be read is an error, never a fallback to the latest version. The template provides this as `scripts/build-local.sh`; modules drop their own variants. The HL7 stock scripts are not a supported path.
- **Same environment.** The dev container is the supported local environment. A build on the host is possible and often works, but the template makes no promise for it.
- **Same terminology.** The dev container can run the SU-TermServ proxy on `http://127.0.0.1:8090`, the address CI uses. It is optional. An author who has a personal client certificate puts the information about it (the paths of the certificate and the key, the key's password, optionally `SU_TERMSERV_HOST`) into a local **`.env`** file in the repository. The file is git-ignored and never committed; a committed `.env.example` names the variables. The certificate files are mounted read-only. Without a `.env` the local build uses `tx.fhir.org`, as CI does without a certificate. Secrets in CI stay GitHub secrets; a `.env` plays no role there.
- **One source for shared logic.** What CI and the local build both need (proxy start, host check, readiness check, effective FHIR settings) is one script that both run: the script of the proxy action `.github/actions/su-termserv-proxy/`. The local build takes it from the template at the pinned ref, like the pins. It is not copied into the modules.
- **Each part travels on one channel** (ADR 0016, proposed in [#106](https://github.com/medizininformatik-initiative/mii-kds-module-template/pull/106)):

  | Part of the local build | Channel | What follows |
  |---|---|---|
  | `scripts/build-local.sh` | synced | Follows the latest template release, whatever the module's callers pin. It therefore reads the pins from every workflow form modules still have: the full `ig-publisher.yml` and the thin caller. |
  | Proxy and FHIR settings script, pins in `ci_build.yml` | called | Read at the ref the module's callers pin, never from the latest release. |
  | `.devcontainer/`, `.gitignore`, `.env.example` | scaffold | Reach existing modules only by hand; the change that introduces the proxy and the `.env` carries a `BREAKING CHANGE:` footer with the instruction. |

- **Known gaps are listed, not hidden.** Until they are closed, `scripts/README.md` states what the local build does not do: ZTS packages, the comparison cache, module hooks, and the check of a module's package pins against its template release (ADR 0017). Each gap is closed by running the CI step's own script locally.
- **CI only.** Release and publication (`module-release.yml`, `go-publish.yml`) and the commit of generated files never run locally.

## Consequences

- A QA report from a local build in the dev container with a certificate is comparable with the CI report. Without a certificate it is comparable with a CI run without one.
- The recipe no longer carries a publisher version of its own.
- The dev container starts a second container or process for the proxy when a `.env` is present. Its nginx image is the one the proxy action pins.
- A `.env` can contain the key's password. It must be git-ignored in the template and in every module; a tracked `.env` is a finding for the convention check.
- A change to the build steps in `ci_build.yml` has to be checked against `build-local.sh`. A test that compares the steps of both would make drift visible; until it exists, this is a review duty.
- Authors who build on the host or with the stock scripts keep doing so at their own risk; their results are not a basis for review.

## Evidence

- [#102](https://github.com/medizininformatik-initiative/mii-kds-module-template/pull/102): `scripts/build-local.sh` with the three pin sources; [kerndatensatzmodul-labor#172](https://github.com/medizininformatik-initiative/kerndatensatzmodul-labor/pull/172): the module's own script breaks with a thin caller.
- [#104](https://github.com/medizininformatik-initiative/mii-kds-module-template/pull/104) and [#50](https://github.com/medizininformatik-initiative/mii-kds-module-template/issues/50): the proxy and the FHIR settings as one tested script.
- Maintainer discussions of 2026-08-31 (proxy as a dev-container service with the author's own certificate) and 2026-12-11 (support both, keep them equal; certificate information in a local `.env`).
- [#106](https://github.com/medizininformatik-initiative/mii-kds-module-template/pull/106): ADR 0016 (three channels from the template to a module) and ADR 0017 (one owner per dependency version; modules follow their pinned template release), proposed on the same day.
- ADR [0006](0006-thin-callers-and-updates.md), [0007](0007-toolchain-pins-and-org-overrides.md), [0008](0008-fhir-settings-completed-at-run-time.md), [0009](0009-su-termserv-access.md), [0013](0013-terminologies-and-zts-packages.md).

## Revisit when

- GitHub offers a supported way to run a reusable workflow locally, or
- the local build needs so many special cases that running the CI build in a container image (one image for both) becomes the simpler way, or
- SU-TermServ no longer requires a client certificate.
