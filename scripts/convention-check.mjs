#!/usr/bin/env node
// convention-check — the mechanical, placeholder-aware implementation of the
// HARD module-metadata contract (Section 1 of
// skills/wiki-consistency-check/references/check-matrix.md). This is THE single
// metadata checker for the project — do NOT add a second linter beside it.
//
// It checks the fixed metadata contract only. The advisory repo ↔ MII-wiki
// drift findings (Section 2 of the check matrix) are a manual review; they are
// never failed here.
//
// A second pass, `--artifacts`, applies the MII naming rules to the resources
// SUSHI compiled (A1–A7 below). They used to be the Firely/Simplifier quality-
// control rule set qc/custom.rules.yaml; ci_build.yml runs this pass after
// SUSHI (docs/adr/0018).
//
// Usage:
//   node scripts/convention-check.mjs [--release] [--root <dir>]
//   node scripts/convention-check.mjs --artifacts [<dir>] [--release] [--root <dir>]
//     --release   strict mode: an unresolved {{PLACEHOLDER}} is a FAILURE
//                 (a module must not release with placeholders). The CI
//                 workflow sets this automatically on release/** branches.
//     --root      repository root to read (default: current directory).
//     --artifacts run the artifact pass instead of the metadata contract, on
//                 the compiled JSON resources in <dir> (default
//                 fsh-generated/resources, relative to --root). The module's
//                 canonical and version come from sushi-config.yaml.
//
// Exit code: 0 if no hard violation, 1 otherwise, 2 on a wrong argument. Zero
// runtime dependencies (Node >= 18). The pure logic lives in `evaluate()` and
// `evaluateArtifacts()` so it can be unit-tested (see convention-check.test.mjs)
// without touching the file system.

import { readFileSync, existsSync, appendFileSync, readdirSync, statSync } from "node:fs";
import { join, resolve, relative, basename } from "node:path";
import { readSushiDependencies } from "./sushi-dependencies.mjs";

// The machine-readable marker an OPTIONAL (0..1) page carries until the module
// decides to keep or remove it — see docs/optional-pages.md. Deleting the
// banner + marker comment from a page removes every occurrence of this string.
export const OPTIONAL_MARKER = "OPTIONAL-PAGE";
// Marks a scaffold-only illustrative example inside a page (e.g. the Person
// example in security-and-privacy.md's module-specific section). Like the
// optional-page banners it is a "decide me": fine in development, must be
// removed (both languages) before a release — rule M11.
export const ILLUSTRATIVE_MARKER = "ILLUSTRATIVE-EXAMPLE";

// ── value extraction (no YAML dependency; line-oriented, comment/quote aware) ──

/** Read a top-level `key: value` from a YAML string. Returns the trimmed value
 * with surrounding quotes and a trailing ` # comment` removed, or null. */
export function readTopLevel(yaml, key) {
  const re = new RegExp(`^${key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}:[ \\t]*(.*)$`, "m");
  const m = yaml.match(re);
  if (!m) return null;
  let v = m[1].trim();
  // A quoted value ends at its MATCHING quote, and whatever follows - a
  // trailing comment included - is not part of it. The earlier order
  // (quote-strip only when the whole string ends in a quote, comment-strip
  // after) made `title: "MII X" # comment` keep its quotes and fail M4
  // spuriously, while a ` #` INSIDE the quotes must survive.
  const q = v[0];
  if (q === '"' || q === "'") {
    const end = v.indexOf(q, 1);
    if (end > 0) return v.slice(1, end);
  }
  const c = v.search(/\s+#/);
  if (c >= 0) v = v.slice(0, c).trim();
  return v;
}

/**
 * Read the `dependencies:` block as an array of { name, version }, floating
 * labels included (M7 has to see them). Short and long form (#95) alike; see
 * scripts/sushi-dependencies.mjs.
 */
export function readDependencies(yaml) {
  return readSushiDependencies(yaml);
}

/** Read `template = ...` from ig.ini. */
export function readIgIniTemplate(igIni) {
  if (!igIni) return null;
  const m = igIni.match(/^template\s*=\s*(.+?)\s*$/m);
  return m ? m[1].trim() : null;
}

const PLACEHOLDER = /\{\{[^}]+\}\}/;
// The floating labels. Keep this set identical to the publication gate's ERE in
// .github/workflows/go-publish.yml ("Formal publication requires a pinned IG
// template") — the two are deliberate defence in depth, so they must move
// together.
const FLOATING = /(^|#)(current|latest|dev|cibuild)$/i;

function isPlaceholder(value) {
  return PLACEHOLDER.test(value);
}

/** Check a value shaped `<prefix><variable>`. charClass is the RegExp source of
 * the character class allowed in the variable part. */
function checkPrefixed(value, prefix, charClass) {
  if (!value.startsWith(prefix)) return { ok: false, reason: `must start with "${prefix}"` };
  const rest = value.slice(prefix.length);
  if (isPlaceholder(rest)) {
    const ok = new RegExp(`^${charClass}*\\{\\{[^}]+\\}\\}${charClass}*$`).test(rest);
    return { ok, parameterized: true, reason: ok ? null : `parameterized part "${rest}" is malformed` };
  }
  const ok = new RegExp(`^${charClass}+$`).test(rest);
  return { ok, parameterized: false, reason: ok ? null : `"${rest}" does not match ${charClass}+` };
}

// ── the pure evaluation ───────────────────────────────────────────────────────

/**
 * @param {object} inputs
 * @param {string|null} inputs.sushiConfig  raw sushi-config.yaml (or null)
 * @param {string|null} inputs.igIni        raw ig.ini (or null)
 * @param {object|null} inputs.packageJson  parsed package/package.json (or null)
 * @param {boolean}     inputs.release      strict mode (placeholders fail)
 * @param {boolean}     inputs.demoPagePresent  whether the scaffold's
 *        demonstration page is still in the tree (release-mode failure)
 * @param {Array<{page: string, en: string, de: string}>|null} inputs.optionalPages
 *        one entry per page name that carries the OPTIONAL-PAGE marker in at
 *        least one language; `en`/`de` are "marked" | "unmarked" | "absent"
 *        (null = the scan did not run, e.g. in unit tests without a tree)
 * @returns {{ findings: Array, ok: boolean }}
 */
export function evaluate({ sushiConfig = null, igIni = null, packageJson = null, release = false, demoPagePresent = false, optionalPages = null, duplicateHeadings = null, illustrativeExamples = null } = {}) {
  const findings = [];
  const add = (id, applies, status, observed, message) =>
    findings.push({ id, applies, status, observed, message });

  // A field is a hard failure when it is malformed, when it is missing, or —
  // in release mode — when it is still parameterized.
  const field = (id, value, checkFn) => {
    if (value === null || value === undefined) {
      add(id, "module", "fail", null, "field not found in sushi-config.yaml");
      return;
    }
    const r = checkFn(value);
    if (!r.ok) {
      add(id, "module", "fail", value, r.reason);
    } else if (r.parameterized) {
      if (release) add(id, "module", "fail", value, "unresolved placeholder on a release branch");
      else add(id, "module", "parameterized", value, "parameterized (template) — pattern OK");
    } else {
      add(id, "module", "pass", value, "OK");
    }
  };

  // ── Section 1a — module metadata contract ──
  if (sushiConfig !== null) {
    field("M1 packageId", readTopLevel(sushiConfig, "packageId"), (v) =>
      checkPrefixed(v, "de.medizininformatikinitiative.kerndatensatz.", "[a-z0-9-]"));

    field("M2 id", readTopLevel(sushiConfig, "id"), (v) => {
      const r = checkPrefixed(v, "mii-ig-", "[a-z0-9-]");
      if (r.ok && v.length > 64) return { ok: false, reason: "id exceeds 64 characters" };
      return r;
    });

    field("M3 name", readTopLevel(sushiConfig, "name"), (v) =>
      checkPrefixed(v, "MII_IG_", "[A-Za-z0-9_]"));

    field("M4 title", readTopLevel(sushiConfig, "title"), (v) => {
      if (!/^MII .+/.test(v)) return { ok: false, reason: 'title must start with "MII " and name the module' };
      return { ok: true, parameterized: isPlaceholder(v) };
    });

    // M5 — the MII canonical universe has THREE spaces, not one (measured
    // across the medizininformatik-initiative kerndatensatz repositories,
    // 2026-08-27): `/fhir/ext/<module>` ×14 (Erweiterungsmodule — patho,
    // onko, biobank, …), `/fhir/core/<module>` ×7 (labor, diagnose, fall,
    // medikation, …) and bare `/fhir/<module>` ×5 (base, meta, mikrobio,
    // studie, symptom). A canonical is IMMUTABLE — every profile URL hangs
    // off it — so this check accepts every space published modules already
    // use rather than demanding a breaking rename (raised by the Pathologie
    // module team). Which space a NEW module should choose is TF-KDS
    // governance, not this check's business.
    field("M5 canonical", readTopLevel(sushiConfig, "canonical"), (v) => {
      const prefix = "https://www.medizininformatik-initiative.de/fhir/";
      let value = v;
      for (const space of ["ext/", "core/"]) {
        if (v.startsWith(prefix + space)) {
          value = prefix + v.slice(prefix.length + space.length);
          break;
        }
      }
      const result = checkPrefixed(value, prefix, "[a-z0-9-]");
      if (!result.ok && result.reason && !result.reason.startsWith("must start")) {
        result.reason +=
          " (allowed canonical spaces: …/fhir/<module>, …/fhir/ext/<module>, …/fhir/core/<module>)";
      }
      return result;
    });

    field("M6 version", readTopLevel(sushiConfig, "version"), (v) => {
      if (isPlaceholder(v)) return { ok: true, parameterized: true };
      return { ok: /^\d{4}\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(v), parameterized: false, reason: "version must be CalVer YYYY.n.n with an optional prerelease suffix, e.g. 2027.0.0-draft.1 (modules never use SemVer)" };
    });

    // M7 — no floating label anywhere (always hard, both branches).
    const floats = [];
    for (const d of readDependencies(sushiConfig)) {
      if (FLOATING.test(d.version)) floats.push(`dependency ${d.name}: ${d.version}`);
    }
    const tmpl = readIgIniTemplate(igIni);
    if (tmpl && FLOATING.test(tmpl)) floats.push(`ig.ini template = ${tmpl}`);
    if (floats.length > 0) {
      add("M7 no floating pins", "module", "fail", floats.join("; "),
        "no dependency or template may pin to current/latest/dev/cibuild");
    } else {
      add("M7 no floating pins", "module", "pass", tmpl ? `template = ${tmpl}` : "n/a", "OK");
    }

    // In release mode the ig.ini template must be a real pinned reference, not
    // the bring-up TODO placeholder (mirrors go-publish.yml).
    if (release && tmpl && /todo/i.test(tmpl)) {
      add("M7 template pinned", "module", "fail", `template = ${tmpl}`,
        "a release must reference a pinned IG template, not the TODO placeholder");
    }
  } else {
    add("Section 1a", "module", "skip", null, "no sushi-config.yaml found");
  }


  // M8 — the scaffold's demonstration page must not reach a release. It is
  // shipped so an author can see the artifact-rendering mechanisms working,
  // and it renders THIS scaffold's starter artefacts, so publishing it in a
  // real module ships someone else's example profile as if it were content.
  // Development builds keep it: deleting it at creation would mean nobody
  // ever reads it. Release is the moment it must be gone.
  if (demoPagePresent) {
    add(
      "M8", "module", release ? "fail" : "pass",
      "input/pagecontent/rendering-artifacts.md present",
      release
        ? "the demonstration page is still present on a release branch — remove all of: " +
          "input/pagecontent/rendering-artifacts.md, " +
          "input/translations/de/pagecontent/rendering-artifacts.md, " +
          "the rendering-artifacts.md entry in sushi-config.yaml pages:, " +
          "the menu entry in input/includes/menu.xml and " +
          "input/translations/de/includes/menu.xml, " +
          "the demo/ directory (its Liquid template), and the generator " +
          "scripts/gen-rendering-demo.py with its demo-en.md, demo-de.md and " +
          "rendering-demo-codes.json inputs"
        : "demonstration page present — fine in development; it must be removed before a release",
    );
  }

  // M9 — OPTIONAL (0..1) menu entries must be DECIDED before a release. The
  // approved MII module menu marks some pages optional (docs/optional-pages.md);
  // each ships with an OPTIONAL-PAGE marker + a visible banner. Keeping the
  // page = deleting the marker in BOTH languages; dropping it = removing the
  // page per the documented procedure. Development builds tolerate undecided
  // markers (that is what makes them visible to reviewers); a release must not
  // ship a page that says "decide me" to its readers.
  if (optionalPages !== null) {
    // Symmetry first (both modes): a marker present in one language but not
    // the other means the decision was executed halfway — the rendered
    // languages would disagree about whether the page is settled.
    const asymmetric = optionalPages.filter((p) => p.en !== p.de);
    for (const p of asymmetric) {
      add("M9 optional pages", "module", "fail",
        `${p.page}: en=${p.en}, de=${p.de}`,
        `the OPTIONAL-PAGE marker of ${p.page} differs between the English page and the German mirror — ` +
        "apply the keep/remove decision to BOTH languages (see docs/optional-pages.md)");
    }
    const undecided = optionalPages.filter((p) => p.en === "marked" && p.de === "marked");
    if (undecided.length > 0) {
      add("M9 optional pages", "module", release ? "fail" : "pass",
        undecided.map((p) => p.page).join(", "),
        release
          ? "optional pages still carry their OPTIONAL-PAGE marker on a release branch — decide each one: " +
            "KEEP it (delete the banner + marker comment in input/pagecontent/<page> AND " +
            "input/translations/de/pagecontent/<page>) or REMOVE it (follow the per-entry procedure in " +
            "docs/optional-pages.md: delete both page files, the menu entry in both menu.xml files, " +
            "the sushi-config.yaml pages: entry and the page's unit in the IG-level .po catalogue)"
          : "optional pages awaiting a keep/remove decision — fine in development; decide each before a release (docs/optional-pages.md)");
    } else if (asymmetric.length === 0) {
      add("M9 optional pages", "module", "pass", "none undecided", "OK");
    }

    // M10 — see scanDuplicateHeadings
    {
      const problems = duplicateHeadings || [];
      if (problems.length)
        add("M10 duplicate headings", "module", "fail", problems.join("; "),
          "remove the redundant heading — the publisher already renders the page title as the section heading");
      else add("M10 duplicate headings", "module", "pass", "no page repeats its title or a parent heading", "OK");
    }
  }

  // M11 — scaffold-only ILLUSTRATIVE-EXAMPLE blocks (e.g. the Person example
  // in security-and-privacy.md's module-specific section) must be removed
  // before a release, in BOTH languages. Same semantics as M9: development
  // builds tolerate them (that is what makes them visible to reviewers); a
  // release must not ship an example that says "remove me" to its readers.
  if (illustrativeExamples !== null) {
    const asymmetric = illustrativeExamples.filter((p) => p.en !== p.de);
    for (const p of asymmetric) {
      add("M11 illustrative examples", "module", "fail",
        `${p.page}: en=${p.en}, de=${p.de}`,
        `the ILLUSTRATIVE-EXAMPLE marker of ${p.page} differs between the English page and the German mirror — ` +
        "remove the example box AND its marker comment from BOTH languages together");
    }
    const undecided = illustrativeExamples.filter((p) => p.en === "marked" && p.de === "marked");
    if (undecided.length > 0) {
      add("M11 illustrative examples", "module", release ? "fail" : "pass",
        undecided.map((p) => p.page).join(", "),
        release
          ? "pages still carry a scaffold ILLUSTRATIVE-EXAMPLE block on a release branch — delete the " +
            "example box and its marker comment in input/pagecontent/<page> AND " +
            "input/translations/de/pagecontent/<page> (write the module's own content or adopt the " +
            "documented default text)"
          : "scaffold illustrative examples still present — fine in development; remove each before a release");
    } else if (asymmetric.length === 0) {
      add("M11 illustrative examples", "module", "pass", "none present", "OK");
    }
  }

  // ── Section 1b — template PACKAGE manifest (only when present) ──
  if (packageJson !== null) {
    const t1 = packageJson.name === "de.medizininformatikinitiative.template";
    add("T1 package name", "template", t1 ? "pass" : "fail", packageJson.name || null,
      t1 ? "OK" : "expected de.medizininformatikinitiative.template");
    const t2 = packageJson.type === "fhir.template";
    add("T2 package type", "template", t2 ? "pass" : "fail", packageJson.type || null,
      t2 ? "OK" : "expected fhir.template");
    const t3 = typeof packageJson.version === "string" && /^\d+\.\d+\.\d+$/.test(packageJson.version);
    add("T3 SemVer version", "template", t3 ? "pass" : "fail", packageJson.version || null,
      t3 ? "OK" : "template packages use SemVer x.y.z");
    const base = packageJson.dependencies && packageJson.dependencies["fhir2.base.template"];
    const t4 = typeof base === "string" && /^\d+\.\d+\.\d+$/.test(base) && !FLOATING.test(base);
    add("T4 base template pinned", "template", t4 ? "pass" : "fail", base || null,
      t4 ? "OK" : 'fhir2.base.template must be a fixed version (never #current)');
  } else {
    add("Section 1b", "template", "skip", null, "no package/package.json (not a template package repo)");
  }

  const ok = !findings.some((f) => f.status === "fail");
  return { findings, ok };
}

// ── the artifact pass: MII naming rules on the compiled resources ─────────────
//
// Ported from the Firely/Simplifier quality-control rule set
// qc/custom.rules.yaml, which the .NET validation job read until 2.0.0
// (docs/adr/0018). Rule names are the old ones, so a module that knew them
// finds them again. Three old rules are NOT ported, because the IG Publisher
// and the HL7 validator already report them: valid-ids
// (Resource_RES_ID_Malformed_*), valid-names (the R4 invariant sdf-0) and
// no-snapshot (SUSHI writes no snapshot; the publisher regenerates one and
// reports SNAPSHOT_EXISTING_PROBLEM).
//
// The checks after the prefix stop where the convention stops being derivable:
// the id must carry the module slug (the last segment of the canonical, after
// `modul-`), but `name` and `title` are only checked for the MII prefix. The
// module part of a name cannot be derived from the configuration: the
// Molecular Tumor Board module, canonical …/fhir/ext/modul-mtb, names its
// profiles MII_PR_MTB_DE_….

export const DEFAULT_ARTIFACTS_DIR = "fsh-generated/resources";

// The conformance resource types the old rule set filtered on.
export const CONFORMANCE_TYPES = [
  "StructureDefinition", "ValueSet", "CodeSystem", "ConceptMap", "StructureMap",
  "NamingSystem", "SearchParameter", "CapabilityStatement", "OperationDefinition",
  "ImplementationGuide",
];

// The resource-type prefixes of the MII naming convention (meta wiki,
// "Namenskonventionen für FHIR-Ressourcen in der MII").
export const MII_PREFIXES = [
  "PR", "EX", "LM", "VS", "CS", "CM", "SM", "NS", "SP", "CPS", "OD", "IG", "QST",
  "OBSDEF", "MSR", "EXA", "PARAM",
];

// Files that are not FHIR resources; the old rule set excluded them by name.
export const NON_RESOURCE_FILES = ["package.json", "fsh-index.json", "menu.xml"];

// The scaffold's starter profile and its example use neutral names on purpose
// (input/fsh/profiles/example-patient.fsh), so they cannot satisfy the naming
// rules; the old rule set excluded them from the naming checks as well. A
// module that keeps them gets no naming finding for them.
export const STARTER_FILES = [
  "StructureDefinition-example-patient.json",
  "Patient-ExamplePatientInstance.json",
];

const ID_RULE = new RegExp(`^mii-(${MII_PREFIXES.join("|").toLowerCase()})-`);
const NAME_RULE = new RegExp(`^MII_(${MII_PREFIXES.join("|")})_`);
const TITLE_RULE = new RegExp(`^MII (${MII_PREFIXES.join("|")}) `);

/** The module slug: the last path segment of the canonical, without `modul-`
 * (…/fhir/modul-mikrobio → mikrobio, …/fhir/ext/modul-mtb → mtb). */
export function moduleSlug(canonical) {
  const last = String(canonical).replace(/\/+$/, "").split("/").pop() || "";
  return last.replace(/^modul-/, "");
}

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * @param {object} inputs
 * @param {string|null} inputs.sushiConfig  raw sushi-config.yaml (or null)
 * @param {Array<{file: string, resource?: object, error?: string}>|null} inputs.resources
 *        the files read from the artifact directory (null = directory missing);
 *        `file` is the path below that directory
 * @param {boolean} inputs.release  strict mode (placeholders fail)
 * @param {string}  inputs.dir      the directory as given, for the report
 * @returns {{ findings: Array, ok: boolean }}
 */
export function evaluateArtifacts({ sushiConfig = null, resources = null, release = false, dir = DEFAULT_ARTIFACTS_DIR } = {}) {
  const findings = [];
  const add = (id, status, observed, message) =>
    findings.push({ id, applies: "artifact", status, observed, message });
  const done = () => ({ findings, ok: !findings.some((f) => f.status === "fail") });

  if (resources === null) {
    add("A0 resources", "fail", dir, `no directory ${dir} — run SUSHI first (sushi .)`);
    return done();
  }
  const parsed = [];
  for (const r of resources) {
    if (r.error) add("A0 resources", "fail", r.file, `not valid JSON: ${r.error}`);
    else parsed.push(r);
  }
  if (parsed.length === 0) {
    if (findings.length === 0) add("A0 resources", "skip", dir, "no FHIR resources found");
    return done();
  }
  add("A0 resources", "pass", `${parsed.length} resources in ${dir}`, "OK");

  const ref = (r) => `${r.resource.resourceType}/${r.resource.id ?? "(no id)"}`;
  const quoted = (v) => (v === undefined || v === null ? "missing" : `"${v}"`);
  const conformance = parsed.filter((r) => CONFORMANCE_TYPES.includes(r.resource.resourceType));
  const notStarter = (r) => !STARTER_FILES.includes(basename(r.file));

  // One FAIL row per violation, or one PASS row for the rule.
  const rule = (id, checked, violations, message) => {
    if (violations.length) for (const v of violations) add(id, "fail", v, message);
    else add(id, "pass", `${checked} checked`, "OK");
  };
  // A rule that needs a value from sushi-config.yaml: skipped without the
  // file, parameterized (failed on a release branch) while it is a placeholder.
  const withModuleValue = (id, key, value, run) => {
    if (sushiConfig === null) add(id, "skip", null, "no sushi-config.yaml found");
    else if (value === null || value === undefined || value === "") add(id, "fail", null, `${key} not found in sushi-config.yaml`);
    else if (isPlaceholder(value)) {
      if (release) add(id, "fail", `${key}: ${value}`, "unresolved placeholder on a release branch");
      else add(id, "parameterized", `${key}: ${value}`, "parameterized (template) — the rule needs the module's value");
    } else run(value);
  };
  const duplicates = (list, key) => {
    const by = new Map();
    for (const r of list) {
      const v = r.resource[key];
      if (typeof v !== "string") continue;
      by.set(v, [...(by.get(v) || []), r]);
    }
    return [...by].filter(([, rs]) => rs.length > 1)
      .map(([v, rs]) => `${key} "${v}": ${rs.map(ref).join(", ")}`);
  };

  // A1 unique-names — `name` is unique across the conformance resources.
  rule("A1 unique-names", conformance.length, duplicates(conformance, "name"),
    "two conformance resources share a name");

  // A2 unique-canonicals — `url` is unique across the canonical resources
  // (every resource with a top-level url).
  const canonicalResources = parsed.filter((r) => typeof r.resource.url === "string");
  rule("A2 unique-canonicals", canonicalResources.length, duplicates(canonicalResources, "url"),
    "two resources share a canonical url");

  const sushiValue = (key) => (sushiConfig === null ? null : readTopLevel(sushiConfig, key));

  // A3 version-filled — every conformance resource carries the module version.
  withModuleValue("A3 version-filled", "version", sushiValue("version"), (version) => {
    rule("A3 version-filled", conformance.length,
      conformance.filter((r) => r.resource.version !== version)
        .map((r) => `${ref(r)}: version ${quoted(r.resource.version)}`),
      `conformance resources carry the module version ${version} from sushi-config.yaml`);
  });

  const canonical = sushiValue("canonical");

  // A4 naming-convention-id — every resource id, examples included, is
  // mii-<prefix>-<module slug>….
  withModuleValue("A4 naming-convention-id", "canonical", canonical, (c) => {
    const slug = moduleSlug(c);
    const re = new RegExp(`${ID_RULE.source}${escapeRegExp(slug)}`);
    const checked = parsed.filter(notStarter);
    rule("A4 naming-convention-id", checked.length,
      checked.filter((r) => typeof r.resource.id !== "string" || !re.test(r.resource.id)).map(ref),
      `the id must start with mii-<prefix>-${slug} (prefixes: ${MII_PREFIXES.join(", ").toLowerCase()})`);
  });

  // A5 naming-convention-name — a conformance resource's name starts with
  // MII_<PREFIX>_. The module part after the prefix is not checked (see above).
  const named = conformance.filter(notStarter);
  rule("A5 naming-convention-name", named.length,
    named.filter((r) => r.resource.name !== undefined && !NAME_RULE.test(String(r.resource.name)))
      .map((r) => `${ref(r)}: name ${quoted(r.resource.name)}`),
    `the name must start with MII_<PREFIX>_ (prefixes: ${MII_PREFIXES.join(", ")})`);

  // A6 naming-convention-title — likewise MII <PREFIX> for the title. The
  // ImplementationGuide is left to M4: its title is sushi-config.yaml's
  // `title`, which the scaffold writes as "MII Implementation Guide <Module>".
  const titled = named.filter((r) => r.resource.resourceType !== "ImplementationGuide");
  rule("A6 naming-convention-title", titled.length,
    titled.filter((r) => r.resource.title !== undefined && !TITLE_RULE.test(String(r.resource.title)))
      .map((r) => `${ref(r)}: title ${quoted(r.resource.title)}`),
    `the title must start with "MII <PREFIX> " (prefixes: ${MII_PREFIXES.join(", ")})`);

  // A7 naming-convention-url — a conformance resource's url lies below the
  // module canonical (whichever of /fhir/, /fhir/core/, /fhir/ext/ it uses).
  withModuleValue("A7 naming-convention-url", "canonical", canonical, (c) => {
    const base = c.replace(/\/+$/, "");
    rule("A7 naming-convention-url", named.length,
      named.filter((r) => r.resource.url !== undefined &&
        !(String(r.resource.url) === base || String(r.resource.url).startsWith(`${base}/`)))
        .map((r) => `${ref(r)}: url ${quoted(r.resource.url)}`),
      `the url must lie below the module canonical ${base}`);
  });

  return done();
}

/** Read the JSON files below `dir` (recursively) for the artifact pass.
 * Returns null when the directory does not exist. Files that are not FHIR
 * resources (no resourceType, or one of NON_RESOURCE_FILES) are left out. */
export function readArtifacts(dir) {
  if (!existsSync(dir) || !statSync(dir).isDirectory()) return null;
  const out = [];
  const walk = (d) => {
    for (const name of readdirSync(d).sort()) {
      const path = join(d, name);
      if (statSync(path).isDirectory()) { walk(path); continue; }
      if (!name.endsWith(".json") || NON_RESOURCE_FILES.includes(name)) continue;
      const file = relative(dir, path);
      let data;
      try { data = JSON.parse(readFileSync(path, "utf8")); }
      catch (e) { out.push({ file, error: e.message }); continue; }
      if (data && typeof data === "object" && typeof data.resourceType === "string") {
        out.push({ file, resource: data });
      }
    }
  };
  walk(dir);
  return out;
}

// ── CLI ───────────────────────────────────────────────────────────────────────

function parseArgs(argv) {
  const args = { release: false, root: process.cwd(), artifacts: null };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--release") args.release = true;
    else if (argv[i] === "--root") args.root = argv[++i];
    else if (argv[i] === "--artifacts") {
      const next = argv[i + 1];
      args.artifacts = next !== undefined && !next.startsWith("--") ? argv[++i] : DEFAULT_ARTIFACTS_DIR;
    }
    else { console.error(`Unknown argument: ${argv[i]}`); process.exit(2); }
  }
  return args;
}

/** The report both passes print: a title, the findings table, the result. */
function renderReport(title, findings, ok, footer) {
  const lines = [];
  lines.push(`# ${title}`);
  lines.push("");
  lines.push("| Assertion | Applies | Status | Observed |");
  lines.push("| --- | --- | --- | --- |");
  const icon = { pass: "PASS", parameterized: "PARAM", fail: "FAIL", skip: "skip" };
  for (const f of findings) {
    const obs = f.observed === null || f.observed === undefined ? "" : String(f.observed).replace(/\|/g, "\\|");
    lines.push(`| ${f.id} | ${f.applies} | ${icon[f.status] || f.status} | ${obs} |`);
  }
  lines.push("");
  lines.push(ok ? "Result: PASS — no hard violation." : "Result: FAIL — hard violation(s) above.");
  lines.push("");
  lines.push(...footer);
  return lines.join("\n");
}

function publish(report, findings, ok) {
  console.log(report);
  if (process.env.GITHUB_STEP_SUMMARY) {
    try { appendFileSync(process.env.GITHUB_STEP_SUMMARY, report + "\n"); } catch { /* summary is best-effort */ }
  }
  for (const f of findings) {
    if (f.status === "fail") console.error(`::error::${f.id}: ${f.message} (observed: ${f.observed ?? "none"})`);
  }
  process.exit(ok ? 0 : 1);
}

function mainArtifacts(args) {
  const sushiConfig = readIfExists(join(args.root, "sushi-config.yaml"));
  const resources = readArtifacts(resolve(args.root, args.artifacts));
  const { findings, ok } = evaluateArtifacts({
    sushiConfig, resources, release: args.release, dir: args.artifacts,
  });
  const mode = args.release ? "release (strict)" : "development (placeholder-tolerant)";
  const report = renderReport(`Convention check — MII naming rules on the compiled resources (${mode})`, findings, ok, [
    "A1–A7 are the MII naming rules the Firely quality control checked until template 2.0.0 (qc/custom.rules.yaml). " +
      `Not read: ${NON_RESOURCE_FILES.join(", ")}. Left out of the naming rules A4–A7: the scaffold starters ${STARTER_FILES.join(", ")}.`,
    "",
    "Not checked here, because the IG Publisher and the HL7 validator report them: resource id syntax " +
      "(valid-ids), StructureDefinition name syntax (valid-names, sdf-0), snapshots in the source (no-snapshot).",
  ]);
  publish(report, findings, ok);
}

function readIfExists(path) {
  return existsSync(path) ? readFileSync(path, "utf8") : null;
}

/** Scan the two pagecontent trees for OPTIONAL-PAGE markers and pair the
 * languages per page name. Exported for the unit test. */
export function scanOptionalPages(root) {
  const dirs = {
    en: join(root, "input", "pagecontent"),
    de: join(root, "input", "translations", "de", "pagecontent"),
  };
  const state = {}; // page name → { en, de }
  for (const [lang, dir] of Object.entries(dirs)) {
    if (!existsSync(dir)) continue;
    for (const name of readdirSync(dir)) {
      if (!name.endsWith(".md")) continue;
      const marked = readFileSync(join(dir, name), "utf8").includes(OPTIONAL_MARKER);
      state[name] = state[name] || {};
      state[name][lang] = marked ? "marked" : "unmarked";
    }
  }
  // Only pages that carry a marker in at least one language concern M9; a page
  // missing on one side counts as "absent" there.
  return Object.entries(state)
    .filter(([, s]) => s.en === "marked" || s.de === "marked")
    .map(([page, s]) => ({ page, en: s.en || "absent", de: s.de || "absent" }))
    .sort((a, b) => a.page.localeCompare(b.page));
}

// Same shape as scanOptionalPages, for the ILLUSTRATIVE-EXAMPLE marker (M11).
export function scanIllustrativeExamples(root) {
  const dirs = {
    en: join(root, "input", "pagecontent"),
    de: join(root, "input", "translations", "de", "pagecontent"),
  };
  const state = {};
  for (const [lang, dir] of Object.entries(dirs)) {
    if (!existsSync(dir)) continue;
    for (const name of readdirSync(dir)) {
      if (!name.endsWith(".md")) continue;
      const marked = readFileSync(join(dir, name), "utf8").includes(ILLUSTRATIVE_MARKER);
      state[name] = state[name] || {};
      state[name][lang] = marked ? "marked" : "unmarked";
    }
  }
  return Object.entries(state)
    .filter(([, s]) => s.en === "marked" || s.de === "marked")
    .map(([page, s]) => ({ page, en: s.en || "absent", de: s.de || "absent" }))
    .sort((a, b) => a.page.localeCompare(b.page));
}


// M10 — duplicated section headings. The publisher renders each page's title as
// its section heading, so a first in-page heading REPEATING the title numbers as
// "N." and "N.1" with identical text; likewise a heading repeating its parent.
// Both shapes shipped once (security-and-privacy et al., fixed 2026-08-14).
function scanDuplicateHeadings(root) {
  const norm = (s) => s.replace(/^[0-9.]+\s*/, "").trim().toLowerCase();
  // page titles: en from sushi-config pages:, de from the IG-level .po
  const titlesEn = {};
  const sushi = readIfExists(join(root, "sushi-config.yaml")) || "";
  let inPages = false, cur = null;
  for (const line of sushi.split("\n")) {
    if (/^pages:\s*$/.test(line)) { inPages = true; continue; }
    if (inPages && /^[a-zA-Z_-]+:/.test(line)) break;
    let m = /^\s+([A-Za-z0-9._{}-]+)\.md:\s*$/.exec(line);
    if (inPages && m) cur = m[1];
    m = /^\s+title:\s*(.+)$/.exec(line);
    if (inPages && m && cur) titlesEn[cur] = m[1].trim().replace(/^["']|["']$/g, "");
  }
  const titlesDe = {};
  try {
    const po = readdirSync(join(root, "input", "translations", "de"))
      .find((f) => /^ImplementationGuide-.*\.po$/.test(f));
    if (po) {
      const raw = readFileSync(join(root, "input", "translations", "de", po), "utf8");
      for (const m of raw.matchAll(/msgid "([^"]+)"\nmsgstr "([^"]+)"/g)) {
        for (const [page, en] of Object.entries(titlesEn)) if (en === m[1]) titlesDe[page] = m[2];
      }
    }
  } catch { /* no de catalogue: de pages checked for parent-duplicates only */ }
  const dirs = [
    ["input/pagecontent", titlesEn],
    ["input/translations/de/pagecontent", titlesDe],
    ["input/intro-notes", null],
    ["input/translations/de/intro-notes", null],
  ];
  const problems = [];
  for (const [dir, titles] of dirs) {
    let files = [];
    try { files = readdirSync(join(root, dir)).filter((f) => f.endsWith(".md")); } catch { continue; }
    for (const f of files) {
      const lines = readFileSync(join(root, dir, f), "utf8").split("\n");
      const heads = [];
      for (let i = 0; i < lines.length; i++) {
        const m = /^(#{1,6})\s+(.*)$/.exec(lines[i]);
        if (m) heads.push([i + 1, m[1].length, m[2].trim()]);
      }
      if (!heads.length) continue;
      const title = titles ? titles[f.replace(/\.md$/, "")] : undefined;
      if (title && norm(heads[0][2]) === norm(title))
        problems.push(`${dir}/${f}:${heads[0][0]} first heading repeats the page title ("${heads[0][2]}")`);
      const stack = [];
      for (const [ln, lvl, txt] of heads) {
        while (stack.length && stack[stack.length - 1][1] >= lvl) stack.pop();
        if (stack.length && norm(stack[stack.length - 1][2]) === norm(txt))
          problems.push(`${dir}/${f}:${ln} heading repeats its parent heading ("${txt}")`);
        stack.push([ln, lvl, txt]);
      }
    }
  }
  return problems;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.artifacts !== null) return mainArtifacts(args);
  const sushiConfig = readIfExists(join(args.root, "sushi-config.yaml"));
  const igIni = readIfExists(join(args.root, "ig.ini"));
  const packageJsonRaw = readIfExists(join(args.root, "package", "package.json"));
  const packageJson = packageJsonRaw ? JSON.parse(packageJsonRaw) : null;
  const demoPagePresent = existsSync(
    join(args.root, "input", "pagecontent", "rendering-artifacts.md"),
  );
  const optionalPages = scanOptionalPages(args.root);
  const duplicateHeadings = scanDuplicateHeadings(args.root);
  const illustrativeExamples = scanIllustrativeExamples(args.root);

  const { findings, ok } = evaluate({
    sushiConfig, igIni, packageJson, release: args.release, demoPagePresent, optionalPages, duplicateHeadings, illustrativeExamples,
  });

  const mode = args.release ? "release (strict)" : "development (placeholder-tolerant)";
  const report = renderReport(`Convention check — module-metadata contract (${mode})`, findings, ok, [
    "Advisory repo/wiki drift findings (Section 2 of the check matrix) are not evaluated here; they are reviewed by hand.",
  ]);
  publish(report, findings, ok);
}

// Run as CLI only when invoked directly (not when imported by the test).
if (import.meta.url === `file://${process.argv[1]}`) {
  main();
}
