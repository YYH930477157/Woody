import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { legacyMemoryDirectory, memoryDirectory, rustStrHash, sanitizeWorkspace } from '@process/services/memory/paths';

describe('the aionrs memory folder', () => {
  it('hashes a string exactly as Rust DefaultHasher does', () => {
    // Printed by a Rust 1.99 program: format!("{:x}", DefaultHasher over str).
    expect(rustStrHash('')).toBe('30406ea523c53def');
    expect(rustStrHash('a')).toBe('719b50b9a4f0e9f3');
    expect(rustStrHash('D:\\work')).toBe('5d9209155071ae69');
    expect(rustStrHash('中文工程')).toBe('744d2ce707a8ef96');
    expect(rustStrHash('E:\\very\\long\\path\\0123456789')).toBe('9e5eb0a19604ab5e');
    expect(rustStrHash('x'.repeat(250))).toBe('1e007262dcc4b255');
  });

  it('names a workspace folder the way aion-memory does', () => {
    expect(sanitizeWorkspace('D:\\work')).toBe('D--work');
    expect(sanitizeWorkspace('D:\\my work\\a_b')).toBe('D--my-work-a-b');
    expect(sanitizeWorkspace('D:\\work\\中文')).toBe('D--work----1e201d23b7d521e4');
    expect(sanitizeWorkspace('E:\\项目\\电表')).toBe('E--------3fbbbed599028c8f');
    expect(sanitizeWorkspace('E:\\资料\\水表')).toBe('E--------c5885f5e3d53c513');
    expect(sanitizeWorkspace('E:\\项目\\电表')).not.toBe(sanitizeWorkspace('E:\\资料\\水表'));
    const long = `E:\\${'a'.repeat(250)}`;
    expect(sanitizeWorkspace(long)).toBe(`E--${'a'.repeat(197)}-${rustStrHash(long)}`);
  });

  it('lives under the config folder, or AIONRS_MEMORY_DIR when it is set', () => {
    expect(memoryDirectory('D:\\work', 'C:\\Users\\me\\AppData\\Roaming', {})).toBe(
      path.join('C:\\Users\\me\\AppData\\Roaming', 'aionrs', 'projects', 'D--work', 'memory')
    );
    expect(memoryDirectory('D:\\work', 'ignored', { AIONRS_MEMORY_DIR: 'D:\\mem' })).toBe(
      path.join('D:\\mem', 'projects', 'D--work', 'memory')
    );
  });

  it('computes the legacy folder name for one-time migration of non-ASCII workspaces', () => {
    expect(legacyMemoryDirectory('E:\\项目\\电表', 'C:\\Users\\me\\AppData\\Roaming', {})).toBe(
      path.join('C:\\Users\\me\\AppData\\Roaming', 'aionrs', 'projects', 'E-------', 'memory')
    );
    expect(legacyMemoryDirectory('E:\\项目\\电表', 'ignored', { AIONRS_MEMORY_DIR: 'D:\\mem' })).toBe(
      path.join('D:\\mem', 'projects', 'E-------', 'memory')
    );
    expect(legacyMemoryDirectory('D:\\work', 'ignored', { AIONRS_MEMORY_DIR: 'D:\\mem' })).toBe(
      memoryDirectory('D:\\work', 'ignored', { AIONRS_MEMORY_DIR: 'D:\\mem' })
    );
    const long = `E:\\${'a'.repeat(250)}`;
    expect(legacyMemoryDirectory(long, 'ignored', { AIONRS_MEMORY_DIR: 'D:\\mem' })).toBe(
      memoryDirectory(long, 'ignored', { AIONRS_MEMORY_DIR: 'D:\\mem' })
    );
  });
});
