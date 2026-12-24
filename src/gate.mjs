import path from "node:path";
import { pathToFileURL } from "node:url";

class Refused extends Error {}
const refuse = (why) => { throw new Refused(why); };

export function parse(command) {
  const segments = [[]];
  let word = null;
  const add = (text, special = false) => {
    word ??= { text: "", quoted: false, glob: false };
    word.text += text;
    if (special) word.glob = true;
  };
  const endWord = () => { if (word) segments.at(-1).push(word); word = null; };
  const endSegment = () => { endWord(); segments.push([]); };

  for (let i = 0; i < command.length; i++) {
    const char = command[i];
    const rest = command.slice(i);
    if (char === "'") {
      const end = command.indexOf("'", i + 1);
      if (end < 0) refuse("unclosed quote");
      add(command.slice(i + 1, end));
      word.quoted = true;
      i = end;
    } else if (char === '"') {
      add("");
      word.quoted = true;
      for (i++; command[i] !== '"'; i++) {
        if (i >= command.length) refuse("unclosed quote");
        if (command[i] === "`") refuse("command substitution");
        if (command[i] === "$" && !/[\s"|)\\]/.test(command[i + 1] ?? "")) refuse("variables");
        if (command[i] === "\\" && '"\\$`'.includes(command[i + 1])) i++;
        add(command[i]);
      }
    } else if (char === "\\") {
      if (command[i + 1] === undefined || command[i + 1] === "\n") refuse("line continuation");
      add(command[++i]);
      word.quoted = true;
    } else if (!word && /^(2>&1|[12]?>\s?\/dev\/null)(?=[\s;|&]|$)/.test(rest)) {
      i += rest.match(/^(2>&1|[12]?>\s?\/dev\/null)/)[0].length - 1;
    } else if (/^(&&|\|\|)/.test(rest)) {
      endSegment();
      i++;
    } else if (char === ";" || char === "|" || char === "\n") {
      endSegment();
    } else if (/\s/.test(char)) {
      endWord();
    } else if ("&<>`$(){}".includes(char)) {
      refuse(`unquoted ${char}`);
    } else if (!word && "#~!".includes(char)) {
      refuse(`unquoted ${char}`);
    } else {
      add(char, "*?[".includes(char));
    }
  }
  endWord();
  return segments.filter((segment) => segment.length);
}

const isFlag = (word) => word.text.startsWith("-") && word.text !== "-";
const anyFlag = (words, pattern) => words.some((word) => isFlag(word) && pattern.test(word.text));

function checkPath(word, workspace) {
  const { text, glob } = word;
  const value = isFlag(word) ? text.slice(Math.max(text.indexOf("="), text.search(/\//) - 1, 0) + 1) : text;
  if (text.split(/[/=]/).includes("..") || (isFlag(word) && text.includes("../"))) refuse("paths outside the project");
  if (glob && /(^|[/=])\.[^/]*[*?[]/.test(text)) refuse("patterns that can match the parent folder");
  if (isFlag(word) ? /^-[^-/]*\/|=\//.test(text) : value.startsWith("/")) {
    const target = path.normalize(isFlag(word) ? text.slice(text.indexOf("/")) : value);
    if (target !== workspace && !target.startsWith(workspace + path.sep)) refuse("paths outside the project");
  }
}

const COMMANDS = {
  ls: null, cat: null, wc: null, diff: null, nl: null, pwd: null, head: null, cut: null, basename: null, dirname: null, true: null,
  echo: "text", printf: "text", tr: "text",
  tail: (args) => { if (anyFlag(args, /^-[^-]*[fF]|^--(f|r)/)) refuse("tail -f"); },
  sort: (args) => { if (anyFlag(args, /^-[^-]*[oT]|^--(o|c|t|f)/)) refuse("this sort option"); },
  uniq: (args) => { if (args.some((word) => !isFlag(word))) refuse("uniq with a file"); },
  find: (args) => { if (args.some((word) => /^-(exec|ok|delete|fprint|fls|files0)/.test(word.text))) refuse("this find option"); },
  sed: (args) => {
    const [first, script, ...files] = args;
    if (first?.text !== "-n" || !/^[\d,$p; ]+$/.test(script?.text ?? "") || files.some(isFlag)) refuse("sed other than sed -n 'A,Bp' FILE");
  },
  cd: (args) => { if (args.length !== 1 || isFlag(args[0]) || args[0].text === "-" || args[0].glob) refuse("this cd"); },
};

function checkSegment([command, ...args], workspace) {
  const name = command.text;
  if (name === "./check" || name === path.join(workspace, "check")) {
    if (args.length) refuse("./check with arguments");
    return;
  }
  if (command.quoted || command.glob) refuse("quoted command names");
  if (name === "grep") {
    const explicit = anyFlag(args, /^-[^-]*[ef]|^--(r|f)/);
    const pattern = explicit ? null : args.find((word) => !isFlag(word));
    const patterns = new Set([pattern, ...args.filter((_, i) => args[i - 1]?.text === "-e")]);
    for (const word of args) if (!patterns.has(word)) checkPath(word, workspace);
    return;
  }
  if (!Object.hasOwn(COMMANDS, name)) refuse(name);
  if (COMMANDS[name] === "text") return;
  COMMANDS[name]?.(args);
  for (const word of name === "sed" ? args.slice(2) : args) checkPath(word, workspace);
}

export function decide(command, workspace) {
  try {
    const segments = parse(command);
    if (!segments.length) refuse("empty command");
    for (const segment of segments) checkSegment(segment, workspace);
    return { ok: true };
  } catch (error) {
    return { ok: false, why: error instanceof Refused ? error.message : "could not read the command" };
  }
}

export const REFUSAL = "Only this command was refused";

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  let input = "";
  process.stdin.on("data", (data) => (input += data));
  process.stdin.on("end", () => {
    let result = { ok: false, why: "could not read the request" };
    try { result = decide(JSON.parse(input).tool_input.command, process.argv[2]); } catch {}
    if (!result.ok) console.error(`${REFUSAL} (not allowed: ${result.why}). Bash still works for read-only commands and ./check. Use Edit and Write to change files.`);
    process.exitCode = result.ok ? 0 : 2;
  });
}
