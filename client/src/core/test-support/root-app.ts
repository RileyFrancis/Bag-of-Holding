// ─── root-app.ts ───
// Test-only: runs the root web app's classic scripts in a sandbox, so a port can
// be checked against the code it replaces on the real data files.
/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');

// A data file's text, from the repo's shared data/ folder.
export function readSharedDataFile(name: string): string {
  return readFileSync(resolve(REPO_ROOT, 'data', name), 'utf8');
}

// A synchronous XMLHttpRequest stand-in that serves files from the repo root.
class RepoFileRequest {
  status = 0;
  responseText = '';
  private path = '';

  open(_method: string, path: string): void {
    this.path = path;
  }

  send(): void {
    this.responseText = readFileSync(resolve(REPO_ROOT, this.path), 'utf8');
    this.status = 200;
  }
}

// Loads root src/js files into one shared global scope, in the order given, and
// returns that scope. `globals` seeds names the scripts expect from other files.
export function loadRootScripts(files: string[], globals: Record<string, unknown> = {}): vm.Context {
  const context = vm.createContext({
    console: { ...console, warn: () => {}, error: console.error },
    XMLHttpRequest: RepoFileRequest,
    ...globals,
  });
  files.forEach(file => {
    const source = readFileSync(resolve(REPO_ROOT, 'src/js', file), 'utf8');
    vm.runInContext(source, context, { filename: file });
  });
  return context;
}

// Evaluates an expression in the scripts' shared scope, where their top-level
// `let` and `const` names are visible (they aren't properties of the context).
export function evaluateInRootScope<T>(context: vm.Context, expression: string): T {
  return vm.runInContext(`(${expression})`, context) as T;
}

// A value as plain JSON data, so two builds compare without regard to prototypes
// or undefined fields.
export function toPlainData<T>(value: T): T {
  return JSON.parse(JSON.stringify(value));
}
