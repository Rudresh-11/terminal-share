const { program } = require("commander");
const { version } = require("../package.json");

function setupCLI() {
  program
    .name("termirror")
    .description("Minimal collaborative terminal sharing — share your terminal session with a URL")
    // Read from package.json so `termirror --version` cannot drift from what was published.
    .version(version)
    .option("-r, --read-only", "nobody can type, not even people the host would allow")
    .option("--allow-typing", "let everyone with the invite link type, without asking the host")
    .option("--debug", "enable verbose debug logs (socket events, resize, raw data info)")
    .option("--relay <url>", "override the default relay server URL (e.g. http://localhost:3001)")
    .option("--frontend <url>", "override the viewer URL shown on screen (defaults to following --relay)")
    .addHelpText("after", `
Examples:
  $ termirror                          start a session with default relay
  $ termirror --read-only              share a watch-only session
  $ termirror --allow-typing           let everyone you invite type straight away
  $ termirror --relay http://localhost:3001   use a custom relay server
  $ termirror --debug                  start with verbose debug logging

Environment variables:
  SITE_URL      relay server URL (overridden by --relay)
  FRONTEND_URL  viewer URL shown on screen (overridden by --frontend)
  SHELL         shell to spawn (default: bash)

How it works:
  1. Run termirror and open your host link in a browser. Keep that link to yourself
  2. Send the invite link to the people you want to join
  3. They watch live, and can ask you to let them type
  4. Allow typing, remove people or lock the session from the People and Settings tabs
  5. Press Ctrl+C to end the session
`);

  program.parse();
  program.showHelpAfterError();
  return program.opts();
}

module.exports = {
  setupCLI,
};
