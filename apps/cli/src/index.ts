#!/usr/bin/env node
import 'dotenv/config';
import { Command } from 'commander';
import { scanCommand } from './commands/scan.js';
import { preCommitCommand } from './commands/preCommit.js';
import { installHooksCommand, uninstallHooksCommand } from './commands/installHooks.js';
import { scanRepoForDuplicates } from "@ai-dup-code-agent/scanner";
import { printResults } from "@ai-dup-code-agent/reporter";

const program = new Command();

program
  .name('dupcode')
  .description('🤖 AI-powered duplicate code detection agent')
  .version('0.1.0');

program.addCommand(scanCommand);
program.addCommand(preCommitCommand);
program.addCommand(installHooksCommand);
program.addCommand(uninstallHooksCommand);

program.parse(process.argv);

async function main() {
  const targetPath = process.argv[2] || process.cwd();

  console.log(`🔍 Scanning: ${targetPath}\n`);

  const results = await scanRepoForDuplicates(targetPath);

  printResults(results);
}
