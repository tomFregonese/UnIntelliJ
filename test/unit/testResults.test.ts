import { describe, expect, it } from 'vitest';
import { jsResults, resultOf, surefireResults } from '../../src/testing/results';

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
      line: 11,
      expected: '3',
      actual: '2',
    });
    expect(resultOf(['isOne'], results)).toMatchObject({ outcome: 'failed', ms: 8, line: 17 });
    expect(resultOf(['later'], results)).toMatchObject({ outcome: 'skipped' });
    expect(resultOf(['throwing'], results)).toMatchObject({ outcome: 'failed', line: 29 });
    expect(resultOf(['unknown'], results)).toBeUndefined();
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
