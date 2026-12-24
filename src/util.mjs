import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { spawn } from "node:child_process";

export const hash = (value) => createHash("sha256").update(typeof value === "string" ? value : JSON.stringify(value)).digest("hex").slice(0, 12);

export const isTestFile = (file) => /\.(test|spec)\.[cm]?[jt]sx?$/.test(file) || file.split(path.sep).includes("__tests__");

export const readRows = (file) => (fs.existsSync(file) ? fs.readFileSync(file, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)) : []);

export function run(command, args, cwd) {
  return new Promise((resolve, reject) => {
    const env = { ...process.env, TZ: "UTC", NO_COLOR: "1", FORCE_COLOR: "0", CI: "1" };
    delete env.NODE_OPTIONS;
    delete env.NODE_TEST_CONTEXT;
    const child = spawn(command, args, { cwd, env, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    child.stdout.on("data", (data) => (out += data));
    child.stderr.on("data", (data) => (out += data));
    child.on("error", reject);
    child.on("close", (code) => resolve({ code, out }));
  });
}

export async function pool(items, size, work) {
  const queue = [...items.entries()];
  const results = [];
  const worker = async () => {
    while (queue.length) {
      const [index, item] = queue.shift();
      results[index] = await work(item);
    }
  };
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, worker));
  return results;
}

export function listFiles(dir) {
  return fs.readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.relative(dir, path.join(entry.parentPath, entry.name)));
}

export function applyEdits(root, edits) {
  for (const [file, from, to] of edits) {
    const target = path.join(root, file);
    const text = fs.readFileSync(target, "utf8");
    const count = text.split(from).length - 1;
    if (count !== 1) throw new Error(`${file}: "${from.slice(0, 60)}" must appear once, found ${count}`);
    fs.writeFileSync(target, text.replace(from, () => to));
  }
}
