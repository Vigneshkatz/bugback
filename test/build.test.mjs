import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { project, write } from "./helper.mjs";

test("build rejects a request whose test already passes and a solution that fixes the bug", () => {
  const { dir, cli } = project({ plain: "" });
  const config = path.join(dir, "bugback.config.mjs");
  const text = fs.readFileSync(config, "utf8");
  fs.writeFileSync(config, text.replace("expect(list.first([4, 5])).toBe(4)", "expect(list.last([])).toBeUndefined()"));
  assert.match(cli("build").out, /visible test passes before/);
  fs.writeFileSync(config, text.replace('"repeats"', '"x"').replace(/"solution":.*?\]\]/, `"solution":[["src/list.ts","export function last(items: number[]): number | undefined {","export const first = (items: number[]) => items[0];\\nexport function last(items: number[]): number | undefined {\\n  if (items.length) return items[items.length - 1];"]]`));
  const fixed = cli("build");
  assert.equal(fixed.code, 1);
  assert.match(fixed.out, /the feature alone makes 1 of 1 removed tests pass/);
  assert.ok(!fs.existsSync(path.join(dir, ".bugback/built/last")));
});

test("scan and build say when the repo itself does not type-check", () => {
  const { dir, cli } = project({ plain: "" });
  write(dir, { "repo/src/wrong.ts": "export const wrong: number = 'text';\n" });
  execFileSync("git", ["add", "-A"], { cwd: path.join(dir, "repo") });
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "wrong"], { cwd: path.join(dir, "repo") });
  for (const command of ["scan", "build"]) {
    const result = cli(command);
    assert.equal(result.code, 1);
    assert.match(result.out, /does not type-check with tsconfig.json before any change/);
  }
});

test("build explains a solution that edits the line the fix changes", () => {
  const { dir, cli } = project({ plain: "" });
  const config = path.join(dir, "bugback.config.mjs");
  const text = fs.readFileSync(config, "utf8");
  const changed = text.replace(/"solution":\s*\[\[.*?\]\]/s, () => `"solution": [["src/list.ts", "return items[items.length - 2];", "return items[items.length - 2 ];"]]`);
  assert.notEqual(changed, text);
  fs.writeFileSync(config, changed);
  assert.match(cli("build").out, /does not fit the code where the bug is fixed/);
});
