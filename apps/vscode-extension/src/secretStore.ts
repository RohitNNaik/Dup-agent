import * as vscode from 'vscode';

const SECRET_KEY = 'aiDupCode.openaiApiKey';

/**
 * Secure wrapper around VS Code's SecretStorage API.
 *
 * Why: VS Code settings (settings.json) are stored as plaintext on disk.
 * An API key written there can be accidentally committed to git or read
 * by any process with filesystem access.  SecretStorage uses the system
 * keychain (macOS Keychain, Windows Credential Manager, libsecret on Linux)
 * and is never written to disk by VS Code.
 *
 * Migration: if the user previously set aiDupCode.openaiApiKey in settings,
 * the extension reads both and offers a one-click migration.
 */
export class SecretStore {
  constructor(private readonly secrets: vscode.SecretStorage) {}

  /** Returns the stored API key, or empty string if none. */
  async getApiKey(): Promise<string> {
    return (await this.secrets.get(SECRET_KEY)) ?? '';
  }

  /**
   * Store a new API key in the system keychain.
   * Passing an empty string deletes the stored secret.
   */
  async setApiKey(value: string): Promise<void> {
    const trimmed = value.trim();
    if (trimmed) {
      await this.secrets.store(SECRET_KEY, trimmed);
    } else {
      await this.secrets.delete(SECRET_KEY);
    }
  }

  /** Delete the stored secret. */
  async deleteApiKey(): Promise<void> {
    await this.secrets.delete(SECRET_KEY);
  }
}
