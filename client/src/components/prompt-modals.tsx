// ─── prompt-modals.tsx ───
// Two small questions the inventory asks: how many (a stack to place, coins to
// add or remove) and what name (a folder). Ported from the root stack and folder
// modals.
import { useState } from 'react';

import { FormMessage } from './form-controls';
import { ModalCard, SmallButton, TextBox } from './sheet-controls';

export type CountPromptRequest = {
  title: string;
  text: string;
  confirmLabel: string;
  initial: number;
  // The most it accepts; none for no limit.
  max?: number;
  onConfirm: (count: number) => void;
};

// Asks for a whole number from 1 (up to `max`); null `request` keeps it closed.
export function CountPrompt({ request, onClose }: { request: CountPromptRequest | null; onClose: () => void }) {
  return request ? <CountPromptCard request={request} onClose={onClose} /> : null;
}

// Mounted per question, so its box starts from that question's number.
function CountPromptCard({ request, onClose }: { request: CountPromptRequest; onClose: () => void }) {
  const [text, setText] = useState(() => String(request.initial));

  const typed = parseInt(text, 10);
  const count = Math.max(1, Number.isFinite(typed) ? typed : 1);
  const isOver = request.max !== undefined && count > request.max;
  const confirm = () => {
    if (isOver) return;
    onClose();
    request.onConfirm(count);
  };
  return (
    <ModalCard
      isVisible
      title={request.title}
      onClose={onClose}
      footer={
        <>
          <SmallButton label="Cancel" onPress={onClose} />
          <SmallButton label={request.confirmLabel} isPrimary isDisabled={isOver} onPress={confirm} />
        </>
      }
    >
      <TextBox
        label={request.text}
        value={text}
        onChangeText={setText}
        keyboardType="number-pad"
        inputMode="numeric"
        selectTextOnFocus
        autoFocus
        onSubmitEditing={confirm}
      />
      {isOver ? <FormMessage kind="error" text={`No more than ${request.max}.`} /> : null}
    </ModalCard>
  );
}

export type TextPromptRequest = {
  title: string;
  label: string;
  confirmLabel: string;
  initial: string;
  onConfirm: (text: string) => void;
};

// Asks for a line of text that may not be blank; null `request` keeps it closed.
export function TextPrompt({ request, onClose }: { request: TextPromptRequest | null; onClose: () => void }) {
  return request ? <TextPromptCard request={request} onClose={onClose} /> : null;
}

function TextPromptCard({ request, onClose }: { request: TextPromptRequest; onClose: () => void }) {
  const [text, setText] = useState(request.initial);

  const isBlank = !text.trim();
  const confirm = () => {
    if (isBlank) return;
    onClose();
    request.onConfirm(text.trim());
  };
  return (
    <ModalCard
      isVisible
      title={request.title}
      onClose={onClose}
      footer={
        <>
          <SmallButton label="Cancel" onPress={onClose} />
          <SmallButton label={request.confirmLabel} isPrimary isDisabled={isBlank} onPress={confirm} />
        </>
      }
    >
      <TextBox
        label={request.label}
        value={text}
        onChangeText={setText}
        selectTextOnFocus
        autoFocus
        onSubmitEditing={confirm}
      />
    </ModalCard>
  );
}
