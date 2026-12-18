// The bootstrap's removal list is executable behaviour that one document
// transcribes for the reader: docs/recipes/first-run-setup.md prints it as the
// expected dry-run output, and the reader is told to compare the two. That
// transcript has drifted from the script twice already, so these tests pin the
// two together: the `REMOVE=` line in scripts/first-run-bootstrap.sh is the
// single source of truth, and the recipe's bullets must name exactly it.
//
// Runs offline via `node --test scripts/*.test.mjs` — the glob
// convention-check.yml runs on every push and pull request, in the template
// AND in every created module (the bootstrap keeps both files: they are on the
// NEVER list). Deliberately NOT in go-publish.yml's explicit test list, which
// covers the publication scripts only.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const repository = fileURLToPath(new URL("../", import.meta.url));
const SCRIPT = "scripts/first-run-bootstrap.sh";
const RECIPE = "docs/recipes/first-run-setup.md";

const script = readFileSync(repository + SCRIPT, "utf8");
const recipe = readFileSync(repository + RECIPE, "utf8");

// One of the two `local NAME="a b c"` lists the script declares.
function listFromScript(name) {
  const m = script.match(new RegExp(`^\\s*local ${name}="([^"]*)"`, "m"));
  assert.ok(m, `${SCRIPT} must declare a \`local ${name}=\` list`);
  return m[1].trim().split(/\s+/);
}

// The paths the recipe transcribes under "the list of files it would remove",
// i.e. every backticked token until the next top-level bullet.
function pathsFromRecipe() {
  const marker = "On a fresh template this is:";
  const start = recipe.indexOf(marker);
  assert.ok(start !== -1, `${RECIPE} must transcribe the dry-run removal list`);
  const rest = recipe.slice(start + marker.length);
  const end = rest.search(/\n- \*\*/);
  assert.ok(end !== -1, `${RECIPE}: the removal bullets must end at the next step`);
  return [...rest.slice(0, end).matchAll(/`([^`]+)`/g)].map((m) => m[1]);
}

test("the recipe transcribes exactly the script's REMOVE list", () => {
  const documented = [...new Set(pathsFromRecipe())].sort();
  const removed = [...new Set(listFromScript("REMOVE"))].sort();
  assert.deepEqual(
    documented,
    removed,
    `${RECIPE} and ${SCRIPT}'s REMOVE= line disagree — the doc is the transcript, the script wins`,
  );
});

test("the bootstrap and its recipe are NEVER-protected", () => {
  const never = listFromScript("NEVER");
  assert.ok(never.includes(RECIPE), `${SCRIPT}: NEVER must protect ${RECIPE}`);
  assert.ok(
    never.includes("scripts") || never.includes(SCRIPT),
    `${SCRIPT}: NEVER must protect the bootstrap itself`,
  );
});

test("no removal target collides with a NEVER-protected path", () => {
  const never = listFromScript("NEVER");
  for (const target of listFromScript("REMOVE")) {
    for (const protectedPath of never) {
      assert.ok(
        target !== protectedPath && !target.startsWith(protectedPath + "/"),
        `${SCRIPT}: removal target '${target}' collides with protected '${protectedPath}' — the script would abort with exit 3`,
      );
    }
  }
});

// ── Pinning the calls of the template's reusable workflows (docs/adr/0019) ──
// In the template, the callers call ci_build.yml and its siblings by local
// path; a module does not keep those files, so the bootstrap rewrites each call
// to the full path pinned to the template release the module was created from.
// These tests run the script against fixture repositories in a temp directory:
// a stand-in for the template repository supplies the release tag (SRC_REPO),
// and a `gh` that always fails keeps step 1 away from GitHub.

const GIT_ENV = {
  GIT_AUTHOR_NAME: "test",
  GIT_AUTHOR_EMAIL: "test@example.org",
  GIT_COMMITTER_NAME: "test",
  GIT_COMMITTER_EMAIL: "test@example.org",
};
const git = (cwd, ...args) =>
  execFileSync("git", args, { cwd, encoding: "utf8", env: { ...process.env, ...GIT_ENV } });
const TEMPLATE_PATH = "medizininformatik-initiative/mii-kds-module-template/.github/workflows";

/** A stand-in for the template repository: one commit, tagged v<version>. */
function templateRemote(version, { annotated = false } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "bootstrap-src-"));
  git(dir, "init", "-q");
  git(dir, "commit", "-q", "--allow-empty", "-m", "release");
  if (annotated) git(dir, "tag", "-a", `v${version}`, "-m", `v${version}`);
  else git(dir, "tag", `v${version}`);
  return { dir, sha: git(dir, "rev-parse", "HEAD").trim() };
}

/** A freshly created module: the given files plus this bootstrap, committed. */
function moduleRepo(files) {
  const root = mkdtempSync(join(tmpdir(), "bootstrap-module-"));
  for (const [path, body] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), body);
  }
  mkdirSync(join(root, "scripts"), { recursive: true });
  copyFileSync(repository + SCRIPT, join(root, SCRIPT));
  git(root, "init", "-q");
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", "Initial commit");
  return root;
}

/** A directory with a `gh` that always fails. */
function failingGh() {
  const bin = mkdtempSync(join(tmpdir(), "bootstrap-bin-"));
  writeFileSync(join(bin, "gh"), "#!/bin/sh\nexit 1\n");
  chmodSync(join(bin, "gh"), 0o755);
  return bin;
}

function bootstrap(root, args, srcRepo) {
  const bin = failingGh();
  try {
    const result = spawnSync("bash", [join(root, SCRIPT), ...args], {
      encoding: "utf8",
      env: { ...process.env, ...GIT_ENV, SRC_REPO: srcRepo, PATH: `${bin}:${process.env.PATH}` },
    });
    return { status: result.status, out: result.stdout + result.stderr };
  } finally {
    rmSync(bin, { recursive: true, force: true });
  }
}

const read = (root, path) => readFileSync(join(root, path), "utf8");

const MODULE = {
  ".release-please-manifest.json": '{\n  ".": "9.8.7"\n}\n',
  ".github/workflows/ig-publisher.yml":
    "on: push\njobs:\n  build:\n    uses: ./.github/workflows/ci_build.yml\n    secrets: inherit\n",
  ".github/workflows/validation.yml":
    "on: pull_request\njobs:\n  java:\n    uses: ./.github/workflows/ci_java_validation.yml # local in the template\n",
  ".github/workflows/ci_build.yml": "on: workflow_call\n",
  ".github/workflows/ci_java_validation.yml": "on: workflow_call\n",
  // A module's own reusable workflow, called by local path: not the template's.
  ".github/workflows/own.yml": "on: push\njobs:\n  x:\n    uses: ./.github/workflows/own-reusable.yml\n",
  ".github/workflows/own-reusable.yml": "on: workflow_call\n",
  // A removed workflow calling another removed one is not pinned.
  ".github/workflows/release-please.yml": "on: push\njobs:\n  demo:\n    uses: ./.github/workflows/release-demo.yml\n",
  ".github/workflows/release-demo.yml": "on: workflow_call\n",
};

test("--apply pins each local call of a removed workflow to the template release, then removes the workflow", () => {
  const remote = templateRemote("9.8.7");
  const root = moduleRepo(MODULE);
  try {
    const { status, out } = bootstrap(root, ["--apply"], remote.dir);
    assert.equal(status, 0, out);
    assert.match(
      read(root, ".github/workflows/ig-publisher.yml"),
      new RegExp(`^    uses: ${TEMPLATE_PATH}/ci_build\\.yml@${remote.sha} # v9\\.8\\.7$`, "m"),
    );
    assert.match(
      read(root, ".github/workflows/validation.yml"),
      new RegExp(`^    uses: ${TEMPLATE_PATH}/ci_java_validation\\.yml@${remote.sha} # v9\\.8\\.7$`, "m"),
    );
    assert.equal(read(root, ".github/workflows/own.yml"), MODULE[".github/workflows/own.yml"]);
    for (const gone of ["ci_build.yml", "ci_java_validation.yml", "release-please.yml", "release-demo.yml"]) {
      assert.ok(!existsSync(join(root, ".github/workflows", gone)), `${gone} was not removed`);
    }
    const staged = git(root, "diff", "--cached", "--name-only").split("\n");
    assert.ok(staged.includes(".github/workflows/ig-publisher.yml"), "the pinned caller is not staged");
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(remote.dir, { recursive: true, force: true });
  }
});

test("an annotated release tag pins its commit, not the tag object", () => {
  const remote = templateRemote("9.8.7", { annotated: true });
  const root = moduleRepo(MODULE);
  try {
    const { status, out } = bootstrap(root, ["--apply"], remote.dir);
    assert.equal(status, 0, out);
    assert.match(read(root, ".github/workflows/ig-publisher.yml"), new RegExp(`ci_build\\.yml@${remote.sha} # v9\\.8\\.7`));
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(remote.dir, { recursive: true, force: true });
  }
});

test("--apply changes nothing when the release tag cannot be resolved", () => {
  const remote = templateRemote("1.0.0"); // the manifest names 9.8.7
  const root = moduleRepo(MODULE);
  try {
    const { status, out } = bootstrap(root, ["--apply"], remote.dir);
    assert.equal(status, 4, out);
    assert.match(out, /cannot resolve the commit of template release v9\.8\.7/);
    assert.equal(git(root, "status", "--porcelain"), "", "the repository was changed");
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(remote.dir, { recursive: true, force: true });
  }
});

test("the dry run shows the pins and changes nothing", () => {
  const remote = templateRemote("9.8.7");
  const root = moduleRepo(MODULE);
  try {
    const { status, out } = bootstrap(root, [], remote.dir);
    assert.equal(status, 0, out);
    assert.ok(
      out.includes(`pin: .github/workflows/ig-publisher.yml → ${TEMPLATE_PATH}/ci_build.yml@${remote.sha} # v9.8.7`),
      out,
    );
    assert.doesNotMatch(out, /pin: \.github\/workflows\/own\.yml/);
    assert.equal(git(root, "status", "--porcelain"), "", "the dry run changed the repository");
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(remote.dir, { recursive: true, force: true });
  }
});

// The same run against this repository's own workflows: what a module created
// from it starts with. Skipped where the manifest is gone, i.e. in a module
// after its bootstrap.
const MANIFEST = repository + ".release-please-manifest.json";
test(
  "a module created from this repository calls the template's workflows pinned and keeps none of them",
  { skip: !existsSync(MANIFEST) && "no .release-please-manifest.json (a bootstrapped module)" },
  () => {
    const version = JSON.parse(readFileSync(MANIFEST, "utf8"))["."];
    const remote = templateRemote(version);
    const files = { ".release-please-manifest.json": readFileSync(MANIFEST, "utf8") };
    const workflows = repository + ".github/workflows/";
    for (const name of readdirSync(workflows)) {
      files[`.github/workflows/${name}`] = readFileSync(workflows + name, "utf8");
    }
    const root = moduleRepo(files);
    try {
      const { status, out } = bootstrap(root, ["--apply"], remote.dir);
      assert.equal(status, 0, out);
      const removed = listFromScript("REMOVE");
      const kept = readdirSync(join(root, ".github/workflows"));
      for (const name of kept) {
        assert.ok(!removed.includes(`.github/workflows/${name}`), `${name} was not removed`);
        const text = read(root, `.github/workflows/${name}`);
        for (const m of text.matchAll(/^\s*uses:\s*\.\/\.github\/workflows\/(\S+)/gm)) {
          assert.ok(!removed.includes(`.github/workflows/${m[1]}`), `${name} still calls ${m[1]} by local path`);
        }
        for (const m of text.matchAll(/^\s*uses:\s*(medizininformatik-initiative\/mii-kds-module-template\/\.github\/workflows\/\S+)(.*)$/gm)) {
          assert.match(`${m[1]}${m[2]}`, /@[0-9a-f]{40} # v\d+\.\d+\.\d+$/, `${name}: ${m[1]} is not pinned to a release`);
        }
      }
      // The build caller is the thin one every module has: its only job calls
      // the pinned ci_build.yml.
      const caller = read(root, ".github/workflows/ig-publisher.yml");
      assert.deepEqual(
        [...caller.matchAll(/^\s*uses:\s*(\S+)/gm)].map((m) => m[1]),
        [`${TEMPLATE_PATH}/ci_build.yml@${remote.sha}`],
      );
      assert.doesNotMatch(caller, /^\s*steps:/m, "ig-publisher.yml carries build steps of its own");
      for (const name of ["validation.yml", "sync-scripts.yml", "sync-ig-template.yml"]) {
        assert.match(read(root, `.github/workflows/${name}`), new RegExp(`@${remote.sha} # v${version.replaceAll(".", "\\.")}$`, "m"), name);
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
      rmSync(remote.dir, { recursive: true, force: true });
    }
  },
);
