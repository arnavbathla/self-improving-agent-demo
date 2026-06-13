import { runDemo } from "./demo.js";

const HELP = `Enterprise Self-Improvement Infrastructure

Usage:
  pnpm self-improve <command>

Commands:
  demo     Run the full self-improvement proof (run1 fails -> learn -> promote ->
           run2 improves) plus the foundation-model-upgrade routing demo.
  help     Show this help.
`;

async function main(): Promise<void> {
  const cmd = process.argv[2] ?? "help";
  switch (cmd) {
    case "demo":
      await runDemo();
      break;
    case "help":
    case "--help":
    case "-h":
      console.log(HELP);
      break;
    default:
      console.error(`Unknown command: ${cmd}\n`);
      console.log(HELP);
      process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
