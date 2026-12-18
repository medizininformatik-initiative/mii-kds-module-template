// Unit tests for the convention checker. Run with: node --test scripts/
import { test } from "node:test";
import { readFileSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import {
  evaluate, readTopLevel, readDependencies, readIgIniTemplate, scanOptionalPages,
  evaluateArtifacts, readArtifacts, moduleSlug,
} from "./convention-check.mjs";

// A parameterized scaffold sushi-config, as this repo ships it.
const SCAFFOLD = `id: mii-ig-{{MODULE_SLUG}}
canonical: https://www.medizininformatik-initiative.de/fhir/modul-{{MODULE_SLUG}}
name: MII_IG_{{MODULE_NAME}}
title: MII Implementation Guide {{MODULE_TITLE}}
version: "{{CALVER_VERSION}}"
packageId: de.medizininformatikinitiative.kerndatensatz.{{MODULE_SLUG}}
dependencies:
  de.basisprofil.r4: 1.5.4
  hl7.fhir.uv.crmi: 2.0.0
`;

// A fully-resolved, valid module.
const CONCRETE = `id: mii-ig-base
canonical: https://www.medizininformatik-initiative.de/fhir/modul-base
name: MII_IG_Base
title: MII Implementation Guide Core Dataset Base
version: "2026.0.1"
packageId: de.medizininformatikinitiative.kerndatensatz.base
dependencies:
  de.basisprofil.r4: 1.5.4
`;
const CONCRETE_IGINI = "[IG]\ntemplate = de.medizininformatikinitiative.template#0.1.0\n";

function ids(findings, status) {
  return findings.filter((f) => f.status === status).map((f) => f.id);
}

function m5(canonical, release = true) {
  const sushi = CONCRETE.replace(
    "canonical: https://www.medizininformatik-initiative.de/fhir/modul-base",
    `canonical: ${canonical}`
  );
  const { findings } = evaluate({ sushiConfig: sushi, igIni: CONCRETE_IGINI, release });
  return findings.find((f) => f.id === "M5 canonical");
}

test("M5 accepts all three MII canonical spaces (ext/core/bare are published reality)", () => {
  // Measured 2026-08-27 across the medizininformatik-initiative repos:
  // ext ×14, core ×7, bare ×5 — and a canonical is immutable, so the check
  // must accept them all (raised by the Pathologie module team).
  for (const canonical of [
    "https://www.medizininformatik-initiative.de/fhir/modul-base",
    "https://www.medizininformatik-initiative.de/fhir/ext/modul-patho",
    "https://www.medizininformatik-initiative.de/fhir/core/modul-labor",
  ]) {
    assert.equal(m5(canonical).status, "pass", `${canonical} must pass M5`);
  }
});

test("M5 still rejects what is genuinely outside the canonical universe", () => {
  for (const canonical of [
    "https://example.org/fhir/modul-x",                                   // wrong host
    "https://www.medizininformatik-initiative.de/fhir/ext/",              // empty module
    "https://www.medizininformatik-initiative.de/fhir/ext/a/b",           // nested deeper
    "https://www.medizininformatik-initiative.de/fhir/core/ext/modul-x",  // stacked spaces
    "https://www.medizininformatik-initiative.de/fhir/Modul-X",           // uppercase
  ]) {
    assert.equal(m5(canonical).status, "fail", `${canonical} must fail M5`);
  }
  assert.match(m5("https://www.medizininformatik-initiative.de/fhir/ext/a/b").message,
    /allowed canonical spaces/);
});

test("M5 keeps placeholder handling in the ext/core spaces", () => {
  const finding = m5("https://www.medizininformatik-initiative.de/fhir/ext/modul-{{MODULE_SLUG}}", false);
  assert.equal(finding.status, "parameterized");
});

test("extractors read values, strip quotes and comments", () => {
  assert.equal(readTopLevel(SCAFFOLD, "id"), "mii-ig-{{MODULE_SLUG}}");
  assert.equal(readTopLevel(CONCRETE, "version"), "2026.0.1");
  assert.equal(readTopLevel("status: active # a comment\n", "status"), "active");
  // Quoted value WITH a trailing comment: the quotes end the value, the
  // comment is not part of it (annotating above the line is no longer the
  // only safe form - the measured M4 false-failure class).
  assert.equal(readTopLevel('title: "MII Modul X" # decided 2026-08-28\n', "title"), "MII Modul X");
  assert.equal(readTopLevel("license: 'CC0-1.0' # carried from the source\n", "license"), "CC0-1.0");
  // A hash INSIDE the quotes is content, never a comment.
  assert.equal(readTopLevel('title: "MII # 1"\n', "title"), "MII # 1");
  assert.equal(readDependencies(SCAFFOLD).length, 2);
  assert.equal(readIgIniTemplate(CONCRETE_IGINI), "de.medizininformatikinitiative.template#0.1.0");
});

test("scaffold passes in development mode (placeholders are parameterized)", () => {
  const { findings, ok } = evaluate({ sushiConfig: SCAFFOLD, igIni: "template = TODO-TEMPLATE-REFERENCE", release: false });
  assert.equal(ok, true, "scaffold must be green on non-release branches");
  // M1..M6 are all parameterized on the scaffold.
  assert.deepEqual(
    ids(findings, "parameterized").sort(),
    ["M1 packageId", "M2 id", "M3 name", "M4 title", "M5 canonical", "M6 version"].sort()
  );
  // No template package manifest → 1b is skipped.
  assert.ok(ids(findings, "skip").includes("Section 1b"));
});

test("scaffold FAILS on a release branch (placeholders unresolved)", () => {
  const { findings, ok } = evaluate({ sushiConfig: SCAFFOLD, igIni: "template = TODO-X", release: true });
  assert.equal(ok, false, "unresolved placeholders must fail a release");
  const failed = ids(findings, "fail");
  assert.ok(failed.includes("M1 packageId"));
  assert.ok(failed.includes("M6 version"));
  // The bring-up TODO template is rejected for a release too.
  assert.ok(failed.includes("M7 template pinned"));
});

test("a fully-resolved valid module passes in both modes", () => {
  for (const release of [false, true]) {
    const { ok, findings } = evaluate({ sushiConfig: CONCRETE, igIni: CONCRETE_IGINI, release });
    assert.equal(ok, true, `concrete module must pass (release=${release})`);
    assert.ok(ids(findings, "pass").includes("M1 packageId"));
  }
});

test("malformed concrete values fail", () => {
  const bad = CONCRETE.replace("packageId: de.medizininformatikinitiative.kerndatensatz.base",
    "packageId: com.example.wrong.base")
    .replace("id: mii-ig-base", "id: wrong-base")
    .replace('version: "2026.0.1"', 'version: "1.2.3"'); // SemVer, not CalVer
  const { ok, findings } = evaluate({ sushiConfig: bad, igIni: CONCRETE_IGINI, release: false });
  assert.equal(ok, false);
  const failed = ids(findings, "fail");
  assert.ok(failed.includes("M1 packageId"));
  assert.ok(failed.includes("M2 id"));
  assert.ok(failed.includes("M6 version"));
});

test("a CalVer prerelease suffix passes M6 (create-a-new-module.md and go-publish.yml both sanction it)", () => {
  const rc = CONCRETE.replace('version: "2026.0.1"', 'version: "2027.0.0-ballot.rc1"');
  const { findings } = evaluate({ sushiConfig: rc, igIni: CONCRETE_IGINI, release: false });
  assert.ok(!ids(findings, "fail").includes("M6 version"));
  const draft = CONCRETE.replace('version: "2026.0.1"', 'version: "2027.0.0-draft.1"');
  const r2 = evaluate({ sushiConfig: draft, igIni: CONCRETE_IGINI, release: false });
  assert.ok(!ids(r2.findings, "fail").includes("M6 version"));
});

test("a floating dependency pin fails M7 on every branch", () => {
  const floating = CONCRETE.replace("de.basisprofil.r4: 1.5.4", "de.basisprofil.r4: current");
  const { ok, findings } = evaluate({ sushiConfig: floating, igIni: CONCRETE_IGINI, release: false });
  assert.equal(ok, false);
  assert.ok(ids(findings, "fail").includes("M7 no floating pins"));
});

// #95: a long-form entry (version + uri) is one dependency under its own name.
// Before, its `version:` and `uri:` lines were read as two more dependencies,
// so M7 named "version" instead of the floating dependency.
const IHE_LONG = `  de.ihe-d.terminology:
    version: 3.0.1
    uri: http://fhir.de/packages/de.ihe-d.terminology/ImplementationGuide/de.ihe-d.terminology
`;

test("readDependencies reads SUSHI's long form as one dependency (#95)", () => {
  assert.deepEqual(readDependencies(CONCRETE + IHE_LONG), [
    { name: "de.basisprofil.r4", version: "1.5.4" },
    { name: "de.ihe-d.terminology", version: "3.0.1" },
  ]);
  const { ok, findings } = evaluate({ sushiConfig: CONCRETE + IHE_LONG, igIni: CONCRETE_IGINI, release: true });
  assert.equal(ok, true);
  assert.ok(ids(findings, "pass").includes("M7 no floating pins"));
});

test("a floating long-form version fails M7 under the dependency's own name (#95)", () => {
  const floating = CONCRETE + IHE_LONG.replace("version: 3.0.1", "version: current");
  const { ok, findings } = evaluate({ sushiConfig: floating, igIni: CONCRETE_IGINI, release: false });
  assert.equal(ok, false);
  const m7 = findings.find((f) => f.id === "M7 no floating pins");
  assert.equal(m7.status, "fail");
  assert.equal(m7.observed, "dependency de.ihe-d.terminology: current");
});

test("a floating ig.ini template fails M7", () => {
  const igIni = "template = fhir2.base.template#current\n";
  const { ok, findings } = evaluate({ sushiConfig: CONCRETE, igIni, release: false });
  assert.equal(ok, false);
  assert.ok(ids(findings, "fail").includes("M7 no floating pins"));
});

// The publication gate in go-publish.yml refuses #cibuild; M7 must refuse it
// too, or a CI-build pin passes every PR and only aborts a formal publication.
test("a #cibuild ig.ini template fails M7", () => {
  const igIni = "template = fhir2.base.template#cibuild\n";
  const { ok, findings } = evaluate({ sushiConfig: CONCRETE, igIni, release: false });
  assert.equal(ok, false);
  assert.ok(ids(findings, "fail").includes("M7 no floating pins"));
});

test("a pinned package reference, the vendored folder and the interim URL all pass M7", () => {
  // The repository-URL form is the sanctioned interim (decision 2026-08-28,
  // docs/concepts.md section 2): it carries no floating LABEL, and the
  // published id#version pin replaces it once the package is on the registry.
  for (const tmpl of ["de.medizininformatikinitiative.template#1.0.0", "#ig-template",
    "https://github.com/medizininformatik-initiative/ig-template-mii-kds"]) {
    const { findings } = evaluate({ sushiConfig: CONCRETE, igIni: `template = ${tmpl}\n`, release: false });
    assert.ok(ids(findings, "pass").includes("M7 no floating pins"), tmpl);
  }
});

test("template package manifest (Section 1b) is validated when present", () => {
  const good = { name: "de.medizininformatikinitiative.template", type: "fhir.template", version: "0.1.0", dependencies: { "fhir2.base.template": "0.1.0" } };
  const r1 = evaluate({ sushiConfig: null, packageJson: good });
  assert.ok(ids(r1.findings, "pass").includes("T4 base template pinned"));

  const bad = { name: "wrong", type: "fhir.ig", version: "current", dependencies: { "fhir2.base.template": "current" } };
  const r2 = evaluate({ sushiConfig: null, packageJson: bad });
  assert.equal(r2.ok, false);
  assert.ok(ids(r2.findings, "fail").includes("T4 base template pinned"));
});

test("missing sushi-config yields a skip, not a crash", () => {
  const { findings } = evaluate({ sushiConfig: null });
  assert.ok(ids(findings, "skip").includes("Section 1a"));
});

test("M8 — the demonstration page blocks a release, but not development", () => {
  // Shipped so an author can see the mechanisms working; it renders the
  // scaffold's starter artefacts, so publishing it in a real module would ship
  // someone else's example profile as content. Deleting it at creation would
  // mean nobody reads it, so the gate is at release, not at creation.
  const dev = evaluate({ demoPagePresent: true, release: false });
  const rel = evaluate({ demoPagePresent: true, release: true });
  const gone = evaluate({ demoPagePresent: false, release: true });

  assert.equal(dev.findings.find((f) => f.id === "M8")?.status, "pass");
  assert.equal(rel.findings.find((f) => f.id === "M8")?.status, "fail");
  assert.equal(rel.ok, false, "a release with the demo page still present must fail");
  assert.equal(gone.findings.find((f) => f.id === "M8"), undefined);

  // The message must name every file, or the author fixes one and re-runs.
  const msg = rel.findings.find((f) => f.id === "M8").message;
  for (const f of [
    "input/pagecontent/rendering-artifacts.md",
    "input/translations/de/pagecontent/rendering-artifacts.md",
    "sushi-config.yaml",
    "input/includes/menu.xml",
    "input/translations/de/includes/menu.xml",
  ]) {
    assert.ok(msg.includes(f), `the failure message should name ${f}`);
  }
});

test("M9 — undecided optional pages block a release, but not development", () => {
  // The approved MII module menu marks some entries OPTIONAL (0..1). Each
  // ships with an OPTIONAL-PAGE marker + banner; the gate is at release so the
  // scaffold can present the choice without failing every PR.
  const undecided = [
    { page: "extensions.md", en: "marked", de: "marked" },
    { page: "operations.md", en: "marked", de: "marked" },
  ];
  const dev = evaluate({ optionalPages: undecided, release: false });
  const rel = evaluate({ optionalPages: undecided, release: true });

  assert.equal(dev.findings.find((f) => f.id === "M9 optional pages")?.status, "pass");
  assert.equal(dev.ok, true, "undecided optional pages must be green in development");
  assert.equal(rel.findings.find((f) => f.id === "M9 optional pages")?.status, "fail");
  assert.equal(rel.ok, false, "a release with undecided optional pages must fail");

  // The failure message must teach both exits: keep (delete banner in both
  // languages) and remove (the documented per-entry procedure).
  const msg = rel.findings.find((f) => f.id === "M9 optional pages").message;
  for (const s of ["docs/optional-pages.md", "input/translations/de/pagecontent", "menu.xml", ".po"]) {
    assert.ok(msg.includes(s), `the failure message should mention ${s}`);
  }
});

test("M9 — a half-applied decision (marker asymmetry) fails on every branch", () => {
  for (const release of [false, true]) {
    const { ok, findings } = evaluate({
      optionalPages: [{ page: "value-sets.md", en: "unmarked", de: "marked" }],
      release,
    });
    assert.equal(ok, false, `asymmetry must fail (release=${release})`);
    const f = findings.find((x) => x.id === "M9 optional pages");
    assert.equal(f.status, "fail");
    assert.ok(f.message.includes("BOTH languages"));
  }
  // A page removed in one language only is asymmetric too.
  const half = evaluate({
    optionalPages: [{ page: "code-systems.md", en: "absent", de: "marked" }],
    release: false,
  });
  assert.equal(half.ok, false);
});

test("M9 — decided everywhere (or no scan) yields pass / no finding", () => {
  const decided = evaluate({ optionalPages: [], release: true });
  assert.equal(decided.findings.find((f) => f.id === "M9 optional pages")?.status, "pass");
  assert.equal(decided.ok, true);

  // Unit-test callers that pass no tree scan get no M9 finding at all.
  const noScan = evaluate({ release: true });
  assert.equal(noScan.findings.find((f) => f.id === "M9 optional pages"), undefined);
});

test("M11 — scaffold illustrative examples block a release, but not development", () => {
  // security-and-privacy.md ships a highlighted Person example in its
  // module-specific section, marked ILLUSTRATIVE-EXAMPLE; like the M9
  // banners it is a visible "decide me" that must not survive into a release.
  const present = [{ page: "security-and-privacy.md", en: "marked", de: "marked" }];
  const dev = evaluate({ illustrativeExamples: present, release: false });
  const rel = evaluate({ illustrativeExamples: present, release: true });

  assert.equal(dev.findings.find((f) => f.id === "M11 illustrative examples")?.status, "pass");
  assert.equal(dev.ok, true, "a scaffold example must be green in development");
  assert.equal(rel.findings.find((f) => f.id === "M11 illustrative examples")?.status, "fail");
  assert.equal(rel.ok, false, "a release shipping a scaffold example must fail");

  // The failure message must teach the exit: delete the box + marker in both
  // languages, then write own content or adopt the default text.
  const msg = rel.findings.find((f) => f.id === "M11 illustrative examples").message;
  for (const s of ["input/pagecontent", "input/translations/de/pagecontent", "default text"]) {
    assert.ok(msg.includes(s), `the failure message should mention ${s}`);
  }
});

test("M11 — a half-removed example (marker asymmetry) fails on every branch", () => {
  for (const release of [false, true]) {
    const { ok, findings } = evaluate({
      illustrativeExamples: [{ page: "security-and-privacy.md", en: "unmarked", de: "marked" }],
      release,
    });
    assert.equal(ok, false, `asymmetry must fail (release=${release})`);
    const f = findings.find((x) => x.id === "M11 illustrative examples");
    assert.equal(f.status, "fail");
    assert.ok(f.message.includes("BOTH languages"));
  }
});

test("M11 — removed everywhere (or no scan) yields pass / no finding", () => {
  const removed = evaluate({ illustrativeExamples: [], release: true });
  assert.equal(removed.findings.find((f) => f.id === "M11 illustrative examples")?.status, "pass");
  assert.equal(removed.ok, true);

  const noScan = evaluate({ release: true });
  assert.equal(noScan.findings.find((f) => f.id === "M11 illustrative examples"), undefined);
});

test("scanOptionalPages pairs the languages of this repository's scaffold", () => {
  const root = new URL("..", import.meta.url).pathname;
  const entries = scanOptionalPages(root);
  // TEMPLATE REPO vs CREATED MODULE: a created module legitimately REMOVES
  // optional pages and deletes the markers of KEPT ones (the M9 decision), so
  // the full-scaffold state below holds only where the placeholders do —
  // detected the same way the self-check does, by an unreplaced
  // {{MODULE_SLUG}} in sushi-config.yaml (this test ships into created
  // modules; asserting the template's committed state there broke a real
  // migration's CI). In every repository, whatever optional pages DO exist
  // must agree across the two languages.
  const sushi = readFileSync(`${root}/sushi-config.yaml`, "utf8");
  // Detected by the PARSED id value, never by a substring of the whole file:
  // a module that keeps the placeholder documentation as COMMENTS still
  // contains "{{MODULE_SLUG}}" textually, and the substring test forced the
  // full-scaffold assertions below onto a real module that had legitimately
  // removed optional pages per its M9 decision (issue #165, measured on the
  // Onkologie migration). The full-scaffold pins further down are DELIBERATE
  // for the template repository itself — they catch scanner regressions — and
  // with this detection they can no longer reach a created module.
  const isTemplateRepo = String(readTopLevel(sushi, "id") ?? "").includes("{{");
  for (const e of entries) {
    assert.equal(e.en, e.de,
      `${e.page}: the EN and DE copies must agree on the OPTIONAL-PAGE marker (undecided in both, or decided in both)`);
  }
  if (isTemplateRepo) {
    assert.ok(entries.length >= 7, "the scaffold ships at least 7 optional pages");
    for (const e of entries) {
      assert.equal(e.en, "marked", `${e.page} must carry the marker in English`);
    }
    const names = entries.map((e) => e.page);
    for (const p of ["researcher-guidance.md", "extensions.md", "search-parameters.md",
      "operations.md", "value-sets.md", "code-systems.md", "metadata.md"]) {
      assert.ok(names.includes(p), `${p} should be scanned as optional`);
    }
  }
});

// ── the artifact pass (--artifacts): MII naming rules on compiled resources ──
// A1–A7 replace the Firely quality-control rule set qc/custom.rules.yaml
// (docs/adr/0018). Each rule gets a passing and a failing case.

const MIKROBIO = "https://www.medizininformatik-initiative.de/fhir/modul-mikrobio";
const MODULE_SUSHI = `id: mii-ig-mikrobiologie
canonical: ${MIKROBIO}
version: "2027.0.0"
`;

function conf(type, id, extra = {}) {
  return {
    file: `${type}-${id}.json`,
    resource: { resourceType: type, id, url: `${MIKROBIO}/${type}/${id}`, version: "2027.0.0", ...extra },
  };
}

// A small module as SUSHI writes it: a profile, a value set, the IG and two
// examples. Every rule passes on it.
function moduleResources() {
  return [
    conf("StructureDefinition", "mii-pr-mikrobio-probe", { name: "MII_PR_Mikrobio_Probe", title: "MII PR Mikrobio Probe" }),
    conf("ValueSet", "mii-vs-mikrobio-keimzahl-loinc", { name: "MII_VS_Mikrobio_Keimzahl_LOINC", title: "MII VS Mikrobio Keimzahl [LOINC]" }),
    conf("ImplementationGuide", "mii-ig-mikrobiologie", { name: "MII_IG_Mikrobiologie", title: "MII Implementation Guide Microbiology" }),
    { file: "Patient-mii-exa-mikrobio-patient.json", resource: { resourceType: "Patient", id: "mii-exa-mikrobio-patient" } },
    { file: "Organization-mii-exa-mikrobio-labor.json", resource: { resourceType: "Organization", id: "mii-exa-mikrobio-labor", name: "MII_PR_Mikrobio_Probe" } },
  ];
}

function artifacts(resources, { sushiConfig = MODULE_SUSHI, release = false } = {}) {
  return evaluateArtifacts({ sushiConfig, resources, release });
}

function rows(findings, id) {
  return findings.filter((f) => f.id === id);
}

function status(findings, id) {
  const r = rows(findings, id);
  assert.ok(r.length > 0, `no finding for ${id}`);
  return r.some((f) => f.status === "fail") ? "fail" : r[0].status;
}

const RULES = [
  "A1 unique-names", "A2 unique-canonicals", "A3 version-filled", "A4 naming-convention-id",
  "A5 naming-convention-name", "A6 naming-convention-title", "A7 naming-convention-url",
];

test("artifacts: a module that follows the MII naming rules passes all seven", () => {
  const { ok, findings } = artifacts(moduleResources());
  assert.equal(ok, true);
  for (const id of RULES) assert.equal(status(findings, id), "pass", id);
  assert.equal(status(findings, "A0 resources"), "pass");
});

test("artifacts: moduleSlug takes the canonical's last segment after modul-, in every canonical space", () => {
  assert.equal(moduleSlug(MIKROBIO), "mikrobio");
  assert.equal(moduleSlug("https://www.medizininformatik-initiative.de/fhir/ext/modul-mtb"), "mtb");
  assert.equal(moduleSlug("https://www.medizininformatik-initiative.de/fhir/core/modul-labor/"), "labor");
});

test("artifacts: A1 unique-names fails on two conformance resources with one name", () => {
  const list = moduleResources();
  list.push(conf("ValueSet", "mii-vs-mikrobio-probe", { name: "MII_PR_Mikrobio_Probe", title: "MII VS Mikrobio Probe" }));
  const { ok, findings } = artifacts(list);
  assert.equal(ok, false);
  const [row] = rows(findings, "A1 unique-names");
  assert.equal(row.status, "fail");
  assert.match(row.observed, /StructureDefinition\/mii-pr-mikrobio-probe, ValueSet\/mii-vs-mikrobio-probe/);
  // The Organization example in moduleResources() carries the same name: an
  // example is no conformance resource, so it never counted.
  assert.doesNotMatch(row.observed, /Organization/);
});

test("artifacts: A2 unique-canonicals fails on two resources with one url", () => {
  const list = moduleResources();
  const twin = conf("ValueSet", "mii-vs-mikrobio-twin", { name: "MII_VS_Mikrobio_Twin", title: "MII VS Mikrobio Twin" });
  twin.resource.url = `${MIKROBIO}/ValueSet/mii-vs-mikrobio-keimzahl-loinc`;
  list.push(twin);
  const { ok, findings } = artifacts(list);
  assert.equal(ok, false);
  assert.equal(status(findings, "A2 unique-canonicals"), "fail");
  assert.match(rows(findings, "A2 unique-canonicals")[0].observed, /keimzahl-loinc": ValueSet\/mii-vs-mikrobio-keimzahl-loinc, ValueSet\/mii-vs-mikrobio-twin$/);
});

test("artifacts: A3 version-filled fails on a missing or different version of any conformance type", () => {
  const list = moduleResources();
  list.push(conf("NamingSystem", "mii-ns-mikrobio-befund", { name: "MII_NS_Mikrobio_Befund", version: "2026.0.0" }));
  const noVersion = conf("CodeSystem", "mii-cs-mikrobio-ergebnis", { name: "MII_CS_Mikrobio_Ergebnis" });
  delete noVersion.resource.version;
  list.push(noVersion);
  const { ok, findings } = artifacts(list);
  assert.equal(ok, false);
  const observed = rows(findings, "A3 version-filled").map((f) => f.observed);
  assert.deepEqual(observed.sort(), [
    'CodeSystem/mii-cs-mikrobio-ergebnis: version missing',
    'NamingSystem/mii-ns-mikrobio-befund: version "2026.0.0"',
  ]);
  // Examples carry no version and are not checked.
  assert.ok(!observed.some((o) => o.startsWith("Patient/")));
});

test("artifacts: A4 naming-convention-id checks every id, examples included, against the module slug", () => {
  const list = moduleResources();
  list.push(conf("ValueSet", "mii-vs-labor-laborergebnis", { name: "MII_VS_Labor_Laborergebnis", title: "MII VS Labor Laborergebnis" }));
  list.push({ file: "Specimen-probe-1.json", resource: { resourceType: "Specimen", id: "probe-1" } });
  list.push({ file: "Observation-mii-xx-mikrobio-1.json", resource: { resourceType: "Observation", id: "mii-xx-mikrobio-1" } });
  const { ok, findings } = artifacts(list);
  assert.equal(ok, false);
  assert.deepEqual(rows(findings, "A4 naming-convention-id").map((f) => f.observed).sort(), [
    "Observation/mii-xx-mikrobio-1", "Specimen/probe-1", "ValueSet/mii-vs-labor-laborergebnis",
  ]);
  assert.match(rows(findings, "A4 naming-convention-id")[0].message, /mii-<prefix>-mikrobio/);
});

test("artifacts: A5 naming-convention-name checks the MII prefix only, not the module part", () => {
  const list = moduleResources();
  // The Molecular Tumor Board names its profiles MII_PR_MTB_DE_…; any module
  // part after the prefix passes.
  list.push(conf("StructureDefinition", "mii-pr-mikrobio-other", { name: "MII_PR_MTB_DE_Other", title: "MII PR MTB Other" }));
  assert.equal(status(artifacts(list).findings, "A5 naming-convention-name"), "pass");

  list.push(conf("StructureDefinition", "mii-pr-mikrobio-bad", { name: "MikrobioBad", title: "MII PR Mikrobio Bad" }));
  list.push(conf("CodeSystem", "mii-cs-mikrobio-bad", { name: "MII_XX_Mikrobio_Bad", title: "MII CS Mikrobio Bad" }));
  const { ok, findings } = artifacts(list);
  assert.equal(ok, false);
  assert.deepEqual(rows(findings, "A5 naming-convention-name").map((f) => f.observed).sort(), [
    'CodeSystem/mii-cs-mikrobio-bad: name "MII_XX_Mikrobio_Bad"',
    'StructureDefinition/mii-pr-mikrobio-bad: name "MikrobioBad"',
  ]);
});

test("artifacts: A6 naming-convention-title checks the MII prefix; the ImplementationGuide is left to M4", () => {
  const list = moduleResources();
  // moduleResources() has the IG title "MII Implementation Guide Microbiology"
  // and still passes; a resource without title is not checked either.
  const untitled = conf("ValueSet", "mii-vs-mikrobio-untitled", { name: "MII_VS_Mikrobio_Untitled" });
  list.push(untitled);
  assert.equal(status(artifacts(list).findings, "A6 naming-convention-title"), "pass");

  list.push(conf("ValueSet", "mii-vs-mikrobio-bad", { name: "MII_VS_Mikrobio_Bad", title: "Keimzahl" }));
  list.push(conf("SearchParameter", "mii-sp-mikrobio-bad", { name: "MII_SP_Mikrobio_Bad", title: "MII_SP Mikrobio Bad" }));
  const { ok, findings } = artifacts(list);
  assert.equal(ok, false);
  assert.deepEqual(rows(findings, "A6 naming-convention-title").map((f) => f.observed).sort(), [
    'SearchParameter/mii-sp-mikrobio-bad: title "MII_SP Mikrobio Bad"',
    'ValueSet/mii-vs-mikrobio-bad: title "Keimzahl"',
  ]);
});

test("artifacts: A7 naming-convention-url requires the url below the configured canonical", () => {
  const list = moduleResources();
  const elsewhere = conf("ValueSet", "mii-vs-mikrobio-elsewhere", { name: "MII_VS_Mikrobio_Elsewhere", title: "MII VS Mikrobio Elsewhere" });
  elsewhere.resource.url = "https://www.medizininformatik-initiative.de/fhir/core/modul-labor/ValueSet/x";
  // A canonical that only starts with the same characters is another module.
  const lookalike = conf("ValueSet", "mii-vs-mikrobio-lookalike", { name: "MII_VS_Mikrobio_Lookalike", title: "MII VS Mikrobio Lookalike" });
  lookalike.resource.url = `${MIKROBIO}logie/ValueSet/mii-vs-mikrobio-lookalike`;
  list.push(elsewhere, lookalike);
  const { ok, findings } = artifacts(list);
  assert.equal(ok, false);
  assert.deepEqual(rows(findings, "A7 naming-convention-url").map((f) => f.observed.split(":")[0]).sort(), [
    "ValueSet/mii-vs-mikrobio-elsewhere", "ValueSet/mii-vs-mikrobio-lookalike",
  ]);

  // The canonical space comes from sushi-config.yaml; none is hard-coded.
  const ext = "https://www.medizininformatik-initiative.de/fhir/ext/modul-mtb";
  const mtb = [{ file: "StructureDefinition-mii-pr-mtb-x.json", resource: {
    resourceType: "StructureDefinition", id: "mii-pr-mtb-x", name: "MII_PR_MTB_DE_X", title: "MII PR MTB X",
    version: "2027.0.0", url: `${ext}/StructureDefinition/mii-pr-mtb-x` } }];
  const r = artifacts(mtb, { sushiConfig: `canonical: ${ext}\nversion: 2027.0.0\n` });
  assert.equal(r.ok, true, JSON.stringify(r.findings.filter((f) => f.status === "fail")));
});

test("artifacts: the scaffold starters are left out of the naming rules, not out of A1–A3", () => {
  const list = moduleResources();
  list.push(
    { file: "StructureDefinition-example-patient.json", resource: { resourceType: "StructureDefinition", id: "example-patient",
      name: "ExamplePatient", title: "Example Patient — template starter", url: "https://example.org/StructureDefinition/example-patient", version: "2027.0.0" } },
    { file: "Patient-ExamplePatientInstance.json", resource: { resourceType: "Patient", id: "ExamplePatientInstance" } },
  );
  const { ok, findings } = artifacts(list);
  assert.equal(ok, true, JSON.stringify(findings.filter((f) => f.status === "fail")));

  list[list.length - 2].resource.version = "0.0.1";
  assert.equal(status(artifacts(list).findings, "A3 version-filled"), "fail");
});

test("artifacts: the template repository — placeholders are parameterized in development, fail a release", () => {
  // SCAFFOLD is this repository's sushi-config.yaml shape: canonical and
  // version are still {{…}}, so A3, A4 and A7 cannot be evaluated yet.
  const dev = artifacts(moduleResources(), { sushiConfig: SCAFFOLD });
  assert.equal(dev.ok, true, "the template scaffold must stay green");
  for (const id of ["A3 version-filled", "A4 naming-convention-id", "A7 naming-convention-url"]) {
    assert.equal(status(dev.findings, id), "parameterized", id);
  }
  // The rules that need no module value still run.
  for (const id of ["A1 unique-names", "A2 unique-canonicals", "A5 naming-convention-name", "A6 naming-convention-title"]) {
    assert.equal(status(dev.findings, id), "pass", id);
  }
  const rel = artifacts(moduleResources(), { sushiConfig: SCAFFOLD, release: true });
  assert.equal(rel.ok, false);
  assert.equal(status(rel.findings, "A3 version-filled"), "fail");
});

test("artifacts: the template's self-check build (substituted values, SUSHI's three files) passes", () => {
  // What ci_build.yml sees on this repository after
  // scripts/self-check-substitute.sh and `sushi .`.
  const canonical = "https://www.medizininformatik-initiative.de/fhir/modul-template";
  const version = "2027.0.0-draft.1";
  const resources = [
    { file: "ImplementationGuide-mii-ig-template.json", resource: { resourceType: "ImplementationGuide", id: "mii-ig-template",
      name: "MII_IG_Template", title: "MII Implementation Guide Module Template", version,
      url: `${canonical}/ImplementationGuide/mii-ig-template` } },
    { file: "StructureDefinition-example-patient.json", resource: { resourceType: "StructureDefinition", id: "example-patient",
      name: "ExamplePatient", title: "Example Patient — template starter", version,
      url: `${canonical}/StructureDefinition/example-patient` } },
    { file: "Patient-ExamplePatientInstance.json", resource: { resourceType: "Patient", id: "ExamplePatientInstance" } },
  ];
  const { ok, findings } = artifacts(resources, { sushiConfig: `canonical: ${canonical}\nversion: "${version}"\n` });
  assert.equal(ok, true, JSON.stringify(findings.filter((f) => f.status === "fail")));
});

test("artifacts: a missing directory or unreadable JSON fails, a missing sushi-config skips the module rules", () => {
  const missing = evaluateArtifacts({ sushiConfig: MODULE_SUSHI, resources: null, dir: "fsh-generated/resources" });
  assert.equal(missing.ok, false);
  assert.match(rows(missing.findings, "A0 resources")[0].message, /run SUSHI first/);

  const broken = artifacts([...moduleResources(), { file: "ValueSet-x.json", error: "Unexpected token" }]);
  assert.equal(broken.ok, false);
  assert.equal(status(broken.findings, "A0 resources"), "fail");

  const noConfig = artifacts(moduleResources(), { sushiConfig: null });
  assert.equal(noConfig.ok, true);
  for (const id of ["A3 version-filled", "A4 naming-convention-id", "A7 naming-convention-url"]) {
    assert.equal(status(noConfig.findings, id), "skip", id);
  }
});

test("artifacts: readArtifacts reads resources recursively and leaves out what is no resource", () => {
  const dir = mkdtempSync(join(tmpdir(), "convention-artifacts-"));
  try {
    writeFileSync(join(dir, "ValueSet-a.json"), JSON.stringify({ resourceType: "ValueSet", id: "a" }));
    writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "x", resourceType: "Ignored" }));
    writeFileSync(join(dir, "fsh-index.json"), "[]");
    writeFileSync(join(dir, "menu.xml"), "<ul/>");
    writeFileSync(join(dir, "notes.json"), JSON.stringify({ some: "data" }));
    writeFileSync(join(dir, "broken.json"), "{ not json");
    mkdirSync(join(dir, "sub"));
    writeFileSync(join(dir, "sub", "CodeSystem-b.json"), JSON.stringify({ resourceType: "CodeSystem", id: "b" }));
    const read = readArtifacts(dir);
    assert.deepEqual(read.map((r) => r.file), ["ValueSet-a.json", "broken.json", join("sub", "CodeSystem-b.json")]);
    assert.ok(read.find((r) => r.file === "broken.json").error);
    assert.equal(readArtifacts(join(dir, "missing")), null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("artifacts: the CLI reads --root, defaults to fsh-generated/resources and exits 0 / 1", () => {
  const root = mkdtempSync(join(tmpdir(), "convention-cli-"));
  const script = fileURLToPath(new URL("./convention-check.mjs", import.meta.url));
  const run = (...args) => spawnSync(process.execPath, [script, ...args], { encoding: "utf8", env: { ...process.env, GITHUB_STEP_SUMMARY: "" } });
  try {
    writeFileSync(join(root, "sushi-config.yaml"), MODULE_SUSHI);
    const out = join(root, "fsh-generated", "resources");
    mkdirSync(out, { recursive: true });
    for (const r of moduleResources()) writeFileSync(join(out, r.file), JSON.stringify(r.resource));

    const pass = run("--root", root, "--artifacts");
    assert.equal(pass.status, 0, pass.stdout + pass.stderr);
    assert.match(pass.stdout, /MII naming rules on the compiled resources/);
    assert.match(pass.stdout, /\| A7 naming-convention-url \| artifact \| PASS \|/);

    writeFileSync(join(out, "ValueSet-x.json"), JSON.stringify({ resourceType: "ValueSet", id: "x", name: "X", version: "1", url: "https://example.org/x" }));
    const fail = run("--root", root, "--artifacts", "fsh-generated/resources");
    assert.equal(fail.status, 1);
    assert.match(fail.stderr, /::error::A4 naming-convention-id/);

    const none = run("--root", root, "--artifacts", "nowhere");
    assert.equal(none.status, 1);
    assert.match(none.stdout, /\| A0 resources \| artifact \| FAIL \| nowhere \|/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
