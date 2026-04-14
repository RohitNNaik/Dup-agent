import { Command } from 'commander';
import chalk from 'chalk';
import ora from 'ora';
import { scanRepo } from '@ai-dup-code-agent/scanner';
import { consoleReporter, jsonReporter, htmlReporter } from '@ai-dup-code-agent/reporter';
import type { ScanOptions, ReporterFormat } from '@ai-dup-code-agent/types';

export const scanCommand = new Command('scan')
  .description('Scan a repository for duplicate or near-duplicate code')
  .requiredOption('-p, --path <path>', 'Path to the repository to scan')
  .option('-t, --threshold <number>', 'Similarity threshold (0–1)', '0.90')
  .option(
    '-f, --format <format>',
    'Output format: console | json | html',
    (process.env.REPORTER_FORMAT as ReporterFormat) ?? 'console'
  )
  .option('-o, --output <path>', 'Output file path (for json/html formats)')
  .option(
    '-e, --extensions <list>',
    'Comma-separated file extensions to scan',
    process.env.INCLUDE_EXTENSIONS ?? '.ts,.tsx,.js,.jsx'
  )
  .option(
    '--exclude <dirs>',
    'Comma-separated directories to exclude',
    process.env.EXCLUDE_DIRS ?? 'node_modules,dist,build,.git'
  )
  .option(
    '--provider <provider>',
    'Embedding provider: openai | local',
    (process.env.EMBEDDING_PROVIDER as 'openai' | 'local') ?? 'openai'
  )
  .action(async (opts: Record<string, unknown>) => {
    const spinner = ora(chalk.cyan('Initialising scan…')).start();

    const options: ScanOptions = {
      repoPath: opts.path as string,
      threshold: parseFloat(opts.threshold as string),
      extensions: (opts.extensions as string).split(',').map((e: string) => e.trim()),
      excludeDirs: (opts.exclude as string).split(',').map((d: string) => d.trim()),
      embeddingProvider: opts.provider as ScanOptions['embeddingProvider'],
    };

    try {
      spinner.text = chalk.cyan('Parsing & chunking source files…');
      const results = await scanRepo(options);

      spinner.succeed(chalk.green(`Scan complete — ${results.totalChunks} chunks analysed`));

      console.log(
        chalk.yellow(`\nFound ${results.clusters.length} duplicate group(s)\n`)
      );

      switch (opts.format as ReporterFormat) {
        case 'json':
          await jsonReporter(results, opts.output as string | undefined);
          break;
        case 'html':
          await htmlReporter(results, opts.output as string | undefined);
          break;
        default:
          consoleReporter(results);
      }
    } catch (err) {
      spinner.fail(chalk.red('Scan failed'));
      console.error(err);
      process.exit(1);
    }
  });
