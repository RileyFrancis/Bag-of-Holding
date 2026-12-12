// ─── metro.config.js ───
// Lets the bundle import the repo's shared data/ folder, so the web app and this
// client read one copy of every data file.
const path = require('path');
const { getDefaultConfig } = require('expo/metro-config');

const SHARED_DATA_DIR = path.resolve(__dirname, '../data');

const config = getDefaultConfig(__dirname);
config.watchFolders = [...(config.watchFolders ?? []), SHARED_DATA_DIR];

module.exports = config;
