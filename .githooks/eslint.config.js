// =============================================================================
// ESLINT — Lint rules for the web app, the Pages Function and the Node tools
// =============================================================================
// Run from the repo root with `--config .githooks/eslint.config.js`, so every
// pattern below is relative to the root. client/ has its own config.
'use strict';

const fs = require('fs');
const path = require('path');
const espree = require('espree');
const js = require('@eslint/js');
const globals = require('globals');

const ROOT = path.join(__dirname, '..');
const APP_SCRIPT_DIR = path.join(ROOT, 'src/js');

// Adds the names a declaration pattern binds (plain, destructured or defaulted).
function _addPatternNames(pattern, names) {
  if (!pattern) return;
  if (pattern.type === 'Identifier') names.push(pattern.name);
  else if (pattern.type === 'ObjectPattern') {
    pattern.properties.forEach(prop => _addPatternNames(prop.value ?? prop.argument, names));
  } else if (pattern.type === 'ArrayPattern') pattern.elements.forEach(el => _addPatternNames(el, names));
  else if (pattern.type === 'AssignmentPattern') _addPatternNames(pattern.left, names);
  else if (pattern.type === 'RestElement') _addPatternNames(pattern.argument, names);
}

// Every top-level name the app's scripts declare. They are classic scripts sharing
// one global scope, so a name declared in any file is defined in all of them.
function getAppScriptGlobals() {
  const names = [];
  for (const file of fs.readdirSync(APP_SCRIPT_DIR).filter(f => f.endsWith('.js'))) {
    const source = fs.readFileSync(path.join(APP_SCRIPT_DIR, file), 'utf8');
    let program;
    try {
      program = espree.parse(source, { ecmaVersion: 'latest', sourceType: 'script' });
    } catch {
      continue; // ESLint reports the syntax error itself when it lints the file
    }
    for (const node of program.body) {
      if (node.type === 'VariableDeclaration') node.declarations.forEach(d => _addPatternNames(d.id, names));
      else if ((node.type === 'FunctionDeclaration' || node.type === 'ClassDeclaration') && node.id) {
        names.push(node.id.name);
      }
    }
  }
  return Object.fromEntries(names.map(name => [name, 'writable']));
}

module.exports = [
  { ignores: ['client/**', 'data/**', 'tmp/**'] },
  js.configs.recommended,

  // Rules for all first-party JS.
  {
    rules: {
      // Top-level names are shared between scripts, so only locals can be judged unused.
      'no-unused-vars': ['error', { vars: 'local', args: 'none', caughtErrors: 'none', ignoreRestSiblings: true }],
      // The shared globals are declared on purpose in their own files.
      'no-redeclare': ['error', { builtinGlobals: false }],
    },
  },

  // The app: classic browser scripts plus the Firebase compat SDK from index.html.
  {
    files: ['src/js/**/*.js'],
    languageOptions: {
      sourceType: 'script',
      globals: { ...globals.browser, ...getAppScriptGlobals(), firebase: 'readonly' },
    },
  },

  // The Cloudflare Pages Function, an ES module running as a Worker.
  {
    files: ['functions/**/*.js'],
    languageOptions: { sourceType: 'module', globals: globals.worker },
  },

  // Node scripts and this tooling.
  {
    files: ['tools/**/*.js', '.githooks/**/*.js', '*.cjs'],
    languageOptions: { sourceType: 'commonjs', globals: globals.node },
  },
];
