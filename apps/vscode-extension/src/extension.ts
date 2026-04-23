import * as vscode from 'vscode';
import { DupCodeStatusBar } from './statusBar';
import { DupCodeDiagnostics } from './diagnostics';
import { ScannerManager } from './scanner';
import { DupCodeLensProvider } from './codeLens';
import { Logger } from './logger';
import { SecretStore } from './secretStore';
import { ScanCache } from './cache';
import { debounce } from './debounce';
import { isAutoScanEnabled, getScanDelay, getWatchedExtensions } from './settings';

import type { CodeChunk, ScanResult } from '@ai-dup-code-agent/types';
import type { DuplicateTarget } from './codeLens';

// ── Module-level references kept for deactivation cleanup ──────────────────────
let scanner: ScannerManager | undefined;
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
    )
  );

  // ── Auto-scan on file save ──────────────────────────────────────────────────
  context.subscriptions.push(
    vscode.workspace.onDidSaveTextDocument((doc) => {
      if (!isAutoScanEnabled()) return;
      const ext = doc.fileName.includes('.')
        ? doc.fileName.substring(doc.fileName.lastIndexOf('.'))
        : '';
      if (getWatchedExtensions().includes(ext)) {
        debouncedScan = makeDebouncedScan();
        debouncedScan.call();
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

  // ── Initial scan (skip if we just restored a fresh result) ─────────────────
  if (!restored) {
    setTimeout(() => runScan({ manual: false }), 1500);
  }

  vscode.window.setStatusBarMessage('$(eye) AI Dup Code activated', 3000);
  log.info('Extension activated.');
}

// ─────────────────────────────────────────────────────────────────────────────
export function deactivate(): void {
  debouncedScan?.cancel();
  scanner?.cancel();
}
