import { describe, expect, it } from 'vitest';
import { foldLibraries, parseTraces, SourceFinder } from '../../src/navigation/stackTraceLogic';

const JAVA = `2026-12-22T07:00:00 ERROR 1 --- [nio-8080-exec-1] o.a.c.c.C.[dispatcherServlet] : Servlet.service() threw\r
\r
java.lang.IllegalStateException: Cannot save
  the order
\tat com.acme.shop.OrderService.lambda$save$0(OrderService.java:42) ~[classes/:na]
\tat java.base/java.util.Optional.orElseThrow(Optional.java:403)
\tat app//com.acme.shop.OrderService$Inner.<init>(OrderService.java:12)
\tat com.acme.shop.OrderService$$SpringCGLIB$$0.save(<generated>)
\tat java.base/jdk.internal.reflect.DirectMethodHandleAccessor.invoke(Native Method)
\t... 12 common frames omitted
Caused by: java.sql.SQLException: duplicate key
\tat org.postgresql.Driver.connect(Driver.java:9)`;

describe('parseTraces', () => {
  it('reads Java exceptions and their causes', () => {
    const traces = parseTraces(JAVA);
    expect(traces.map((t) => t.title)).toEqual(['java.lang.IllegalStateException: Cannot save', 'Caused by: java.sql.SQLException: duplicate key']);
    expect(traces[0].header).toContain('the order');
    expect(traces[0].frames.map((f) => [f.path, f.line])).toEqual([
      ['com/acme/shop/OrderService.java', 42],
      ['java/util/Optional.java', 403],
      ['com/acme/shop/OrderService.java', 12],
      [undefined, undefined],
      [undefined, undefined],
      [undefined, undefined],
    ]);
  });

  it('reads JavaScript, from Node and from a browser', () => {
    const [trace] = parseTraces(`ERROR TypeError: x is undefined
    at OrderComponent.ngOnInit (order.component.ts:23:11)
    at async file:///app/src/main.ts:5:3
    at Object.<anonymous> (C:\\work\\src\\foo.ts:10:5)
    at http://localhost:4200/src/app/a.ts?v=1:7:9
    at new Promise (<anonymous>)`);
    expect(trace.title).toBe('ERROR TypeError: x is undefined');
    expect(trace.frames.map((f) => [f.path, f.line, f.column])).toEqual([
      ['order.component.ts', 23, 11],
      ['/app/src/main.ts', 5, 3],
      ['C:/work/src/foo.ts', 10, 5],
      ['/src/app/a.ts', 7, 9],
      [undefined, undefined, undefined],
    ]);
  });

  it('reads a thread dump', () => {
    const traces = parseTraces(`"main" #1 prio=5 os_prio=31 tid=0x1 runnable
   java.lang.Thread.State: BLOCKED (on object monitor)
\tat com.acme.App.run(App.java:7)
\t- waiting to lock <0x000000076b> (a java.lang.Object)

"worker" #2 daemon
   java.lang.Thread.State: WAITING
\tat com.acme.Work.go(Work.kt:3)`);
    expect(traces.map((t) => t.title)).toEqual(['"main" #1 prio=5 os_prio=31 tid=0x1 runnable', '"worker" #2 daemon']);
    expect(traces[0].frames).toHaveLength(2);
  });

  it('finds nothing in other texts', () => {
    expect(parseTraces('at home\nlook at this: 12:30:45')).toEqual([]);
    expect(parseTraces('')).toEqual([]);
  });
});

describe('SourceFinder', () => {
  const file = (path: string) => ({ name: path.split('/').pop()!, relativeDir: path.split('/').slice(0, -1).join('/') });
  const finder = new SourceFinder(['api/src/main/java/com/acme/Order.java', 'api/src/main/java/com/other/Order.java', 'web/src/app/order.ts', 'web/src/admin/order.ts', 'web/src/main.ts', 'index.js'].map(file));
  const find = (path: string) => finder.find(path)?.relativeDir;

  it('needs the whole package of a Java class', () => {
    expect(find('com/other/Order.java')).toBe('api/src/main/java/com/other');
    expect(find('org/lib/Order.java')).toBeUndefined();
  });

  it('follows the longest common end of a path', () => {
    expect(find('/srv/build/web/src/admin/order.ts')).toBe('web/src/admin');
    expect(find('/usr/lib/other/order.ts')).toBeUndefined();
    expect(find('/app/index.js')).toBe('');
    expect(find('/app/node_modules/express/index.js')).toBeUndefined();
  });

  it('takes a name alone only when it is the only one', () => {
    expect(find('main.ts')).toBe('web/src');
    expect(find('order.ts')).toBeUndefined();
  });
});

describe('foldLibraries', () => {
  it('folds the library frames that follow each other', () => {
    expect(foldLibraries(['A', 'x', 'y', 'B', 'z'], (f) => f < 'a')).toEqual([{ frame: 'A' }, { folded: ['x', 'y'] }, { frame: 'B' }, { frame: 'z' }]);
  });
});
