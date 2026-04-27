import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { getRepoRoot } from './gitDiff.js';

const PRE_COMMIT_HOOK_CONTENT = `#!/bin/sh
#
# AI Dup Code Agent — Pre-commit Hook
#
# Analyses staged changes for:
#   1. Duplicate code detection (warns about similar functions)
#   2. Auto-generation of test cases for new/modified functions
#
# To skip this hook temporarily: git commit --no-verify
# To uninstall: dupcode uninstall-hooks
#

# Resolve the dupcode CLI binary
DUPCODE_BIN="$(command -v dupcode 2>/dev/null || echo "")"

if [ -n "$DUPCODE_BIN" ]; then
  echo "🤖 AI Dup Code Agent: analysing staged changes..."
  "$DUPCODE_BIN" pre-commit
  EXIT_CODE=$?
  if [ $EXIT_CODE -ne 0 ]; then
    echo "❌ Pre-commit hook failed. Fix issues above or use --no-verify to skip."
    exit $EXIT_CODE
  fi
else
  # Try running via npx / pnpm in case it's a local workspace install
  if command -v npx >/dev/null 2>&1; then
    echo "🤖 AI Dup Code Agent: analysing staged changes..."
    npx dupcode pre-commit
    EXIT_CODE=$?
    if [ $EXIT_CODE -ne 0 ]; then
      echo "❌ Pre-commit hook failed. Fix issues above or use --no-verify to skip."
      exit $EXIT_CODE
    fi
  else
    echo "⚠️  dupcode CLI not found — skipping pre-commit analysis."
    echo "   Install with: pnpm add -D @ai-dup-code-agent/cli"
  fi
fi
`;

/**
 * Install the pre-commit hook into the repository's .git/hooks directory.
 * Returns the path to the installed hook file.
 */
export function installPreCommitHook(cwd?: string): string {
  const repoRoot = getRepoRoot(cwd);
  const hooksDir = path.join(repoRoot, '.git', 'hooks');
  const hookPath = path.join(hooksDir, 'pre-commit');

  // Ensure hooks directory exists
  if (!fs.existsSync(hooksDir)) {
    fs.mkdirSync(hooksDir, { recursive: true });
  }

  // Check if a pre-commit hook already exists
  if (fs.existsSync(hookPath)) {
    const existing = fs.readFileSync(hookPath, 'utf-8');

    // If it's already our hook, skip
    if (existing.includes('AI Dup Code Agent')) {
      return hookPath;
    }

    // Backup existing hook
    const backupPath = hookPath + '.backup';
    fs.copyFileSync(hookPath, backupPath);
  }

  // Write the hook
  fs.writeFileSync(hookPath, PRE_COMMIT_HOOK_CONTENT, { mode: 0o755 });

  // Ensure it's executable
  try {
    execSync(`chmod +x "${hookPath}"`);
  } catch {
    // On Windows, chmod may not work — the mode flag above should suffice
  }

  return hookPath;
}

/**
 * Uninstall the pre-commit hook.
 * If a backup exists, restores it; otherwise removes the hook file.
 */
export function uninstallPreCommitHook(cwd?: string): boolean {
  const repoRoot = getRepoRoot(cwd);
  const hookPath = path.join(repoRoot, '.git', 'hooks', 'pre-commit');
  const backupPath = hookPath + '.backup';

  if (!fs.existsSync(hookPath)) {
    return false; // No hook to remove
  }

  const content = fs.readFileSync(hookPath, 'utf-8');
  if (!content.includes('AI Dup Code Agent')) {
    return false; // Not our hook
  }

  // Remove our hook
  fs.unlinkSync(hookPath);

  // Restore backup if it exists
  if (fs.existsSync(backupPath)) {
    fs.renameSync(backupPath, hookPath);
    try {
      execSync(`chmod +x "${hookPath}"`);
    } catch {
      // Windows fallback
    }
  }

  return true;
}

/**
 * Check if the pre-commit hook is installed.
 */
export function isHookInstalled(cwd?: string): boolean {
  try {
    const repoRoot = getRepoRoot(cwd);
    const hookPath = path.join(repoRoot, '.git', 'hooks', 'pre-commit');

    if (!fs.existsSync(hookPath)) return false;

    const content = fs.readFileSync(hookPath, 'utf-8');
    return content.includes('AI Dup Code Agent');
  } catch {
    return false;
  }
}
