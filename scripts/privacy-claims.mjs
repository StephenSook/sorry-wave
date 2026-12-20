// The privacy page's sentences, each checked against what it rests on (check-claims.mjs, rule 6).
// scripts/privacy-evidence.json holds one entry per line of src/routes/pages/PrivacyPage.tsx, in
// the page's order. Each entry has one or more proofs:
//   { file, has }               the text must be in the file; any run of whitespace matches any other
//   { absent, in, minFiles }    the pattern must be in no shipped file under these paths, and at
//                               least minFiles files must have been read, so an empty walk fails
//   { says, read, quote }       a company's own words about its service, with the day they were read
//   { measured, read }          a reading of the running system, with the day it was taken
// A vendor's words and a reading cannot be checked from this repository, so a line may not rest on
// them alone unless it says so in ONLY_READ.
import ts from "typescript";

export const PRIVACY_PAGE = "src/routes/pages/PrivacyPage.tsx";
export const PRIVACY_EVIDENCE = "scripts/privacy-evidence.json";
/** Fewest sentences the page may hold before the read counts as broken. */
const MIN_LINES = 30;

/** Lines with nothing in the code to cite. Each is a fact about something outside it. */
const ONLY_READ = ["One private copy of the database"];

const flat = (text) => text.replace(/\s+/g, " ");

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

function proofProblem(proof, files) {
  if (typeof proof.has === "string") {
    if (proof.has.trim() === "") return "cites an empty text";
    const text = files.get(proof.file);
    if (text === undefined) return `cites ${proof.file}, which is not a tracked file`;
    return flat(text).includes(flat(proof.has))
      ? null
      : `${proof.file} no longer has "${proof.has}"`;
  }
  if (typeof proof.absent === "string") {
    const pattern = new RegExp(proof.absent, "i");
    const walked = [...files].filter(
      ([f]) =>
        proof.in.some((p) => f === p || f.startsWith(`${p}/`)) &&
        !/\.test\.[a-z]+$/.test(f) &&
        !/\/(?:test|_generated)\//.test(f),
    );
    if (!(proof.minFiles > 0) || walked.length < proof.minFiles)
      return `read ${walked.length} files for /${proof.absent}/, expected at least ${proof.minFiles}`;
    const hit = walked.find(([, text]) => pattern.test(text));
    return hit ? `${hit[0]} has /${proof.absent}/` : null;
  }
  const dated = /^\d{4}-\d{2}-\d{2}$/.test(proof.read ?? "");
  if (proof.says) return dated && proof.quote ? null : "quotes a company with no day or no quote";
  if (proof.measured) return dated ? null : "gives a reading with no day";
  return "has a proof of an unknown kind";
}

/** `files` maps each tracked text file to its text. */
export function privacyProblems(pageSource, evidence, files) {
  const { lines, problems } = privacyLines(pageSource);
  if (lines.length < MIN_LINES)
    problems.push(`${lines.length} sentences read, expected at least ${MIN_LINES}`);
  const known = new Map(evidence.map((entry) => [entry.line, entry.proof]));
  if (known.size !== evidence.length) problems.push("two entries are for the same sentence");
  for (const line of lines) {
    const name = `"${line.slice(0, 60)}..."`;
    const proofs = known.get(line);
    if (!proofs?.length) {
      problems.push(`${name} has no proof in ${PRIVACY_EVIDENCE}`);
      continue;
    }
    for (const proof of proofs) {
      const problem = proofProblem(proof, files);
      if (problem) problems.push(`${name}: ${problem}`);
    }
    const inCode = proofs.some((p) => p.has !== undefined || p.absent !== undefined);
    if (!inCode && !ONLY_READ.some((start) => line.startsWith(start)))
      problems.push(`${name} rests on no code`);
  }
  for (const line of known.keys())
    if (!lines.includes(line))
      problems.push(`an entry's sentence is not on the page: "${line.slice(0, 60)}..."`);
  return { problems, lines: lines.length };
}
