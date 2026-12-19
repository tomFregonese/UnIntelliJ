/**
 * IntelliJ's "Analyze code" before commit, from what the language servers already know: the errors,
 * warnings and unused code (faded in the editor) of the files being committed. Pure: no `vscode` import.
 */

export interface Problem {
  severity: 'error' | 'warning' | 'other';
  /** Faded in the editor: an unused import, variable… (the language servers mark it `Unnecessary`). */
  unused: boolean;
}

export interface FileProblems {
  path: string;
  problems: Problem[];
}

export interface Findings {
  files: number;
  errors: number;
  warnings: number;
  unused: number;
}

/** What is counted: errors, warnings and unused code. Hints and information are not problems for a commit. */
export function analyze(files: readonly FileProblems[]): Findings {
  const findings: Findings = { files: 0, errors: 0, warnings: 0, unused: 0 };
  for (const file of files) {
    let any = false;
    for (const problem of file.problems) {
      // An unused import is a warning for Java and a hint for TypeScript: counted once, as unused code.
      if (problem.unused) {
        findings.unused++;
      } else if (problem.severity === 'error') {
        findings.errors++;
      } else if (problem.severity === 'warning') {
        findings.warnings++;
      } else {
        continue;
      }
      any = true;
    }
    if (any) {
      findings.files++;
    }
  }
  return findings;
}

export const hasFindings = (f: Findings): boolean => f.errors + f.warnings + f.unused > 0;
