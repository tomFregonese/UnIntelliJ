import { describe, expect, it } from 'vitest';
import { canStop, changesSomething, commandLine, formatDuration, MAX_LINES, needsSignIn, OutputLines, progressOf, settled, withProgress } from '../../src/vcs/gitOutputLogic';

const texts = (output: OutputLines) => output.take(true).lines.map((line) => line.text);

describe('output of the Git commands', () => {
  it('keeps the last state of a progress line, however the text is cut', () => {
    const output = new OutputLines();
    for (const chunk of ['Writing objects:  50', '% (1/2)\rWriting', ' objects: 100% (2/2), done.\r', '\nTo somewhere\r\n', '\n', 'end']) {
      output.write('stderr', chunk);
    }
    expect(texts(output)).toEqual(['Writing objects: 100% (2/2), done.', 'To somewhere', '', 'end']);
  });

  it('keeps the two streams apart', () => {
    const output = new OutputLines();
    output.write('stdout', 'one ');
    output.write('stderr', 'error\n');
    output.write('stdout', 'line\n');
    expect(texts(output)).toEqual(['one line', 'error']);
  });

  it('tells only what changed', () => {
    const output = new OutputLines();
    output.add('command', 'git fetch');
    output.write('stderr', '10%');
    expect(output.take().from).toBe(0);
    expect(output.take().lines).toEqual([]);
    output.write('stderr', '\r20%');
    expect(output.take()).toEqual({ from: 1, lines: [{ kind: 'output', text: '20%' }] });
  });

  it('drops the oldest lines of a long output, and goes on counting from the start', () => {
    const output = new OutputLines();
    output.write('stdout', Array.from({ length: MAX_LINES + 10 }, (_, i) => `${i}\n`).join(''));
    const { from, lines } = output.take();
    expect([from, lines.length, lines[0].text]).toEqual([10, MAX_LINES, '10']);
  });

  it('removes colors and the credentials of an address', () => {
    const output = new OutputLines();
    output.write('stderr', "\u001b[31mfatal\u001b[0m: unable to access 'https://me:secret@host/x.git'\n");
    expect(texts(output)).toEqual(["fatal: unable to access 'https://host/x.git'"]);
    expect(settled('Updating files: 50%\rUpdating files: 100%, done.\nerror: \u001b[1mno\u001b[0m\n')).toBe('Updating files: 100%, done.\nerror: no');
  });

  it('reads the step under way', () => {
    expect(progressOf('Writing objects:  64% (16/25), 1.2 MiB')).toEqual({ step: 'Writing objects', percent: 64 });
    expect(progressOf('remote: Compressing objects:   7% (1/14)')).toEqual({ step: 'Compressing objects', percent: 7 });
    expect(progressOf('Rebasing (2/8)')).toEqual({ step: 'Rebasing', percent: 25 });
    expect(progressOf('To https://host/x.git')).toBeUndefined();
  });
});

describe('Git commands', () => {
  it('tells those that change something, those that can be stopped, and asks for their progress', () => {
    expect([['push'], ['-c', 'a=b', 'commit'], ['--literal-pathspecs', 'add', '-u'], ['stash', 'pop']].map(changesSomething)).toEqual([true, true, true, true]);
    expect([['rev-parse', 'HEAD'], ['stash', 'list'], ['stash', 'create'], ['branch', '-r', '--contains', 'x']].map(changesSomething)).toEqual([false, false, false, false]);
    expect([['fetch'], ['-c', 'a=b', 'commit'], ['checkout', 'x'], ['pull'], ['rebase', 'push']].map(canStop)).toEqual([true, true, false, false, false]);
    expect(withProgress(['push', '-u', 'origin', 'main'])).toEqual(['push', '--progress', '-u', 'origin', 'main']);
    expect(withProgress(['commit', '--file', '-'])).toEqual(['commit', '--file', '-']);
  });

  it('writes a command as one would type it', () => {
    expect(commandLine(['stash', 'push', '-m', 'left on "main"'])).toBe('git stash push -m "left on \\"main\\""');
  });

  it('knows when Git could not sign in', () => {
    expect(needsSignIn("fatal: could not read Username for 'https://host': terminal prompts disabled")).toBe(true);
    expect(needsSignIn('git@host: Permission denied (publickey).')).toBe(true);
    expect(needsSignIn('! [rejected] main -> main (fetch first)')).toBe(false);
    expect(needsSignIn('error: open("a.txt"): Permission denied')).toBe(false);
  });

  it('writes durations', () => {
    expect([480, 12_400, 65_000].map((ms) => formatDuration(ms, 'en'))).toEqual(['0.5 s', '12 s', '1 min 05 s']);
    expect(formatDuration(1500, 'fr')).toBe('1,5 s');
  });
});
