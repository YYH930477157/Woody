import { describe, expect, it } from 'vitest';
import { branchAt, branchStates } from '@process/services/cmake/workspace/compiled/conditions';

const states = (source: string, kept: number[]) =>
  branchStates(source, new Set(kept)).map((branch) => [branch.start, branch.end, branch.condition, branch.state]);

describe('which #if branches a compilation kept', () => {
  it('takes the branch that left output and drops its siblings', () => {
    const source = ['#if MODE == 1', 'int a;', '#elif MODE == 2', 'int b;', '#else', 'int c;', '#endif'].join('\n');
    expect(states(source, [4])).toEqual([
      [1, 3, 'MODE == 1', 'skipped'],
      [3, 5, 'MODE == 2', 'compiled'],
      [5, 7, '!(MODE == 1 || MODE == 2)', 'skipped'],
    ]);
  });

  it('drops everything inside a dropped branch, and finds the innermost branch of a line', () => {
    const source = ['#ifdef OUTER', 'int a;', '#ifndef INNER', 'int b;', '#endif', '#endif', 'int c;'].join('\n');
    const branches = branchStates(source, new Set([7]));
    expect(branches.map((branch) => branch.state)).toEqual(['skipped', 'skipped']);
    expect(branchAt(branches, 4)?.condition).toBe('!defined(INNER)');
    expect(branchAt(branches, 7)).toBeUndefined();
  });

  it('does not decide about a branch that never leaves a trace', () => {
    const source = ['#if A', '/* note; */', '#endif', '#if B', 'TRACE_POINT(1, 2)', '#endif'].join('\n');
    expect(states(source, []).map((row) => row[3])).toEqual(['unknown', 'unknown']);
  });

  it('takes entries of a list for code, though they hold no semicolon', () => {
    const source = ['enum log {', '#ifdef MAGNET', '  LOG_MAGNET,', '#endif', '  LOG_COVER', '};'].join('\n');
    expect(states(source, [1, 5, 6]).map((row) => row[3])).toEqual(['skipped']);
  });

  it('ignores directives in comments and strings, and joins continued conditions', () => {
    const source = [
      '/*',
      '#if OLD',
      '*/',
      '#if defined(A) && \\',
      '    B // why',
      'const char *s = "#endif";',
      '#endif',
    ];
    expect(states(source.join('\r\n'), [6])).toEqual([[4, 7, 'defined(A) && B', 'compiled']]);
  });

  it('closes a branch without #endif at the end of the file', () => {
    expect(states('#if A\nint a;\n', [2])).toEqual([[1, 3, 'A', 'compiled']]);
  });
});
