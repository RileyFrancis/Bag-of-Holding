// lint-staged: what the pre-commit hook runs on staged files in the Expo app. It runs
// with this folder as the working directory, so its own ESLint config and tsconfig apply.
'use strict';

module.exports = {
  '*.{js,jsx,ts,tsx}': [
    'node_modules/.bin/eslint --fix --no-warn-ignored',
    '../.githooks/node_modules/.bin/prettier --write',
  ],
  '*.css': '../.githooks/node_modules/.bin/prettier --write',
};
