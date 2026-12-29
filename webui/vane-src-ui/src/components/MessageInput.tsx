import { cn } from '@/lib/utils';
import { ArrowUp } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import TextareaAutosize from 'react-textarea-autosize';
import AttachSmall from './MessageInputActions/AttachSmall';
import { useChat } from '@/lib/hooks/useChat';

const MessageInput = () => {
  const { loading, sendMessage, stopSearch } = useChat();
  const [message, setMessage] = useState('');
  const [textareaRows, setTextareaRows] = useState(1);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const activeElement = document.activeElement;
      const isInputFocused =
        activeElement?.tagName === 'INPUT' ||
        activeElement?.tagName === 'TEXTAREA' ||
        activeElement?.hasAttribute('contenteditable');

      if (e.key === '/' && !isInputFocused) {
        e.preventDefault();
        inputRef.current?.focus();
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, []);

  const handleSubmit = () => {
    if (loading || message.trim().length === 0) return;
    sendMessage(message);
    setMessage('');
  };

  const isMulti = message.length > 0 && textareaRows >= 2;

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        handleSubmit();
      }}
      className={cn(
        'relative bg-vane-surface-container-lowest border border-vane-outline-variant shadow-omnibox dark:shadow-omnibox-dark px-3 py-2 flex gap-2 transition-colors duration-state-change focus-within:border-vane-outline/60 min-w-0',
        isMulti ? 'flex-col rounded-[22px]' : 'flex-row items-center rounded-full',
      )}
    >
      {!isMulti && <AttachSmall />}
      <label htmlFor="vane-followup-input" className="sr-only">
        Уточняющий вопрос
      </label>
      <TextareaAutosize
        id="vane-followup-input"
        ref={inputRef}
        value={message}
        onChange={(e) => setMessage(e.target.value)}
        onKeyDown={(e) => {
          if (
            e.key === 'Enter' &&
            !e.shiftKey &&
            !e.nativeEvent.isComposing &&
            e.keyCode !== 229
          ) {
            e.preventDefault();
            handleSubmit();
          }
        }}
        onHeightChange={(height, props) => {
          const rows = props.rowHeight > 0 ? Math.round(height / props.rowHeight) : 1;
          setTextareaRows(Math.max(1, rows));
        }}
        minRows={1}
        className="bg-transparent border-0 text-[14px] sm:text-[15px] leading-6 text-vane-on-surface placeholder:text-vane-on-surface-muted resize-none focus:outline-none focus-visible:outline-none w-full px-1 py-0.5 max-h-40 flex-1 min-w-0"
        placeholder="Задайте уточняющий вопрос..."
      />

      {!isMulti && (
        loading ? (
          <button
            type="button"
            title="Стоп"
            aria-label="Стоп"
            onClick={stopSearch}
            className="inline-flex items-center justify-center w-9 h-9 rounded-full bg-vane-primary text-vane-on-primary hover:bg-vane-primary-container active:scale-95 transition-colors duration-state-change shrink-0"
          >
            <span
              className="block w-3 h-3 rounded-[2px] bg-current"
              aria-hidden="true"
            />
          </button>
        ) : (
          <button
            type="submit"
            aria-label="Отправить уточнение"
            disabled={message.trim().length === 0}
            className="inline-flex items-center justify-center w-9 h-9 rounded-full bg-vane-primary text-vane-on-primary hover:bg-vane-primary-container disabled:bg-vane-surface-container disabled:text-vane-on-surface-muted active:scale-95 transition-colors duration-state-change shrink-0"
          >
            <ArrowUp size={17} aria-hidden="true" />
          </button>
        )
      )}

      {isMulti && (
        <div className="flex flex-row items-center justify-between w-full pt-1 border-t border-vane-outline-variant/60">
          <AttachSmall />
          {loading ? (
            <button
              type="button"
              title="Стоп"
              aria-label="Стоп"
              onClick={stopSearch}
              className="inline-flex items-center justify-center w-9 h-9 rounded-full bg-vane-primary text-vane-on-primary hover:bg-vane-primary-container active:scale-95 transition-colors duration-state-change shrink-0"
            >
              <span
                className="block w-3 h-3 rounded-[2px] bg-current"
                aria-hidden="true"
              />
            </button>
          ) : (
            <button
              type="submit"
              aria-label="Отправить уточнение"
              disabled={message.trim().length === 0}
              className="inline-flex items-center justify-center w-9 h-9 rounded-full bg-vane-primary text-vane-on-primary hover:bg-vane-primary-container disabled:bg-vane-surface-container disabled:text-vane-on-surface-muted active:scale-95 transition-colors duration-state-change shrink-0"
            >
              <ArrowUp size={17} aria-hidden="true" />
            </button>
          )}
        </div>
      )}
    </form>
  );
};

export default MessageInput;
