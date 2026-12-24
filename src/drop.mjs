import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const PLACEHOLDER = /%[sdifjoOpc#$]|\$\{[^}]*\}|\$[\w.]+/;
const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const toPattern = (text) => new RegExp(`^${text.split(PLACEHOLDER).map(escape).join("[^]*")}$`);

export function dropTests(root, modules, failed) {
  const ts = createRequire(path.join(modules, "_"))("typescript");
  const removed = [];

  const rootName = (node) => {
    let current = node;
    while (!ts.isIdentifier(current)) {
      if (ts.isTaggedTemplateExpression(current)) current = current.tag;
      else if (ts.isCallExpression(current) || ts.isPropertyAccessExpression(current)) current = current.expression;
      else return "";
    }
    return current.text;
  };

  const titleOf = (node) => {
    if (!node) return null;
    if (ts.isStringLiteralLike(node)) return node.text;
    if (ts.isTemplateExpression(node)) return node.head.text + node.templateSpans.map((span) => `%s${span.literal.text}`).join("");
    return "%s";
  };

  for (const file of new Set(failed.map((test) => test.file))) {
    const target = path.join(root, file);
    const text = fs.readFileSync(target, "utf8");
    const wanted = failed.filter((test) => test.file === file);
    const located = new Set();

    const children = (node, ancestors) => {
      const sum = { total: 0, hit: 0, cuts: [] };
      ts.forEachChild(node, (child) => {
        const part = walk(child, ancestors);
        sum.total += part.total;
        sum.hit += part.hit;
        sum.cuts.push(...part.cuts);
      });
      return sum;
    };

    const walk = (node, ancestors) => {
      if (ts.isExpressionStatement(node) && ts.isCallExpression(node.expression)) {
        const call = node.expression;
        const name = rootName(call);
        const title = titleOf(call.arguments[0]);
        if ((name === "it" || name === "test") && title !== null && call.arguments.length > 1) {
          const trail = [...ancestors, title].map(toPattern);
          const matches = wanted.filter((test) => test.path.length === trail.length && trail.every((pattern, i) => pattern.test(test.path[i])));
          for (const match of matches) located.add(match);
          if (matches.length) removed.push(`${file}: ${title}`);
          return { total: 1, hit: matches.length ? 1 : 0, cuts: matches.length ? [node] : [] };
        }
        if (name === "describe" && title !== null) {
          const inner = children(call, [...ancestors, title]);
          return inner.total && inner.hit === inner.total ? { ...inner, cuts: [node] } : inner;
        }
        const inner = children(node, ancestors);
        return inner.hit ? { total: inner.total, hit: inner.total, cuts: [node] } : inner;
      }
      const inner = children(node, ancestors);
      if (inner.hit && ts.isIterationStatement(node, false)) return { total: inner.total, hit: inner.total, cuts: [node] };
      return inner;
    };

    const source = ts.createSourceFile(target, text, ts.ScriptTarget.Latest, true, /x$/.test(file) ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    const { cuts } = walk(source, []);
    const missing = wanted.filter((test) => !located.has(test));
    if (missing.length) throw new Error(`${file}: could not find in the source: ${missing.map((test) => test.path.join(" > ")).join(" | ")}`);
    let result = text;
    for (const node of cuts.sort((a, b) => b.pos - a.pos)) result = result.slice(0, node.getFullStart()) + result.slice(node.end);
    fs.writeFileSync(target, result);
  }
  return removed;
}
