#!/usr/bin/env bash
# first-run-bootstrap — one-time setup for a NEW MODULE created from this
# template repository via "Use this template". Run it ONCE, in your new module
# repository, right after creating it. See docs/recipes/first-run-setup.md for
# the click-by-click walkthrough.
#
# What it does:
#   (a) creates the `dev` integration branch from `main` and applies branch
#       protection to both (needs `gh` authenticated with admin on the repo);
#   (b) pins the calls of the reusable workflows this template hosts. In the
#       template, ig-publisher.yml, validation.yml, sync-scripts.yml and
#       sync-ig-template.yml call them by local path (`uses:
#       ./.github/workflows/ci_build.yml`), so a template pull request runs
#       its own version (docs/adr/0019). A module does not keep those
#       workflows, so each such call becomes the full path pinned to the
#       template release the module was created from:
#         uses: medizininformatik-initiative/mii-kds-module-template/.github/workflows/ci_build.yml@<commit-SHA> # vX.Y.Z
#       The version comes from .release-please-manifest.json, the commit of
#       its tag from the template repository (`git ls-remote`, network);
#   (c) removes the template's own release automation, which must NOT live in a module
#       (the Release Please automation + the template's SemVer release
#       announcement + the template CHANGELOG), using a deterministic,
#       reversible `git rm` with a NEVER-protect list. This script and
#       docs/recipes/first-run-setup.md are NOT removed — they are on the NEVER
#       list, because a created module's docs link to both;
#   (d) prints a post-bootstrap checklist (placeholders, Pages, secrets).
#
# Safety model:
#   - DRY-RUN by default: shows the branch commands, the pins and the exact
#     removal list, changes nothing. Pass --apply to perform the changes.
#   - --apply resolves the pin first and stops before changing anything when it
#     cannot (no release in the manifest, tag not reachable).
#   - Removals go through `git rm` (staged, reversible with `git restore`),
#     never a bare delete of tracked files. The pinned callers are staged too.
#   - A NEVER-protect list hard-aborts if any removal target ever collides with
#     module content, build input, or PROPAGATED tooling — a safety net
#     against an edited list. Nothing is removed while a kept workflow still
#     calls a removal target by local path.
#   - The whole body is wrapped in main() so the `local` declarations below are
#     scoped, and so bash has parsed the entire script before any removal runs.
# Bash 3.2 compatible (no mapfile/associative arrays).
set -u

# The template repository: the full path a pinned call names, and the clone URL
# the release tag is resolved in (SRC_REPO overrides it, as in
# scripts/sync-scripts.sh).
TEMPLATE_REPO="medizininformatik-initiative/mii-kds-module-template"
SRC_REPO="${SRC_REPO:-https://github.com/${TEMPLATE_REPO}.git}"

# A call of a reusable workflow by local path, alone on its line or followed by
# a comment: \1 is the indentation and `uses: `, \2 the workflow file.
LOCAL_CALL='^([[:space:]]*uses:[[:space:]]*)\./\.github/workflows/([A-Za-z0-9._-]+\.ya?ml)[[:space:]]*(#.*)?$'

usage() {
  cat <<'EOF'
Usage: scripts/first-run-bootstrap.sh [--apply] [--main-reviews N] [--dev-reviews N]

  (no flags)        DRY-RUN: print what would happen, change nothing.
  --apply           perform the branch setup and the file removals.
  --main-reviews N   required approvals on main   (default 1).
  --dev-reviews N    required approvals on dev    (default 0, solo-friendly).
  -h, --help         show this help.
EOF
}

# Why each file is removed from a module. The rule: remove only what would
# actively CONFLICT with a module (two release systems on one repo), never
# something a doc points at. Everything else stays, so every reference in a
# created module still resolves.
why() {
  case "$1" in
    release-please-config.json|.release-please-manifest.json|.github/workflows/release-please.yml)
      echo "Release Please = SemVer automation for the TEMPLATE repo; a module releases via MII CalVer — two release systems on one repo corrupt the version history";;
    .github/workflows/notify-zulip.yml)
      echo "announces the TEMPLATE repo's SemVer releases; a module announces its own CalVer release via the module release workflow";;
    .github/workflows/release-demo.yml)
      echo "renders the TEMPLATE repo's Pages demo from a SemVer tag; a module has no demo — its Pages surface is the gated formal-publication output";;
    .github/workflows/ci_build.yml)
      echo "reusable IG build and preview hosted by the TEMPLATE repo for every module; the module's ig-publisher.yml calls it there by SHA pin, so a local copy would only go stale";;
    .github/workflows/ci_java_validation.yml)
      echo "MII reusable validation workflow hosted by the TEMPLATE repo for every module; the module's validation.yml calls it there by SHA pin, so a local copy would only go stale";;
    .github/workflows/ci_sync_scripts.yml|.github/workflows/ci_sync_ig_template.yml)
      echo "reusable sync workflow hosted by the TEMPLATE repo for every module; the module's sync-scripts.yml / sync-ig-template.yml call it there by SHA pin, so a local copy would only go stale";;
    .github/actions/zts-packages)
      echo "ZTS packages action hosted by the TEMPLATE repo for every module; the module's workflows use it there by SHA pin, so a local copy would only go stale";;
    .github/actions/su-termserv-proxy)
      echo "SU-TermServ proxy action hosted by the TEMPLATE repo for every module; the module's workflows use it there by SHA pin, so a local copy would only go stale";;
    CHANGELOG.md)
      echo "the template's Release-Please-generated SemVer changelog; a module keeps its own release notes";;
    *) echo "conflicts with a module's own release process";;
  esac
}

print_branch_cmds() {
  local mrev="$1" drev="$2"
  cat <<EOF
   # create dev from main:
   gh api -X POST repos/:owner/:repo/git/refs -f ref=refs/heads/dev \\
     -f sha="\$(gh api repos/:owner/:repo/git/refs/heads/main --jq .object.sha)"
   # protect main (require PR + ${mrev} approval(s), no force-push/deletion) and
   # dev (require PR + ${drev} approval(s)); keep main the default branch.
   #   PUT repos/:owner/:repo/branches/{main,dev}/protection
   #   PATCH repos/:owner/:repo -f default_branch=main
EOF
}

# JSON body for the branch-protection PUT (reliable form of the A.7 one-liner;
# gh -f/-F does not build nested objects, so we pass an explicit body).
protection_body() {
  local reviews="$1"
  printf '{"required_status_checks":null,"enforce_admins":false,"required_pull_request_reviews":{"required_approving_review_count":%s},"restrictions":null,"allow_force_pushes":false,"allow_deletions":false}' "$reviews"
}

run_branch_setup() {
  local mrev="$1" drev="$2" main_sha
  command -v gh >/dev/null 2>&1 || { echo "   ERROR: 'gh' not found — install the GitHub CLI and authenticate (gh auth login)." >&2; return 1; }
  main_sha="$(gh api repos/:owner/:repo/git/refs/heads/main --jq .object.sha 2>/dev/null)" || { echo "   ERROR: cannot read main; is this the new module repo and are you authenticated?" >&2; return 1; }
  if gh api repos/:owner/:repo/git/refs/heads/dev >/dev/null 2>&1; then
    echo "   dev already exists — leaving it as is."
  else
    gh api -X POST repos/:owner/:repo/git/refs -f ref=refs/heads/dev -f sha="$main_sha" >/dev/null \
      && echo "   created dev from main ($main_sha)"
  fi
  protection_body "$mrev" | gh api -X PUT repos/:owner/:repo/branches/main/protection --input - >/dev/null \
    && echo "   protected main (reviews: $mrev)"
  protection_body "$drev" | gh api -X PUT repos/:owner/:repo/branches/dev/protection --input - >/dev/null \
    && echo "   protected dev (reviews: $drev)"
  gh api -X PATCH repos/:owner/:repo -f default_branch=main >/dev/null \
    && echo "   default branch = main"
}

# Is $1 one of the paths in the list $2, or below one of them?
in_list() {
  local item="$1" entry
  for entry in $2; do
    case "$item" in "$entry"|"$entry"/*) return 0;; esac
  done
  return 1
}

# Every call by local path, in a workflow the module keeps, of a workflow in the
# removal list $1: one "<calling workflow> <called file>" line each.
local_calls() {
  local remove="$1" wf target
  for wf in .github/workflows/*.yml .github/workflows/*.yaml; do
    [ -f "$wf" ] || continue
    in_list "$wf" "$remove" && continue
    sed -n -E "s|${LOCAL_CALL}|\\2|p" "$wf" | while read -r target; do
      if in_list ".github/workflows/$target" "$remove"; then echo "$wf $target"; fi
    done
  done
  return 0
}

# The template release this copy came from: the version in
# .release-please-manifest.json (Release Please writes it with each release).
manifest_version() {
  [ -f .release-please-manifest.json ] || return 0
  sed -n -E 's/^[[:space:]]*"\."[[:space:]]*:[[:space:]]*"([0-9]+\.[0-9]+\.[0-9]+)".*$/\1/p' .release-please-manifest.json | head -1
}

# The commit the tag v$1 names in the template repository (the peeled commit of
# an annotated tag); empty when the tag cannot be resolved.
tag_commit() {
  local tag="refs/tags/v$1" sha
  sha="$(GIT_TERMINAL_PROMPT=0 git ls-remote "$SRC_REPO" "$tag" "$tag^{}" 2>/dev/null \
    | awk -v t="$tag" '$2 == t "^{}" { peeled = $1 } $2 == t { plain = $1 } END { print (peeled != "" ? peeled : plain) }')"
  case "$sha" in
    *[!0-9a-f]*|"") return 0;;
  esac
  [ "${#sha}" -eq 40 ] && echo "$sha"
  return 0
}

# Rewrite the local call of $2 in workflow $1 to the full path pinned to
# commit $3, release $4.
pin_call() {
  local wf="$1" target="$2" sha="$3" version="$4" pattern tmp
  pattern="$(printf '%s' "$target" | sed 's/\./\\./g')"
  tmp="$wf.bootstrap-tmp"
  sed -E "s|^([[:space:]]*uses:[[:space:]]*)\./\.github/workflows/${pattern}[[:space:]]*(#.*)?\$|\\1${TEMPLATE_REPO}/.github/workflows/${target}@${sha} # v${version}|" "$wf" > "$tmp" \
    && mv "$tmp" "$wf"
}

print_checklist() {
  local applied="$1"
  cat <<'EOF'
== Post-bootstrap checklist (do these by hand) ==

1. Replace every {{PLACEHOLDER}} in the scaffold. Start here and follow the
   comments — the module does NOT build until they are all replaced:
     - sushi-config.yaml   ({{MODULE_SLUG}}, {{MODULE_NAME}}, {{MODULE_TITLE}},
                            {{MODULE_DESCRIPTION}}, {{CALVER_VERSION}}, dates, …)
     - ig.ini              (the {{MODULE_SLUG}} in the ig path; LEAVE the
                            `template =` line as it is — the repository-URL
                            default, with `#ig-template` as the vendored
                            offline fallback — until the MII template package
                            is published; see
                            docs/recipes/switch-template-to-published.md)
     - publication-request.json, .github/workflows/go-publish.yml
       ({{GITHUB_ORG}}, {{REPO_NAME}}, canonical, …)
     - tests/, the pages and the FSH sources
   Run `node scripts/convention-check.mjs` — it must be green (parameterized
   fields are OK until you resolve them; a release branch requires them all set).

2. Enable GitHub Pages: Settings → Pages → Build and deployment → "GitHub
   Actions". Then set the repository variable PAGES_ACTIONS_ENABLED=true only
   once that is done (the publication workflow checks it).

3. Delete merged branches automatically: Settings → General → Pull Requests →
   "Automatically delete head branches". Branch previews on gh-pages are full
   IGs, and cleanup-gh-pages.yml removes one only once its branch is gone;
   without this, gh-pages grows past the 1 GB GitHub Pages limit and every
   Pages build fails.

4. Terminology (optional): to build against the MII SU-TermServ, add the
   repository secrets SU_TERMSERV_CLIENT_CERT / SU_TERMSERV_CLIENT_KEY /
   SU_TERMSERV_CLIENT_PASSWORD. Without them the build falls back to the
   public HL7 server https://tx.fhir.org (it does not hard-fail).

5. Release announcements (optional): add ZULIP_API_KEY to announce your
   module's CalVer releases to the MII Zulip.

6. CI pipeline toggles are ON by default. To require CI as a merge gate, add the
   relevant checks (e.g. convention-check, the IG preview build) as required
   status checks under Settings → Branches once they have run once.

7. Verify the branch model: `main` (stable, default) and `dev` (integration)
   both exist and are protected. Open your first change as a PR into `dev`.
EOF
  if [ "$applied" = 1 ]; then
    echo
    echo "The pinned workflows and the file removals are STAGED. Review with"
    echo "'git status' and 'git diff --cached', then commit them on a branch, e.g.:"
    echo "   git checkout -b chore/first-run-bootstrap"
    echo "   git commit -m 'chore: first-run bootstrap (pin the template workflows, remove the template's release automation)'"
    echo "To undo a removal before committing: git restore --staged --worktree <path>"
  fi
}

main() {
  cd "$(dirname "$0")/.." || return 1

  local APPLY=0 MAIN_REVIEWS=1 DEV_REVIEWS=0
  while [ $# -gt 0 ]; do
    case "$1" in
      --apply) APPLY=1;;
      --main-reviews) MAIN_REVIEWS="${2:-1}"; shift;;
      --dev-reviews) DEV_REVIEWS="${2:-0}"; shift;;
      -h|--help) usage; return 0;;
      *) echo "Unknown argument: $1" >&2; usage; return 2;;
    esac
    shift
  done

  # ── file categories (single source of truth) ──
  # REMOVE: the template's own release automation, which must NOT live in a module. The
  # Release Please quartet + the template SemVer announcement are the set listed
  # by the header of .github/workflows/release-please.yml — honor it.
  # release-demo.yml joins them: it renders the TEMPLATE's Pages demo from a
  # SemVer tag Release Please cut. A module has no such demo (its Pages surface
  # is the gated -go-publish output) and no SemVer tags, so the workflow would
  # never fire — and if it somehow did, it would write to the module's gh-pages.
  # Its own `endsWith(github.repository, …)` job guard is the second line of
  # defence; this removal is the first.
  # ci_java_validation.yml is the MII reusable validation workflow this
  # repository hosts for every module. A module calls it here by SHA pin; a
  # copy inside the module would only go stale.
  # ci_build.yml is the reusable IG build and preview; the module's
  # ig-publisher.yml calls it here by SHA pin, for the same reason. Step 2
  # writes these pins before step 3 removes the files.
  # ci_sync_scripts.yml / ci_sync_ig_template.yml are the reusable syncs
  # (ADR 0016); the module's sync-scripts.yml / sync-ig-template.yml call them
  # here by SHA pin, for the same reason.
  # .github/actions/zts-packages installs FHIR packages that exist only on the
  # BfArM ZTS (#55); modules use it here by SHA pin, for the same reason.
  # .github/actions/su-termserv-proxy is the SU-TermServ proxy action (#50);
  # modules use it here by SHA pin as well.
  local REMOVE=".github/workflows/release-please.yml .github/workflows/notify-zulip.yml .github/workflows/release-demo.yml .github/workflows/ci_java_validation.yml .github/workflows/ci_build.yml .github/workflows/ci_sync_scripts.yml .github/workflows/ci_sync_ig_template.yml .github/actions/zts-packages .github/actions/su-termserv-proxy release-please-config.json .release-please-manifest.json CHANGELOG.md docs/adr .github/workflows/pr-title.yml"
  # NEVER: module content, build input, and PROPAGATED tooling that a
  # module keeps. A removal target colliding here is a bug → hard abort.
  local NEVER="input sushi-config.yaml ig.ini publication-request.json advisor.json scripts skills .claude .agents AGENTS.md LICENSE README.md CONTRIBUTING.md docs/recipes/first-run-setup.md .devcontainer .editorconfig .gitignore .github/dependabot.yml .github/CODEOWNERS .github/ISSUE_TEMPLATE .github/workflows/go-publish.yml .github/workflows/convention-check.yml .github/workflows/security-scan.yml .github/workflows/dependency-check.yml .github/workflows/sync-scripts.yml scripts/sync-scripts.sh scripts/convention-check.mjs scripts/convention-check.test.mjs scripts/language-model-check.sh"

  git rev-parse --is-inside-work-tree >/dev/null 2>&1 || { echo "ERROR: not inside a git repository." >&2; return 1; }

  # guard: no REMOVE target may collide with a protected NEVER entry
  local t n
  for t in $REMOVE; do
    for n in $NEVER; do
      case "$t" in "$n"|"$n"/*) echo "ABORT: removal target '$t' collides with protected '$n' — refusing." >&2; return 3;; esac
    done
  done

  # The pin for the calls by local path, resolved before anything changes: an
  # --apply that cannot pin them stops here, with the repository untouched.
  local calls pin_version="" pin_sha=""
  calls="$(local_calls "$REMOVE")"
  if [ -n "$calls" ]; then
    pin_version="$(manifest_version)"
    [ -n "$pin_version" ] && pin_sha="$(tag_commit "$pin_version")"
    if [ "$APPLY" = 1 ] && [ -z "$pin_version" ]; then
      echo "ABORT: workflows call template workflows by local path, and .release-please-manifest.json names no template release to pin them to. Nothing was changed." >&2
      return 4
    fi
    if [ "$APPLY" = 1 ] && [ -z "$pin_sha" ]; then
      echo "ABORT: cannot resolve the commit of template release v$pin_version in $SRC_REPO (needs network access to github.com). Nothing was changed." >&2
      return 4
    fi
  fi

  echo "== first-run-bootstrap (mode: $([ "$APPLY" = 1 ] && echo APPLY || echo DRY-RUN)) =="
  echo

  echo "-- Step 1: create 'dev' from 'main' and protect both branches --"
  print_branch_cmds "$MAIN_REVIEWS" "$DEV_REVIEWS"
  if [ "$APPLY" = 1 ]; then
    run_branch_setup "$MAIN_REVIEWS" "$DEV_REVIEWS" || echo "   (branch setup incomplete — see errors above; you can run the gh commands manually)"
  else
    echo "   (dry-run: the commands above are NOT executed)"
  fi
  echo

  echo "-- Step 2: pin the calls of the template's reusable workflows to its release --"
  local caller target
  if [ -z "$calls" ]; then
    echo "   (no call by local path — already pinned)"
  else
    while read -r caller target; do
      if [ -n "$pin_sha" ]; then
        echo "   pin: $caller → ${TEMPLATE_REPO}/.github/workflows/${target}@${pin_sha} # v${pin_version}"
      else
        echo "   pin: $caller → ${TEMPLATE_REPO}/.github/workflows/${target}@<commit of v${pin_version:-?}>"
      fi
      if [ "$APPLY" = 1 ]; then
        pin_call "$caller" "$target" "$pin_sha" "$pin_version" || { echo "ABORT: could not rewrite $caller." >&2; return 5; }
        git add -- "$caller"
      fi
    done <<EOF
$calls
EOF
    if [ "$APPLY" = 0 ] && [ -z "$pin_sha" ]; then
      echo "   (dry-run: cannot resolve the commit of v${pin_version:-?} in $SRC_REPO now; --apply needs network access and stops if it still cannot)"
    elif [ "$APPLY" = 0 ]; then
      echo "   (dry-run: nothing rewritten)"
    fi
  fi
  echo

  echo "-- Step 3: remove the template's release automation (reversible git rm) --"
  local present="" tgt
  for tgt in $REMOVE; do
    if [ -e "$tgt" ] || git ls-files --error-unmatch "$tgt" >/dev/null 2>&1; then
      present="$present $tgt"
    fi
  done
  if [ -z "$present" ]; then
    echo "   (none present — already bootstrapped?)"
  else
    for tgt in $present; do echo "   remove: $tgt"; echo "           why: $(why "$tgt")"; done
  fi
  # A kept workflow that still calls a removal target by local path would fail
  # to start in the module. Step 2 pinned every such call; check it did.
  if [ "$APPLY" = 1 ] && [ -n "$(local_calls "$REMOVE")" ]; then
    echo "ABORT: a kept workflow still calls a removal target by local path; nothing removed:" >&2
    local_calls "$REMOVE" | sed 's/^/   /' >&2
    return 5
  fi
  if [ "$APPLY" = 1 ] && [ -n "$present" ]; then
    for tgt in $present; do
      git rm -r --quiet "$tgt" 2>/dev/null || rm -rf "$tgt"
      echo "   removed: $tgt"
    done
  elif [ "$APPLY" = 0 ]; then
    echo "   (dry-run: nothing removed)"
  fi
  echo

  print_checklist "$APPLY"
}

main "$@"
