// Missing files and failed reads are input errors. Keep the path and fail the command.
export function runCheck(name, check) {
  try {
    process.exitCode = check() ?? 0;
  } catch (error) {
    console.error(`${name}: ${error.message}`);
    process.exitCode = 1;
  }
}
