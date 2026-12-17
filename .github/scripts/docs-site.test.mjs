import assert from "node:assert/strict";
import { copyFile, mkdtemp, mkdir, readFile, rm, symlink, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";

import { assembleSite, normalizePlan, safeTagName, sortEntries, validateSite } from "./docs-site.mjs";

const SHA_A = "a".repeat(40);
const SHA_B = "b".repeat(40);

function entry(kind, name, sha = SHA_A) {
  return {
    kind,
    name,
    label: name,
    path: `${kind}/${name}`,
    ref: kind === "branch" ? `origin/${name}` : `refs/tags/${name}`,
    sha,
    minecraftVersion: kind === "branch" ? `${name}.1` : "1.20.1",
    packageVersion: "0.2.1",
    javaVersion: kind === "branch" && name === "1.21" ? "21" : "17",
  };
}

async function fragment(root, path, html = '<link rel="stylesheet" href="assets/main.css"><script src="assets/main.js"></script>') {
  const directory = join(root, path);
  await mkdir(join(directory, "assets"), { recursive: true });
  await writeFile(join(directory, "index.html"), html);
  for (const asset of ["main.js", "main.css"]) {
    await writeFile(join(directory, "assets", asset), "// docs\n");
  }
}

test("sortEntries groups branches before descending tags", () => {
  const sorted = sortEntries([
    entry("tag", "v1.20.1-0.3.0-pre.1"),
    entry("branch", "1.20"),
    entry("tag", "v1.20.1-0.3.0"),
    entry("branch", "1.21"),
  ]);
  assert.deepEqual(sorted.map(({ path }) => path), [
    "branch/1.21",
    "branch/1.20",
    "tag/v1.20.1-0.3.0",
    "tag/v1.20.1-0.3.0-pre.1",
  ]);
});

test("safeTagName accepts only path-safe release tags", () => {
  assert.equal(safeTagName("refs/tags/v1.20.1-0.5.8"), "v1.20.1-0.5.8");
  for (const ref of ["1.21", "v../1.21", "v1.21/evil", "v1.21_2", "refs/tags/v1.21%2f.."]) {
    assert.equal(safeTagName(ref), null);
  }
});

test("sortEntries follows SemVer prerelease precedence", () => {
  const sorted = sortEntries([
    entry("tag", "v1.20.1-0.5.8-1"),
    entry("tag", "v1.20.1-0.5.8-alpha"),
  ]);
  assert.deepEqual(sorted.map(({ name }) => name), ["v1.20.1-0.5.8-alpha", "v1.20.1-0.5.8-1"]);
});

test("normalizePlan rejects traversal, mismatched refs, and paths", () => {
  assert.throws(() => normalizePlan([{ ...entry("branch", "1.20"), name: "../escape" }]), /Unsafe/);
  assert.throws(() => normalizePlan([{ ...entry("branch", "1.20"), ref: "origin/feature" }]), /Ref does not match/);
  assert.throws(() => normalizePlan([{ ...entry("branch", "1.20"), path: "tag/1.20" }]), /Path must be/);
});

test("normalizePlan rejects duplicate entries", () => {
  assert.throws(() => normalizePlan([entry("branch", "1.20"), entry("branch", "1.20", SHA_B)]), /Duplicate/);
});

test("assemble writes a versioned manifest and validates the site", async () => {
  const root = await mkdtemp(join(tmpdir(), "docs-site-"));
  const input = join(root, "input");
  const output = join(root, "output");
  await fragment(input, "branch/1.20");
  await fragment(input, "branch/1.21");
  await fragment(input, "tag/v1.20.1-0.5.8");
  await assembleSite({
    input,
    output,
    plan: [entry("branch", "1.21"), entry("branch", "1.20"), entry("tag", "v1.20.1-0.5.8", SHA_B)],
  });
  const manifest = JSON.parse(await readFile(join(output, "versions.json"), "utf8"));
  assert.equal(manifest.schemaVersion, 1);
  assert.equal(manifest.defaultPath, "branch/1.20/");
  const icon = await readFile(new URL("../../projects/typed-peripheral-digitalitems/documentation/theme/favicon.png", import.meta.url));
  assert.deepEqual(await readFile(join(output, "favicon.png")), icon);
  assert.match(await readFile(join(output, "index.html"), "utf8"), /rel="icon" href="favicon.png"/);
  const html = await readFile(join(output, "index.html"), "utf8");
  assert.match(html, /http-equiv="refresh" content="0; url=branch\/1.20\/"/);
  assert.match(html, /<a href="branch\/1.20\/">/);
  assert.doesNotMatch(html, /Choose the Minecraft branch/);
  assert.deepEqual(manifest.versions.map(({ path }) => path), ["branch/1.21/", "branch/1.20/", "tag/v1.20.1-0.5.8/"]);
  await validateSite(output);
});

const historical = {
  ...entry("tag", "v1.21.1-0.5.8", "31585cd1766cc03920cd6baa9d0052f3179ccfe7"),
  minecraftVersion: "1.21.1", javaVersion: "21",
};

test("assemble restores the published tag offline, never from downloaded fragments", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "docs-snapshot-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const input = join(root, "input");
  const output = join(root, "output");
  await fragment(input, "branch/1.20");
  await fragment(input, historical.path, "unexpected replacement");
  const plan = [entry("branch", "1.20"), historical];
  await assembleSite({ input, output, plan });
  assert.deepEqual(await validateSite(output), plan);
  const read = (file) => readFile(join(output, historical.path, file), "utf8");
  assert.match(await read("index.html"), /Digital Items Peripheral Manual/);
  assert.ok((await read("guides/basic-digitizer/index.html")).includes(historical.sha));
  assert.match(await read("assets/javascripts/digitalitems.js"), /versions\.json/);
  assert.ok(JSON.parse(await read("search/search_index.json")).docs.length > 0);
});

test("assemble rejects missing, corrupt and retargeted snapshots before replacing output", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "docs-retag-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const input = join(root, "input");
  const output = join(root, "output");
  await fragment(input, historical.path);
  await fragment(output, "", "old site");
  const script = join(root, "scripts/docs-site.mjs");
  await mkdir(join(root, "scripts"));
  await mkdir(join(root, "docs-snapshots"));
  await copyFile(new URL("./docs-site.mjs", import.meta.url), script);
  const isolated = await import(pathToFileURL(script));
  const assemble = (entry) => isolated.assembleSite({ input, output, plan: [entry] });
  await assert.rejects(assemble({ ...historical, sha: SHA_B }), /snapshot.*SHA/i);
  await assert.rejects(assemble(historical), /Missing snapshot/);
  await writeFile(join(root, "docs-snapshots", `${historical.name}.tar.gz`), "truncated");
  await assert.rejects(assemble(historical), /Snapshot checksum mismatch/);
  assert.equal(await readFile(join(output, "index.html"), "utf8"), "old site");
});

test("assemble falls back to an available version when 1.20 is absent", async () => {
  const root = await mkdtemp(join(tmpdir(), "docs-site-fallback-"));
  const input = join(root, "input");
  const output = join(root, "output");
  await fragment(input, "branch/1.21");
  const manifest = await assembleSite({ input, output, plan: [entry("branch", "1.21")] });
  assert.equal(manifest.defaultPath, "branch/1.21/");
  assert.match(await readFile(join(output, "index.html"), "utf8"), /content="0; url=branch\/1.21\/"/);
  await validateSite(output);
});

test("assemble rejects a missing fragment", async () => {
  const root = await mkdtemp(join(tmpdir(), "docs-site-missing-"));
  await assert.rejects(
    assembleSite({ input: join(root, "input"), output: join(root, "output"), plan: [entry("branch", "1.20")] }),
    /Missing or unsafe docs fragment/,
  );
});

test("validate rejects links escaping the site", async () => {
  const root = await mkdtemp(join(tmpdir(), "docs-site-links-"));
  const input = join(root, "input");
  const output = join(root, "output");
  await fragment(input, "branch/1.20", '<a href="../../../../outside.html">outside</a>');
  await assembleSite({ input, output, plan: [entry("branch", "1.20")] });
  await assert.rejects(validateSite(output), /escapes site/);
});

test("validate resolves hosted version paths below the Pages project prefix", async () => {
  const root = await mkdtemp(join(tmpdir(), "docs-site-prefix-"));
  const input = join(root, "input");
  const output = join(root, "output");
  await fragment(input, "branch/1.20", '<script src="/DigitalItems/branch/1.20/assets/main.js"></script>');
  await assembleSite({ input, output, plan: [entry("branch", "1.20")] });
  await validateSite(output);
});

test("validate rejects a missing linked asset", async () => {
  const root = await mkdtemp(join(tmpdir(), "docs-site-assets-"));
  const input = join(root, "input");
  const output = join(root, "output");
  await fragment(input, "branch/1.20");
  await assembleSite({ input, output, plan: [entry("branch", "1.20")] });
  await unlink(join(output, "branch", "1.20", "assets", "main.css"));
  await assert.rejects(validateSite(output), /Broken local link.*assets\/main.css/);
});

test("assemble rejects a symlinked output ancestor", async () => {
  const root = await mkdtemp(join(tmpdir(), "docs-site-symlink-"));
  const input = join(root, "input");
  const target = join(root, "target");
  const linked = join(root, "linked");
  await fragment(input, "branch/1.20");
  await mkdir(target);
  await symlink(target, linked, "dir");
  await assert.rejects(
    assembleSite({ input, output: join(linked, "site"), plan: [entry("branch", "1.20")] }),
    /Symlinked path component/,
  );
});
