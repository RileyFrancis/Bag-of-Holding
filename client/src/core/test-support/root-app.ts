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

// A stand-in that accepts any property read, call or construction and returns
// itself, so a root script's load-time DOM wiring (getElementById(…).addEventListener)
// runs without a browser.
function createPermissiveStub(): unknown {
  const stub: unknown = new Proxy(function stubTarget() {}, {
    get(_target, property) {
      if (property === Symbol.toPrimitive) return () => '';
      if (property === 'then') return undefined; // not a promise
      return stub;
    },
    apply: () => stub,
    construct: () => stub as object,
    set: () => true,
  });
  return stub;
}

const MAX_STUBBED_GLOBALS = 100; // gives up rather than loop on a script that can never load

function createRootContext(globals: Record<string, unknown>, stubbedNames: Set<string>): vm.Context {
  return vm.createContext({
    console: { ...console, warn: () => {}, error: console.error },
    XMLHttpRequest: RepoFileRequest,
    document: createPermissiveStub(),
    window: createPermissiveStub(),
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    ...Object.fromEntries([...stubbedNames].map(name => [name, createPermissiveStub()])),
    ...globals,
  });
}

// The name in a "<name> is not defined" error. Read off the message, not with
// `instanceof`: errors thrown inside the context belong to its own realm.
function getMissingGlobalName(error: unknown): string | null {
  const message = String((error as { message?: unknown } | null)?.message ?? '');
  return message.match(/^(\S+) is not defined$/)?.[1] ?? null;
}

// Loads root src/js files into one shared global scope, in the order given, and
// returns that scope. `globals` seeds names the scripts expect from other files.
// A global from a file not loaded (one only its load-time wiring calls) is stubbed:
// each miss restarts the load in a fresh context, since a half-run script can't rerun.
export function loadRootScripts(files: string[], globals: Record<string, unknown> = {}): vm.Context {
  const stubbedNames = new Set<string>();
  for (;;) {
    const context = createRootContext(globals, stubbedNames);
    try {
      files.forEach(file => {
        const source = readFileSync(resolve(REPO_ROOT, 'src/js', file), 'utf8');
        vm.runInContext(source, context, { filename: file });
      });
      return context;
    } catch (error) {
      const missingName = getMissingGlobalName(error);
      if (!missingName || stubbedNames.has(missingName) || stubbedNames.size >= MAX_STUBBED_GLOBALS) throw error;
      stubbedNames.add(missingName);
    }
  }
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
