'use client';

import {
  AlertCircle,
  Brain,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  FileText,
  Loader2,
  Search,
  StopCircle,
  BookOpen,
} from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { useEffect, useState } from 'react';
import { ResearchBlock, ResearchBlockSubStep } from '@/lib/types';
import { useChat } from '@/lib/hooks/useChat';

const getStepIcon = (step: ResearchBlockSubStep) => {
  if (step.type === 'reasoning') return <Brain className="w-3.5 h-3.5" aria-hidden="true" />;
  if (step.type === 'searching' || step.type === 'upload_searching') {
    return <Search className="w-3.5 h-3.5" aria-hidden="true" />;
  }
  if (step.type === 'search_results' || step.type === 'upload_search_results') {
    return <FileText className="w-3.5 h-3.5" aria-hidden="true" />;
  }
  if (step.type === 'reading') {
    return <BookOpen className="w-3.5 h-3.5" aria-hidden="true" />;
  }
  return <FileText className="w-3.5 h-3.5" aria-hidden="true" />;
};

const getStepTitle = (
  step: ResearchBlockSubStep,
  isStreaming: boolean,
): string => {
  if (step.type === 'reasoning') {
    return isStreaming && !step.reasoning ? 'Анализ запроса…' : 'Анализ запроса';
  }
  if (step.type === 'searching') {
    const queries = Array.isArray(step.searching) ? step.searching : [];
    return `Поиск · запросов: ${queries.length}`;
  }
  if (step.type === 'search_results') {
    return `Получено результатов: ${step.reading.length}`;
  }
  if (step.type === 'reading') {
    return `Открыто источников: ${step.reading.length}`;
  }
  if (step.type === 'upload_searching') {
    return 'Поиск по прикреплённым файлам';
  }
  if (step.type === 'upload_search_results') {
    return `Фрагментов из файлов: ${step.results.length}`;
  }
  return 'Обработка';
};

const AssistantSteps = ({
  block,
  status,
  isLast,
  compact = false,
  isStopped = false,
}: {
  block: ResearchBlock;
  status: 'answering' | 'completed' | 'partial' | 'stopped' | 'error';
  isLast: boolean;
  compact?: boolean;
  isStopped?: boolean;
}) => {
  const [isExpanded, setIsExpanded] = useState(
    !compact && isLast && status === 'answering' && !isStopped,
  );
  const { researchEnded, loading } = useChat();

  const isError = status === 'error';
  const isHalted = Boolean(isStopped) && !isError;

  useEffect(() => {
    if (compact) return;
    if ((researchEnded || isHalted) && isLast) {
      setIsExpanded(false);
    } else if (status === 'answering' && isLast) {
      setIsExpanded(true);
    }
  }, [researchEnded, isHalted, status, isLast, compact]);

  if (!block || block.data.subSteps.length === 0) return null;

  const isRunning =
    isLast && loading && !researchEnded && !isError && !isHalted;
  const stepCount = block.data.subSteps.length;

  return (
    <div className="rounded-2xl bg-vane-surface-container-low border border-vane-outline-variant overflow-hidden min-w-0">
      <button
        type="button"
        aria-expanded={isExpanded}
        onClick={() => setIsExpanded((v) => !v)}
        className="w-full flex items-center justify-between gap-2 px-3.5 py-2.5 hover:bg-vane-surface-container transition-colors duration-state-change text-left"
      >
        <span className="flex items-center gap-2 min-w-0">
          {isRunning ? (
            <Loader2
              size={16}
              className="text-vane-secondary animate-spin shrink-0"
              aria-hidden="true"
            />
          ) : isError ? (
            <AlertCircle
              size={16}
              className="text-vane-error shrink-0"
              aria-hidden="true"
            />
          ) : isHalted ? (
            <StopCircle
              size={16}
              className="text-vane-on-surface-muted shrink-0"
              aria-hidden="true"
            />
          ) : (
            <CheckCircle2
              size={16}
              className="text-vane-success shrink-0"
              aria-hidden="true"
            />
          )}
          <span className="text-[13px] font-medium text-vane-on-surface leading-snug break-words tabular-nums">
            {isRunning
              ? `Этапы исследования · выполняется (${stepCount})`
              : isError
                ? `Этапы исследования · завершено с ошибкой (${stepCount})`
                : isHalted
                  ? `Этапы исследования · Остановлено пользователем (${stepCount})`
                  : `Этапы исследования · шагов: ${stepCount}`}
          </span>
        </span>
        {isExpanded ? (
          <ChevronUp size={16} className="text-vane-on-surface-muted shrink-0" aria-hidden="true" />
        ) : (
          <ChevronDown size={16} className="text-vane-on-surface-muted shrink-0" aria-hidden="true" />
        )}
      </button>

      <AnimatePresence>
        {isExpanded && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.18 }}
            className="border-t border-vane-outline-variant"
          >
            <div className="p-3.5 flex flex-col gap-2.5">
              {block.data.subSteps.map((step, index) => {
                const isLastStep = index === block.data.subSteps.length - 1;
                const isStreaming = isRunning && isLastStep;

                return (
                  <div key={step.id} className="flex gap-2.5 min-w-0">
                    <div className="flex flex-col items-center shrink-0">
                      <span
                        className={`rounded-full p-1.5 bg-vane-surface-container-lowest border border-vane-outline-variant text-vane-secondary ${isStreaming ? 'animate-pulse' : ''}`}
                      >
                        {getStepIcon(step)}
                      </span>
                      {index < block.data.subSteps.length - 1 && (
                        <span className="w-px flex-1 min-h-[16px] bg-vane-outline-variant mt-1" />
                      )}
                    </div>

                    <div className="flex-1 min-w-0 pb-1">
                      <p className="text-[13px] font-medium text-vane-on-surface tabular-nums">
                        {getStepTitle(step, isStreaming)}
                      </p>

                      {step.type === 'reasoning' && step.reasoning && (
                        <p className="text-[12px] leading-5 text-vane-on-surface-muted mt-0.5 break-words">
                          {step.reasoning}
                        </p>
                      )}

                      {step.type === 'searching' &&
                        Array.isArray(step.searching) &&
                        step.searching.length > 0 && (
                          <div className="flex flex-wrap gap-1.5 mt-1.5">
                            {step.searching.map((query, idx) => (
                              <span
                                key={idx}
                                className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium bg-vane-surface-container-lowest text-vane-on-surface-muted border border-vane-outline-variant break-all"
                              >
                                {query}
                              </span>
                            ))}
                          </div>
                        )}

                      {(step.type === 'search_results' ||
                        step.type === 'reading') &&
                        step.reading.length > 0 && (
                          <div className="flex flex-wrap gap-1.5 mt-1.5">
                            {step.reading.slice(0, 6).map((result, idx) => {
                              const url = result.metadata?.url || '';
                              const title = result.metadata?.title || 'Источник';
                              const safeUrl = /^https?:\/\//i.test(url) ? url : undefined;
                              return safeUrl ? (
                                <a
                                  key={idx}
                                  href={safeUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-vane-surface-container-lowest text-vane-secondary hover:bg-vane-secondary-container/50 border border-vane-outline-variant max-w-full min-w-0"
                                >
                                  <span className="truncate">{title}</span>
                                </a>
                              ) : (
                                <span
                                  key={idx}
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-vane-surface-container-lowest text-vane-on-surface-muted border border-vane-outline-variant max-w-full min-w-0"
                                >
                                  <span className="truncate">{title}</span>
                                </span>
                              );
                            })}
                          </div>
                        )}

                      {step.type === 'upload_searching' &&
                        step.queries.length > 0 && (
                          <div className="flex flex-wrap gap-1.5 mt-1.5">
                            {step.queries.map((query, idx) => (
                              <span
                                key={idx}
                                className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium bg-vane-surface-container-lowest text-vane-on-surface-muted border border-vane-outline-variant break-all"
                              >
                                {query}
                              </span>
                            ))}
                          </div>
                        )}

                      {step.type === 'upload_search_results' &&
                        step.results.length > 0 && (
                          <div className="mt-1.5 flex flex-wrap gap-1.5">
                            {step.results.slice(0, 4).map((result, idx) => {
                              const title =
                                result.metadata?.title ||
                                result.metadata?.fileName ||
                                'Документ';
                              return (
                                <span
                                  key={idx}
                                  className="inline-flex items-center gap-1 rounded-full border border-vane-outline-variant bg-vane-surface-container-lowest px-2.5 py-1 text-[11px] font-medium text-vane-on-surface max-w-full min-w-0"
                                >
                                  <FileText size={12} className="text-vane-secondary shrink-0" aria-hidden="true" />
                                  <span className="truncate">{title}</span>
                                </span>
                              );
                            })}
                          </div>
                        )}
                    </div>
                  </div>
                );
              })}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};

export default AssistantSteps;
