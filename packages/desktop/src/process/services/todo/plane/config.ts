/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import fs from 'node:fs';
import path from 'node:path';
import type {
  PlaneConfigView,
  PlaneConnectionView,
  PlaneErrorCode,
  PlaneProjectSummary,
  PlaneUser,
} from '@/common/types/todo/planeTypes';
import { PlaneApiError } from './client';

/** Encrypts API tokens at rest; Electron's safeStorage in the app, a fake in tests. */
export type TokenCipher = {
  isAvailable: () => boolean;
  encrypt: (plaintext: string) => Buffer;
  decrypt: (encrypted: Buffer) => string;
};

export type StoredConnection = {
  id: string;
  name: string;
  url: string;
  base_url: string;
  workspace_slug: string;
  /** Encrypted token, base64. */
  token?: string;
  active: boolean;
  user: PlaneUser | null;
  last_sync_at: number | null;
  last_sync_error: PlaneErrorCode | null;
  last_sync_count: number | null;
  projects?: PlaneProjectSummary[];
  /**
   * Work items the API still lists the user on although their history shows the user taken off
   * (Plane 0.24): issue id → the updated_at that history was read at. Main process only.
   */
  unassigned?: Record<string, string>;
};

type StoredConfig = { version: 1; connections: StoredConnection[] };

export const newConnection = (id: string): StoredConnection => ({
  id,
  name: '',
  url: '',
  base_url: '',
  workspace_slug: '',
  active: true,
  user: null,
  last_sync_at: null,
  last_sync_error: null,
  last_sync_count: null,
});

/** plane.json beside todo.json; only the main process reads it. */
export class PlaneConfigStore {
  constructor(
    private readonly file: string,
    private readonly cipher: TokenCipher
  ) {}

  connections(): StoredConnection[] {
    try {
      const parsed = JSON.parse(fs.readFileSync(this.file, 'utf8')) as Partial<StoredConfig>;
      return Array.isArray(parsed.connections)
        ? parsed.connections.filter((entry) => entry && typeof entry.id === 'string')
        : [];
    } catch {
      return [];
    }
  }

  connection(id: string): StoredConnection | undefined {
    return this.connections().find((entry) => entry.id === id);
  }

  private write(connections: StoredConnection[]): void {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const temporary = `${this.file}.tmp`;
    const data: StoredConfig = { version: 1, connections };
    fs.writeFileSync(temporary, JSON.stringify(data), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(temporary, this.file);
  }

  /** Replace a connection (or add it when its id is new). */
  put(connection: StoredConnection): void {
    const list = this.connections();
    const index = list.findIndex((entry) => entry.id === connection.id);
    if (index >= 0) list[index] = connection;
    else list.push(connection);
    this.write(list);
  }

  patch(id: string, patch: Partial<StoredConnection>): void {
    const current = this.connection(id);
    if (current) this.put({ ...current, ...patch, id });
  }

  remove(id: string): void {
    this.write(this.connections().filter((entry) => entry.id !== id));
  }

  encryptToken(token: string): string {
    if (!this.cipher.isAvailable()) throw new PlaneApiError('UNAVAILABLE');
    return this.cipher.encrypt(token).toString('base64');
  }

  /** The saved token, or null when there is none or it no longer decrypts (another user, new keychain). */
  token(connection: StoredConnection | undefined): string | null {
    if (!connection?.token || !this.cipher.isAvailable()) return null;
    try {
      return this.cipher.decrypt(Buffer.from(connection.token, 'base64')) || null;
    } catch {
      return null;
    }
  }

  private connectionView(connection: StoredConnection): PlaneConnectionView {
    const { token: _token, unassigned: _unassigned, ...rest } = connection;
    return { ...rest, has_token: this.token(connection) !== null };
  }

  view(): PlaneConfigView {
    return {
      connections: this.connections().map((connection) => this.connectionView(connection)),
      encryption_available: this.cipher.isAvailable(),
    };
  }
}
