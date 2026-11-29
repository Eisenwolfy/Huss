"use client";

import { useState } from "react";
import { ArrowUpIcon, SquareIcon } from "lucide-react";
import { Button } from "@ui-sdk/react/button";
import { Textarea } from "@ui-sdk/react/textarea";

export function Composer({
  busy,
  disabled = false,
  onSend,
  onStop,
}: {
  busy: boolean;
  disabled?: boolean;
  onSend: (text: string) => void;
  onStop?: () => void;
}) {
  const [text, setText] = useState("");
  const canSend = !busy && !disabled && text.trim().length > 0;

  function submit() {
    if (!canSend) return;
    onSend(text.trim());
    setText("");
  }

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
      className="flex items-end gap-2 rounded-3xl border-2 border-(--hus-line) bg-(--ui-background) p-2 transition-colors focus-within:border-(--hus-accent)"
    >
      <Textarea
        aria-label="Message"
        autoResize
        rows={1}
        value={text}
        onValueChange={setText}
        disabled={disabled}
        placeholder="Ask Huss anything"
        className="max-h-48 min-h-9 flex-1 resize-none border-0 bg-transparent px-2 py-1.5 text-[0.9375rem] shadow-none outline-none focus-visible:outline-none"
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
            event.preventDefault();
            submit();
          }
        }}
      />
      {busy ? (
        <Button aria-label="Stop the reply" onClick={onStop} className="rounded-full">
          <SquareIcon aria-hidden="true" className="size-4" />
        </Button>
      ) : (
        <Button
          type="submit"
          data-variant="solid"
          aria-label="Send message"
          disabled={!canSend}
          focusableWhenDisabled
          className="rounded-full"
        >
          <ArrowUpIcon aria-hidden="true" className="size-4" />
        </Button>
      )}
    </form>
  );
}
