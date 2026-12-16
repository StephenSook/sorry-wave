import { ESLint } from "eslint";

// Keep ESLint's normal diagnostics and let the CLI enforce --max-warnings.
export default async function format(results) {
  const stylish = await new ESLint().loadFormatter("stylish");
  return `${await stylish.format(results)}lint: ${results.length} files checked.\n`;
}
