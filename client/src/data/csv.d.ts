// ─── csv.d.ts ───
// A .csv import is the file's text (metro-csv-transformer.js).
declare module '*.csv' {
  const text: string;
  export default text;
}
