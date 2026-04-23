import * as vscode from 'vscode';

const CHANNEL_NAME = 'AI Dup Code';

/**
 * Structured output channel logger.
 *
 * All output goes to the "AI Dup Code" output panel, visible via:
 *   "AI Dup Code: Show Log" command  (aiDupCode.showLog)
 *   View → Output → AI Dup Code
 *
 * Format: 2026-04-23 12:34:56.789 [LEVEL] message
 */
export class Logger implements vscode.Disposable {
  private readonly channel: vscode.OutputChannel;

  constructor() {
    this.channel = vscode.window.createOutputChannel(CHANNEL_NAME);
  }

  info(msg: string): void {
    this._write('INFO ', msg);
  }

  warn(msg: string): void {
    this._write('WARN ', msg);
  }

  error(msg: string, err?: unknown): void {
    this._write('ERROR', msg);
    if (err instanceof Error) {
      if (err.stack) this._write('ERROR', err.stack);
      else this._write('ERROR', err.message);
    } else if (err !== undefined) {
      this._write('ERROR', String(err));
    }
  }

  /** Reveal the output channel without stealing focus. */
  show(): void {
    this.channel.show(/* preserveFocus */ true);
  }

  private _write(level: string, msg: string): void {
    const ts = new Date().toISOString().replace('T', ' ').slice(0, 23);
    this.channel.appendLine(`${ts} [${level}] ${msg}`);
  }

  dispose(): void {
    this.channel.dispose();
  }
}
