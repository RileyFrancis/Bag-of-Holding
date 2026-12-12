// ─── metro-csv-transformer.js ───
// Lets the bundle import a .csv file as its text, so data/items.csv is read from
// the repo's one copy. Everything else goes to Expo's own transformer.
const upstreamTransformer = require('@expo/metro-config/babel-transformer');

module.exports.transform = function transformWithCsv(props) {
  if (!props.filename.endsWith('.csv')) return upstreamTransformer.transform(props);
  return upstreamTransformer.transform({
    ...props,
    src: `module.exports = ${JSON.stringify(props.src)};`,
  });
};
