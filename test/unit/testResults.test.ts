import { describe, expect, it } from 'vitest';
import { jsResults, resultOf, surefireClasses, surefireOutput, surefireResults } from '../../src/testing/results';

const surefire = `<?xml version="1.0" encoding="UTF-8"?>
<testsuite name="demo.SumTest" tests="5">
  <properties><property name="a" value="b"/></properties>
  <testcase name="adds" classname="demo.SumTest" time="0.015">
    <system-out><![CDATA[hello <1>
]]></system-out>
  </testcase>
  <testcase name="fails" classname="demo.SumTest" time="0.005">
    <failure message="sum ==&gt; expected: &lt;3&gt; but was: &lt;2&gt;" type="org.opentest4j.AssertionFailedError"><![CDATA[org.opentest4j.AssertionFailedError: sum ==> expected: <3> but was: <2>
	at org.junit.jupiter.api.Assertions.assertEquals(Assertions.java:563)
	at demo.SumTest.fails(SumTest.java:12)
	at java.base/java.lang.reflect.Method.invoke(Method.java:565)
]]></failure>
  </testcase>
  <testcase name="isOne(int)[1]" classname="demo.SumTest" time="0.006"/>
  <testcase name="isOne(int)[2]" classname="demo.SumTest" time="0.002">
    <failure message="expected: &lt;1&gt; but was: &lt;2&gt;" type="x">at demo.SumTest.isOne(SumTest.java:18)</failure>
  </testcase>
  <testcase name="later" classname="demo.SumTest" time="0.0"><skipped message="later"/></testcase>
  <testcase name="throwing" classname="demo.SumTest$Inner" time="0.017">
    <error message="boom" type="java.lang.IllegalStateException"><![CDATA[java.lang.IllegalStateException: boom
	at demo.SumTest$Inner.throwing(SumTest.java:30)
]]></error>
  </testcase>
</testsuite>`;

describe('test results', () => {
  it('reads a Surefire report', () => {
    const results = surefireResults(surefire);
    expect(resultOf(['adds'], results)).toEqual({ path: ['adds'], outcome: 'passed', ms: 15, output: 'hello <1>\n' });
    expect(resultOf(['fails'], results)).toEqual({
      path: ['fails'],
      outcome: 'failed',
      ms: 5,
      message: 'org.opentest4j.AssertionFailedError: sum ==> expected: <3> but was: <2>\n\tat demo.SumTest.fails(SumTest.java:12)',
      stack: expect.stringContaining('org.junit.jupiter.api.Assertions.assertEquals'),
      line: 11,
      expected: '3',
      actual: '2',
    });
    expect(resultOf(['isOne'], results)).toMatchObject({ outcome: 'failed', ms: 8, line: 17 });
    expect(resultOf(['later'], results)).toMatchObject({ outcome: 'skipped' });
    expect(resultOf(['throwing'], results)).toMatchObject({ outcome: 'failed', line: 29 });
    expect(resultOf(['unknown'], results)).toBeUndefined();
  });

  it('gives every test of a report by class, whatever wrote it', () => {
    const classes = surefireClasses(surefire);
    expect([...classes].map(([name, results]) => [name, results.map((r) => `${r.path[0]} ${r.outcome}`)])).toEqual([
      ['demo.SumTest', ['adds passed', 'fails failed', 'isOne failed', 'later skipped']],
      ['demo.SumTest$Inner', ['throwing failed']],
    ]);
    const cucumber = '<testsuite><testcase name="Adding 50% of a price" classname="Prices"/><testcase name="Adding 2 prices" classname="Prices"/><testcase name="" classname="demo.DbTest"><error type="x">no</error></testcase></testsuite>';
    expect([...surefireClasses(cucumber)].map(([, results]) => results.map((r) => r.path[0]))).toEqual([['Adding 50% of a price', 'Adding 2 prices'], ['DbTest']]);
  });

  it('keeps the failure of a class, and whole display names', () => {
    const xml = '<testsuite><testcase name="" classname="a.BTest"><error message="no database" type="x"/></testcase><testcase name="a.BTest" classname="a.BTest"><error type="x"/></testcase><testcase name="adds two numbers" classname="a.BTest"/></testsuite>';
    expect(surefireResults(xml).map((r) => [r.path, r.outcome])).toEqual([[[], 'failed'], [[], 'failed'], [['adds two numbers'], 'passed']]);
    expect(surefireResults(xml)[0].message).toBe('no database');
  });

  it("reads AssertJ's comparison", () => {
    const xml = '<testcase name="a" classname="A"><failure message="&#10;expected: 1&#10; but was: 2"/></testcase>';
    expect(surefireResults(xml)[0]).toMatchObject({ expected: '1', actual: '2' });
  });

  it('reads a Jest or Vitest report', () => {
    const test = (title: string, status: string, failureMessages: string[] = []) => ({ ancestorTitles: ['', 'sum'], title, status, duration: 2, failureMessages });
    const json = JSON.stringify({
      testResults: [
        { name: 'C:/app/other.test.ts', assertionResults: [] },
        {
          name: 'C:/app/sum.test.ts',
          assertionResults: [
            test('adds', 'passed'),
            test('fails', 'failed', ['\u001b[31mError: no\u001b[39m\n    at C:\\app\\sum.test.ts:5:19\n    at x (C:\\app\\node_modules\\vitest\\a.js:1:2)']),
            test('is 1', 'passed'),
            test('is 2', 'failed', ['Error']),
            test('later', 'pending'),
          ],
        },
        { name: 'C:/app/broken.test.ts', message: 'Cannot find module', assertionResults: [] },
      ],
    });
    const { tests } = jsResults(json, 'c:\\app\\sum.test.ts');
    expect(resultOf(['sum', 'adds'], tests)).toMatchObject({ outcome: 'passed', ms: 2 });
    expect(resultOf(['sum', 'fails'], tests)).toMatchObject({ outcome: 'failed', message: 'Error: no\n    at C:\\app\\sum.test.ts:5:19', line: 4 });
    expect(resultOf(['sum', 'is %i'], tests)).toMatchObject({ outcome: 'failed', ms: 4 });
    expect(resultOf(['sum', 'later'], tests)).toMatchObject({ outcome: 'skipped' });
    expect(resultOf(['adds'], tests)).toBeUndefined();
    expect(jsResults(json, 'c:\\app\\broken.test.ts')).toEqual({ tests: [], error: 'Cannot find module' });
  });
});

describe("Maven's output, without reports", () => {
  it('gives the failures of the classes that ran, as Surefire 3 writes them', () => {
    const output = `[INFO] Running com.acme.ATest
[ERROR] Tests run: 3, Failures: 1, Errors: 1, Skipped: 0, Time elapsed: 0.05 s <<< FAILURE! -- in com.acme.ATest
[ERROR] com.acme.ATest.adds -- Time elapsed: 0.012 s <<< FAILURE!
org.opentest4j.AssertionFailedError: expected: <5> but was: <4>
\tat com.acme.ATest.adds(ATest.java:12)

[ERROR] com.acme.ATest.opens(int)[1] -- Time elapsed: 1.5 s <<< ERROR!
java.lang.NullPointerException
\tat com.acme.A.open(A.java:3)
\tat com.acme.ATest.opens(ATest.java:20)

[INFO] Tests run: 2, Failures: 0, Errors: 0, Skipped: 0, Time elapsed: 0.001 s -- in com.acme.BTest
[INFO] Results:`;
    const classes = surefireOutput(output);
    expect([...classes.keys()]).toEqual(['com.acme.ATest', 'com.acme.BTest']);
    expect(resultOf(['adds'], classes.get('com.acme.ATest')!)).toMatchObject({ outcome: 'failed', ms: 12, line: 11, expected: '5', actual: '4' });
    expect(resultOf(['opens'], classes.get('com.acme.ATest')!)).toMatchObject({ outcome: 'failed', ms: 1500, line: 19 });
    expect(classes.get('com.acme.BTest')).toEqual([]);
  });

  it('reads Surefire 2 too', () => {
    const output = 'Tests run: 1, Failures: 1, Errors: 0, Skipped: 0, Time elapsed: 0.1 sec <<< FAILURE! - in com.acme.ATest\nadds(com.acme.ATest)  Time elapsed: 0.016 sec  <<< FAILURE!\njava.lang.AssertionError: no\n\tat com.acme.ATest.adds(ATest.java:9)\n\n';
    expect(surefireOutput(output).get('com.acme.ATest')).toMatchObject([{ path: ['adds'], outcome: 'failed', ms: 16, line: 8, message: 'java.lang.AssertionError: no\n\tat com.acme.ATest.adds(ATest.java:9)' }]);
  });
});
