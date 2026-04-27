import * as vscode from 'vscode';
import { execSync } from 'node:child_process';
import path from 'node:path';
import { DupCodeStatusBar } from './statusBar';
import { DupCodeDiagnostics } from './diagnostics';
import { ScannerManager } from './scanner';
import { DupCodeLensProvider } from './codeLens';
import { Logger } from './logger';
import { SecretStore } from './secretStore';
import { ScanCache } from './cache';
import { debounce } from './debounce';
import {
  isAutoScanEnabled, getScanDelay, getWatchedExtensions, getTestGenOptions,
  isAutoTestOnCommitEnabled, isAutoTestOnSaveEnabled,
} from './settings';
import { TestGenManager } from './testGenManager';

import type { CodeChunk, ScanResult } from '@ai-dup-code-agent/types';
import type { DuplicateTarget } from './codeLens';

// ── Module-level references kept for deactivation cleanup ──────────────────────
let scanner: ScannerManager | undefined;
let testGen: TestGenManager | undefined;
let debouncedScan: { call: () => void; cancel: () => void } | undefined;

// ─────────────────────────────────────────────────────────────────────────────
export function activate(context: vscode.ExtensionContext): void {

  // ── Singletons ──────────────────────────────────────────────────────────────
  const log         = new Logger();
  const secrets     = new SecretStore(context.secrets);
  const statusBar   = new DupCodeStatusBar();
  const diagnostics = new DupCodeDiagnostics();
  const lensProvider = new DupCodeLensProvider();
  const cache       = new ScanCache();
  scanner           = new ScannerManager(log);
  testGen            = new TestGenManager(log);

  context.subscriptions.push(log, statusBar, diagnostics, lensProvider);

  // ── CodeLens — inline "⚠ N duplicates" above flagged functions ──────────────
  context.subscriptions.push(
    vscode.languages.registerCodeLensProvider(
      [
        { language: 'typescript' },
        { language: 'javascript' },
        { language: 'typescriptreact' },
        { language: 'javascriptreact' },
      ],
      lensProvider
    )
  );

  // ── Restore last scan from previous session (avoids blank state on reload) ───
  const restored = cache.restore(context.globalState);
  if (restored) {
    log.info(
      `Restored session results — ${restored.pairs.length} pair(s) ` +
      `from ${new Date(restored.scannedAt).toLocaleTimeString()}.`
    );
    diagnostics.publish(restored);
    lensProvider.update(restored);
    statusBar.setDone(restored.pairs.length, restored.clusters.length);
  }

  // ── Last pair count — used to suppress repeat toast notifications ────────────
  let lastPairCount = restored?.pairs.length ?? -1;

  // ── Core scan runner ────────────────────────────────────────────────────────
  async function runScan(opts: { manual?: boolean } = {}): Promise<void> {
    const folder = vscode.workspace.workspaceFolders?.[0];
    if (!folder) {
      log.warn('No workspace folder open — scan skipped.');
      return;
    }

    // Cancel any in-flight scan before starting a new one
    scanner!.cancel();
    statusBar.setScanning();

    // Resolve API key: SecretStorage first, then legacy plaintext setting
    const secretKey = await secrets.getApiKey();
    if (secretKey) {
      process.env['OPENAI_API_KEY'] = secretKey;
    }

    // Offer one-time migration if the key is still in plaintext settings
    const legacyKey = vscode.workspace
      .getConfiguration('aiDupCode')
      .get<string>('openaiApiKey', '');
    if (legacyKey && !secretKey) {
      const migrated = context.globalState.get<boolean>('apiKeyMigrated');
      if (!migrated) {
        context.globalState.update('apiKeyMigrated', true);
        vscode.window
          .showWarningMessage(
            'DupCode: Your OpenAI API key is in settings.json (plaintext). Move it to secure storage?',
            'Secure it now',
            'Dismiss'
          )
          .then(async (action) => {
            if (action === 'Secure it now') {
              await vscode.commands.executeCommand('aiDupCode.setApiKey');
            }
          });
      }
    }

    log.info(`Scan requested. Workspace: ${folder.uri.fsPath}`);

    let result: ScanResult | undefined;

    try {
      await vscode.window.withProgress(
        {
          location: vscode.ProgressLocation.Window,
          title: '$(sync~spin) DupCode: Scanning…',
          cancellable: true,
        },
        async (_progress, token) => {
          // Wire VS Code cancellation token → our scanner cancel flag
          token.onCancellationRequested(() => {
            log.info('Scan cancelled by user.');
            scanner!.cancel();
          });
          result = await scanner!.runScan(folder.uri.fsPath);
        }
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      log.error('Scan failed:', err);
      statusBar.setError(message);

      if (message.includes('OPENAI_API_KEY') || message.includes('api key')) {
        vscode.window
          .showWarningMessage(
            'DupCode: OpenAI API key missing. Use "Set API Key" or switch provider to "local".',
            'Set API Key',
            'Open Settings'
          )
          .then(async (action) => {
            if (action === 'Set API Key') {
              await vscode.commands.executeCommand('aiDupCode.setApiKey');
            } else if (action === 'Open Settings') {
              vscode.commands.executeCommand('workbench.action.openSettings', 'aiDupCode');
            }
          });
      } else {
        const errMsg = `DupCode scan failed: ${message}`;
        vscode.window
          .showErrorMessage(errMsg, 'Show Log')
          .then((action) => {
            if (action === 'Show Log') log.show();
          });
      }
      return;
    }

    // Cancelled before completion → result is undefined or an empty shell
    if (!result || result.totalChunks === 0 && result.pairs.length === 0 && scanner!['cancelled']) {
      statusBar.setIdle();
      return;
    }

    // Publish fresh results
    diagnostics.publish(result);
    lensProvider.update(result);
    statusBar.setDone(result.pairs.length, result.clusters.length);
    cache.set(result, context.globalState);

    // ── Toast notifications — only on manual scan, or when duplicate count changes
    const pairCount = result.pairs.length;
    const countChanged = pairCount !== lastPairCount;

    if (opts.manual || countChanged) {
      lastPairCount = pairCount;

      if (pairCount > 0) {
        vscode.window
          .showWarningMessage(
            `DupCode: Found ${pairCount} duplicate pair(s) across ${result.clusters.length} group(s).`,
            'Show Problems',
            'Show Log'
          )
          .then((action) => {
            if (action === 'Show Problems') {
              vscode.commands.executeCommand('workbench.actions.view.problems');
            } else if (action === 'Show Log') {
              log.show();
            }
          });
      } else if (opts.manual) {
        vscode.window.showInformationMessage('DupCode: No duplicate code found — workspace is clean ✓');
      }
    }
  }

  // ── Debounced auto-scan trigger ─────────────────────────────────────────────
  function makeDebouncedScan(): typeof debouncedScan {
    return debounce(() => runScan({ manual: false }), getScanDelay());
  }
  debouncedScan = makeDebouncedScan();

  // ── Commands ────────────────────────────────────────────────────────────────
  context.subscriptions.push(

    // Manual scan (bypass debounce, fire immediately, show toast regardless)
    vscode.commands.registerCommand('aiDupCode.scan', () => {
      debouncedScan?.cancel();
      runScan({ manual: true });
    }),

    // Clear all warnings, lenses, and cached results
    vscode.commands.registerCommand('aiDupCode.clear', () => {
      debouncedScan?.cancel();
      scanner?.cancel();
      diagnostics.clear();
      lensProvider.clear();
      cache.clear(context.globalState);
      statusBar.setIdle();
      lastPairCount = -1;
      log.info('All duplicate warnings cleared.');
    }),

    // Show the output channel log
    vscode.commands.registerCommand('aiDupCode.showLog', () => {
      log.show();
    }),

    // Securely store / update the OpenAI API key via SecretStorage
    vscode.commands.registerCommand('aiDupCode.setApiKey', async () => {
      const existing = await secrets.getApiKey();
      const input = await vscode.window.showInputBox({
        title: 'AI Dup Code — Set OpenAI API Key',
        prompt: 'Enter your OpenAI API key. Leave blank to clear the stored key.',
        value: existing,
        password: true,
        placeHolder: 'sk-proj-…',
        validateInput: (v) => {
          if (v && !v.startsWith('sk-')) return 'OpenAI keys start with "sk-"';
          return undefined;
        },
      });
      if (input === undefined) return; // user pressed Escape

      await secrets.setApiKey(input);
      if (input.trim()) {
        process.env['OPENAI_API_KEY'] = input.trim();
        vscode.window.showInformationMessage(
          'DupCode: API key saved securely in system keychain.'
        );
        log.info('OpenAI API key updated via SecretStorage.');
      } else {
        delete process.env['OPENAI_API_KEY'];
        vscode.window.showInformationMessage('DupCode: API key cleared from keychain.');
        log.info('OpenAI API key cleared.');
      }
    }),

    // CodeLens click → Quick Pick listing all duplicates of the clicked function
    vscode.commands.registerCommand(
      'aiDupCode.showDuplicates',
      async (mine: CodeChunk, targets: DuplicateTarget[]) => {
        const items = targets
          .sort((a, b) => b.similarity - a.similarity)
          .map((t) => {
            const pct  = (t.similarity * 100).toFixed(1);
            const bd   = t.breakdown;
            const detail = bd
              ? `embed:${(bd.embedding * 100).toFixed(0)}%  ` +
                `tok:${(bd.tokens * 100).toFixed(0)}%  ` +
                `id:${(bd.identifiers * 100).toFixed(0)}%  ` +
                `struct:${(bd.structure * 100).toFixed(0)}%  ` +
                `logic:${(bd.logic * 100).toFixed(0)}%`
              : undefined;

            return {
              label:       `$(warning) ${t.chunk.name}`,
              description: `${pct}% composite match`,
              detail:      `${vscode.workspace.asRelativePath(t.chunk.filePath)}:${t.chunk.startLine}` +
                           (detail ? `  [${detail}]` : ''),
              _target:     t.chunk,
            };
          });

        const picked = await vscode.window.showQuickPick(items, {
          title: `Duplicates of "${mine.name}"`,
          placeHolder:  'Select a duplicate to jump to its location',
          matchOnDetail: true,
        });

        if (!picked) return;

        const uri = vscode.Uri.file(picked._target.filePath);
        const pos = new vscode.Position(Math.max(0, picked._target.startLine - 1), 0);
        await vscode.window.showTextDocument(uri, {
          selection: new vscode.Range(pos, pos),
          preview: true,
        });
      }
    ),

    // ── Test generation commands ─────────────────────────────────────────────

    // Generate tests for staged changes (git diff --cached)
    vscode.commands.registerCommand('aiDupCode.generateTests', async () => {
      const folder = vscode.workspace.workspaceFolders?.[0];
      if (!folder) {
        vscode.window.showWarningMessage('DupCode: No workspace folder open.');
        return;
      }

      testGen!.cancel();
      const options = getTestGenOptions(folder.uri.fsPath);

      log.info(`Generating tests for staged changes in: ${folder.uri.fsPath}`);

      await vscode.window.withProgress(
        {
          location: vscode.ProgressLocation.Notification,
          title: 'AI Dup Code: Generating Tests for Staged Changes…',
          cancellable: true,
        },
        async (_progress, token) => {
          token.onCancellationRequested(() => testGen!.cancel());

          try {
            const result = await testGen!.generateTestsForStagedChanges(options);
            const output = result.messages.join('\n');
            log.info(output);

            const testsCreated = result.testResults.filter((r) => r.testsAdded).length;
            const totalTests = result.testResults.reduce((sum, r) => sum + r.testCaseCount, 0);

            if (testsCreated > 0) {
              const action = await vscode.window.showInformationMessage(
                `DupCode: Generated ${totalTests} test(s) across ${testsCreated} file(s).` +
                (result.duplicates.length > 0 ? ` ⚠ ${result.duplicates.length} duplicate(s) found.` : ''),
                'Show Log',
                'Open Test Files'
              );
              if (action === 'Show Log') log.show();
              if (action === 'Open Test Files') {
                for (const tr of result.testResults) {
                  if (tr.testsAdded) {
                    const uri = vscode.Uri.file(tr.testFilePath);
                    await vscode.window.showTextDocument(uri, { preview: false });
                  }
                }
              }
            } else if (result.stagedFiles.length === 0) {
              vscode.window.showWarningMessage('DupCode: No staged source files found. Run `git add` first.');
            } else {
              vscode.window.showInformationMessage('DupCode: All staged functions already have tests.');
            }
          } catch (err) {
            const message = err instanceof Error ? err.message : String(err);
            log.error('Test generation failed:', err);
            vscode.window.showErrorMessage(`DupCode: Test generation failed — ${message}`);
          }
        }
      );
    }),

    // Generate tests for the last commit (HEAD~1..HEAD)
    vscode.commands.registerCommand('aiDupCode.generateTestsLastCommit', async () => {
      const folder = vscode.workspace.workspaceFolders?.[0];
      if (!folder) {
        vscode.window.showWarningMessage('DupCode: No workspace folder open.');
        return;
      }

      testGen!.cancel();
      const options = getTestGenOptions(folder.uri.fsPath);

      log.info(`Generating tests for last commit in: ${folder.uri.fsPath}`);

      await vscode.window.withProgress(
        {
          location: vscode.ProgressLocation.Notification,
          title: 'AI Dup Code: Generating Tests for Last Commit…',
          cancellable: true,
        },
        async (_progress, token) => {
          token.onCancellationRequested(() => testGen!.cancel());

          try {
            const result = await testGen!.generateTestsForLastCommit(options);
            const output = result.messages.join('\n');
            log.info(output);

            const testsCreated = result.testResults.filter((r) => r.testsAdded).length;
            const totalTests = result.testResults.reduce((sum, r) => sum + r.testCaseCount, 0);

            if (testsCreated > 0) {
              const action = await vscode.window.showInformationMessage(
                `DupCode: Generated ${totalTests} test(s) across ${testsCreated} file(s) from last commit.`,
                'Show Log',
                'Open Test Files'
              );
              if (action === 'Show Log') log.show();
              if (action === 'Open Test Files') {
                for (const tr of result.testResults) {
                  if (tr.testsAdded) {
                    const uri = vscode.Uri.file(tr.testFilePath);
                    await vscode.window.showTextDocument(uri, { preview: false });
                  }
                }
              }
            } else if (result.stagedFiles.length === 0) {
              vscode.window.showWarningMessage('DupCode: No source files changed in last commit.');
            } else {
              vscode.window.showInformationMessage('DupCode: All changed functions already have tests.');
            }
          } catch (err) {
            const message = err instanceof Error ? err.message : String(err);
            log.error('Test generation failed:', err);
            vscode.window.showErrorMessage(`DupCode: Test generation failed — ${message}`);
          }
        }
      );
    }),

    // Generate tests for the currently active file
    vscode.commands.registerCommand('aiDupCode.generateTestsForFile', async () => {
      const editor = vscode.window.activeTextEditor;
      if (!editor) {
        vscode.window.showWarningMessage('DupCode: No active editor.');
        return;
      }

      const folder = vscode.workspace.workspaceFolders?.[0];
      if (!folder) {
        vscode.window.showWarningMessage('DupCode: No workspace folder open.');
        return;
      }

      const filePath = editor.document.uri.fsPath;
      const ext = filePath.includes('.') ? filePath.substring(filePath.lastIndexOf('.')) : '';
      if (!['.ts', '.tsx', '.js', '.jsx'].includes(ext)) {
        vscode.window.showWarningMessage('DupCode: Current file is not a supported source file (ts/tsx/js/jsx).');
        return;
      }

      // Skip test files themselves
      if (/\.(test|spec)\.(ts|tsx|js|jsx)$/.test(filePath)) {
        vscode.window.showWarningMessage('DupCode: Cannot generate tests for a test file.');
        return;
      }

      testGen!.cancel();
      const options = getTestGenOptions(folder.uri.fsPath);

      log.info(`Generating tests for: ${filePath}`);

      await vscode.window.withProgress(
        {
          location: vscode.ProgressLocation.Notification,
          title: `AI Dup Code: Generating Tests for ${vscode.workspace.asRelativePath(filePath)}…`,
          cancellable: true,
        },
        async (_progress, token) => {
          token.onCancellationRequested(() => testGen!.cancel());

          try {
            const result = await testGen!.generateTestsForFile(
              filePath,
              folder.uri.fsPath,
              options.testFramework
            );
            const output = result.messages.join('\n');
            log.info(output);

            const testsCreated = result.testResults.filter((r) => r.testsAdded).length;

            if (testsCreated > 0) {
              const tr = result.testResults[0]!;
              const action = await vscode.window.showInformationMessage(
                `DupCode: Generated ${tr.testCaseCount} test(s) for ${tr.functionNames.join(', ')}.`,
                'Open Test File',
                'Show Log'
              );
              if (action === 'Open Test File') {
                const uri = vscode.Uri.file(tr.testFilePath);
                await vscode.window.showTextDocument(uri, { preview: false });
              }
              if (action === 'Show Log') log.show();
            } else {
              vscode.window.showInformationMessage('DupCode: All functions already have tests.');
            }
          } catch (err) {
            const message = err instanceof Error ? err.message : String(err);
            log.error('Test generation failed:', err);
            vscode.window.showErrorMessage(`DupCode: Test generation failed — ${message}`);
          }
        }
      );
    })
  );

  // ── Auto-scan on file save ──────────────────────────────────────────────────
  context.subscriptions.push(
    vscode.workspace.onDidSaveTextDocument((doc) => {
      const ext = doc.fileName.includes('.')
        ? doc.fileName.substring(doc.fileName.lastIndexOf('.'))
        : '';
      const isSource = getWatchedExtensions().includes(ext);
      const isTestFile = /\.(test|spec)\.(ts|tsx|js|jsx)$/.test(doc.fileName);

      // Auto duplicate scan on save
      if (isAutoScanEnabled() && isSource) {
        debouncedScan = makeDebouncedScan();
        debouncedScan.call();
      }

      // Auto test generation on save (off by default)
      if (isAutoTestOnSaveEnabled() && isSource && !isTestFile) {
        const folder = vscode.workspace.workspaceFolders?.[0];
        if (folder) {
          log.info(`Auto test-gen triggered by save: ${doc.fileName}`);
          const options = getTestGenOptions(folder.uri.fsPath);
          testGen!.generateTestsForFile(doc.fileName, folder.uri.fsPath, options.testFramework)
            .then((result) => {
              const created = result.testResults.filter((r) => r.testsAdded).length;
              if (created > 0) {
                const total = result.testResults.reduce((s, r) => s + r.testCaseCount, 0);
                vscode.window.showInformationMessage(
                  `DupCode: Auto-generated ${total} test(s) on save.`,
                  'Open Test Files'
                ).then((action) => {
                  if (action === 'Open Test Files') {
                    for (const tr of result.testResults) {
                      if (tr.testsAdded) {
                        vscode.window.showTextDocument(vscode.Uri.file(tr.testFilePath), { preview: false });
                      }
                    }
                  }
                });
              }
              log.info(result.messages.join('\n'));
            })
            .catch((err) => log.error('Auto test-gen on save failed:', err));
        }
      }
    }),

    // Re-scan when workspace folders are added / removed
    vscode.workspace.onDidChangeWorkspaceFolders(() => {
      debouncedScan = makeDebouncedScan();
      debouncedScan.call();
    }),

    // Re-scan when any aiDupCode setting is changed
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration('aiDupCode')) {
        debouncedScan = makeDebouncedScan();
        debouncedScan.call();
      }
    })
  );

  // ── Auto test generation on git commit ─────────────────────────────────────
  // Uses VS Code's built-in Git extension API to detect when HEAD changes
  // (i.e. a new commit was made), then auto-generates tests for changed files.
  setupGitCommitWatcher(context, log, testGen!);

  // ── Initial scan (skip if we just restored a fresh result) ─────────────────
  if (!restored) {
    setTimeout(() => runScan({ manual: false }), 1500);
  }

  vscode.window.setStatusBarMessage('$(eye) AI Dup Code activated', 3000);
  log.info('Extension activated.');
}

// ── Git commit watcher ─────────────────────────────────────────────────────
// Watches the .git directory for ref changes (commits, merges, rebases).
// When HEAD changes, automatically generates tests for the newly committed files.
// Uses FileSystemWatcher for reliability instead of the Git extension API
// (which can have race conditions and timing issues).

function setupGitCommitWatcher(
  context: vscode.ExtensionContext,
  log: Logger,
  testGenMgr: TestGenManager
): void {
  const folder = vscode.workspace.workspaceFolders?.[0];
  if (!folder) return;

  const cwd = folder.uri.fsPath;

  // Find the .git directory (could be a file pointing to a worktree)
  let gitDir: string;
  try {
    gitDir = execSync('git rev-parse --git-dir', { cwd, encoding: 'utf-8' }).trim();
    if (!path.isAbsolute(gitDir)) {
      gitDir = path.resolve(cwd, gitDir);
    }
  } catch {
    log.info('Not a git repo — auto test-on-commit disabled.');
    return;
  }

  // Read current HEAD commit
  let lastCommit: string | undefined;
  try {
    lastCommit = execSync('git rev-parse HEAD', { cwd, encoding: 'utf-8' }).trim();
  } catch {
    // No commits yet — that's fine
  }

  log.info(`Git commit watcher active — repo: ${cwd}, HEAD: ${lastCommit?.slice(0, 7) ?? 'none'}`);

  // Track whether we're already running test gen (prevent overlapping runs)
  let generating = false;

  async function onPossibleCommit(): Promise<void> {
    if (!isAutoTestOnCommitEnabled()) return;
    if (generating) return;

    let currentCommit: string;
    try {
      currentCommit = execSync('git rev-parse HEAD', { cwd, encoding: 'utf-8' }).trim();
    } catch {
      return;
    }

    if (currentCommit === lastCommit) return;

    lastCommit = currentCommit;
    generating = true;

    log.info(`New commit detected: ${currentCommit.slice(0, 7)} — generating tests…`);

    try {
      const options = getTestGenOptions(cwd);
      const result = await testGenMgr.generateTestsForLastCommit(options);

      const created = result.testResults.filter((r) => r.testsAdded).length;
      const total = result.testResults.reduce((s, r) => s + r.testCaseCount, 0);

      log.info(result.messages.join('\n'));

      if (created > 0) {
        vscode.window.showInformationMessage(
          `DupCode: Auto-generated ${total} test(s) for commit ${currentCommit.slice(0, 7)}.`,
          'Open Test Files',
          'Show Log'
        ).then((action) => {
          if (action === 'Open Test Files') {
            for (const tr of result.testResults) {
              if (tr.testsAdded) {
                vscode.window.showTextDocument(vscode.Uri.file(tr.testFilePath), { preview: false });
              }
            }
          }
          if (action === 'Show Log') log.show();
        });
      } else if (result.changedFunctions.length > 0) {
        log.info('Commit analysed — all functions already have tests.');
      } else {
        log.info('Commit analysed — no testable functions in changed files.');
      }
    } catch (err) {
      log.error('Auto test-gen on commit failed:', err);
    } finally {
      generating = false;
    }
  }

  // Watch .git/HEAD and .git/refs/heads/ for changes.
  // When a commit is made, git updates the ref file for the current branch.
  const headPattern = new vscode.RelativePattern(gitDir, 'HEAD');
  const refsPattern = new vscode.RelativePattern(gitDir, 'refs/heads/**');

  const headWatcher = vscode.workspace.createFileSystemWatcher(headPattern);
  const refsWatcher = vscode.workspace.createFileSystemWatcher(refsPattern);

  // Debounce — git may touch multiple files during a single commit
  let commitTimer: ReturnType<typeof setTimeout> | undefined;
  function scheduleCheck(): void {
    if (commitTimer) clearTimeout(commitTimer);
    commitTimer = setTimeout(() => onPossibleCommit(), 500);
  }

  headWatcher.onDidChange(() => { log.info('[git-watcher] HEAD changed'); scheduleCheck(); });
  headWatcher.onDidCreate(() => { log.info('[git-watcher] HEAD created'); scheduleCheck(); });
  refsWatcher.onDidChange(() => { log.info('[git-watcher] ref changed'); scheduleCheck(); });
  refsWatcher.onDidCreate(() => { log.info('[git-watcher] ref created'); scheduleCheck(); });

  context.subscriptions.push(headWatcher, refsWatcher);
}

// ─────────────────────────────────────────────────────────────────────────────
export function deactivate(): void {
  debouncedScan?.cancel();
  scanner?.cancel();
  testGen?.cancel();
}
