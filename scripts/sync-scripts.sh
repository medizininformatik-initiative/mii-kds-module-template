#!/usr/bin/env bash
# sync-scripts.sh — keep a module's synced files in step with the module template.
#
# WHY THIS EXISTS
#   "Use this template" copies everything into a new module ONCE. Nothing updates
#   it afterwards, so every module's checker, publication helpers, Dependabot
#   configuration and dev container drift silently from mii-kds-module-template
#   — a bug fixed in the template never reaches the modules, and each one
#   rediscovers it when its build turns red. ADR 0016 names the files of the
#   class "synced"; this script refreshes them from the latest template release,
#   or fails CI when the copy has drifted.
#
# USAGE
#   scripts/sync-scripts.sh [--ref <git-ref>] [--check]
#     --ref <git-ref>  branch/tag/SHA of mii-kds-module-template to sync from
#                      (default: the latest release tag vX.Y.Z — modules follow
#                      RELEASED template tooling; without one the sync fails
#                      rather than fall back to unreleased main)
#     --check          do not write; exit 1 if any synced file differs
#
#   SRC_REPO=<url>                      override the template repository (default:
#                                       the mii-kds-module-template clone URL)
#   DEPENDABOT_TARGET_BRANCH=<branch>   target branch for .github/dependabot.yml
#   ENABLE_DEPENDABOT_SYNC=false        leave .github/dependabot.yml alone
#   ENABLE_DEVCONTAINER_SYNC=false      leave .devcontainer/ alone
#
# WHAT IS SYNCED
#   - scripts/: every file except the tooling listed in TEMPLATE_ONLY below
#     (template-only tooling and the one-time bootstrap). Files that exist
#     locally but not upstream are reported, never deleted, with one
#     exception: a file the template has retired (scripts/retired-files.txt)
#     is removed when the module's copy is byte-identical to a version the
#     template shipped; a changed copy is only reported.
#   - .github/dependabot.yml: the template's file. Its target branch is
#     DEPENDABOT_TARGET_BRANCH if set, else the module's current target-branch
#     if that branch exists, else none (Dependabot then uses the default branch;
#     `dev` is no requirement for modules, ADR 0003).
#   - .devcontainer/: every file.
#   The release the copy came from is recorded in scripts/.template-sync.
#
#   In the template repository itself this script is a no-op (the files ARE the
#   source); the workflow skips it there as well.
set -euo pipefail

SRC_REPO="${SRC_REPO:-https://github.com/medizininformatik-initiative/mii-kds-module-template.git}"
REF=""
CHECK_ONLY="false"
while [ $# -gt 0 ]; do
  case "$1" in
    --ref)   REF="${2:?--ref needs a value}"; shift 2 ;;
    --check) CHECK_ONLY="true"; shift ;;
    -h|--help) sed -n '2,38p' "$0"; exit 0 ;;
    *) echo "unknown argument: $1" >&2; exit 2 ;;
  esac
done

# Tooling that only makes sense in the template repository, or that runs once
# in a fresh module from the copy "Use this template" made (the bootstrap: its
# test reads template documentation a module does not have). Keep in step with
# scripts/README.md ("Template repo only", "Not synced").
TEMPLATE_ONLY=(
  first-run-bootstrap.sh first-run-bootstrap.test.mjs
  self-check-substitute.sh self-check-substitute.test.mjs
  gen-pages-index.mjs gen-pages-index.test.mjs
  publication-url-consistency.template-test.mjs
  gen-rendering-demo.py demo-en.md demo-de.md rendering-demo-codes.json
)
is_template_only() { local f; for f in "${TEMPLATE_ONLY[@]}"; do [ "$1" = "$f" ] && return 0; done; return 1; }

repo_root="$(cd "$(dirname "$0")/.." && pwd)"
origin_url="$(git -C "${repo_root}" remote get-url origin 2>/dev/null || true)"
case "${origin_url}" in
  *mii-kds-module-template*) echo "This is the template repository itself — scripts/ is the source, nothing to sync."; exit 0 ;;
esac

export GIT_TERMINAL_PROMPT=0
if [ -z "${REF}" ]; then
  # No fallback to main: a failed lookup must not deliver unreleased tooling.
  if ! tags="$(git ls-remote --tags --refs "${SRC_REPO}" 'v*' 2>/dev/null)"; then
    echo "::error::Cannot reach ${SRC_REPO} to resolve its latest release tag."
    exit 1
  fi
  REF="$(printf '%s\n' "${tags}" | sed 's#.*refs/tags/##' \
    | grep -E '^v[0-9]+\.[0-9]+\.[0-9]+$' | sort -V | tail -1 || true)"
  if [ -z "${REF}" ]; then
    echo "::error::${SRC_REPO} has no release tag vX.Y.Z; pass --ref to sync from another ref."
    exit 1
  fi
fi

tmp="$(mktemp -d)"
trap 'rm -rf "${tmp}"' EXIT

echo "Fetching ${SRC_REPO} @ ${REF} ..."
git clone --quiet --depth 1 --branch "${REF}" "${SRC_REPO}" "${tmp}/src" 2>/dev/null \
  || { git clone --quiet "${SRC_REPO}" "${tmp}/src" && git -C "${tmp}/src" checkout --quiet "${REF}"; }
src_sha="$(git -C "${tmp}/src" rev-parse HEAD)"

drift=0
# Compare one file with its synced counterpart; report it (--check) or copy it.
sync_file() {
  local src="$1" dst="$2" rel="${2#"${repo_root}"/}"
  if [ ! -e "${dst}" ] || ! cmp -s "${src}" "${dst}"; then
    drift=$((drift+1))
    if [ "${CHECK_ONLY}" = "true" ]; then
      if [ -e "${dst}" ]; then echo "  differs: ${rel}"; else echo "  missing: ${rel}"; fi
    else
      # Write a new file and rename it over the old one: this script is among
      # the synced files, and bash reads a running script as it goes, so
      # rewriting it in place would make the run continue in the new text.
      mkdir -p "$(dirname "${dst}")"
      cp -p "${src}" "${dst}.sync-tmp" && mv -f "${dst}.sync-tmp" "${dst}"
      echo "  updated: ${rel}"
    fi
  fi
}

# --- scripts/ -----------------------------------------------------------------
while IFS= read -r rel; do
  [ "${rel}" = ".template-sync" ] && continue # the module's own sync record
  is_template_only "${rel}" && continue
  sync_file "${tmp}/src/scripts/${rel}" "${repo_root}/scripts/${rel}"
done < <(cd "${tmp}/src/scripts" && find . -type f | sed 's#^\./##' | sort)

# --- files the template retired -------------------------------------------------
# A module may still carry files the template has removed since; an old test
# among them can fail against the refreshed scripts. Remove a copy only when it
# is byte-identical to a version the template shipped (retired-files.txt of the
# release); leave a changed copy alone and report it.
retired_list="${tmp}/src/scripts/retired-files.txt"
if [ -f "${retired_list}" ]; then
  while IFS= read -r rel; do
    dst="${repo_root}/scripts/${rel}"
    [ -f "${dst}" ] || continue
    if grep -qxF "$(git hash-object "${dst}") ${rel}" "${retired_list}"; then
      drift=$((drift+1))
      if [ "${CHECK_ONLY}" = "true" ]; then
        echo "  retired: scripts/${rel}"
      else
        rm -f "${dst}"; echo "  removed (retired by the template): scripts/${rel}"
      fi
    else
      echo "  retired by the template but changed here, left untouched: scripts/${rel}"
    fi
  done < <(awk '!/^#/ && NF == 2 { print $2 }' "${retired_list}" | sort -u)
fi

local_only=()
while IFS= read -r rel; do
  [ "${rel}" = ".template-sync" ] && continue
  is_template_only "${rel}" && continue
  [ -e "${tmp}/src/scripts/${rel}" ] || local_only+=("${rel}")
done < <(cd "${repo_root}/scripts" && find . -type f | sed 's#^\./##' | sort)
if [ ${#local_only[@]} -gt 0 ]; then
  echo "Present locally but not in the template (left untouched): ${local_only[*]}"
fi

# --- .github/dependabot.yml -----------------------------------------------------
branch_exists() {
  local b="$1"
  git -C "${repo_root}" show-ref --verify --quiet "refs/heads/${b}" \
    || git -C "${repo_root}" show-ref --verify --quiet "refs/remotes/origin/${b}" \
    || git -C "${repo_root}" ls-remote --exit-code origin "refs/heads/${b}" >/dev/null 2>&1
}
if [ "${ENABLE_DEPENDABOT_SYNC:-true}" != "false" ] && [ -f "${tmp}/src/.github/dependabot.yml" ]; then
  dst="${repo_root}/.github/dependabot.yml"
  target="${DEPENDABOT_TARGET_BRANCH:-}"
  if [ -z "${target}" ] && [ -f "${dst}" ]; then
    current="$(sed -nE 's/^[[:space:]]+target-branch:[[:space:]]*"?([^"#[:space:]]+).*/\1/p' "${dst}" | head -1)"
    if [ -n "${current}" ] && branch_exists "${current}"; then target="${current}"; fi
  fi
  rendered="${tmp}/dependabot.yml"
  if [ -n "${target}" ]; then
    # A branch name may hold `/` (release/2027): reject what git does not accept
    # as a branch name, and escape what sed reads in a replacement.
    if ! git check-ref-format --branch "${target}" >/dev/null 2>&1; then
      echo "::error::'${target}' is not a valid branch name for the Dependabot target branch."
      exit 1
    fi
    target_sed="$(printf '%s' "${target}" | sed 's/[&|]/\\&/g')"
    sed -E "s|^([[:space:]]*#?[[:space:]]*target-branch:)[[:space:]]*[^[:space:]#]+|\1 ${target_sed}|" \
      "${tmp}/src/.github/dependabot.yml" > "${rendered}"
  else
    sed -E '/^[[:space:]]*#?[[:space:]]*target-branch:/d' "${tmp}/src/.github/dependabot.yml" > "${rendered}"
  fi
  sync_file "${rendered}" "${dst}"
fi

# --- .devcontainer/ -------------------------------------------------------------
if [ "${ENABLE_DEVCONTAINER_SYNC:-true}" != "false" ] && [ -d "${tmp}/src/.devcontainer" ]; then
  while IFS= read -r rel; do
    sync_file "${tmp}/src/.devcontainer/${rel}" "${repo_root}/.devcontainer/${rel}"
  done < <(cd "${tmp}/src/.devcontainer" && find . -type f | sed 's#^\./##' | sort)
fi

if [ "${CHECK_ONLY}" = "true" ]; then
  if [ "${drift}" -eq 0 ]; then
    echo "Synced files are in sync with ${SRC_REPO}@${REF} (${src_sha})."
    exit 0
  fi
  echo "::error::Synced files have DRIFTED from ${SRC_REPO}@${REF} (${src_sha}) in ${drift} file(s)."
  echo "Run scripts/sync-scripts.sh to refresh them."
  exit 1
fi

# Rewrite the record only when the source changed: a new date alone would
# open a sync pull request every week.
record="$(printf 'source: %s\nref: %s\ncommit: %s' "${SRC_REPO}" "${REF}" "${src_sha}")"
record_file="${repo_root}/scripts/.template-sync"
if [ ! -f "${record_file}" ] || [ "$(grep -v '^synced: ' "${record_file}")" != "${record}" ]; then
  printf '%s\nsynced: %s\n' "${record}" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" > "${record_file}"
fi
echo "Synced ${drift} file(s) from ${SRC_REPO}@${REF} (${src_sha}); recorded in scripts/.template-sync."
