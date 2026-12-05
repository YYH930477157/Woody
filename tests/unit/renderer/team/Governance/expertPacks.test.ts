/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { BUILTIN_EXPERT_PACKS, buildExpertPackManifest, validateExpertPack } from '@/common/types/team/expertPack';
import { createExpertPacksStore } from '@process/services/codebaseMemory/expertPacks';

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

const looksLikeText = (bytes: Buffer): boolean => !bytes.includes(0);

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('validateExpertPack & buildExpertPackManifest', () => {
  it('validates all official built-in expert packs', () => {
    expect(BUILTIN_EXPERT_PACKS.length).toBeGreaterThanOrEqual(3);
    for (const pack of BUILTIN_EXPERT_PACKS) {
      expect(validateExpertPack(pack).id).toBe(pack.id);
    }
  });

  it('rejects unsupported schema versions, invalid ids, empty experts, and path traversal', () => {
    expect(() => validateExpertPack({ schema_version: 2 })).toThrow('Unsupported schema_version');
    expect(() =>
      validateExpertPack({
        ...BUILTIN_EXPERT_PACKS[0],
        id: 'Bad_ID!',
      })
    ).toThrow('Invalid pack id');
    expect(() =>
      validateExpertPack({
        ...BUILTIN_EXPERT_PACKS[0],
        default_experts: [],
      })
    ).toThrow('non-empty');
    expect(() =>
      validateExpertPack({
        ...BUILTIN_EXPERT_PACKS[0],
        shared: ['../outside.h'],
      })
    ).toThrow('invalid path');
  });

  it('builds a valid normalized pack from workspace expert drafts', () => {
    const manifest = buildExpertPackManifest({
      id: 'My Custom Meter!',
      name: 'My Custom Meter',
      description: 'Reusable team blueprint',
      dispatcherName: '总管',
      verifierName: '验证员',
      experts: [{ id: 'alarm', name: '告警专家', summary: 'Alarms', paths: ['src/alarm/'] }],
      shared: ['src/task_table.c'],
      guardrails: { enforce_write_scope: true, max_concurrent_workers: 3 },
    });

    expect(manifest.id).toBe('my-custom-meter');
    expect(manifest.default_experts[0]?.skills).toEqual(['woody-module-expert']);
    expect(manifest.default_guardrails?.max_concurrent_workers).toBe(3);
  });
});

describe('createExpertPacksStore (filesystem)', () => {
  it('merges project, user-global, and built-in packs with project > user > builtin precedence', () => {
    const repo = makeTempDir('woody-pack-repo-');
    const userPacksDir = makeTempDir('woody-pack-user-');

    const projectPack = buildExpertPackManifest({
      id: 'smart-meter-dlms',
      name: 'Project Overridden Meter Pack',
      description: 'Project override',
      dispatcherName: '项目总管',
      verifierName: '项目验证员',
      experts: [{ id: 'alarm', name: '项目告警专家', summary: 'Custom alarm', paths: ['fw/alarm/'] }],
    });
    const userPack = buildExpertPackManifest({
      id: 'automotive-can',
      name: 'Automotive CAN Pack',
      description: 'User global pack',
      dispatcherName: 'CAN 总管',
      verifierName: '台架验证员',
      experts: [{ id: 'can-stack', name: 'CAN 专家', summary: 'CAN stack', paths: ['src/can/'] }],
    });

    fs.mkdirSync(path.join(repo, '.woody'), { recursive: true });
    fs.writeFileSync(path.join(repo, '.woody', 'pack.json'), JSON.stringify(projectPack, null, 2));
    fs.writeFileSync(path.join(userPacksDir, 'can.json'), JSON.stringify(userPack, null, 2));

    const store = createExpertPacksStore({
      canonical: (p) => fs.realpathSync.native(p),
      looksLikeText,
      userPacksDir,
    });

    const state = store.list(repo);
    expect(state.projectPackId).toBe('smart-meter-dlms');
    expect(state.warnings).toEqual([]);
    expect(state.packs[0]).toMatchObject({ source: 'project', manifest: { name: 'Project Overridden Meter Pack' } });
    expect(state.packs.some((p) => p.source === 'user' && p.manifest.id === 'automotive-can')).toBe(true);
    // Built-in smart-meter-dlms is overridden by project pack (no duplicate id).
    expect(state.packs.filter((p) => p.manifest.id === 'smart-meter-dlms')).toHaveLength(1);
  });

  it('collects warnings for corrupt JSON and falls back to plainReader on encrypted bytes', () => {
    const repo = makeTempDir('woody-pack-corrupt-');
    const userPacksDir = makeTempDir('woody-pack-user-corrupt-');
    fs.mkdirSync(path.join(repo, '.woody'), { recursive: true });

    const decrypted = Buffer.from(JSON.stringify(BUILTIN_EXPERT_PACKS[1]), 'utf8');
    // Simulate encrypted ciphertext bytes containing NUL bytes.
    fs.writeFileSync(path.join(repo, '.woody', 'pack.json'), Buffer.from([0x00, 0x01, 0x02]));
    fs.writeFileSync(path.join(userPacksDir, 'broken.json'), '{not-valid-json');

    const store = createExpertPacksStore({
      canonical: (p) => fs.realpathSync.native(p),
      looksLikeText,
      plainReader: () => decrypted,
      userPacksDir,
    });

    const state = store.list(repo);
    expect(state.projectPackId).toBe(BUILTIN_EXPERT_PACKS[1].id);
    expect(state.warnings).toHaveLength(1);
    expect(state.warnings[0]).toContain('broken.json');
  });

  it('atomically saves a validated project pack to .woody/pack.json', () => {
    const repo = makeTempDir('woody-pack-save-');
    const store = createExpertPacksStore({
      canonical: (p) => fs.realpathSync.native(p),
      looksLikeText,
    });

    const saved = store.saveProjectPack(repo, BUILTIN_EXPERT_PACKS[2]);
    expect(saved.projectPackId).toBe(BUILTIN_EXPERT_PACKS[2].id);
    expect(fs.existsSync(path.join(repo, '.woody', 'pack.json'))).toBe(true);
  });
});
