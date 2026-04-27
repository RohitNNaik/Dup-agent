import { Command } from 'commander';
import chalk from 'chalk';
import ora from 'ora';
import { runPreCommitHook } from '@ai-dup-code-agent/git-hooks';
import type { PreCommitOptions } from '@ai-dup-code-agent/git-hooks';

export const preCommitCommand = new Command('pre-commit')
  .description('Analyse staged changes for duplicates and auto-generate tests')
  .option('-t, --threshold <number>', 'Similarity threshold (0–1)', '0.72')
  .option(
    '--provider <provider>',
    'Embedding provider: openai | local',
    'local'
  )
  .option(
    '-e, --extensions <list>',
    'Comma-separated file extensions to analyse',
    '.ts,.tsx,.js,.jsx'
  )
  .option('--no-tests', 'Skip auto-generation of test cases')
  .option('--no-auto-stage', 'Do not auto-stage generated test files')
  .option('--block', 'Block commit if duplicates are found', false)
  .action(async (opts: Record<string, unknown>) => {
    const spinner = ora(chalk.cyan('🤖 Analysing staged changes…')).start();

    const options: PreCommitOptions = {
      threshold: parseFloat(opts.threshold as string),
      embeddingProvider: opts.provider as PreCommitOptions['embeddingProvider'],
      extensions: (opts.extensions as string).split(',').map((e: string) => e.trim()),
      generateTests: opts.tests !== false,
      autoStageTests: opts.autoStage !== false,
      blockOnDuplicates: opts.block as boolean,
    };

    try {
      const result = await runPreCommitHook(options);

      if (result.passed) {
        spinner.succeed(chalk.green('Pre-commit analysis complete'));
      } else {
        spinner.fail(chalk.red('Pre-commit check failed'));
      }

      // Print all messages
      for (const msg of result.messages) {
        console.log(msg);
      }

      // Summary
      console.log('');
      console.log(chalk.dim('─'.repeat(50)));
      console.log(
        chalk.dim('Files: ') + result.stagedFiles.length +
        chalk.dim(' │ Functions: ') + result.changedFunctions.length +
        chalk.dim(' │ Duplicates: ') + result.duplicates.length +
        chalk.dim(' │ Tests: ') + result.testResults.filter((r) => r.testsAdded).length
      );
      console.log(chalk.dim('─'.repeat(50)));

      if (!result.passed) {
        process.exit(1);
      }
    } catch (err) {
      spinner.fail(chalk.red('Pre-commit analysis failed'));
      console.error(err);
      process.exit(1);
    }
  });
