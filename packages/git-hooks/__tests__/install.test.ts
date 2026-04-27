import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import os from 'node:os';
import {
  installPreCommitHook,
  uninstallPreCommitHook,
  isHookInstalled,
} from '../src/install.js';

// ─── Install / Uninstall tests ──────────────────────────────────────────────

let tmpDir: string;
let originalCwd: string;

function createTempGitRepo(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hook-test-'));
  execSync('git init', { cwd: dir, stdio: 'ignore' });
  fs.writeFileSync(path.join(dir, 'README.md'), '# Test');
  execSync('git add .', { cwd: dir, stdio: 'ignore' });
  execSync('git commit -m "init" --allow-empty', { cwd: dir, stdio: 'ignore' });
  return dir;
}

before(() => {
  tmpDir = createTempGitRepo();
  originalCwd = process.cwd();
  process.chdir(tmpDir);
});

after(() => {
  process.chdir(originalCwd);
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe('installPreCommitHook', () => {
  it('should create a pre-commit hook file', () => {
    const hookPath = installPreCommitHook(tmpDir);
    assert.ok(fs.existsSync(hookPath));
  });

  it('should write hook content that includes AI Dup Code Agent marker', () => {
    const hookPath = installPreCommitHook(tmpDir);
    const content = fs.readFileSync(hookPath, 'utf-8');
    assert.ok(content.includes('AI Dup Code Agent'));
  });

  it('should write an executable file (starts with shebang)', () => {
    const hookPath = installPreCommitHook(tmpDir);
    const content = fs.readFileSync(hookPath, 'utf-8');
    assert.ok(content.startsWith('#!/bin/sh'));
  });

  it('should not overwrite if already installed (idempotent)', () => {
    installPreCommitHook(tmpDir);
    const firstContent = fs.readFileSync(
      path.join(tmpDir, '.git', 'hooks', 'pre-commit'),
      'utf-8'
    );

    installPreCommitHook(tmpDir);
    const secondContent = fs.readFileSync(
      path.join(tmpDir, '.git', 'hooks', 'pre-commit'),
      'utf-8'
    );

    assert.strictEqual(firstContent, secondContent);
  });

  it('should backup existing non-dupcode hooks', () => {
    // Cleanup first
    const hooksDir = path.join(tmpDir, '.git', 'hooks');
    const hookPath = path.join(hooksDir, 'pre-commit');
    const backupPath = hookPath + '.backup';
    if (fs.existsSync(hookPath)) fs.unlinkSync(hookPath);
    if (fs.existsSync(backupPath)) fs.unlinkSync(backupPath);

    // Write a pre-existing hook
    fs.writeFileSync(hookPath, '#!/bin/sh\necho "other hook"', { mode: 0o755 });

    installPreCommitHook(tmpDir);

    assert.ok(fs.existsSync(backupPath));
    const backup = fs.readFileSync(backupPath, 'utf-8');
    assert.ok(backup.includes('other hook'));

    // Cleanup backup
    if (fs.existsSync(backupPath)) fs.unlinkSync(backupPath);
  });
});

describe('uninstallPreCommitHook', () => {
  it('should remove the installed hook', () => {
    // Ensure clean state
    const hookPath = path.join(tmpDir, '.git', 'hooks', 'pre-commit');
    if (fs.existsSync(hookPath)) fs.unlinkSync(hookPath);

    installPreCommitHook(tmpDir);
    assert.strictEqual(isHookInstalled(tmpDir), true);

    const removed = uninstallPreCommitHook(tmpDir);
    assert.strictEqual(removed, true);
    assert.strictEqual(isHookInstalled(tmpDir), false);
  });

  it('should restore backed-up hook after uninstall', () => {
    const hooksDir = path.join(tmpDir, '.git', 'hooks');
    const hookPath = path.join(hooksDir, 'pre-commit');
    const backupPath = hookPath + '.backup';
    if (fs.existsSync(hookPath)) fs.unlinkSync(hookPath);
    if (fs.existsSync(backupPath)) fs.unlinkSync(backupPath);

    // Write a pre-existing hook, then install ours
    fs.writeFileSync(hookPath, '#!/bin/sh\necho "original"', { mode: 0o755 });
    installPreCommitHook(tmpDir);

    // Uninstall ours
    uninstallPreCommitHook(tmpDir);

    // Original should be restored
    const content = fs.readFileSync(hookPath, 'utf-8');
    assert.ok(content.includes('original'));

    fs.unlinkSync(hookPath);
  });

  it('should return false if no hook is installed', () => {
    const hookPath = path.join(tmpDir, '.git', 'hooks', 'pre-commit');
    if (fs.existsSync(hookPath)) fs.unlinkSync(hookPath);

    const removed = uninstallPreCommitHook(tmpDir);
    assert.strictEqual(removed, false);
  });

  it('should return false if hook is not ours', () => {
    const hookPath = path.join(tmpDir, '.git', 'hooks', 'pre-commit');
    fs.writeFileSync(hookPath, '#!/bin/sh\necho "someone else"', { mode: 0o755 });

    const removed = uninstallPreCommitHook(tmpDir);
    assert.strictEqual(removed, false);

    fs.unlinkSync(hookPath);
  });
});

describe('isHookInstalled', () => {
  it('should return false when no hook exists', () => {
    const hookPath = path.join(tmpDir, '.git', 'hooks', 'pre-commit');
    if (fs.existsSync(hookPath)) fs.unlinkSync(hookPath);

    assert.strictEqual(isHookInstalled(tmpDir), false);
  });

  it('should return true after installation', () => {
    const hookPath = path.join(tmpDir, '.git', 'hooks', 'pre-commit');
    if (fs.existsSync(hookPath)) fs.unlinkSync(hookPath);

    installPreCommitHook(tmpDir);
    assert.strictEqual(isHookInstalled(tmpDir), true);
  });

  it('should return false for non-dupcode hooks', () => {
    const hookPath = path.join(tmpDir, '.git', 'hooks', 'pre-commit');
    if (fs.existsSync(hookPath)) fs.unlinkSync(hookPath);

    fs.writeFileSync(hookPath, '#!/bin/sh\necho "other"');
    assert.strictEqual(isHookInstalled(tmpDir), false);

    fs.unlinkSync(hookPath);
  });
});
