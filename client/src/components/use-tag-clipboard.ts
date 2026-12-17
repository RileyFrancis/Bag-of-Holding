// ─── use-tag-clipboard.ts ───
// Copying and cutting in the tag editor on the web: the clipboard gets tag syntax, so
// a chip pasted into another description is still a tag, not its label.
// use-tag-clipboard.native.ts is the phone version.
import { useEffect, type RefObject } from 'react';
import type { TextInputInstance } from 'react-native';

import type { EditorSelection } from '@/core/tag-editor.ts';

// Answers the box's copy and cut events with `getSource` of the selection; a cut then
// removes it through `onCut`.
export function useTagClipboard(
  inputRef: RefObject<TextInputInstance | null>,
  getSource: (selection: EditorSelection) => string,
  onCut: (selection: EditorSelection) => void,
): void {
  // Attached again on every render, since both callbacks read the document on screen.
  useEffect(() => {
    const box = inputRef.current as unknown as HTMLTextAreaElement | null; // the DOM node, on the web
    if (!box) return;
    const handle = (event: ClipboardEvent) => {
      const selection = { start: box.selectionStart, end: box.selectionEnd };
      if (selection.start === selection.end) return;
      event.preventDefault();
      event.clipboardData?.setData('text/plain', getSource(selection));
      if (event.type === 'cut') onCut(selection);
    };
    box.addEventListener('copy', handle);
    box.addEventListener('cut', handle);
    return () => {
      box.removeEventListener('copy', handle);
      box.removeEventListener('cut', handle);
    };
  });
}
