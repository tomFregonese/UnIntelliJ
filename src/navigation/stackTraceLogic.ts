/**
 * IntelliJ's Analyze Stack Trace: exceptions (or threads of a dump) and their frames read from a
 * pasted text, and the project file each frame points to. Pure: no `vscode` import.
 */

export interface Frame {
  /** The line as pasted, without its indentation. */
  text: string;
  /** Folders and name of the file: `com/acme/Foo.java`, `/app/src/foo.ts`; missing without a source (native, generated). */
  path?: string;
  /** 1-based. */
  line?: number;
  column?: number;
}

export interface Trace {
  /** `java.lang.IllegalStateException: message`, `Caused by: …`, `"main" #1 prio=5 …`. */
  title: string;
  /** Every line before the frames. */
  header: string;
  frames: Frame[];
}

/** `at app//com.acme.Foo$Bar.lambda$run$0(Foo.java:42) ~[classes/:na]` */
const JAVA_FRAME = /^at (?:[\w.@$-]*\/)*([\w$.]+)\.[\w$<>-]+\((?:([\w$-]+\.\w+)(?::(\d+))?|[^()]*)\)/;
/** `at Foo.bar (/app/src/foo.ts:10:5)`, `at async file:///app/src/foo.ts:10:5` */
const SCRIPT_FRAME = /^at (?:.*\()?((?:[\w-]+:\/\/)?[^()\s][^()]*?):(\d+):(\d+)\)?$/;
/** What a trace or a thread dump has between its frames. */
const OTHER = /^(?:\.\.\. \d+ |- (?:locked|waiting|parking|eliminated) |at )/;
const TITLE = /^(?:Caused by: |Suppressed: |Wrapped by: |Exception in thread |")|^(?:Uncaught )?(?:[\w$]+\.)*[\w$]*(?:Exception|Error|Throwable)\b/;

function frameOf(text: string): Frame | undefined {
  const java = JAVA_FRAME.exec(text);
  if (java) {
    const [, type, file, line] = java;
    const folders = type.split('.').slice(0, -1);
    return file ? { text, path: [...folders, file].join('/'), line: line ? Number(line) : undefined } : { text };
  }
  const script = SCRIPT_FRAME.exec(text);
  if (script) {
    const path = script[1].replace(/^async /, '').replace(/^[\w-]+:\/\/(?:[^/]*)/, '').replace(/[?#].*$/, '').replace(/\\/g, '/');
    return { text, path, line: Number(script[2]), column: Number(script[3]) };
  }
  return OTHER.test(text) ? { text } : undefined;
}

/** The exceptions of `text`, in order; empty when it holds no frame with a source. */
export function parseTraces(text: string): Trace[] {
  const traces: Trace[] = [];
  let header: string[] = [];
  let current: Trace | undefined;
  for (const line of text.split(/\r?\n/).map((l) => l.trim())) {
    if (!line) {
      continue;
    }
    const frame = frameOf(line);
    if (!frame) {
      header.push(line);
      current = undefined;
      continue;
    }
    if (!current) {
      current = { title: header.find((l) => TITLE.test(l)) ?? header.at(-1) ?? '', header: header.join('\n'), frames: [] };
      traces.push(current);
      header = [];
    }
    current.frames.push(frame);
  }
  return traces.some((trace) => trace.frames.some((f) => f.path)) ? traces : [];
}

/** Files of the project by name, to find those of a trace. */
export class SourceFinder<T extends { name: string; relativeDir: string }> {
  private readonly byName = new Map<string, T[]>();

  constructor(files: readonly T[]) {
    for (const file of files) {
      const same = this.byName.get(file.name);
      if (same) {
        same.push(file);
      } else {
        this.byName.set(file.name, [file]);
      }
    }
  }

  /**
   * The file whose folders end like the frame's. A name alone (`app.component.ts` in a browser) must
   * be the only one of the project; a Java class in another package is another class.
   */
  find(path: string): T | undefined {
    const folders = path.split('/').filter((s) => s && s !== '.' && s !== '..');
    const name = folders.pop() ?? '';
    const files = folders.includes('node_modules') ? [] : (this.byName.get(name) ?? []);
    if (folders.length === 0) {
      return files.length === 1 ? files[0] : undefined;
    }
    if (/\.(java|kt|groovy|scala)$/.test(name)) {
      return files.find((f) => `/${f.relativeDir}`.endsWith(`/${folders.join('/')}`));
    }
    // A path of this machine, or of another one (a server, a container): the longest common end.
    const common = (f: T): number => {
      const own = f.relativeDir.split('/');
      let n = 0;
      while (n < own.length && n < folders.length && own[own.length - 1 - n] === folders[folders.length - 1 - n]) {
        n++;
      }
      return n;
    };
    const scored = files.map((file) => ({ file, n: common(file) })).filter((s) => s.n > 0 || s.file.relativeDir === '');
    return scored.sort((a, b) => b.n - a.n)[0]?.file;
  }
}

/** A frame shown on its own, or library frames folded together (IntelliJ's "<12 internal lines>"). */
export type Row<F> = { frame: F } | { folded: F[] };

export function foldLibraries<F>(frames: readonly F[], inProject: (frame: F) => boolean): Row<F>[] {
  const rows: Row<F>[] = [];
  let run: F[] = [];
  const flush = (): void => {
    rows.push(...(run.length > 1 ? [{ folded: run }] : run.map((frame) => ({ frame }))));
    run = [];
  };
  for (const frame of frames) {
    if (inProject(frame)) {
      flush();
      rows.push({ frame });
    } else {
      run.push(frame);
    }
  }
  flush();
  return rows;
}
