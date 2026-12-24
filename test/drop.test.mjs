import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { dropTests } from "../src/drop.mjs";
import { ROOT, TMP, write } from "./helper.mjs";

const drop = (text, failed) => {
  const dir = fs.mkdtempSync(path.join(TMP, "drop-"));
  write(dir, { "a.test.ts": text });
  dropTests(dir, path.join(ROOT, "node_modules"), failed.map((trail) => ({ file: "a.test.ts", path: trail })));
  return fs.readFileSync(path.join(dir, "a.test.ts"), "utf8");
};

test("removes only the test under the right describe", () => {
  const out = drop("describe('a', () => { test('x', () => { one(); }); test('y', () => {}); });\ndescribe('b', () => { test('x', () => { two(); }); });\n", [["a", "x"]]);
  assert.ok(!out.includes("one()") && out.includes("two()") && out.includes("'y'"));
});

test("removes test.each blocks, tests in loops and empty describes", () => {
  assert.equal(drop("test.each([1, 2])('n %d', () => {});\n", [["n 1"], ["n 2"]]).trim(), "");
  assert.equal(drop("for (const n of [1]) { it(`n ${n}`, () => {}); }\n", [["n 1"]]).trim(), "");
  assert.equal(drop("[1].forEach((n) => { it(`n ${n}`, () => {}); });\n", [["n 1"]]).trim(), "");
  assert.equal(drop("describe('a', () => { beforeEach(() => {}); it('x', () => {}); });\n", [["a", "x"]]).trim(), "");
});

test("stops when a failing test is not in the source", () => {
  assert.throws(() => drop("it('x', () => {});\n", [["y"]]), /could not find/);
});
