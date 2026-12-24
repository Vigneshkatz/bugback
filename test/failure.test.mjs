import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { once } from "node:events";
import { project } from "./helper.mjs";

test("stops after a technical failure and repeats that run later", () => {
  const { cli, rows } = project({ only: "BREAK" });
  assert.equal(cli("build").code, 0);
  const result = cli("run", "--cap", "2", "--jobs", "1");
  assert.equal(result.code, 1);
  assert.match(result.out, /service down/);
  assert.equal(rows().length, 1);
  assert.match(cli("run", "--dry-run").out, /2 runs/);
});

test("counts an interrupted run, and refuses a build that is out of date", async () => {
  const { dir, cli, start, rows } = project({ slow: "SLEEP" });
  assert.equal(cli("build").code, 0);
  const child = start("run", "--cap", "0.4", "--jobs", "1");
  const store = path.join(dir, ".bugback/runs");
  const files = () => (fs.existsSync(store) ? fs.readdirSync(store, { recursive: true }) : []);
  for (let i = 0; i < 100 && !files().some((file) => file.endsWith("transcript.jsonl")); i++) await new Promise((resolve) => setTimeout(resolve, 100));
  await new Promise((resolve) => setTimeout(resolve, 300));
  child.kill("SIGINT");
  assert.equal((await once(child, "exit"))[0], 130);
  assert.equal(rows().length, 1);
  assert.equal(rows()[0].problem, "interrupted");
  assert.equal(rows()[0].perRun, 0.2);
  assert.match(cli("run", "--cap", "0.3").out, /2 left, \$0\.20 spent, stopped: the cap/);
  const config = path.join(dir, "bugback.config.mjs");
  fs.writeFileSync(config, fs.readFileSync(config, "utf8").replace("first of none", "first of nothing"));
  assert.match(cli("run", "--cap", "2").out, /changed since it was built/);
});
