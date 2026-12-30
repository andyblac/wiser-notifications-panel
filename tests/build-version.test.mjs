import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import buildVersion from "../scripts/build-version.mjs";

const fixture = (version) => {
  const root = mkdtempSync(join(tmpdir(), "wiser-notifications-panel-"));
  writeFileSync(join(root, "package.json"), `${JSON.stringify({ version })}\n`);
  writeFileSync(
    join(root, "package-lock.json"),
    `${JSON.stringify({ version, packages: { "": { version } } })}\n`,
  );
  return root;
};

test("development builds advance beyond the current stable release", () => {
  const root = fixture("0.1.0");
  const build = buildVersion({ dev: true, root });
  assert.equal(build.version, "0.1.1-beta.1-dev.1");
  build.complete(root);
  assert.equal(
    JSON.parse(readFileSync(join(root, "package.json"))).version,
    "0.1.1-beta.1-dev.1",
  );
  const lock = JSON.parse(readFileSync(join(root, "package-lock.json")));
  assert.equal(lock.version, "0.1.1-beta.1-dev.1");
  assert.equal(lock.packages[""].version, "0.1.1-beta.1-dev.1");
});

test("development builds increment the development version", () => {
  const root = fixture("0.1.0-dev.1");
  const build = buildVersion({ dev: true, root });
  assert.equal(build.version, "0.1.0-dev.2");
  assert.equal(
    build.resourceUrl,
    "/wiser/wiser-notifications-panel.js?v=0.1.0-dev.2",
  );
  build.complete(root);
  assert.equal(
    JSON.parse(readFileSync(join(root, "package.json"))).version,
    "0.1.0-dev.2",
  );
});

test("test builds preserve the package version", () => {
  const root = fixture("0.1.0-dev.1");
  const build = buildVersion({ preserve: true, root });
  assert.equal(build.version, "0.1.0-dev.1");
  build.complete(root);
  assert.equal(
    JSON.parse(readFileSync(join(root, "build-info.json"))).version,
    "0.1.0-dev.1",
  );
});

test("release tags must match the semantic build version", () => {
  const root = fixture("1.2.3");
  assert.equal(buildVersion({ root, releaseTag: "v1.2.3" }).version, "1.2.3");
  assert.throws(
    () => buildVersion({ root, releaseTag: "v1.2.4" }),
    /does not match/,
  );
});
