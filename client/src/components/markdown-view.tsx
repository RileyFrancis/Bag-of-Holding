// ─── markdown-view.tsx ───
// Draws a description or a written section: the sanitized node tree from
// core/markdown.ts as native text and views, with homebrew tags as chips. Nothing
// here parses HTML; the tree is already scrubbed, and only its text is shown.
import { useMemo, type ReactNode } from 'react';
import { Linking, StyleSheet, Text, View, type TextStyle } from 'react-native';

import { parseMarkdown, type MarkdownNode } from '@/core/markdown.ts';
import { getTagChip, type ChipPart, type RefNameLookup, type TagChip } from '@/core/tag-chips.ts';
import { usePalette, type Palette } from '@/theme/palette';

type ChipNode = Extract<MarkdownNode, { type: 'chip' }>;

// Draws a chip as a block of its own (a tag choice's picker), or null to draw it as text.
export type ChipBlockRenderer = (chip: ChipNode) => ReactNode | null;

type RenderContext = {
  palette: Palette;
  lookUpRefName: RefNameLookup;
  renderChipBlock?: ChipBlockRenderer;
};

const BLOCK_TAGS = new Set([
  'p',
  'div',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'ul',
  'ol',
  'li',
  'blockquote',
  'pre',
  'hr',
  'table',
  'thead',
  'tbody',
  'tfoot',
  'tr',
  'dl',
  'dt',
  'dd',
  'figure',
  'figcaption',
]);

const HEADING_SIZES: Record<string, number> = { h1: 22, h2: 19, h3: 17, h4: 16, h5: 15, h6: 14 };

type MarkdownViewProps = {
  source: string;
  lookUpRefName: RefNameLookup;
  renderChipBlock?: ChipBlockRenderer;
};

// A Markdown string drawn as formatted text.
export function MarkdownView({ source, lookUpRefName, renderChipBlock }: MarkdownViewProps) {
  const palette = usePalette();
  const nodes = useMemo(() => parseMarkdown(source), [source]);
  const context: RenderContext = { palette, lookUpRefName, renderChipBlock };
  return <View style={styles.root}>{renderBlocks(nodes, context, 'md')}</View>;
}

// ─── BLOCKS ───

function isBlock(node: MarkdownNode, context: RenderContext): boolean {
  if (node.type === 'element') return BLOCK_TAGS.has(node.tag);
  if (node.type === 'chip') return !!context.renderChipBlock?.(node);
  return false;
}

// Block children drawn as views; each run of inline children between them is one paragraph.
function renderBlocks(nodes: MarkdownNode[], context: RenderContext, keyPrefix: string): ReactNode[] {
  const out: ReactNode[] = [];
  let run: MarkdownNode[] = [];
  const flush = () => {
    const key = `${keyPrefix}-t${out.length}`;
    if (run.some(n => n.type !== 'text' || n.text.trim())) {
      out.push(
        <Text key={key} style={[styles.paragraph, { color: context.palette.text }]}>
          {renderInlines(run, context, key, false)}
        </Text>,
      );
    }
    run = [];
  };
  nodes.forEach(node => {
    if (!isBlock(node, context)) {
      run.push(node);
      return;
    }
    flush();
    const key = `${keyPrefix}-b${out.length}`;
    if (node.type === 'chip') out.push(<View key={key}>{context.renderChipBlock?.(node)}</View>);
    else if (node.type === 'element') out.push(renderBlock(node, context, key));
  });
  flush();
  return out;
}

function renderBlock(node: Extract<MarkdownNode, { type: 'element' }>, context: RenderContext, key: string): ReactNode {
  const { palette } = context;
  switch (node.tag) {
    case 'hr':
      return <View key={key} style={[styles.rule, { backgroundColor: palette.border }]} />;
    case 'ul':
    case 'ol':
      return renderList(node, context, key);
    case 'blockquote':
      return (
        <View key={key} style={[styles.quote, { borderLeftColor: palette.accentSoft }]}>
          {renderBlocks(node.children, context, key)}
        </View>
      );
    case 'pre':
      return (
        <View key={key} style={[styles.pre, { backgroundColor: palette.field }]}>
          <Text style={[styles.code, { color: palette.text }]}>{renderInlines(node.children, context, key, true)}</Text>
        </View>
      );
    case 'table':
    case 'thead':
    case 'tbody':
    case 'tfoot':
      return (
        <View key={key} style={[styles.table, { borderColor: palette.border }]}>
          {renderBlocks(node.children, context, key)}
        </View>
      );
    case 'tr':
      return (
        <View key={key} style={[styles.tableRow, { borderColor: palette.border }]}>
          {node.children
            .filter(cell => cell.type === 'element')
            .map((cell, i) => (
              <View key={`${key}-c${i}`} style={styles.tableCell}>
                <Text
                  style={{
                    color: palette.text,
                    fontWeight: cell.type === 'element' && cell.tag === 'th' ? '700' : '400',
                  }}
                >
                  {renderInlines(cell.type === 'element' ? cell.children : [], context, `${key}-c${i}`, false)}
                </Text>
              </View>
            ))}
        </View>
      );
    default: {
      const heading = HEADING_SIZES[node.tag];
      if (heading) {
        return (
          <Text
            key={key}
            accessibilityRole="header"
            style={[styles.heading, { fontSize: heading, color: palette.accent }]}
          >
            {renderInlines(node.children, context, key, false)}
          </Text>
        );
      }
      const indent = node.tag === 'dd' ? styles.indented : null;
      return (
        <View key={key} style={[styles.block, indent]}>
          {renderBlocks(node.children, context, key)}
        </View>
      );
    }
  }
}

function renderList(node: Extract<MarkdownNode, { type: 'element' }>, context: RenderContext, key: string): ReactNode {
  const isOrdered = node.tag === 'ol';
  const start = parseInt(node.attrs.find(a => a.name === 'start')?.value ?? '1', 10) || 1;
  const items = node.children.filter((child): child is Extract<MarkdownNode, { type: 'element' }> => {
    return child.type === 'element' && child.tag === 'li';
  });
  return (
    <View key={key} style={styles.list}>
      {items.map((item, i) => (
        <View key={`${key}-i${i}`} style={styles.listItem}>
          <Text style={[styles.marker, { color: context.palette.textDim }]}>{isOrdered ? `${start + i}.` : '•'}</Text>
          <View style={styles.listBody}>{renderBlocks(item.children, context, `${key}-i${i}`)}</View>
        </View>
      ))}
    </View>
  );
}

// ─── INLINE TEXT ───

function getInlineStyle(tag: string, palette: Palette): TextStyle | null {
  switch (tag) {
    case 'strong':
    case 'b':
      return { fontWeight: '700' };
    case 'em':
    case 'i':
    case 'cite':
    case 'var':
      return { fontStyle: 'italic' };
    case 'u':
    case 'ins':
      return { textDecorationLine: 'underline' };
    case 's':
    case 'del':
      return { textDecorationLine: 'line-through' };
    case 'mark':
      return { backgroundColor: palette.accentSoft, color: palette.onAccent };
    case 'small':
    case 'sub':
    case 'sup':
      return { fontSize: 12 };
    case 'code':
    case 'kbd':
    case 'samp':
      return { fontFamily: 'monospace', backgroundColor: palette.field };
    default:
      return null;
  }
}

function renderInlines(nodes: MarkdownNode[], context: RenderContext, keyPrefix: string, isPre: boolean): ReactNode[] {
  return nodes.map((node, i) => renderInline(node, context, `${keyPrefix}-${i}`, isPre));
}

function renderInline(node: MarkdownNode, context: RenderContext, key: string, isPre: boolean): ReactNode {
  const { palette } = context;
  if (node.type === 'text') return isPre ? node.text : node.text.replace(/\s+/g, ' ');
  if (node.type === 'chip') {
    return <ChipText key={key} chip={getTagChip(node.node, context.lookUpRefName)} palette={palette} />;
  }
  if (node.tag === 'br') return '\n';
  if (node.tag === 'img') {
    const alt = node.attrs.find(a => a.name === 'alt')?.value;
    return alt ? `[${alt}]` : '';
  }
  if (node.tag === 'a') {
    const href = node.attrs.find(a => a.name === 'href')?.value;
    return (
      <Text
        key={key}
        accessibilityRole="link"
        style={[styles.link, { color: palette.accent }]}
        onPress={href && /^(https?|mailto|tel):/i.test(href) ? () => void Linking.openURL(href) : undefined}
      >
        {renderInlines(node.children, context, key, isPre)}
      </Text>
    );
  }
  // A block element nested in inline text keeps its words, on a line of its own.
  const lineBreak = BLOCK_TAGS.has(node.tag) ? '\n' : '';
  return (
    <Text key={key} style={getInlineStyle(node.tag, palette)}>
      {lineBreak}
      {renderInlines(node.children, context, key, isPre || node.tag === 'pre')}
    </Text>
  );
}

// ─── CHIPS ───

// A tag or ref drawn as a chip inside the text: a ref underlined (struck through
// when nothing by its id is enabled), an effect on a tint, a broken tag in red.
export function ChipText({ chip, palette }: { chip: TagChip; palette: Palette }) {
  const style: TextStyle =
    chip.kind === 'ref'
      ? {
          color: palette.accent,
          fontWeight: '600',
          textDecorationLine: chip.isMissing ? 'line-through' : 'underline',
        }
      : chip.kind === 'invalid'
        ? { color: palette.danger }
        : { color: palette.text, backgroundColor: palette.surface, fontWeight: '600' };
  return (
    <Text style={[style, chip.hasProblems && { color: palette.danger }]} accessibilityHint={chip.title || undefined}>
      {chip.parts.map((part, i) => renderChipPart(part, palette, i))}
    </Text>
  );
}

function renderChipPart(part: ChipPart, palette: Palette, key: number): ReactNode {
  if (part.type === 'text') return part.text;
  if (part.type === 'missing') {
    return (
      <Text key={key} style={{ color: palette.danger }}>
        ?
      </Text>
    );
  }
  return <ChipText key={key} chip={part.chip} palette={palette} />;
}

const styles = StyleSheet.create({
  root: { gap: 8 },
  paragraph: { fontSize: 15, lineHeight: 22 },
  heading: { fontWeight: '700' },
  block: { gap: 8 },
  indented: { paddingLeft: 16 },
  rule: { height: 1, marginVertical: 4 },
  quote: { borderLeftWidth: 3, paddingLeft: 10, gap: 6 },
  pre: { borderRadius: 4, padding: 8 },
  code: { fontFamily: 'monospace', fontSize: 13 },
  list: { gap: 4 },
  listItem: { flexDirection: 'row', gap: 6 },
  marker: { fontSize: 15, lineHeight: 22, minWidth: 16 },
  listBody: { flex: 1, gap: 6 },
  table: { borderWidth: 1, borderRadius: 4 },
  tableRow: { flexDirection: 'row', borderBottomWidth: 1 },
  tableCell: { flex: 1, padding: 6 },
  link: { textDecorationLine: 'underline' },
});
