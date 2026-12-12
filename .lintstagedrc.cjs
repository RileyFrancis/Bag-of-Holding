// lint-staged: what the pre-commit hook runs on staged files. Files under client/ use
// client/.lintstagedrc.cjs instead (the closest config wins).
'use strict';

const path = require('path');

const HOOK_BIN = path.join(__dirname, '.githooks/node_modules/.bin');

// One array per file type: the steps run in order, while separate keys run in parallel.
module.exports = {
  '*.js': [
    `"${HOOK_BIN}/eslint" --config .githooks/eslint.config.js --fix --no-warn-ignored`,
    `"${HOOK_BIN}/prettier" --write`,
  ],
  '*.{css,html}': `"${HOOK_BIN}/prettier" --write`,
  '*.py': ['sh .githooks/run-ruff.sh check --fix', 'sh .githooks/run-ruff.sh format'],
};
