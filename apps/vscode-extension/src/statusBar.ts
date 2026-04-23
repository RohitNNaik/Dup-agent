import * as vscode from 'vscode';

/**
 * Manages the status bar item that shows DupCode scan state.
 * Click → triggers aiDupCode.scan command.
 */
export class DupCodeStatusBar implements vscode.Disposable {
  private readonly item: vscode.StatusBarItem;

  constructor() {
    this.item = vscode.window.createStatusBarItem(
      vscode.StatusBarAlignment.Right,
      // Priority: sit next to the language indicator
      99
    );
    this.item.command = 'aiDupCode.scan';
    this.item.tooltip = 'AI Duplicate Code Detector — click to scan now';
    this.setIdle();
    this.item.show();
  }

  setIdle(): void {
    this.item.text = '$(eye) DupCode';
    this.item.tooltip = 'AI Duplicate Code Detector — click to scan now';
    this.item.backgroundColor = undefined;
  }

  setScanning(): void {
    this.item.text = '$(sync~spin) DupCode: Scanning…';
    this.item.tooltip = 'Scanning workspace for duplicate code…';
    this.item.backgroundColor = undefined;
  }

  setDone(pairCount: number, clusterCount: number): void {
    if (pairCount === 0) {
      this.item.text = '$(check) DupCode: Clean';
      this.item.tooltip = 'No duplicate code found. Click to re-scan.';
      this.item.backgroundColor = undefined;
    } else {
      const pLabel = pairCount === 1 ? '1 duplicate' : `${pairCount} duplicates`;
      const gLabel = clusterCount === 1 ? '1 group' : `${clusterCount} groups`;
      this.item.text = `$(warning) DupCode: ${pLabel}`;
      this.item.tooltip =
        `Found ${pLabel} across ${gLabel}. Click to re-scan. ` +
        'Open the Problems panel (⇧⌘M) for details.';
      this.item.backgroundColor = new vscode.ThemeColor(
        'statusBarItem.warningBackground'
      );
    }
  }

  setError(message?: string): void {
    this.item.text = '$(error) DupCode: Error';
    this.item.tooltip = message
      ? `Scan failed: ${message}. Click to retry.`
      : 'Scan failed. Click to retry.';
    this.item.backgroundColor = new vscode.ThemeColor(
      'statusBarItem.errorBackground'
    );
  }

  dispose(): void {
    this.item.dispose();
  }
}
