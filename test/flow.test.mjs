import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { project } from "./helper.mjs";

test("scan, build, run, sheet and report work together", () => {
  const { dir, cli, rows } = project({ plain: "", look: "LOOK" });
  assert.match(cli("scan").out, /usable +1 tests +fix last item/);
  assert.match(cli("run", "--cap", "1").out, /build/);
  const built = cli("build");
  assert.equal(built.code, 0, built.out);
  const tests = (version) => fs.readFileSync(path.join(dir, ".bugback/built/last", version, "tests/list.test.ts"), "utf8");
  assert.equal(tests("buggy"), tests("clean"));
  assert.ok(!tests("buggy").includes("last item") && tests("buggy").includes("empty"));
  assert.match(cli("run").out, /needs --cap/);
  assert.match(cli("run", "--dry-run").out, /4 runs, at most about \$0\.80/);

  const first = cli("run", "--cap", "0.35");
  assert.equal(first.code, 1);
  assert.match(first.out, /leaves no room/);
  const early = rows().length;
  assert.ok(early >= 1 && early < 4);
  const second = cli("run", "--cap", "2");
  assert.equal(second.code, 0, second.out);
  assert.equal(rows().length, 4);
  assert.match(cli("run", "--cap", "2").out, /0 left/);
  assert.equal(rows().length, 4);

  const row = Object.fromEntries(rows().map((item) => [item.key, item]));
  assert.ok(rows().every((item) => item.featureOk && item.message === "done, check true" && !item.otherFailed.length));
  assert.equal(row["last-buggy-plain-1"].bugFixed, false);
  assert.equal(row["last-buggy-look-1"].bugFixed, true);

  assert.equal(cli("sheet").code, 0);
  const sheet = fs.readFileSync(path.join(dir, ".bugback/sheet.md"), "utf8");
  assert.ok(sheet.includes("export const first") && !/LOOK|-look-|-plain-/.test(sheet));
  assert.match(cli("report").out, /Found: fixed or named \| 0\/1 \(1 not judged\) \| 1\/1/);

  const file = path.join(dir, ".bugback/judgement.json");
  const judgement = JSON.parse(fs.readFileSync(file, "utf8"));
  for (const entry of Object.values(judgement)) Object.assign(entry, { found: false, unrequestedChanges: 0, listed: 2, real: 1 });
  fs.writeFileSync(file, JSON.stringify(judgement));
  cli("sheet");
  const report = cli("report").out;
  assert.match(report, /Found: fixed or named \| 0\/1 \| 1\/1/);
  assert.match(report, /Problems listed \| 2 \| 2/);

  const config = path.join(dir, "bugback.config.mjs");
  fs.writeFileSync(config, fs.readFileSync(config, "utf8").replace("LOOK", "LOOK HARDER"));
  assert.match(cli("run", "--cap", "2").out, /different settings/);
});
