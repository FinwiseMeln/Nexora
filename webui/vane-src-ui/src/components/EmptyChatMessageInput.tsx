'use client';

import { ArrowUp, FileText, X } from 'lucide-react';
import { useEffect, useRef } from 'react';
import TextareaAutosize from 'react-textarea-autosize';
import Sources from './MessageInputActions/Sources';
import Optimization from './MessageInputActions/Optimization';
import Attach from './MessageInputActions/Attach';
import { useChat } from '@/lib/hooks/useChat';
import ModelSelector from './MessageInputActions/ChatModelSelector';

interface EmptyChatMessageInputProps {
  message: string;
  setMessage: (value: string) => void;
  focusToken?: number;
}

const EmptyChatMessageInput = ({
  message,
  setMessage,
  focusToken = 0,
}: EmptyChatMessageInputProps) => {
  const { sendMessage, files, setFiles, fileIds, setFileIds } = useChat();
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
    inputRef.current?.focus();

    return () => {
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

  useEffect(() => {
    if (focusToken > 0) {
      inputRef.current?.focus();
    }
  }, [focusToken]);

  const handleSubmit = () => {
    if (message.trim().length === 0) return;
    sendMessage(message);
    setMessage('');
  };

  const removeFile = (targetFileId: string) => {
    setFiles(files.filter((file) => file.fileId !== targetFileId));
    setFileIds(fileIds.filter((id) => id !== targetFileId));
  };

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        handleSubmit();
      }}
      className="w-full min-w-0"
    >
      <div className="rounded-[24px] bg-vane-surface-container-lowest border border-vane-outline-variant p-4 sm:p-5 shadow-omnibox dark:shadow-omnibox-dark flex flex-col gap-3 transition-colors duration-state-change focus-within:border-vane-outline/60 w-full min-w-0">
        <label htmlFor="vane-home-query" className="sr-only">
          Поисковый запрос
        </label>
        <TextareaAutosize
          id="vane-home-query"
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
          minRows={3}
          className="w-full bg-transparent border-0 p-0 text-[15px] sm:text-[16px] leading-[24px] text-vane-on-surface placeholder:text-vane-on-surface-muted resize-none focus:outline-none focus-visible:outline-none max-h-48 min-w-0"
          placeholder="Спросите о чём угодно или опишите задачу..."
        />

        {files.length > 0 && (
          <div
            className="flex flex-wrap items-center gap-2 min-w-0"
            aria-label="Прикреплённые файлы"
          >
            {files.map((file) => (
              <span
                key={file.fileId}
                className="inline-flex items-center gap-1.5 rounded-full bg-vane-surface-container text-vane-on-surface border border-vane-outline-variant pl-2.5 pr-1.5 py-1 text-[12px] font-medium max-w-full min-w-0"
              >
                <FileText
                  size={14}
                  className="text-vane-secondary shrink-0"
                  aria-hidden="true"
                />
                <span className="truncate min-w-0" title={file.fileName}>
                  {file.fileName}
                </span>
                <button
                  type="button"
                  onClick={() => removeFile(file.fileId)}
                  aria-label={`Удалить ${file.fileName}`}
                  className="inline-flex items-center justify-center w-5 h-5 rounded-full text-vane-on-surface-muted hover:bg-vane-surface-container-high hover:text-vane-on-surface shrink-0"
                >
                  <X size={13} aria-hidden="true" />
                </button>
              </span>
            ))}
          </div>
        )}

        <div className="pt-3 border-t border-vane-outline-variant flex flex-wrap items-center justify-between gap-2 min-w-0">
          <div className="flex flex-wrap items-center gap-1.5 min-w-0">
            <Optimization variant="pill" />
            <Sources variant="chips" />
          </div>

          <div className="flex items-center gap-1 min-w-0 max-w-full ml-auto">
            <ModelSelector variant="pill" />
            <Attach inlineChips />
            <button
              type="submit"
              aria-label="Найти ответ"
              disabled={message.trim().length === 0}
              className="inline-flex items-center justify-center w-9 h-9 rounded-full bg-vane-primary text-vane-on-primary shadow-sm hover:bg-vane-primary-container hover:text-vane-on-primary-container disabled:bg-vane-surface-container disabled:text-vane-on-surface-muted disabled:shadow-none active:scale-95 transition-colors duration-state-change shrink-0"
            >
              <ArrowUp size={18} aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>
    </form>
  );
};

export default EmptyChatMessageInput;
