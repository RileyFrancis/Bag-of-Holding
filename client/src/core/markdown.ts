// ─── markdown.ts ───
// The prose sections' formatting: Markdown to a sanitized node tree. Ported from
// the root markdown.js, which renders into the DOM; here the result is a tree a
// React Native renderer walks, so no platform needs an HTML view.
//
// This is the only path from a string to formatted content, and its sanitizer is
// not optional: a sheet syncs to Firebase and renders for the whole party. Raw HTML
// is allowed (a hand-written `<table>`), so the rule is that formatting survives
// and behaviour does not. The HTML is parsed by parse5, which follows the browser's
// parsing rules, so the tree matches what the root app's `<template>` sees.
import { parseFragment, type DefaultTreeAdapterTypes } from 'parse5';

import {
  hasTagSyntax,
  parseTagString,
  serializeTagNode,
  type InvalidNode,
  type RefNode,
  type TagNode,
} from './tags.ts';

type Parse5Node = DefaultTreeAdapterTypes.Node;
type Parse5Element = DefaultTreeAdapterTypes.Element;

// A list item line: indent, marker, text. game-data.ts reads it too.
export const MD_LIST_RE = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/;

// The sanitizer's allowlists are the contract: anything not named here does not survive.
// Tags whose whole job is how the text looks:
export const MD_ALLOWED_TAGS = new Set([
  'p',
  'br',
  'hr',
  'div',
  'span',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'strong',
  'b',
  'em',
  'i',
  'u',
  's',
  'del',
  'ins',
  'mark',
  'small',
  'sub',
  'sup',
  'code',
  'pre',
  'kbd',
  'samp',
  'var',
  'abbr',
  'cite',
  'q',
  'time',
  'blockquote',
  'ul',
  'ol',
  'li',
  'dl',
  'dt',
  'dd',
  'a',
  'img',
  'figure',
  'figcaption',
  'table',
  'thead',
  'tbody',
  'tfoot',
  'tr',
  'th',
  'td',
  'caption',
  'colgroup',
  'col',
]);

// Dropped WITH their contents: an unknown tag is merely unwrapped, but the text
// inside a `<script>` is the payload.
const MD_DROP_WHOLE = new Set([
  'script',
  'style',
  'iframe',
  'object',
  'embed',
  'applet',
  'link',
  'meta',
  'base',
  'form',
  'input',
  'button',
  'select',
  'option',
  'textarea',
  'noscript',
  'template',
  'svg',
  'math',
  'audio',
  'video',
  'source',
  'track',
  'canvas',
  'frame',
  'frameset',
  'portal',
  'dialog',
]);

const MD_ALLOWED_ATTRS: Record<string, readonly string[]> = {
  '*': ['title', 'style', 'dir', 'lang'],
  a: ['href', 'target', 'rel'],
  img: ['src', 'alt', 'width', 'height'],
  ol: ['start', 'reversed', 'type'],
  li: ['value'],
  th: ['colspan', 'rowspan', 'scope'],
  td: ['colspan', 'rowspan'],
  col: ['span'],
  colgroup: ['span'],
  time: ['datetime'],
  code: ['class'], // the language- hint this file writes, nothing else
};

// Stands in for a lifted tag while the Markdown is parsed; printable, like `@@MD<n>@@`.
const MD_TAG_SENTINEL_RE = /@@TAG([0-9]+)@@/g;

// ─── THE TREE ───

// An element keeps its attributes in source order; `chip` is a homebrew tag or
// ref, with `path` its child index in the parsed tag doc (the key effects use).
export type MarkdownNode =
  | { type: 'element'; tag: string; attrs: { name: string; value: string }[]; children: MarkdownNode[] }
  | { type: 'text'; text: string }
  | { type: 'chip'; node: TagNode | RefNode | InvalidNode; path: number };

// ─── THE ENTRY POINT ───

// `src` rendered as sanitized Markdown. Homebrew tags are lifted out first and
// come back as chip nodes after the scrub, never as markup.
export function parseMarkdown(src: unknown): MarkdownNode[] {
  const { text, tags, paths } = liftTagsOut(src);
  const nodes = sanitizeHtml(convertMarkdownToHtml(text));
  return tags.length ? restoreTagChips(nodes, tags, paths, false) : nodes;
}

type LiftedTag = TagNode | RefNode | InvalidNode;

// `src` with each tag, ref or broken tag swapped for a sentinel, the nodes it
// stands for, and each one's child index in the parsed doc.
function liftTagsOut(src: unknown): { text: string; tags: LiftedTag[]; paths: number[] } {
  const raw = String(src ?? '');
  if (!hasTagSyntax(raw)) return { text: raw, tags: [], paths: [] };
  const tags: LiftedTag[] = [];
  const paths: number[] = [];
  const text = parseTagString(raw)
    .children.map((node, i) => {
      if (node.type === 'text') return node.text;
      paths.push(i);
      return `@@TAG${tags.push(node) - 1}@@`;
    })
    .join('');
  return { text, tags, paths };
}

// Replaces each sentinel in the tree's text with its chip. Inside code a tag
// shows as its own syntax. Each sentinel is used once, so one typed by hand
// cannot repeat another's chip; `used` is shared across the whole walk.
function restoreTagChips(
  nodes: MarkdownNode[],
  tags: LiftedTag[],
  paths: number[],
  isInCode: boolean,
  used = new Set<string>(),
): MarkdownNode[] {
  return nodes.flatMap((node): MarkdownNode[] => {
    if (node.type === 'element') {
      const isCode = isInCode || node.tag === 'code' || node.tag === 'pre';
      return [{ ...node, children: restoreTagChips(node.children, tags, paths, isCode, used) }];
    }
    if (node.type !== 'text' || !node.text.includes('@@TAG')) return [node];

    const pieces: MarkdownNode[] = [];
    let pendingText = '';
    const pushText = (text: string) => {
      pendingText += text;
    };
    const flushText = () => {
      if (pendingText) pieces.push({ type: 'text', text: pendingText });
      pendingText = '';
    };
    let last = 0;
    node.text.replace(MD_TAG_SENTINEL_RE, (match, n: string, at: number) => {
      pushText(node.text.slice(last, at));
      last = at + match.length;
      // Indexed by the matched digits as written, so "@@TAG01@@" names no tag.
      const tag = Object.hasOwn(tags, n) ? tags[n as unknown as number] : undefined;
      if (!tag || used.has(n)) {
        pushText(match);
        return match;
      }
      used.add(n);
      if (isInCode) {
        pushText(serializeTagNode(tag));
        return match;
      }
      flushText();
      pieces.push({ type: 'chip', node: tag, path: paths[n as unknown as number] });
      return match;
    });
    pushText(node.text.slice(last));
    flushText();
    return pieces;
  });
}

// ─── BLOCKS ───

// Markdown to an HTML string, before sanitizing. Exported for the parity tests.
export function convertMarkdownToHtml(src: unknown): string {
  const lines = String(src ?? '')
    .replace(/\r\n?/g, '\n')
    .split('\n');
  const out: string[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    if (!line.trim()) {
      i++;
      continue;
    }

    // Fenced code: everything to the closing fence, verbatim.
    const fence = line.match(/^\s{0,3}(```+|~~~+)\s*([\w-]*)\s*$/);
    if (fence) {
      const close = fence[1][0];
      const body: string[] = [];
      i++;
      while (i < lines.length && !new RegExp('^\\s{0,3}' + close + '{3,}\\s*$').test(lines[i])) {
        body.push(lines[i]);
        i++;
      }
      i++; // the closing fence, or the end of the text
      const lang = fence[2] ? ` class="language-${fence[2].replace(/[^\w-]/g, '')}"` : '';
      out.push(`<pre><code${lang}>${escapeHtml(body.join('\n'))}</code></pre>`);
      continue;
    }

    // Horizontal rule: before headings, so `---` is never a stray heading.
    if (/^\s{0,3}([-*_])\s*(?:\1\s*){2,}$/.test(line)) {
      out.push('<hr>');
      i++;
      continue;
    }

    // ATX heading.
    const h = line.match(/^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/);
    if (h) {
      const n = h[1].length;
      out.push(`<h${n}>${convertInlineMarkdown(h[2])}</h${n}>`);
      i++;
      continue;
    }

    // Blockquote: the marker is stripped and what is left is Markdown in its own
    // right, so a quote can hold a list or a heading.
    if (/^\s{0,3}>/.test(line)) {
      const body: string[] = [];
      while (i < lines.length && /^\s{0,3}>/.test(lines[i])) {
        body.push(lines[i].replace(/^\s{0,3}>\s?/, ''));
        i++;
      }
      out.push(`<blockquote>${convertMarkdownToHtml(body.join('\n'))}</blockquote>`);
      continue;
    }

    // List.
    if (MD_LIST_RE.test(line)) {
      const [items, next] = collectListItems(lines, i);
      out.push(buildListHtml(items, 0, items[0].indent)[0]);
      i = next;
      continue;
    }

    // A raw HTML block: a line opening with a tag hands the rest of the paragraph
    // over untouched, so a hand-written <table> survives intact.
    if (/^\s{0,3}<[a-zA-Z!/]/.test(line)) {
      const body: string[] = [];
      while (i < lines.length && lines[i].trim()) {
        body.push(lines[i]);
        i++;
      }
      out.push(body.join('\n'));
      continue;
    }

    // Paragraph: to the next blank line or block opener.
    const para: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !MD_LIST_RE.test(lines[i]) &&
      !/^\s{0,3}(#{1,6}\s|>|```|~~~|<[a-zA-Z!/])/.test(lines[i]) &&
      !/^\s{0,3}([-*_])\s*(?:\1\s*){2,}$/.test(lines[i])
    ) {
      para.push(lines[i]);
      i++;
    }

    // The paragraph-stopping tests are looser than the block-opening ones, so a
    // line like "```js extra" can fall through every branch; take it as one line
    // so the loop always moves on.
    if (!para.length) {
      para.push(lines[i]);
      i++;
    }

    out.push(`<p>${convertInlineMarkdown(para.join('\n'))}</p>`);
  }

  return out.join('\n');
}

type ListItem = { indent: number; ordered: boolean; text: string };

// A run of list lines, flattened with their indent depth. An indented line that
// is not itself an item continues the one above it.
function collectListItems(lines: string[], start: number): [ListItem[], number] {
  const items: ListItem[] = [];
  let i = start;

  while (i < lines.length) {
    const m = lines[i].match(MD_LIST_RE);
    if (!m) break;
    items.push({
      indent: m[1].replace(/\t/g, '    ').length,
      ordered: /\d/.test(m[2]),
      text: m[3],
    });
    i++;
    while (i < lines.length && lines[i].trim() && !MD_LIST_RE.test(lines[i]) && /^\s{2,}\S/.test(lines[i])) {
      items[items.length - 1].text += '\n' + lines[i].trim();
      i++;
    }
  }
  return [items, i];
}

// Nesting is by indent: a deeper item becomes a list inside the item above it.
// Returns the html and where it stopped.
function buildListHtml(items: ListItem[], pos: number, indent: number): [string, number] {
  const ordered = items[pos].ordered;
  const parts: string[] = [];

  while (pos < items.length && items[pos].indent >= indent) {
    if (items[pos].indent > indent) {
      if (!parts.length) break; // over-indented with nothing to nest under
      const [inner, next] = buildListHtml(items, pos, items[pos].indent);
      parts[parts.length - 1] += inner;
      pos = next;
      continue;
    }
    if (items[pos].ordered !== ordered) break; // a bullet list ends an ordered one
    parts.push(convertInlineMarkdown(items[pos].text));
    pos++;
  }

  const tag = ordered ? 'ol' : 'ul';
  return [`<${tag}>${parts.map(p => `<li>${p}</li>`).join('')}</${tag}>`, pos];
}

// ─── INLINE ───

// Code spans and backslash escapes are lifted out first (stood in for by a
// printable `@@MD<n>@@`) and put back last, so nothing inside them is formatted.
function convertInlineMarkdown(text: string): string {
  const held: string[] = [];
  const hold = (s: string) => `@@MD${held.push(s) - 1}@@`;

  let s = String(text)
    .replace(/`([^`]+)`/g, (m, code) => hold(`<code>${escapeHtml(code)}</code>`))
    .replace(/\\([\\`*_{}[\]()#+\-.!~>])/g, (m, ch) => hold(escapeHtml(ch)));

  // Images before links: the syntax differs by one leading character.
  s = s.replace(
    /!\[([^\]]*)\]\(\s*([^)\s]+)(?:\s+"([^"]*)")?\s*\)/g,
    (m, alt, src, title) =>
      `<img src="${escapeAttr(src)}" alt="${escapeAttr(alt)}"${title ? ` title="${escapeAttr(title)}"` : ''}>`,
  );

  s = s.replace(
    /\[([^\]]+)\]\(\s*([^)\s]+)(?:\s+"([^"]*)")?\s*\)/g,
    (m, label, href, title) =>
      `<a href="${escapeAttr(href)}"${title ? ` title="${escapeAttr(title)}"` : ''}>${label}</a>`,
  );

  // `**` before `*`, so the longer marker wins. The `_` forms refuse to fire
  // inside a word, or snake_case names would come out italic.
  s = s
    .replace(/\*\*(?=\S)([\s\S]*?\S)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^\w\\])__(?=\S)([\s\S]*?\S)__(?!\w)/g, '$1<strong>$2</strong>')
    .replace(/~~(?=\S)([\s\S]*?\S)~~/g, '<del>$1</del>')
    .replace(/\*(?=\S)([\s\S]*?\S)\*/g, '<em>$1</em>')
    .replace(/(^|[^\w\\])_(?=\S)([\s\S]*?\S)_(?!\w)/g, '$1<em>$2</em>');

  // A single newline is a line break: nobody writing a backstory in a box knows
  // Markdown's two trailing spaces.
  s = s.replace(/\n/g, '<br>');

  return s.replace(/@@MD([0-9]+)@@/g, (m, n) => held[n]);
}

// Escapes &, < and > so `s` reads as text inside HTML.
export function escapeHtml(s: unknown): string {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function escapeAttr(s: unknown): string {
  return escapeHtml(s).replace(/"/g, '&quot;');
}

// ─── THE SANITIZER ───

// Anything the browser ignores when it reads a URL, removed before the scheme is
// looked at: control characters, spaces and HTML entities. `java&#9;script:` and
// `java script:` both walk straight past a naive prefix check.
function stripInvisibleChars(raw: string): string {
  return String(raw)
    .replace(/&#[^;]{1,8};?/g, '')
    .split('')
    .filter(ch => {
      const c = ch.charCodeAt(0);
      return c > 32 && c !== 127;
    })
    .join('');
}

// `javascript:` and friends, however they are spelled.
function isSafeUrl(raw: string, kinds: { schemes: string[]; data: boolean }): boolean {
  const url = stripInvisibleChars(raw).toLowerCase();
  if (/^[a-z][a-z0-9+.-]*:/.test(url)) {
    const scheme = url.slice(0, url.indexOf(':'));
    if (scheme === 'data') return kinds.data && /^data:image\/(png|jpe?g|gif|webp|avif);base64,/.test(url);
    return kinds.schemes.includes(scheme);
  }
  return true; // relative, anchor, or protocol-relative: nothing executable
}

// `url()` can fetch, `expression()` executes in old IE, `@import` pulls a
// stylesheet in. Formatting needs none of them.
function isSafeStyle(value: string): boolean {
  return !/(url\s*\(|expression\s*\(|javascript\s*:|@import|behaviou?r\s*:|-moz-binding)/i.test(value);
}

// An HTML string as a scrubbed tree, parsed the way a `<template>` would parse it.
export function sanitizeHtml(html: string): MarkdownNode[] {
  return scrubChildren(parseFragment(html).childNodes);
}

function scrubChildren(children: Parse5Node[]): MarkdownNode[] {
  return children.flatMap((child): MarkdownNode[] => {
    if (child.nodeName === '#text') return [{ type: 'text', text: (child as DefaultTreeAdapterTypes.TextNode).value }];
    if (!('tagName' in child)) return []; // comments and anything else that isn't text or an element

    const tag = child.tagName.toLowerCase();
    if (MD_DROP_WHOLE.has(tag)) return [];
    // Unwrap: keep the writing, lose the tag.
    if (!MD_ALLOWED_TAGS.has(tag)) return scrubChildren(child.childNodes);
    return [{ type: 'element', tag, attrs: scrubAttributes(child, tag), children: scrubChildren(child.childNodes) }];
  });
}

function scrubAttributes(el: Parse5Element, tag: string): { name: string; value: string }[] {
  const allowed = (MD_ALLOWED_ATTRS['*'] ?? []).concat(MD_ALLOWED_ATTRS[tag] ?? []);
  const kept = el.attrs.filter(attr => {
    const name = attr.name.toLowerCase();
    const value = attr.value;

    // Every `on*` handler, whatever it is attached to. Checked before the
    // allowlist rather than relying on it, because this is the one class of
    // attribute that must never survive a later edit to the lists above.
    if (name.startsWith('on') || !allowed.includes(name)) return false;

    if (name === 'href') return isSafeUrl(value, { schemes: ['http', 'https', 'mailto', 'tel'], data: false });
    if (name === 'src') return isSafeUrl(value, { schemes: ['http', 'https'], data: true });
    if (name === 'style') return isSafeStyle(value);
    if (name === 'class' && tag === 'code') return /^language-[\w-]+$/.test(value);
    return true;
  });
  const attrs = kept.map(attr => ({ name: attr.name, value: attr.value }));

  // A link that opens elsewhere must not hand the opener over with it.
  if (tag === 'a' && attrs.some(a => a.name === 'target' && a.value)) {
    const rel = attrs.find(a => a.name === 'rel');
    if (rel) rel.value = 'noopener noreferrer';
    else attrs.push({ name: 'rel', value: 'noopener noreferrer' });
  }
  return attrs;
}
