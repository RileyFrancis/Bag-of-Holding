// ─── markdown.test.ts ───
// The Markdown renderer: what the sanitizer must never let through, then parity
// with the root markdown.js (run against a parse5 mini DOM) on every shipped
// description and on seeded random Markdown, HTML and tags.
/// <reference types="node" />
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { isDeepStrictEqual } from 'node:util';

import { convertMarkdownToHtml, parseMarkdown, type MarkdownNode } from './markdown.ts';
import { convertMiniDomToTree, createMiniDomGlobals, normalizeMarkdownTree } from './test-support/mini-dom.ts';
import { createRandom, pick, pickInt, type Random } from './test-support/random.ts';
import { evaluateInRootScope, loadRootScripts, toPlainData } from './test-support/root-app.ts';
import { collectShippedDescriptions } from './test-support/shipped-data.ts';

const FUZZ_CASES = 2000;

// Every element in a tree, depth first.
function collectElements(nodes: MarkdownNode[]): Extract<MarkdownNode, { type: 'element' }>[] {
  return nodes.flatMap(node => (node.type === 'element' ? [node, ...collectElements(node.children)] : []));
}

function getAttr(node: MarkdownNode | undefined, name: string): string | undefined {
  return node?.type === 'element' ? node.attrs.find(a => a.name === name)?.value : undefined;
}

function getText(nodes: MarkdownNode[]): string {
  return nodes.map(n => (n.type === 'text' ? n.text : n.type === 'element' ? getText(n.children) : '')).join('');
}

// ─── THE SANITIZER ───

describe('markdown sanitizer', () => {
  it('drops script-like elements with their contents', () => {
    const tree = parseMarkdown(
      '<script>alert(1)</script><style>p{}</style><iframe src="x"></iframe><svg><a href="x">y</a></svg>ok',
    );
    assert.deepEqual(collectElements(tree), []);
    assert.equal(getText(tree), 'ok');
  });

  it('unwraps unknown elements, keeping their writing', () => {
    const tree = parseMarkdown('<blink>still <b>here</b></blink>');
    assert.deepEqual(
      collectElements(tree).map(e => e.tag),
      ['b'],
    );
    assert.equal(getText(tree), 'still here');
  });

  it('removes every on* handler and attributes off the allowlist', () => {
    const [img] = collectElements(parseMarkdown('<img src="a.png" onerror="x()" ONLOAD="y()" data-x="1" alt="A">'));
    assert.deepEqual(img.attrs, [
      { name: 'src', value: 'a.png' },
      { name: 'alt', value: 'A' },
    ]);
  });

  it('removes executable link targets however they are spelled', () => {
    [
      'javascript:alert(1)',
      'JaVaScRiPt:alert(1)',
      'java&#9;script:alert(1)',
      'java&#x09;script:alert(1)',
      ' \u0001javascript:alert(1)',
      'vbscript:x',
      'data:text/html,<script>x</script>',
    ].forEach(href => {
      const [a] = collectElements(parseMarkdown(`<a href="${href}">x</a>`));
      assert.equal(getAttr(a, 'href'), undefined, href);
    });
    const link = collectElements(parseMarkdown('[ok](https://example.com "Title")')).find(e => e.tag === 'a');
    assert.equal(getAttr(link, 'href'), 'https://example.com');
    assert.equal(getAttr(link, 'title'), 'Title');
  });

  it('allows only image data URLs as a src', () => {
    const [png] = collectElements(parseMarkdown('<img src="data:image/png;base64,AAAA">'));
    assert.equal(getAttr(png, 'src'), 'data:image/png;base64,AAAA');
    const [svg] = collectElements(parseMarkdown('<img src="data:image/svg+xml;base64,AAAA">'));
    assert.equal(getAttr(svg, 'src'), undefined);
  });

  it('drops styles that fetch or run, and code classes but a language hint', () => {
    const [bad] = collectElements(parseMarkdown('<span style="background: url(x)">a</span>'));
    assert.equal(getAttr(bad, 'style'), undefined);
    const [good] = collectElements(parseMarkdown('<span style="color: red">a</span>'));
    assert.equal(getAttr(good, 'style'), 'color: red');
    const fenced = collectElements(parseMarkdown('```js\nx\n```')).find(e => e.tag === 'code');
    assert.equal(getAttr(fenced, 'class'), 'language-js');
    const [code] = collectElements(parseMarkdown('<code class="evil">x</code>'));
    assert.equal(getAttr(code, 'class'), undefined);
  });

  it('cuts the opener off a link that opens elsewhere', () => {
    const [a] = collectElements(parseMarkdown('<a href="https://x.y" target="_blank" rel="opener">x</a>'));
    assert.equal(getAttr(a, 'rel'), 'noopener noreferrer');
  });
});

// ─── BLOCKS, INLINE AND TAGS ───

describe('markdown formatting', () => {
  it('renders headings, lists, quotes and inline marks', () => {
    const tree = parseMarkdown(
      '# Title\n\n- one\n  - nested\n- two\n\n> **bold** and _em_ and `co*de*`\n\nsnake_case stays',
    );
    assert.deepEqual(
      collectElements(tree).map(e => e.tag),
      ['h1', 'ul', 'li', 'ul', 'li', 'li', 'blockquote', 'p', 'strong', 'em', 'code', 'p'],
    );
    assert.equal(getText(tree).includes('snake_case stays'), true);
  });

  it('turns a single newline into a line break', () => {
    assert.ok(collectElements(parseMarkdown('a\nb')).some(e => e.tag === 'br'));
  });

  it('lifts tags out as chips, with their path, and shows them as syntax inside code', () => {
    const tree = parseMarkdown('Gain /stat{op: add, stat: str, value: 1} and @spell:mending.\n\n`@spell:light`');
    const chips: MarkdownNode[] = [];
    const visit = (nodes: MarkdownNode[]) =>
      nodes.forEach(n => (n.type === 'chip' ? chips.push(n) : n.type === 'element' && visit(n.children)));
    visit(tree);
    assert.deepEqual(
      chips.map(c => (c.type === 'chip' ? c.path : null)),
      [1, 3],
    );
    assert.ok(getText(tree).includes('@spell:light'));
  });

  it('never repeats a chip for a sentinel typed by hand', () => {
    const tree = parseMarkdown('@spell:mending then @@TAG0@@ and @@TAG01@@');
    assert.ok(getText(tree).includes('@@TAG0@@'));
    assert.ok(getText(tree).includes('@@TAG01@@'));
    // A sentinel written with a leading zero names no tag, even before the real one.
    const [para] = parseMarkdown('@@TAG01@@ then @spell:mending');
    assert.ok(para.type === 'element');
    assert.deepEqual(para.children[0], { type: 'text', text: '@@TAG01@@ then ' });
    assert.equal(para.children[1].type, 'chip');
  });
});

// ─── PARITY WITH THE ROOT RENDERER ───

const MARKDOWN_PIECES = [
  '\n',
  '\n\n',
  '  ',
  '# ',
  '### ',
  '- ',
  '* ',
  '1. ',
  '12) ',
  '    - ',
  '> ',
  '```',
  '```js\n',
  '~~~\n',
  '---',
  '***',
  '**',
  '__',
  '*',
  '_',
  '~~',
  '`',
  '\\',
  '\\*',
  'word',
  'snake_case',
  '[link](http://a.b "t")',
  '![alt](x.png)',
  '[x](javascript:alert(1))',
  '<b>',
  '</b>',
  '<p>',
  '<table><tr><td>cell</td></tr></table>',
  '<script>bad()</script>',
  '<img src=x onerror=y()>',
  '<a href="java&#9;script:x" target=_blank>',
  '</a>',
  '<blink>',
  '<!-- note -->',
  '<code class="language-x">',
  '<span style="color:red">',
  '&amp;',
  '&lt;b&gt;',
  '@@TAG0@@',
  '@@TAG01@@',
  '@@MD0@@',
  '/stat{op: add, stat: str, value: 1}',
  '/choice{count: 1, options: [@skill:arcana]}',
  '@spell:mending',
  '@item:"a b"',
  '/stat{op: add',
  '<pre>',
];

function createRandomMarkdown(random: Random): string {
  let s = '';
  const length = pickInt(random, 1, 30);
  for (let i = 0; i < length; i++) s += pick(random, MARKDOWN_PIECES);
  return s;
}

type RootMarkdown = {
  render(src: string): MarkdownNode[];
  convertToHtml(src: string): string;
};

function loadRootMarkdown(): RootMarkdown {
  const globals = createMiniDomGlobals();
  const context = loadRootScripts(['constants.js', 'tags.js', 'markdown.js'], globals);
  const document = globals.document as { createElement(tag: string): unknown };
  const renderInto = evaluateInRootScope<(el: unknown, src: string) => void>(context, 'renderMarkdownInto');
  const convertToHtml = evaluateInRootScope<(src: string) => string>(context, '_convertMarkdownToHTML');
  return {
    render(src) {
      const el = document.createElement('div');
      renderInto(el, src);
      return convertMiniDomToTree(el);
    },
    convertToHtml,
  };
}

// Both trees compared as plain data, the first mismatch reported briefly.
function assertSameTree(label: string, src: string, ours: MarkdownNode[], theirs: MarkdownNode[]): void {
  const a = toPlainData(normalizeMarkdownTree(ours));
  const b = toPlainData(normalizeMarkdownTree(theirs));
  if (isDeepStrictEqual(a, b)) return;
  assert.fail(
    `${label}: ${JSON.stringify(src).slice(0, 200)}\n  ours:   ${JSON.stringify(a).slice(0, 400)}\n  theirs: ${JSON.stringify(b).slice(0, 400)}`,
  );
}

describe('parity with the root markdown.js', () => {
  const root = loadRootMarkdown();

  it('renders every shipped description identically', () => {
    collectShippedDescriptions().forEach(({ where, text }) => {
      assert.equal(convertMarkdownToHtml(text), root.convertToHtml(text), where);
      assertSameTree(where, text, parseMarkdown(text), root.render(text));
    });
  });

  it('renders random Markdown, HTML and tags identically', () => {
    for (let seed = 1; seed <= FUZZ_CASES; seed++) {
      const src = createRandomMarkdown(createRandom(seed));
      assert.equal(convertMarkdownToHtml(src), root.convertToHtml(src), `html, seed ${seed}`);
      assertSameTree(`tree, seed ${seed}`, src, parseMarkdown(src), root.render(src));
    }
  });
});
