'use client';

/* eslint-disable @next/next/no-img-element */
import React, { MutableRefObject, useEffect, useState } from 'react';
import { cn } from '@/lib/utils';
import {
  AlertCircle,
  CornerDownRight,
  Layers3,
  Loader2,
  Plus,
  SlidersHorizontal,
  Sparkles,
  StopCircle,
  Volume2,
} from 'lucide-react';
import Markdown, { MarkdownToJSX, RuleType } from 'markdown-to-jsx';
import Copy from './MessageActions/Copy';
import Rewrite from './MessageActions/Rewrite';
import MessageSources from './MessageSources';
import SearchImages from './SearchImages';
import SearchVideos from './SearchVideos';
import { useSpeech } from 'react-text-to-speech';
import ThinkBox from './ThinkBox';
import { useChat, Section } from '@/lib/hooks/useChat';
import Citation from './MessageRenderer/Citation';
import AssistantSteps from './AssistantSteps';
import { ResearchBlock } from '@/lib/types';
import { citationHref, splitTextByCitations } from '@/lib/formatCitations';
import Renderer from './Widgets/Renderer';
import CodeBlock from './MessageRenderer/CodeBlock';

const MODE_LABELS: Record<string, string> = {
  speed: 'Скорость',
  balanced: 'Баланс',
  quality: 'Качество',
};

const SOURCE_LABELS: Record<string, string> = {
  web: 'Веб',
  academic: 'Наука',
  discussions: 'Reddit',
};

const ThinkTagProcessor = ({
  children,
  thinkingEnded,
}: {
  children: React.ReactNode;
  thinkingEnded: boolean;
}) => {
  return (
    <ThinkBox content={children as string} thinkingEnded={thinkingEnded} />
  );
};

const TableWrapper = ({
  children,
  ...props
}: React.TableHTMLAttributes<HTMLTableElement>) => (
  <div className="my-4 w-full max-w-full overflow-x-auto rounded-2xl border border-vane-outline-variant bg-vane-surface-container-lowest">
    <table {...props} className="w-full min-w-[420px] text-left border-collapse text-[13px] sm:text-[14px]">
      {children}
    </table>
  </div>
);

const MessageBox = ({
  section,
  sectionIndex,
  dividerRef,
  isLast,
}: {
  section: Section;
  sectionIndex: number;
  dividerRef?: MutableRefObject<HTMLDivElement | null>;
  isLast: boolean;
}) => {
  const {
    loading,
    sendMessage,
    rewrite,
    researchEnded,
    chatHistory,
    optimizationMode,
    sources: activeSources,
    chatModelProvider,
  } = useChat();

  const [modelLabel, setModelLabel] = useState<string>('');

  useEffect(() => {
    setModelLabel(chatModelProvider?.key || '');
  }, [chatModelProvider]);

  const request = section.message.responseBlocks.find(block=>block.type==='request')?.data;
  const mode = request?.mode ?? optimizationMode;
  const isSpeedMode = mode === 'speed';
  const parsedMessage = section.parsedTextBlocks.join('\n\n');
  const speechMessage = section.speechMessage || '';
  const thinkingEnded = section.thinkingEnded;

  const sourceBlocks = section.message.responseBlocks.filter(
    (block): block is typeof block & { type: 'source' } =>
      block.type === 'source',
  );
  const sources = sourceBlocks.flatMap((block) => block.data);
  const autoMedia = isLast && (request?.sources ?? activeSources).includes('web') &&
    sources.some(source => /^https?:\/\//i.test(source.metadata.url));
  const hasContent = section.parsedTextBlocks.length > 0;
  const isError = section.message.status === 'error';
  const isStopped = section.message.responseBlocks.some(
    (block) => typeof block.id === 'string' && block.id.startsWith('stopped-'),
  );

  const { speechStatus, start, stop } = useSpeech({ text: speechMessage });

  let inLinkDepth = 0;

  const markdownOverrides: MarkdownToJSX.Options = {
    renderRule(next, node, renderChildren, state) {
      if (node.type === RuleType.codeInline) {
        return (
          <code
            key={state.key}
            className="font-mono text-[0.875em] px-1.5 py-0.5 rounded-md bg-vane-surface-container text-vane-on-surface border border-vane-outline-variant"
          >
            {node.text}
          </code>
        );
      }

      if (node.type === RuleType.codeBlock) {
        return (
          <CodeBlock key={state.key} language={node.lang || ''}>
            {node.text}
          </CodeBlock>
        );
      }

      if (node.type === RuleType.link || node.type === RuleType.refLink) {
        inLinkDepth += 1;
        try {
          return next();
        } finally {
          inLinkDepth -= 1;
        }
      }

      if (node.type === RuleType.text && inLinkDepth === 0) {
        const rawText = String(node.text ?? '');
        const segments = splitTextByCitations(rawText, sources);
        if (
          segments.length === 1 &&
          segments[0].type === 'text' &&
          segments[0].value === rawText
        ) {
          return next();
        }
        return (
          <React.Fragment key={state.key}>
            {segments.map((seg, idx) =>
              seg.type === 'citation' ? (
                <Citation key={`${state.key}-c-${idx}`} href={seg.href} source={sources[Number(seg.label)-1]}>
                  {seg.label}
                </Citation>
              ) : (
                <React.Fragment key={`${state.key}-t-${idx}`}>
                  {seg.value}
                </React.Fragment>
              ),
            )}
          </React.Fragment>
        );
      }

      return next();
    },
    overrides: {
      think: {
        component: ThinkTagProcessor,
        props: {
          thinkingEnded,
        },
      },
      citation: {
        component: ({children}: {children?: React.ReactNode}) => {
          const label = String(children ?? '').replace(/^\[|\]$/g,'');
          const source = sources[Number(label)-1];
          return source ? <Citation source={source} href={citationHref(source)}>{label}</Citation>
            : <span>〔не подтверждено источником〕</span>;
        },
      },
      table: {
        component: TableWrapper,
      },
      thead: {
        component: (props: any) => (
          <thead
            {...props}
            className="bg-vane-surface-container-low border-b border-vane-outline-variant"
          />
        ),
      },
      th: {
        component: (props: any) => (
          <th
            {...props}
            className="px-4 py-2.5 text-[12px] font-semibold text-vane-on-surface whitespace-nowrap"
          />
        ),
      },
      tbody: {
        component: (props: any) => (
          <tbody {...props} className="divide-y divide-vane-outline-variant" />
        ),
      },
      td: {
        component: (props: any) => (
          <td
            {...props}
            className="px-4 py-2.5 text-vane-on-surface tabular-nums align-top"
          />
        ),
      },
      a: {
        component: ({ href, children, ...props }: any) => {
          const isHash = typeof href === 'string' && href.startsWith('#');
          return (
            <a
              {...props}
              href={href}
              {...(isHash ? {} : { target: '_blank', rel: 'noopener noreferrer' })}
              className="text-vane-secondary hover:underline break-words"
            >
              {children}
            </a>
          );
        },
      },
    },
  };

  const modeLabel = MODE_LABELS[mode] || mode;
  const activeSourceLabels = (request?.sources ?? activeSources ?? [])
    .map((s) => SOURCE_LABELS[s] || s)
    .filter(Boolean);
  const researchBlocks = section.message.responseBlocks.filter(
    (block): block is ResearchBlock =>
      block.type === 'research' && block.data.subSteps.length > 0,
  );

  return (
    <article
      data-testid={`message-section-${sectionIndex}`}
      className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_280px] xl:grid-cols-[minmax(0,1fr)_310px] gap-6 lg:gap-8 items-start min-w-0"
    >
      {/* Left Main Column */}
      <div ref={dividerRef} className="flex flex-col gap-5 min-w-0 w-full">
        {/* Query Header */}
        <header className="flex flex-col gap-2.5 min-w-0">
          <div className="flex flex-wrap items-center gap-2 text-[12px]">
            <span className="inline-flex items-center gap-1 rounded-full bg-vane-secondary-container text-vane-on-secondary-container px-2.5 py-0.5 font-medium">
              <SlidersHorizontal size={12} aria-hidden="true" />
              <span>
                {modeLabel}
                {activeSourceLabels.length > 0
                  ? ` · ${activeSourceLabels.join(', ')}`
                  : ''}
              </span>
            </span>
            {modelLabel && (
              <span
                className="text-vane-on-surface-muted font-medium truncate max-w-[260px]"
                title={modelLabel}
              >
                {modelLabel}
              </span>
            )}
          </div>

          <h2 className="font-headline text-[24px] sm:text-[28px] leading-[1.28] font-semibold tracking-[-0.015em] text-vane-on-surface break-words">
            {section.message.query}
          </h2>
        </header>

        {/* Speed mode: compact collapsible sources before steps/answer; Balanced/Quality: full cards */}
        {sources.length > 0 && (
          <MessageSources sources={sources} compact={isSpeedMode} answer={parsedMessage} />
        )}

        {sourceBlocks.some(block=>block.failedSources?.length) && (
          <p role="status" className="text-xs text-vane-on-surface-muted">
            {Array.from(new Set(sourceBlocks.flatMap(block=>(block.failedSources ?? []).map(source=>{
              switch (source.status) {
                case 'rejected_quote': return 'Часть цитат не совпала с оригиналом.';
                case 'no_match': return 'В части документов не найден подходящий фрагмент.';
                case 'extract_error': return 'Не удалось извлечь цитаты из части документов.';
                case 'index_error': return 'Не удалось прочитать индекс вложения. Прикрепите файл заново.';
                case 'embedding_error': return 'Смысловой поиск частично недоступен.';
                default: return 'Часть источников недоступна.';
              }
            })))).join(' ')}
          </p>
        )}
        {sources.some(source=>source.metadata.retrieval==='lexical') && (
          <p className="text-xs text-vane-on-surface-muted">По части вложений выполнен текстовый поиск. Для смыслового поиска выберите исходную модель или прикрепите файл заново.</p>
        )}

        {/* Research Steps */}
        {researchBlocks.map((researchBlock) => (
          <AssistantSteps
            key={researchBlock.id}
            block={researchBlock}
            status={section.message.status}
            isLast={isLast}
            compact={isSpeedMode}
            isStopped={isStopped}
          />
        ))}

        {/* Initial waiting state before steps/text arrive */}
        {isLast &&
          loading &&
          !researchEnded &&
          researchBlocks.length === 0 &&
          !hasContent && (
            <div
              role="status"
              className="flex items-center gap-2.5 px-3.5 py-2.5 rounded-2xl bg-vane-surface-container-low border border-vane-outline-variant text-[13px] text-vane-on-surface-muted"
            >
              <Loader2
                size={15}
                className="text-vane-primary animate-spin shrink-0"
                aria-hidden="true"
              />
              <span>Подготовка поиска и ответа…</span>
            </div>
          )}

        {/* Widgets */}
        {section.widgets.length > 0 && <Renderer widgets={section.widgets} />}

        {/* Error banner (preserves any partial text below!) */}
        {isError && (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-2xl bg-vane-error-container text-vane-on-error-container border border-vane-error/30 px-4 py-3 text-[13px]"
          >
            <AlertCircle size={16} className="shrink-0 mt-0.5" aria-hidden="true" />
            <div className="min-w-0">
              <p className="font-medium">
                {hasContent
                  ? 'Ответ прерван — показан частичный результат'
                  : 'Не удалось получить ответ'}
              </p>
              <p className="opacity-85 mt-0.5">
                Можно повторить генерацию или задать уточняющий вопрос ниже.
              </p>
            </div>
          </div>
        )}

        {/* Answer Content */}
        <section className="flex flex-col gap-3 min-w-0">
          {(sources.length > 0 || hasContent) && (
            <div className="flex items-center gap-2">
              <Sparkles
                size={18}
                className={cn(
                  'text-vane-primary shrink-0',
                  isLast && loading && 'animate-pulse',
                )}
                aria-hidden="true"
              />
              <h3 className="font-headline text-[18px] leading-6 font-semibold text-vane-on-surface">
                Ответ
              </h3>
              {isLast && loading && hasContent && (
                <span className="text-[12px] text-vane-on-surface-muted">
                  Предварительный текст · проверяем ссылки…
                </span>
              )}
            </div>
          )}

          {hasContent && (
            <>
              <Markdown
                className={cn(
                  'prose prose-slate max-w-none break-words text-[15px] sm:text-[16px] leading-[1.65]',
                  'text-vane-on-surface prose-headings:font-headline prose-headings:text-vane-on-surface prose-strong:text-vane-on-surface prose-p:text-vane-on-surface prose-li:text-vane-on-surface prose-blockquote:text-vane-on-surface-muted prose-blockquote:border-vane-outline prose-hr:border-vane-outline-variant prose-pre:p-0 prose-pre:bg-transparent prose-pre:m-0 prose-table:m-0 prose-thead:border-none prose-tr:border-none',
                  'min-w-0',
                )}
                options={markdownOverrides}
              >
                {parsedMessage}
              </Markdown>

              {/* Actions Bar */}
              {!(loading && isLast) && (
                <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-vane-outline-variant">
                  <div className="flex flex-wrap items-center gap-2">
                    <Rewrite
                      rewrite={rewrite}
                      messageId={section.message.messageId}
                    />
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Copy initialMessage={parsedMessage} section={section} />
                    <button
                      type="button"
                      aria-label={
                        speechStatus === 'started'
                          ? 'Остановить озвучивание'
                          : 'Озвучить'
                      }
                      onClick={() => {
                        if (speechStatus === 'started') {
                          stop();
                        } else {
                          start();
                        }
                      }}
                      className="inline-flex items-center gap-1.5 rounded-full bg-vane-surface-container-low border border-vane-outline-variant hover:bg-vane-surface-container px-3 py-1.5 text-[12px] font-medium text-vane-on-surface-muted hover:text-vane-on-surface transition-colors duration-state-change"
                    >
                      {speechStatus === 'started' ? (
                        <>
                          <StopCircle
                            size={14}
                            className="text-vane-primary shrink-0"
                            aria-hidden="true"
                          />
                          <span>Стоп</span>
                        </>
                      ) : (
                        <>
                          <Volume2 size={14} className="shrink-0" aria-hidden="true" />
                          <span>Озвучить</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>
              )}

              {/* Related Questions */}
              {isLast &&
                section.suggestions &&
                section.suggestions.length > 0 &&
                !loading && (
                  <section aria-label="Похожие вопросы" className="mt-4 flex flex-col gap-2.5">
                    <div className="flex items-center gap-2">
                      <Layers3
                        size={17}
                        className="text-vane-secondary shrink-0"
                        aria-hidden="true"
                      />
                      <h3 className="font-headline text-[16px] leading-5 font-semibold text-vane-on-surface">
                        Похожие вопросы
                      </h3>
                    </div>
                    <div className="rounded-2xl border border-vane-outline-variant bg-vane-surface-container-low overflow-hidden divide-y divide-vane-outline-variant">
                      {section.suggestions.map((suggestion: string, i: number) => (
                        <button
                          key={i}
                          type="button"
                          onClick={() => sendMessage(suggestion)}
                          className="group w-full px-4 py-3 text-left hover:bg-vane-surface-container transition-colors duration-state-change flex items-center justify-between gap-3"
                        >
                          <span className="flex items-center gap-2.5 min-w-0">
                            <CornerDownRight
                              size={15}
                              aria-hidden="true"
                              className="text-vane-on-surface-muted group-hover:text-vane-primary shrink-0 transition-colors duration-state-change"
                            />
                            <span className="text-[14px] text-vane-on-surface leading-snug break-words">
                              {suggestion}
                            </span>
                          </span>
                          <Plus
                            size={16}
                            aria-hidden="true"
                            className="text-vane-on-surface-muted group-hover:text-vane-primary shrink-0 transition-colors duration-state-change"
                          />
                        </button>
                      ))}
                    </div>
                  </section>
                )}
            </>
          )}
        </section>
      </div>

      {/* Right sticky media column */}
      {hasContent && section.message.status === 'completed' && !isStopped && (
        <aside
          key={section.message.backendId}
          aria-label="Медиаматериалы"
          className="lg:sticky lg:top-[7.5rem] flex flex-col gap-4 w-full min-w-0"
        >
          <SearchImages
            query={section.message.query}
            auto={autoMedia}
            chatHistory={chatHistory.slice(0, (sectionIndex + 1) * 2)}
            messageId={section.message.backendId}
          />
          <SearchVideos
            auto={autoMedia}
            chatHistory={chatHistory.slice(0, (sectionIndex + 1) * 2)}
            query={section.message.query}
            messageId={section.message.backendId}
          />
        </aside>
      )}
    </article>
  );
};

export default MessageBox;
