import { describe, expect, it } from 'vitest';
import { definitionsIn } from '@process/services/cmake/workspace/compiled/definitions';

const short = (source: string) =>
  definitionsIn(source).map(({ kind, names, start, end }) => `${kind} ${names.join('+')} ${start}-${end}`);

describe('the definitions of a C source', () => {
  it('tells functions, macros, tables, constants and declarations apart', () => {
    const source = [
      '#include "a.h"',
      '#define DEPTH (BASE * 2) /* entries */',
      '#define CALL(x) \\',
      '  run(x)',
      'extern int other;',
      'int run(int code);',
      'static __attribute__((section(".ram"))) uint8_t buffer[DEPTH], *cursor = buffer;',
      'typedef enum { EV_A = 5, EV_B, EV_C } event_t;',
      'struct log { int code; };',
      'const char *const names[] = { "a;b", "c}" };',
      'static void (*const jobs[])(void) = { first, second };',
      'REGISTER(run, 5);',
      '__irq void tick(void)',
      '{',
      '  if (x) { run(1); }',
      '}',
      'extern "C" {',
      'struct log *find(int code) { return 0; }',
      '}',
    ].join('\n');
    expect(short(source)).toEqual([
      'include a.h 1-1',
      'macro DEPTH 2-2',
      'macro CALL 3-4',
      'declaration other 5-5',
      'declaration run 6-6',
      'data buffer+cursor 7-7',
      'enum event_t 8-8',
      'type log 9-9',
      'data names 10-10',
      'data jobs 11-11',
      'call  12-12',
      'function tick 13-16',
      'function find 18-18',
    ]);
  });

  it.each([
    ['RAM_FUNC(".ram") void flash_write(int a) { }', 'flash_write'],
    ['void flash_write(int a) RAM(".ram") { }', 'flash_write'],
    ['static FUNC(void, APP_CODE) App_Main(P2VAR(int) a) { }', 'App_Main'],
    ['__weak int *first(int (*run)(void)) { }', 'first'],
    ['static inline main(void) { }', 'main'],
    ['TASK(blink, 100) { }', 'TASK'],
  ])('names the function of %s', (source, name) => {
    expect(definitionsIn(source)[0]).toMatchObject({ kind: 'function', names: [name] });
  });

  it('ignores comments and layout, and keeps what strings say', () => {
    const text = (source: string) => definitionsIn(source)[0].text;
    expect(text('int  a( void )\n{ // old\n  show( "LOW  BAT" ) ;\n}')).toBe('int a(void){show("LOW  BAT");}');
    expect(text('int a(void){show("LOW  BAT");}')).toBe('int a(void){show("LOW  BAT");}');
  });

  it('cuts a table into its entries, with the condition one is under', () => {
    const [table] = definitionsIn(
      [
        'const item_t items[] = {',
        '  { 1, "Date" },',
        '#ifdef L2',
        '  { 2, "L2" },',
        '#endif',
        '  { 3, "End" }',
        '};',
      ].join('\n')
    );
    expect(table.rows).toEqual([
      { start: 2, end: 2, text: '{1,"Date"}' },
      { start: 4, end: 4, text: '#defined(L2) {2,"L2"}' },
      { start: 6, end: 6, text: '{3,"End"}' },
    ]);
  });

  it('counts the constants of an enum on from the last value given', () => {
    const [list] = definitionsIn('enum code { FIRST, SECOND, FAR = BASE, NEXT };');
    expect(list).toMatchObject({
      names: ['code'],
      values: { FIRST: '+0', SECOND: '+1', FAR: 'BASE+0', NEXT: 'BASE+1' },
    });
  });

  it('keeps its place when both branches of an #if open the same bracket', () => {
    const source = [
      'void a(void) {',
      '#if FAST',
      '  if (x) {',
      '#else',
      '  if (y) {',
      '#endif',
      '  }',
      '}',
      '#if SLOW > 1',
      'void b(void) { }',
      '#endif',
    ].join('\n');
    expect(short(source)).toEqual(['function a 1-8', 'function b 10-10']);
    expect(definitionsIn(source)[1].conditions).toEqual(['SLOW>1']);
  });
});
