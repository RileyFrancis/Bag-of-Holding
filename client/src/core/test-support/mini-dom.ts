// ─── mini-dom.ts ───
// Test-only: just enough DOM for the root markdown.js to render into, parsing
// `<template>.innerHTML` with parse5 as a browser would. Lets the root sanitizer
// and chip restore run under Node, so the port's tree can be compared with it.
import { parseFragment, type DefaultTreeAdapterTypes } from 'parse5';

import type { MarkdownNode } from '../markdown.ts';

const ELEMENT_NODE = 1;
const TEXT_NODE = 3;
const COMMENT_NODE = 8;
const FRAGMENT_NODE = 11;

type Child = MiniElement | MiniText | MiniComment;

class MiniParent {
  childNodes: Child[] = [];
  parentNode: MiniParent | null = null;

  append(...items: (Child | string)[]): void {
    items.forEach(item => this.appendChild(typeof item === 'string' ? new MiniText(item) : item));
  }

  appendChild<T extends Child | MiniFragment>(node: T): T {
    if (node instanceof MiniFragment) {
      [...node.childNodes].forEach(child => this.appendChild(child));
      return node;
    }
    detach(node);
    node.parentNode = this;
    this.childNodes.push(node);
    return node;
  }
}

function detach(node: Child): void {
  const parent = node.parentNode;
  if (!parent) return;
  parent.childNodes.splice(parent.childNodes.indexOf(node), 1);
  node.parentNode = null;
}

// Replaces `node` with `items` (nodes, fragments or strings) in its parent.
function replaceNode(node: Child, items: (Child | MiniFragment | string)[]): void {
  const parent = node.parentNode;
  if (!parent) return;
  const replacements = items.flatMap(item =>
    typeof item === 'string' ? [new MiniText(item)] : item instanceof MiniFragment ? [...item.childNodes] : [item],
  );
  replacements.forEach(detach);
  const at = parent.childNodes.indexOf(node);
  parent.childNodes.splice(at, 1, ...replacements);
  replacements.forEach(r => {
    r.parentNode = parent;
  });
  node.parentNode = null;
}

class MiniFragment extends MiniParent {
  nodeType = FRAGMENT_NODE;
}

class MiniText {
  nodeType = TEXT_NODE;
  parentNode: MiniParent | null = null;
  nodeValue: string;

  constructor(nodeValue: string) {
    this.nodeValue = nodeValue;
  }

  get parentElement(): MiniElement | null {
    return this.parentNode instanceof MiniElement ? this.parentNode : null;
  }

  replaceWith(...items: (Child | MiniFragment | string)[]): void {
    replaceNode(this, items);
  }
}

class MiniComment {
  nodeType = COMMENT_NODE;
  parentNode: MiniParent | null = null;

  remove(): void {
    detach(this);
  }
}

class MiniElement extends MiniParent {
  nodeType = ELEMENT_NODE;
  attributes: { name: string; value: string }[] = [];
  // What a test's chip stands for (see createMiniDocument's buildChip).
  chipNode: unknown = null;
  readonly dataset: Record<string, string>;
  localName: string;
  className = '';
  title = '';
  // Enough of classList for the chip builders: it reads and writes `className`.
  readonly classList = {
    contains: (name: string) => this.className.split(/\s+/).includes(name),
    add: (name: string) => this.classList.toggle(name, true),
    remove: (name: string) => this.classList.toggle(name, false),
    toggle: (name: string, force?: boolean) => {
      const names = this.className.split(/\s+/).filter(Boolean);
      const isOn = force ?? !names.includes(name);
      this.className = (isOn ? [...new Set([...names, name])] : names.filter(n => n !== name)).join(' ');
      return isOn;
    },
  };

  constructor(localName: string) {
    super();
    this.localName = localName;
    // `dataset.tagPath = '3'` writes `data-tag-path`, as the DOM does.
    this.dataset = new Proxy({} as Record<string, string>, {
      set: (_target, key, value) => {
        this.setAttribute(`data-${String(key).replace(/[A-Z]/g, c => `-${c.toLowerCase()}`)}`, String(value));
        return true;
      },
    });
  }

  get tagName(): string {
    return this.localName.toUpperCase();
  }

  get parentElement(): MiniElement | null {
    return this.parentNode instanceof MiniElement ? this.parentNode : null;
  }

  get textContent(): string {
    return this.childNodes
      .map(child =>
        child instanceof MiniText ? child.nodeValue : child instanceof MiniElement ? child.textContent : '',
      )
      .join('');
  }

  set textContent(text: string) {
    this.childNodes.forEach(child => {
      child.parentNode = null;
    });
    this.childNodes = [];
    if (text) this.appendChild(new MiniText(text));
  }

  getAttribute(name: string): string | null {
    return this.attributes.find(a => a.name === name)?.value ?? null;
  }

  setAttribute(name: string, value: string): void {
    const existing = this.attributes.find(a => a.name === name);
    if (existing) existing.value = value;
    else this.attributes.push({ name, value });
  }

  removeAttribute(name: string): void {
    this.attributes = this.attributes.filter(a => a.name !== name);
  }

  // Only comma-separated tag names, the one form markdown.js uses.
  closest(selector: string): MiniElement | null {
    const names = selector.split(',').map(s => s.trim().toLowerCase());
    for (let el: MiniElement | null = this; el; el = el.parentElement) {
      if (names.includes(el.localName)) return el;
    }
    return null;
  }

  remove(): void {
    detach(this);
  }

  replaceWith(...items: (Child | MiniFragment | string)[]): void {
    replaceNode(this, items);
  }
}

class MiniTemplate extends MiniElement {
  content = new MiniFragment();

  set innerHTML(html: string) {
    this.content = new MiniFragment();
    parseFragment(html).childNodes.forEach(node => {
      const converted = convertParse5Node(node);
      if (converted) this.content.appendChild(converted);
    });
  }
}

function convertParse5Node(node: DefaultTreeAdapterTypes.Node): Child | null {
  if (node.nodeName === '#text') return new MiniText((node as DefaultTreeAdapterTypes.TextNode).value);
  if (node.nodeName === '#comment') return new MiniComment();
  if (!('tagName' in node)) return null;
  const el = new MiniElement(node.tagName);
  node.attrs.forEach(attr => el.attributes.push({ name: attr.name, value: attr.value }));
  node.childNodes.forEach(child => {
    const converted = convertParse5Node(child);
    if (converted) el.appendChild(converted);
  });
  return el;
}

// Every text node under `root`, in document order.
function collectTextNodes(root: MiniParent, out: MiniText[] = []): MiniText[] {
  root.childNodes.forEach(child => {
    if (child instanceof MiniText) out.push(child);
    else if (child instanceof MiniElement) collectTextNodes(child, out);
  });
  return out;
}

// The globals markdown.js reads, and a chip builder that records the tag node.
export function createMiniDomGlobals(): Record<string, unknown> {
  const document = {
    createElement: (tag: string) => (tag === 'template' ? new MiniTemplate(tag) : new MiniElement(tag)),
    createDocumentFragment: () => new MiniFragment(),
    createTreeWalker: (root: MiniParent) => {
      const nodes = collectTextNodes(root);
      let index = -1;
      return {
        get currentNode() {
          return nodes[index];
        },
        nextNode: () => (++index < nodes.length ? nodes[index] : null),
      };
    },
  };
  const buildTagChip = (tagNode: unknown) => {
    const chip = new MiniElement('x-chip');
    chip.chipNode = tagNode;
    return chip;
  };
  return {
    document,
    Node: { ELEMENT_NODE, TEXT_NODE, COMMENT_NODE },
    NodeFilter: { SHOW_TEXT: 4 },
    buildTagChip,
  };
}

// A rendered mini-DOM element's children in the port's tree shape.
export function convertMiniDomToTree(parent: unknown): MarkdownNode[] {
  return (parent as MiniParent).childNodes.flatMap((child): MarkdownNode[] => {
    if (child instanceof MiniText) return [{ type: 'text', text: child.nodeValue }];
    if (!(child instanceof MiniElement)) return [];
    if (child.localName === 'x-chip') {
      return [{ type: 'chip', node: child.chipNode as never, path: Number(child.getAttribute('data-tag-path')) }];
    }
    return [
      {
        type: 'element',
        tag: child.localName,
        attrs: child.attributes.map(a => ({ ...a })),
        children: convertMiniDomToTree(child),
      },
    ];
  });
}

// A tree with adjacent text merged and empty text dropped, so two renderers that
// split text differently compare equal.
export function normalizeMarkdownTree(nodes: MarkdownNode[]): MarkdownNode[] {
  const out: MarkdownNode[] = [];
  nodes.forEach(node => {
    if (node.type === 'element') {
      out.push({ ...node, children: normalizeMarkdownTree(node.children) });
      return;
    }
    if (node.type !== 'text') {
      out.push(node);
      return;
    }
    if (!node.text) return;
    const last = out[out.length - 1];
    if (last?.type === 'text') out[out.length - 1] = { type: 'text', text: last.text + node.text };
    else out.push({ ...node });
  });
  return out;
}
