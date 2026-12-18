# Check matrix: repository artifact ↔ wiki page ↔ metadata contract

Two sections. Section 1 is the **hard** module-metadata contract (violations
fail the run). Section 2 lists the **advisory** wiki-drift checks (reported,
never failed). The **Applies to** column states whether a row concerns a
**template repository** (the template package repo `ig-template-mii-kds`, and
this scaffold repo `mii-kds-module-template` itself) or a **module IG** (a KDS
module repository created from the scaffold, and the scaffold's starter
content) — or both.

Section 1 is implemented mechanically and placeholder-aware by
[`../../../scripts/convention-check.mjs`](../../../scripts/convention-check.mjs) and run in
CI by `.github/workflows/convention-check.yml`.

---

## Section 1 — Module-metadata contract (HARD assertions; CI must fail on violation)

> **This section is the metadata contract.** It is deliberately a small,
> fixed list. Do not grow it casually, and do not duplicate it in a second
> linter — this matrix is the single source of truth.
>
> Rows marked *wiki* restate a rule from the MII meta wiki (that page is
> authoritative — cite it, not this table). Rows marked *local* are this
> project's own preference; a module that does otherwise is not violating an
> MII rule.

### 1a. Assertions for MODULE IGs (do **not** apply to template package repos)

Checked in the module's `sushi-config.yaml` (and `ig.ini` for the template
pin). Reference values verified against
[`kerndatensatz-basis`](https://github.com/medizininformatik-initiative/kerndatensatz-basis)
`main` on 2026-07-21.

| # | Assertion | Where | Rule | Verified reference value |
|---|-----------|-------|------|--------------------------|
| M1 | *wiki* — `packageId` matches the MII KDS namespace | `sushi-config.yaml` → `packageId` | `^de\.medizininformatikinitiative\.kerndatensatz\.[a-z0-9-]+$` | `de.medizininformatikinitiative.kerndatensatz.base` |
| M2 | *wiki* — `id` is kebab-case with the `mii-ig-` prefix | `sushi-config.yaml` → `id` | `^mii-ig-[a-z0-9-]+$`, ≤ 64 chars | `mii-ig-base` |
| M3 | *wiki* — `name` is Upper_Snake_Case with the `MII_IG_` prefix | `sushi-config.yaml` → `name` | `^MII_IG_[A-Za-z0-9_]+$` | `MII_IG_Base` |
| M4 | *wiki* — `title` follows the wiki title structure | `sushi-config.yaml` → `title` | Starts with `MII ` and names the module (wiki: `MII <Präfix> <Abkürzung Modulname> <Beschreibung>`) | `MII Implementation Guide Core Dataset Base` |
| M5 | *wiki* — `canonical` is under the agreed MII path | `sushi-config.yaml` → `canonical` | `^https://www\.medizininformatik-initiative\.de/fhir/(?:(?:ext\|core)/)?<technischer Modulname>$` — the canonical universe has THREE published spaces (measured 2026-08-27: `ext/` ×14, `core/` ×7, bare ×5), all accepted because a canonical is immutable; technical module name per the wiki table in "Namenskonventionen für FHIR‐Ressourcen in der MII" | `https://www.medizininformatik-initiative.de/fhir/modul-base`, `…/fhir/ext/modul-patho`, `…/fhir/core/modul-labor` |
| M6 | *wiki* — `version` is CalVer | `sushi-config.yaml` → `version` | `^\d{4}\.\d+\.\d+$` (`YYYY.n.n`; modules never use SemVer) | `2026.0.1` |
| M7 | *local* — no dependency — including the IG template — pinned to a floating label | `sushi-config.yaml` → `dependencies`; `ig.ini` → `template` | No `current`, `#current`, `latest`, `dev`, or `cibuild` anywhere; every dependency and the template use a fixed version | `kerndatensatz-basis` itself floats `template = fhir2.base.template#current` — a known upstream practice this project deliberately does **not** follow. Do not copy it, and do not "correct" a fixed pin back to `#current`. |
| M8 | *local* — the scaffold's demonstration page does not reach a release | `input/pagecontent/rendering-artifacts.md` | On a `release/**` branch (or `--release`) the page and its generator files must be gone; present = hard fail. In development the row passes with a reminder | The check's failure message enumerates every file to remove |

### Placeholder-aware evaluation (this scaffold)

This scaffold's `sushi-config.yaml` and `ig.ini` are parameterized with
`{{PLACEHOLDER}}` values that a created module fills in. The mechanical checker
evaluates Section 1a **placeholder-aware**:

- A value containing a `{{PLACEHOLDER}}` (e.g. `id: mii-ig-{{MODULE_SLUG}}`) is
  treated as **parameterized** — only the surrounding pattern is checked (here:
  `mii-ig-<slug>`) — and passes on non-release branches.
- A concrete value is validated against the full rule in the table.
- On a **release branch** (`release/**`), or with `--release`, an unresolved
  `{{PLACEHOLDER}}` in M1–M6 (and a `TODO`/floating `ig.ini` template) is a
  **failure**: a module must not release with placeholders.
- M7 (no floating label) is always hard: a `{{PLACEHOLDER}}` is not a floating
  label, but `current`/`#current`/`latest`/`dev`/`cibuild` anywhere is a failure
  on every branch. The publication gate in `.github/workflows/go-publish.yml`
  re-checks the same label set on `ig.ini` — defence in depth, kept in step by
  hand.

### 1b. Assertions for TEMPLATE PACKAGE repositories (do **not** apply to this scaffold)

Checked in `package/package.json` (the IG-Publisher template package
manifest). This scaffold has **no** such manifest — the mechanical checker skips
Section 1b when the file is absent; these rows apply to `ig-template-mii-kds`.
Base-template facts verified against
[`HL7/ig-template-base2`](https://github.com/HL7/ig-template-base2) on
2026-07-21.

| # | Assertion | Where | Rule | Expected value there |
|---|-----------|-------|------|----------------------|
| T1 | Template package name | `package/package.json` → `name` | Exactly the agreed template package id | `de.medizininformatikinitiative.template` |
| T2 | Package type | `package/package.json` → `type` | Exactly `fhir.template` | `fhir.template` |
| T3 | Version scheme is **SemVer** | `package/package.json` → `version` | `^\d+\.\d+\.\d+$` — template repos release with SemVer/Release Please, never CalVer | e.g. `0.1.0` |
| T4 | Base template pinned to a fixed version | `package/package.json` → `dependencies` | `"fhir2.base.template": "0.1.0"` — a fixed version, **never** `#current` | `0.1.0` |
| T5 | No floating version labels anywhere | whole repo (manifests, `ig.ini`, CI) | No `current`, `latest`, or `dev` as a version label. **Human-checked** — `convention-check.mjs` implements M7's file set only, not a whole-repo sweep | — |

> **Why templates and modules diverge (M6/M7 vs. T3/T4):** the template repos
> are *tooling* whose consumers pin a version — SemVer communicates breaking
> changes. The KDS modules follow the MII release process — CalVer
> (`YYYY.n.n`). And fixed pins (T4/M7) make a rebuild years later
> byte-stable; updates arrive as reviewable dependency-bump PRs instead of
> silently via a floating `#current`.

### 1c. Naming rules on the compiled resources (MODULE IGs)

Checked by `node scripts/convention-check.mjs --artifacts [dir]` in the JSON
resources SUSHI compiled (default `fsh-generated/resources`); `ci_build.yml`
runs it after SUSHI. The module values come from `sushi-config.yaml`; while
they are `{{PLACEHOLDER}}`s, A3, A4 and A7 are *parameterized* (a failure with
`--release`). Until template 2.0.0 these were the Firely quality-control rules
in `qc/custom.rules.yaml`; the rule names are kept. Not read:
`package.json`, `fsh-index.json`, `menu.xml`. Left out of A4–A7: the scaffold
starters `StructureDefinition-example-patient.json` and
`Patient-ExamplePatientInstance.json`. *Conformance resources* are
StructureDefinition, ValueSet, CodeSystem, ConceptMap, StructureMap,
NamingSystem, SearchParameter, CapabilityStatement, OperationDefinition and
ImplementationGuide; *prefixes* are PR, EX, LM, VS, CS, CM, SM, NS, SP, CPS,
OD, IG, QST, OBSDEF, MSR, EXA, PARAM (wiki, Namenskonventionen).

| # | Rule | Applies to | Check |
|---|------|------------|-------|
| A1 | *local* — `unique-names` | conformance resources | `name` is unique across them |
| A2 | *local* — `unique-canonicals` | every resource with a `url` | `url` is unique |
| A3 | *local* — `version-filled` | conformance resources | `version` equals `sushi-config.yaml` → `version` |
| A4 | *wiki* — `naming-convention-id` | every resource, examples included | `id` matches `^mii-<prefix>-<slug>`; `<slug>` is the last segment of the canonical after `modul-` (`…/fhir/modul-mikrobio` → `mikrobio`, `…/fhir/ext/modul-mtb` → `mtb`) |
| A5 | *wiki* — `naming-convention-name` | conformance resources | `name`, if present, starts with `MII_<PREFIX>_` |
| A6 | *wiki* — `naming-convention-title` | conformance resources except the ImplementationGuide (its title is M4) | `title`, if present, starts with `MII <PREFIX> ` |
| A7 | *wiki* — `naming-convention-url` | conformance resources | `url`, if present, lies below the configured `canonical` (any of the three spaces, as configured) |

A5 and A6 stop at the prefix: the module part after it cannot be derived from
the configuration (the Molecular Tumor Board module, canonical
`…/fhir/ext/modul-mtb`, names its profiles `MII_PR_MTB_DE_…`). Three rules of
the old set are not ported, because the IG Publisher and the HL7 validator
report them: `valid-ids` (`Resource_RES_ID_Malformed_*`), `valid-names` (the R4
invariant sdf-0) and `no-snapshot` (SUSHI writes no snapshot; the publisher
regenerates it and reports `SNAPSHOT_EXISTING_PROBLEM`).

---

## Section 2 — Advisory wiki-drift checks (report `OK`/`DEVIATION`/`UNCLEAR`; never fail)

| Area | Repo artifact | Wiki page | Check point | Applies to |
|------|---------------|-----------|-------------|------------|
| Naming conventions (prefixes) | `scripts/convention-check.mjs` (`MII_PREFIXES`, rules A4–A7) | Namenskonventionen für FHIR‐Ressourcen in der MII | Does the prefix list cover the wiki's current one (PR, EX, LM, VS, CS, CM, SM, NS, SP, CPS, OD, IG, QST, OBSDEF, MSR, EXA, PARAM)? | Module |
| Naming conventions (name) | `input/fsh/*.fsh` | Namenskonventionen → Element name | `name` in Upper_Snake_Case with resource-type prefix? | Module |
| Naming conventions (id) | `input/fsh/*.fsh` | Namenskonventionen → Element id | `id` kebab-case, ≤ 64 chars, corresponds to `name`? | Module |
| Naming conventions (title) | `input/fsh/*.fsh` | Namenskonventionen → Element title | Pattern `MII <Präfix> <ModulAbk> <Beschreibung>`? | Module |
| Naming conventions (url) | `sushi-config.yaml` canonical + artifacts | Namenskonventionen → Element url | `<canonical>/<ResourceType>/<id>` structure? Established published URLs are never changed retroactively (Bestandsschutz). | Module |
| Language (content) | `sushi-config.yaml` (`i18n-default-lang`), `input/fsh` | Namenskonventionen → Sprache | Resource `description`/`name`/`title` may be German, and then a translation extension is required on them? Whether the guide leads in English (`i18n-default-lang: en`, as kerndatensatz-basis) is this project's reading of § Sprache, not a stated wiki rule — report the setting, do not call another choice a deviation. | Module |
| Language (template mechanism) | `includes/*.html`, `content/assets/css/` | Namenskonventionen → Sprache | Do the header/footer/CSS overrides render correct text in every offered language? `site.data.stringsBase[include.lang]` is the default route; the footer's hard-coded label branch is a recorded deviation (the template repo's `docs/styleguide.md` §6), not a finding. See the `ig-translate` skill in `ig-template-mii-kds` (template-owner scope; this repo carries no such skill). | Template repo |
| Terminology (versions) | terminology documentation, `sushi-config.yaml` | Terminology Version Policy | Dated SNOMED INTERNATIONAL version per CalVer release? | Module |
| Terminology (instance data) | profiles/documentation | Terminology Version Policy | `Coding.version` required for ICD-10-GM/OPS/ATC? | Module |
| CI (validation) | `.github/workflows/` | GitHub Reusable Validation Workflows | Is `ci_java_validation.yml` consumed via `workflow_call` (pinned to a fixed ref) instead of reimplemented? Canonical home since kerndatensatz-meta#251: `medizininformatik-initiative/mii-kds-module-template/.github/workflows/`. A pin to `kerndatensatz-meta@<SHA>` (the former `master` home) still resolves: report it as a recommended re-pin, not a deviation. The wiki page still names `@master` and the .NET workflow `ci_dotnet_validation.yml`, which template 2.0.0 removed (ADR 0018) — report both as wiki drift; a module still calling the .NET workflow is behind the template. | Module |
| CI (required files) | `advisor.json` | GitHub Reusable Validation Workflows | Present at the repo root? The wiki also asks for `qc/custom.rules.yaml`; since template 2.0.0 nothing reads it (the rules are Section 1c) — report the wiki's demand as wiki drift and a module's leftover file as removable. | Module |
| Release | release workflow / process docs | Module Release Workflow | Modules: `release/vYYYY.n.n` branch → PR to `main` → tag per wiki. Template repos deliberately use SemVer/Release Please instead — for them, only report that the divergence is documented. | Both (different expectations) |
| Notification | release workflow (`NOTIFY_ZULIP` step) | GitHub Reusable Validation Workflows | Release notification to Zulip, stream `MII-Kerndatensatz`? | Both |
| Dev container | `.devcontainer/devcontainer.json` | Dev Container ‐ IG Publisher | Image `ghcr.io/cybernop/vscode-ig-publisher:…`, `.fhir` bind mount? | Both |
| Folder structure | repo root | Übersicht Ordnerstruktur ‐ Forge-basiertes KDS-Modul / GitHub Reusable Validation Workflows | Module: `input/fsh/`, `advisor.json`, `sushi-config.yaml`; `fsh-generated/` is build output, committed by no workflow since template 2.0.0 (ADR 0018), and `qc/` is no longer read — report the wiki's listing of both as wiki drift. Template repo: `package/`, `includes/`, `content/` mirroring the base template layout. | Both (different expectations) |

## Wiki pages (verified to exist, 2026-07-21)

Base: `https://github.com/medizininformatik-initiative/kerndatensatz-meta/wiki`

- Namenskonventionen für FHIR‐Ressourcen in der MII
- Terminology Version Policy
- GitHub Reusable Validation Workflows
- Module Release Workflow
- Dev Container ‐ IG Publisher
- Conformance
- Übersicht Ordnerstruktur ‐ Forge-basiertes KDS-Modul

Raw text of a page:
`https://raw.githubusercontent.com/wiki/medizininformatik-initiative/kerndatensatz-meta/<PageName>.md`
(note: some page names contain the Unicode hyphen `‐` (U+2010), not the ASCII
`-` — copy the name from the wiki, do not retype it).
