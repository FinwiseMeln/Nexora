'use client';

import { Fragment, useEffect, useRef } from 'react';
import MessageInput from './MessageInput';
import MessageBox from './MessageBox';
import MessageBoxLoading from './MessageBoxLoading';
import { useChat } from '@/lib/hooks/useChat';

const Chat = () => {
  const { sections, loading, messageAppeared, messages } = useChat();
  const dividerRef = useRef<HTMLDivElement | null>(null);
  const messageEnd = useRef<HTMLDivElement | null>(null);
  const lastScrolledRef = useRef<number>(0);

  useEffect(() => {
    if (messages.length === 1) {
      document.title = `${messages[0].query.substring(0, 40)} — Vane`;
    }

    if (sections.length > lastScrolledRef.current) {
      messageEnd.current?.scrollIntoView({ behavior: 'auto' });
      lastScrolledRef.current = sections.length;
    }
  }, [messages, sections.length]);

  return (
    <div className="flex flex-col min-h-[calc(100vh-7.5rem)] min-w-0">
      <div className="flex-1 flex flex-col gap-8 pt-6 pb-8 min-w-0">
        {sections.map((section, i) => {
          const isLast = i === sections.length - 1;

          return (
            <Fragment key={section.message.messageId}>
              <MessageBox
                section={section}
                sectionIndex={i}
                dividerRef={isLast ? dividerRef : undefined}
                isLast={isLast}
              />
              {!isLast && (
                <div className="h-px w-full bg-vane-outline-variant" />
              )}
            </Fragment>
          );
        })}
        {loading && !messageAppeared && <MessageBoxLoading />}
        <div ref={messageEnd} className="h-0" />
      </div>

      {/* In-flow bottom follow-up composer: NEVER overlaps answer text, steps, tables, or action buttons on any viewport! */}
      <div className="pt-4 pb-[calc(1.25rem+env(safe-area-inset-bottom))] border-t border-vane-outline-variant/60">
        <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_280px] xl:grid-cols-[minmax(0,1fr)_310px] gap-6 lg:gap-8 min-w-0">
          <div className="min-w-0 w-full">
            <MessageInput />
          </div>
          <div className="hidden lg:block" aria-hidden="true" />
        </div>
      </div>
    </div>
  );
};

export default Chat;
