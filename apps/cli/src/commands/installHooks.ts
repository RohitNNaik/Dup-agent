import { Command } from 'commander';
import chalk from 'chalk';
import { installPreCommitHook, uninstallPreCommitHook, isHookInstalled } from '@ai-dup-code-agent/git-hooks/install';

export const installHooksCommand = new Command('install-hooks')
  .description('Install the AI Dup Code Agent pre-commit git hook')
  .action(() => {
    try {
      if (isHookInstalled()) {
        console.log(chalk.yellow('ℹ️  Pre-commit hook is already installed.'));
        return;
      }

      const hookPath = installPreCommitHook();
      console.log(chalk.green('✅ Pre-commit hook installed successfully!'));
      console.log(chalk.dim(`   Location: ${hookPath}`));
      console.log('');
      console.log(chalk.cyan('What happens on each commit:'));
      console.log(chalk.dim('  1. Staged files are analysed for changed functions'));
      console.log(chalk.dim('  2. Duplicate code detection runs on the changes'));
      console.log(chalk.dim('  3. Test cases are auto-generated for new/modified functions'));
      console.log(chalk.dim('  4. Generated test files are auto-staged'));
      console.log('');
      console.log(chalk.dim('To skip temporarily: git commit --no-verify'));
      console.log(chalk.dim('To uninstall: dupcode uninstall-hooks'));
    } catch (err) {
      console.error(chalk.red('Failed to install hook:'), err);
      process.exit(1);
    }
  });

export const uninstallHooksCommand = new Command('uninstall-hooks')
  .description('Remove the AI Dup Code Agent pre-commit git hook')
  .action(() => {
    try {
      const removed = uninstallPreCommitHook();
      if (removed) {
        console.log(chalk.green('✅ Pre-commit hook removed successfully.'));
      } else {
        console.log(chalk.yellow('ℹ️  No AI Dup Code Agent hook found to remove.'));
      }
    } catch (err) {
      console.error(chalk.red('Failed to uninstall hook:'), err);
      process.exit(1);
    }
  });
