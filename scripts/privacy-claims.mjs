// The privacy page's sentences, each checked against what it rests on (check-claims.mjs, rule 6).
// scripts/privacy-evidence.json holds one entry per line of src/routes/pages/PrivacyPage.tsx, in
// the page's order. Each entry has one or more proofs:
//   { file, has }               the text must be in the file's code, not in a whole-line comment
//                               and not on the privacy page itself; any run of whitespace
//                               matches any other
//   { absent, in, minFiles }    the pattern must be in no shipped file under these paths. At least
//                               minFiles files, and one under each path, must have been read, so
//                               an empty walk fails
//   { says, read, quote }       a company's own words about its service, with the day they were read
//   { measured, read }          a reading of the running system, with the day it was taken
// A vendor's words and a reading cannot be checked from this repository, so a line may rest on
// them alone only when its entry says why in `outside`. A document is no proof of what code does.
// The check shows that the cited code is still there. It does not show that the code does what the
// sentence says: a person reads that.
import ts from "typescript";

export const PRIVACY_PAGE = "src/routes/pages/PrivacyPage.tsx";
export const PRIVACY_EVIDENCE = "scripts/privacy-evidence.json";
/** Fewest sentences the page may hold before the read counts as broken. */
const MIN_LINES = 30;

const flat = (text) => text.replace(/\s+/g, " ");

const CODE = /\.(?:[cm]?[jt]sx?|swift|kt|xml)$/;
const isTest = (file) =>
  /\.(?:test|spec)\.[a-z]+$/.test(file) || /\/(?:test|_generated)\//.test(file);

/** A code file's text without the comments that start a line, and without XML comments. */
const codeOf = (text) =>
  text
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/^[ \t]*\{?\s*\/\*[\s\S]*?\*\/\s*\}?/gm, "")
    .replace(/^[ \t]*\/\/.*$/gm, "");

/** A day that exists and is not in the future, written as YYYY-MM-DD. */
const isDay = (day) =>
  /^\d{4}-\d{2}-\d{2}$/.test(day ?? "") &&
  new Date(`${day}T00:00:00Z`).toJSON()?.startsWith(day) === true &&
  day <= new Date().toJSON().slice(0, 10);

/** Every string in a `lines: [...]` list of the page, in order. Other shapes are a problem. */
export function privacyLines(source) {
  const file = ts.createSourceFile(
    "page.tsx",
    source,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  const lines = [];
  const problems = [];
  const visit = (node) => {
    if (ts.isPropertyAssignment(node) && node.name.getText(file) === "lines") {
      if (!ts.isArrayLiteralExpression(node.initializer))
        problems.push("a lines list is not a plain list");
      else
        for (const item of node.initializer.elements) {
          if (ts.isStringLiteral(item) || ts.isNoSubstitutionTemplateLiteral(item))
            lines.push(item.text);
          else problems.push(`a line is not a plain string: ${item.getText(file).slice(0, 60)}`);
        }
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return { lines, problems };
}

const KINDS = ["has", "absent", "says", "measured"];

function proofProblem(proof, files) {
  const kinds = KINDS.filter((kind) => kind in proof);
  if (kinds.length !== 1 || typeof proof[kinds[0]] !== "string")
    return "has a proof of an unknown kind";
  if (proof[kinds[0]].trim() === "") return "cites an empty text";
  if (kinds[0] === "has") {
    const text = files.get(proof.file);
    if (text === undefined) return `cites ${proof.file}, which is not a tracked file`;
    if (!CODE.test(proof.file) || isTest(proof.file) || proof.file === PRIVACY_PAGE)
      return `cites ${proof.file}, which is not code`;
    return flat(codeOf(text)).includes(flat(proof.has))
      ? null
      : `${proof.file} no longer has "${proof.has}"`;
  }
  if (kinds[0] === "absent") {
    const pattern = new RegExp(proof.absent, "i");
    const under = (path) => (f) => f === path || f.startsWith(`${path}/`);
    const shipped = [...files].filter(([f]) => !isTest(f));
    const walked = shipped.filter(([f]) => proof.in.some((path) => under(path)(f)));
    if (!(proof.minFiles > 0) || walked.length < proof.minFiles)
      return `read ${walked.length} files for /${proof.absent}/, expected at least ${proof.minFiles}`;
    const empty = proof.in.find((path) => !shipped.some(([f]) => under(path)(f)));
    if (empty !== undefined) return `read no file under ${empty} for /${proof.absent}/`;
    const hit = walked.find(([, text]) => pattern.test(text));
    return hit ? `${hit[0]} has /${proof.absent}/` : null;
  }
  if (kinds[0] === "says")
    return isDay(proof.read) && proof.quote?.trim()
      ? null
      : "quotes a company with no day or no quote";
  return isDay(proof.read) ? null : "gives a reading with no day";
}

/** `files` maps each tracked text file to its text. */
export function privacyProblems(pageSource, evidence, files) {
  const { lines, problems } = privacyLines(pageSource);
  if (lines.length < MIN_LINES)
    problems.push(`${lines.length} sentences read, expected at least ${MIN_LINES}`);
  if (new Set(lines).size !== lines.length) problems.push("the page says one sentence twice");
  const known = new Map(evidence.map((entry) => [entry.line, entry]));
  if (known.size !== evidence.length) problems.push("two entries are for the same sentence");
  for (const line of lines) {
    const name = `"${line.slice(0, 60)}..."`;
    const { proof: proofs, outside } = known.get(line) ?? {};
    if (!proofs?.length) {
      problems.push(`${name} has no proof in ${PRIVACY_EVIDENCE}`);
      continue;
    }
    for (const proof of proofs) {
      const problem = proofProblem(proof, files);
      if (problem) problems.push(`${name}: ${problem}`);
    }
    const inCode = proofs.some((p) => "has" in p || "absent" in p);
    if (!inCode && !outside?.trim()) problems.push(`${name} rests on no code`);
  }
  for (const line of known.keys())
    if (!lines.includes(line))
      problems.push(`an entry's sentence is not on the page: "${line.slice(0, 60)}..."`);
  return { problems, lines: lines.length };
}
