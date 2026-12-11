---
name: artifact-texts
description: >-
  Writes and reviews the human-facing texts of an MII KDS module IG's artifacts —
  titles, descriptions, example titles and descriptions, artifact intro pages —
  so that a reader finds the right artifact in the artifact list: unique titles,
  descriptions that say what is recorded and point to related artifacts and to
  the parent module, English as the default language with a German translation
  (with umlauts), examples that name their parent example. Use when adding or
  renaming profiles, extensions, ValueSets, CodeSystems or examples, when the
  artifact list shows duplicate titles, bare ids or empty descriptions, when
  intro pages carry migration leftovers, or before a ballot or release.
  Report first; any change is a pull request targeting dev.
license: CC-BY-4.0
---

# artifact-texts — titles, descriptions and intro pages a reader can use

The artifact list is how readers find things. It shows each artifact's
**title** and **description**, nothing else. A copied title, a placeholder
description or a bare instance id there means the artifact cannot be found.

This skill covers the **content** of those texts. It is not a metadata linter:
the module-metadata contract (ids, names, canonicals, versions) belongs to
[`wiki-consistency-check`](../wiki-consistency-check/SKILL.md), the single
convention checker. The translation **mechanics** are documented in
[`docs/recipes/add-translation.md`](../../docs/recipes/add-translation.md); this
skill says what to write, that recipe says where it goes.

## Modes

| Mode | What it does |
| --- | --- |
| **report** (default) | Runs the checks below and returns a findings list. Changes nothing. |
| **apply** | Also writes the texts, on a branch off `dev`, as a pull request targeting `dev`. |

## Rules

### 1. Titles are unique and say what the artifact is for

- No two entries of `ImplementationGuide.definition.resource[].name` may be
  equal. A child profile never keeps its parent's title
  (`… Immunohistochemistry` → `… Immunohistochemistry HER2`).
- An example's title says what it **demonstrates**, not only its type
  ([`describe-examples.md`](../../docs/recipes/describe-examples.md)). No
  example may be listed with its bare id.
- For a scenario, use one pattern: `<Scenario person>: <what> (<date>)`. The date
  comes from the resource (`performed[x]`, `effective[x]`, `authoredOn`), not
  from an older free text.

### 2. Descriptions say what is recorded and where to look next

A description answers, in one to three sentences:

1. **What** is recorded, with the defining code if there is one
   (`… score 0, 1+, 2+, 3+ (LOINC 18474-7)`).
2. **Which neighbour** a reader may have meant instead
   (`For HER2 amplification by FISH see In Situ Hybridization HER2`).
3. **Which module it builds on**, when it derives from or references another
   module's profile: `Based on the profile <title> of the <module> module.` If the
   other module covers the same content differently, say how
   (`… carries the IHC score as a component of its Her2neu status`).

Placeholders (`...`, `TODO`, a copy of the title, `<Type> report`) are findings.
Every factual claim (a reference, a code, a component) is checked against the
FSH before it is written. A description must not claim a reference the
profile does not have.

### 3. English is the default, German the translation

The IG renders English by default and German as the translation
(`i18n-default-lang: en`). So:

- `Title:` and `Description:` in FSH are **English**.
- German goes into the translation layer and uses **umlauts** (ä, ö, ü, ß), never
  `ae`/`oe`/`ue` transliterations.
- **Profiles, extensions, CodeSystems:** translate `description` either with an
  in-resource translation extension or with a `<Type>-<id>.po` supplement (recipe
  §4). The in-resource form:
  ```fsh
  Description: "Immunohistochemistry PD-L1: expression of PD-L1 …"
  * insert Translation(^description, de-DE, Immunhistochemie PD-L1: Expression von PD-L1 …)
  ```
  In a RuleSet argument, escape `,` as `\,` and `)` as `\)`. Do not escape `(`.
- **The artifact list does not read the resource.** It renders
  `ImplementationGuide.definition.resource.name/.description`, which SUSHI fills
  with the English title and description. A translation on the resource reaches
  the resource's own page but **not** the German artifact list. So every
  translated description also gets a unit in the IG catalogue (next bullet),
  with the English description as `msgid`.
- **Titles of conformance resources and all ValueSet texts are not translated**
  by the publisher (recipe §4, verified on IG Publisher 2.3.0). Choose titles
  that work in English. Do not create `ValueSet-*.po` files, which are ignored.
- **Examples:** `Title:`/`Description:` of an instance only reach the
  artifact list (`ImplementationGuide.definition.resource.name/.description`),
  not the instance. The German text goes into the IG catalogue
  `input/translations/de/ImplementationGuide-<ig-id>.po`:
  ```po
  #: ImplementationGuide.definition.resource.name
  msgid "<English title, byte for byte as generated>"
  msgstr "<German title>"

  #: ImplementationGuide.definition.resource.description
  msgid "<English description>"
  msgstr "<German description>"
  ```
  One unit per distinct `msgid`. No double quotes inside the texts.
  Verified in a module build (MTB, IG Publisher via the template's CI, 2026-12):
  these units translate example titles and descriptions and profile
  descriptions in the `/de/` artifact list. The translation extension on
  `StructureDefinition.description` renders on the `/de/` profile page but
  not in the list.

### 4. Part examples name their parent example

When an example is part of a larger example (a cycle of a therapy, a finding of
an imaging study, a component of a report), its description ends with
`Part of: <English title of the parent>.` and the German translation with
`Gehört zu: <German title of the parent>.`. The parent comes from the instance's
actual references (`partOf`, `result`, `hasMember`, `request`, `basedOn`,
`activity.reference`). Never guess it from the id.

### 5. Intro pages contain current content only

For `input/intro-notes/*-intro.md` and their German mirror under
`input/translations/de/intro-notes/`:

- No search-parameter blocks. Supported search parameters are stated in the
  CapabilityStatement.
- No empty headings, no two headings with the same name on one page, no sentence
  that stops mid-way, no `TODO` text visible to readers.
- In English pages, use the English term. Do not gloss German terms
  (`Therapieplan (therapy plan)`) except for proper names.
- Links point to existing artifacts (`StructureDefinition-<id>.html`).

## Checks (report mode)

Run after `sushi .`; all read `fsh-generated/`.

```bash
python3 - <<'EOF'
import json, glob, re, collections
ig = json.load(open(glob.glob('fsh-generated/resources/ImplementationGuide-*.json')[0]))
res = ig['definition']['resource']
names = collections.Counter(r.get('name') for r in res)
print('duplicate titles:', [n for n, c in names.items() if c > 1])
ex = [r for r in res if r.get('exampleBoolean') or r.get('exampleCanonical')]
bare = [r['reference']['reference'] for r in ex
        if not r.get('name') or r['name'] == r['reference']['reference'].split('/')[1]]
print('examples shown as bare id:', len(bare), bare[:10])
print('examples without description:', [r['reference']['reference'] for r in ex if not r.get('description')][:10])
de = re.compile(r'[äöüßÄÖÜ]|\b(und|der|die|das|für|fuer|mit|zur|zum|Beispiel)\b')
for f in glob.glob('fsh-generated/resources/*.json'):
    d = json.load(open(f))
    for k in ('title', 'description'):
        if de.search(d.get(k) or ''):
            print('German in English slot:', d['resourceType'], d['id'], k)
    if d.get('description', '').strip(' .') in ('', '...') or d.get('description') == d.get('title'):
        print('placeholder description:', d['resourceType'], d['id'])
EOF
grep -rnE 'Search parameters|Suchparameter' input/intro-notes input/translations/*/intro-notes
grep -rnE '\b(fuer|ueber|Uebersicht|Kostenuebernahme)\b' input/translations/*/ --include=*.po --include=*.md
```

The German-in-English heuristic produces false positives on proper names
(`Mikrosatelliteninstabilität` as a title, `Kim Musterperson`). Report those
with that caveat. Do not "fix" a proper name.

Report each finding with file, artifact id, the current text and a proposed
text in both languages. Lead with duplicate titles and bare ids, which hide
artifacts, then placeholders and wrong-language texts, then intro pages.

## Apply mode

1. Branch off `dev` (`change/*` or `fix/*`).
2. Write the texts according to the rules above. Keep ids, names and canonicals
   unchanged: only `Title`, `Description`, translations and intro pages change.
3. `sushi .` must report 0 errors. Rerun the checks.
4. Build the IG or push and let CI build the preview. Open the artifact list on
   `/en/` and `/de/` and confirm both languages render.
5. Open a pull request against `dev` with a table of old → new titles. Mention
   anything that needs a domain decision (dates that disagree, near-duplicate
   examples) instead of deciding it.
