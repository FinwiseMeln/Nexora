/* eslint-disable @next/next/no-img-element */
import {
  Dialog,
  DialogPanel,
  DialogTitle,
  Transition,
  TransitionChild,
} from '@headlessui/react';
import { BookOpen, ChevronDown, ChevronUp, FileText, X } from 'lucide-react';
import { Fragment, useState } from 'react';
import { Chunk } from '@/lib/types';
import { citationHref, usedReferences } from '@/lib/formatCitations';

function getDomainLabel(url: string): string {
  if (!url) return 'Источник';
  if (url.startsWith('file_id://')) return 'Файл';
  try {
    return new URL(url).hostname.replace(/^www\./i, '');
  } catch {
    return url.replace(/^https?:\/\/(www\.)?/i, '').split('/')[0] || 'Источник';
  }
}

function getSafeHref(url: string): string | undefined {
  if (!url) return undefined;
  if (/^https?:\/\//i.test(url)) return url;
  return undefined;
}

const SourceCard = ({ source, index, used }: { source: Chunk; index: number; used:boolean }) => {
  const url = source.metadata?.url || '';
  const isFile = url.startsWith('file_id://');
  const domain = isFile
    ? source.metadata?.fileName || 'Прикреплённый файл'
    : getDomainLabel(url);
  const title = source.metadata?.title || domain;
  const href = getSafeHref(citationHref(source));

  const inner = (
    <>
      <div className="flex items-center justify-between gap-2 min-w-0">
        <span className="inline-flex items-center gap-1.5 min-w-0 flex-1 text-[12px] font-medium text-vane-secondary truncate">
          {isFile ? (
            <FileText size={13} className="shrink-0" aria-hidden="true" />
          ) : null}
          <span className="truncate">{domain}</span>
        </span>
        <span className="font-mono text-[11px] font-medium text-vane-on-surface-muted shrink-0 tabular-nums">
          [{index + 1}]
        </span>
      </div>
      <p className="text-[12px] leading-[17px] font-medium text-vane-on-surface group-hover:text-vane-primary transition-colors duration-state-change line-clamp-2 min-w-0 break-words">
        {title}{source.metadata.page ? ' · с. '+source.metadata.page : ''}
      </p>
      <span className="text-[11px] text-vane-on-surface-muted">
        {used ? 'В ответе' : 'Найдено'} · {isFile ? 'Вложение' : source.metadata.kind === 'snippet' ? 'Сниппет' : 'Документ'}
      </span>
      {!isFile && source.metadata.excerpt && (
        <p className="text-xs line-clamp-3 break-words">{source.metadata.excerpt}</p>
      )}
    </>
  );

  const cardClasses =
    'group h-full rounded-2xl bg-vane-surface-container-lowest border border-vane-outline-variant hover:border-vane-secondary hover:bg-vane-surface-container-low p-3 flex flex-col justify-between gap-1.5 transition-colors duration-state-change min-w-0 text-left';

  if (isFile) {
    return (
      <details className={cardClasses}>
        <summary className="cursor-pointer">{inner}</summary>
        <p className="mt-2 whitespace-pre-wrap text-xs break-words">{source.metadata.excerpt || source.content}</p>
      </details>
    );
  }
  if (!href) {
    return (
      <div className={cardClasses} title={title}>
        {inner}
      </div>
    );
  }

  return (
    <a
      className={cardClasses}
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      title={title}
    >
      {inner}
    </a>
  );
};

const MessageSources = ({
  sources,
  answer,
  compact = false,
}: {
  sources: Chunk[];
  answer: string;
  compact?: boolean;
}) => {
  const used = usedReferences(answer);
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [expandedCompact, setExpandedCompact] = useState(false);

  const closeModal = () => {
    setIsDialogOpen(false);
    document.body.classList.remove('overflow-hidden-scrollable');
  };

  const openModal = () => {
    setIsDialogOpen(true);
    document.body.classList.add('overflow-hidden-scrollable');
  };

  if (sources.length === 0) return null;

  const showFullGrid = !compact || expandedCompact;

  return (
    <section
      aria-label="Источники"
      className="flex flex-col gap-2.5 min-w-0"
    >
      {compact ? (
        <button
          type="button"
          onClick={() => setExpandedCompact((v) => !v)}
          aria-expanded={expandedCompact}
          className="inline-flex items-center justify-between gap-2 w-full sm:w-auto self-start rounded-full bg-vane-surface-container-low border border-vane-outline-variant hover:bg-vane-surface-container px-3.5 py-1.5 text-[12px] font-medium text-vane-on-surface transition-colors duration-state-change"
        >
          <span className="inline-flex items-center gap-1.5">
            <BookOpen
              size={14}
              className="text-vane-secondary shrink-0"
              aria-hidden="true"
            />
            <span className="tabular-nums">Источники · {sources.length}</span>
          </span>
          {expandedCompact ? (
            <ChevronUp size={14} className="text-vane-on-surface-muted" aria-hidden="true" />
          ) : (
            <ChevronDown size={14} className="text-vane-on-surface-muted" aria-hidden="true" />
          )}
        </button>
      ) : (
        <div className="flex items-center gap-2">
          <BookOpen
            size={18}
            className="text-vane-secondary shrink-0"
            aria-hidden="true"
          />
          <h3 className="font-title text-[16px] leading-5 font-semibold text-vane-on-surface tabular-nums">
            Источники · {sources.length}
          </h3>
        </div>
      )}

      {showFullGrid && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 items-stretch min-w-0">
          {sources
            .slice(0, sources.length > 4 ? 3 : sources.length)
            .map((source, i) => (
              <SourceCard
                key={`${source.metadata?.url || 'src'}-${i}`}
                source={source}
                index={i} used={used.has(i+1)}
              />
            ))}

          {sources.length > 4 && (
            <button
              type="button"
              onClick={openModal}
              className="h-full rounded-2xl bg-vane-surface-container-low border border-vane-outline-variant hover:border-vane-secondary hover:bg-vane-surface-container p-3 flex flex-col justify-between gap-2 transition-colors duration-state-change text-left min-w-0"
            >
              <span className="font-mono text-[11px] text-vane-secondary font-medium tabular-nums">
                +{sources.length - 3}
              </span>
              <span className="text-[12px] font-medium text-vane-on-surface">
                Показать все ({sources.length})
              </span>
            </button>
          )}
        </div>
      )}

      <Transition appear show={isDialogOpen} as={Fragment}>
        <Dialog as="div" className="relative z-50" onClose={closeModal}>
          <div className="fixed inset-0 bg-black/35 backdrop-blur-sm overflow-y-auto">
            <div className="flex min-h-full items-center justify-center p-4">
              <TransitionChild
                as={Fragment}
                enter="ease-out duration-150"
                enterFrom="opacity-0 scale-95"
                enterTo="opacity-100 scale-100"
                leave="ease-in duration-100"
                leaveFrom="opacity-100 scale-100"
                leaveTo="opacity-0 scale-95"
              >
                <DialogPanel className="w-full max-w-2xl rounded-[24px] bg-vane-surface-container-lowest border border-vane-outline-variant p-5 sm:p-6 shadow-omnibox dark:shadow-omnibox-dark flex flex-col gap-4">
                  <div className="flex items-center justify-between gap-3">
                    <DialogTitle className="font-headline text-[18px] font-semibold text-vane-on-surface tabular-nums">
                      Источники · {sources.length}
                    </DialogTitle>
                    <button
                      type="button"
                      onClick={closeModal}
                      aria-label="Закрыть источники"
                      className="inline-flex items-center justify-center w-8 h-8 rounded-full text-vane-on-surface-muted hover:bg-vane-surface-container hover:text-vane-on-surface"
                    >
                      <X size={16} aria-hidden="true" />
                    </button>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 overflow-y-auto max-h-[60vh] pr-1">
                    {sources.map((source, i) => (
                      <SourceCard
                        key={`modal-${source.metadata?.url || 'src'}-${i}`}
                        source={source}
                        index={i} used={used.has(i+1)}
                      />
                    ))}
                  </div>
                </DialogPanel>
              </TransitionChild>
            </div>
          </div>
        </Dialog>
      </Transition>
    </section>
  );
};

export default MessageSources;
