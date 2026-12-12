// ─── shipped-data.ts ───
// Test-only: every prose description the data/ files ship, for scans that check
// no shipped text is misread (as a tag, or by the Markdown renderer).
/// <reference types="node" />
import { readSharedDataFile } from './root-app.ts';

type DataFile = Record<string, Record<string, unknown>[]>;
type Described = { id: string; description: unknown };

function readJson(name: string): DataFile {
  return JSON.parse(readSharedDataFile(name));
}

// A description as the root test reads it: blocks joined with blank lines.
function asText(d: unknown): string {
  return Array.isArray(d) ? d.map(b => (Array.isArray(b) ? b.join('\n') : String(b))).join('\n\n') : String(d ?? '');
}

// A minimal RFC 4180 reader: quoted fields, doubled quotes, newlines in quotes.
function readCsvRows(src: string): Record<string, string>[] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let isQuoted = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (isQuoted) {
      if (c === '"' && src[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') isQuoted = false;
      else field += c;
    } else if (c === '"') isQuoted = true;
    else if (c === ',') {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else field += c;
  }
  if (field || row.length) {
    row.push(field);
    rows.push(row);
  }
  const [header, ...body] = rows;
  return body.filter(r => r.length > 1).map(r => Object.fromEntries(header.map((h, i) => [h, r[i] ?? ''])));
}

// Every description in data/, labelled by where it came from.
export function collectShippedDescriptions(): { where: string; text: string }[] {
  const out: { where: string; text: string }[] = [];
  const add = (where: string, d: unknown) => out.push({ where, text: asText(d) });
  readJson('classes.json').classes.forEach(c => {
    (c.features as Described[]).forEach(f => add(`class ${f.id}`, f.description));
    ((c.subclasses ?? []) as { features: Described[] }[]).forEach(sc =>
      sc.features.forEach(f => add(`subclass ${f.id}`, f.description)),
    );
  });
  readJson('species.json').species.forEach(s =>
    (s.traits as Described[]).forEach(t => add(`trait ${t.id}`, t.description)),
  );
  readJson('feats.json').feats.forEach(f => add(`feat ${f.id}`, f.description));
  readJson('spells.json').spells.forEach(s => add(`spell ${s.id}`, s.description));
  readJson('statuses.json').statuses.forEach(s => add(`status ${s.id}`, s.description));
  readJson('magic-items.json').items.forEach(i => add(`magic item ${i.id}`, i.description));
  readCsvRows(readSharedDataFile('items.csv')).forEach(row => add(`item ${row.name}`, row.description));
  return out;
}
