'use client';

import { newsSummaryHref } from '@/lib/newsSummary';
import { ArrowRight, Newspaper, RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';

interface Article {
  title: string;
  content: string;
  url: string;
  thumbnail: string;
}

function buildThumbnailSrc(raw: string): string {
  try {
    const parsed = new URL(raw);
    const id = parsed.searchParams.get('id');
    if (id !== null) {
      return `${parsed.origin}${parsed.pathname}?id=${encodeURIComponent(id)}`;
    }
    return parsed.href;
  } catch {
    return '';
  }
}

const NewsArticleWidget = () => {
  const [article, setArticle] = useState<Article | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [imgFailed, setImgFailed] = useState(false);

  const loadNews = useCallback(
    async (first: boolean, signal?: AbortSignal, setRetry?: (t: ReturnType<typeof setTimeout>) => void) => {
      try {
        const response = await fetch('/api/discover?mode=preview', { signal });
        if (!response.ok) throw new Error('News fetch failed');
        const { blogs } = await response.json();
        const items = (Array.isArray(blogs) ? blogs : []).filter(
          (item: Article) => item?.thumbnail && item?.url && item?.title,
        );
        if (!items.length) throw new Error('No news items');
        const picked = items[Math.floor(Math.random() * items.length)];
        setArticle(picked);
        setImgFailed(false);
        setError(false);
        setLoading(false);
      } catch {
        if (signal?.aborted) return;
        setError(true);
        setLoading(false);
        if (first && setRetry) {
          setRetry(setTimeout(() => loadNews(false, signal), 5000));
        }
      }
    },
    [],
  );

  useEffect(() => {
    const controller = new AbortController();
    let retry: ReturnType<typeof setTimeout> | undefined;
    loadNews(true, controller.signal, (timer) => {
      retry = timer;
    });
    return () => {
      controller.abort();
      if (retry) clearTimeout(retry);
    };
  }, [loadNews]);

  const thumbSrc = article ? buildThumbnailSrc(article.thumbnail) : '';

  return (
    <article
      data-testid="news-widget"
      className="rounded-[20px] bg-vane-surface-container-lowest border border-vane-outline-variant overflow-hidden shadow-sm hover:border-vane-secondary transition-colors duration-state-change flex flex-col w-full min-w-0"
      style={{ minHeight: 116 }}
    >
      {loading ? (
        <div className="animate-pulse flex flex-col w-full">
          <div className="h-44 w-full bg-vane-surface-container" />
          <div className="p-4 flex flex-col gap-2">
            <div className="h-3 w-24 rounded bg-vane-surface-container" />
            <div className="h-5 w-4/5 rounded bg-vane-surface-container" />
            <div className="h-3 w-full rounded bg-vane-surface-container" />
            <div className="h-3 w-2/3 rounded bg-vane-surface-container" />
          </div>
        </div>
      ) : error || !article ? (
        <div className="flex items-center justify-between gap-3 p-4 min-h-[116px]">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-10 h-10 rounded-2xl bg-vane-surface-container text-vane-on-surface-muted flex items-center justify-center shrink-0">
              <Newspaper size={18} aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <p className="text-[14px] font-medium text-vane-on-surface">
                Новости недоступны
              </p>
              <p className="text-[12px] text-vane-on-surface-muted">
                Попробуйте обновить ленту позже
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              setLoading(true);
              setError(false);
              loadNews(false);
            }}
            className="inline-flex items-center gap-1 rounded-full bg-vane-surface-container-low border border-vane-outline-variant px-3 py-1.5 text-[12px] font-medium text-vane-on-surface hover:bg-vane-surface-container transition-colors duration-state-change shrink-0"
          >
            <RefreshCw size={13} aria-hidden="true" />
            <span>Повторить</span>
          </button>
        </div>
      ) : (
        <a
          title={article.title}
          href={newsSummaryHref(article.url)}
          className="group flex flex-col w-full h-full min-w-0"
        >
          <div className="h-44 w-full overflow-hidden bg-vane-surface-container shrink-0 flex items-center justify-center">
            {thumbSrc && !imgFailed ? (
              <img
                className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-surface-enter"
                src={thumbSrc}
                alt={article.title}
                onError={() => setImgFailed(true)}
              />
            ) : (
              <Newspaper
                size={32}
                className="text-vane-on-surface-muted/60"
                aria-hidden="true"
              />
            )}
          </div>
          <div
            style={{ overflowWrap: 'anywhere' }}
            className="p-4 flex flex-col gap-1.5 min-w-0"
          >
            <div className="flex items-center justify-between gap-2 text-[12px] font-medium">
              <span className="text-vane-primary truncate">Главное</span>
              <span className="text-vane-on-surface-muted shrink-0">Обзор</span>
            </div>
            <h3 className="font-title text-[16px] leading-[22px] font-semibold text-vane-on-surface group-hover:text-vane-primary transition-colors duration-state-change line-clamp-3 min-w-0">
              {article.title}
            </h3>
            {article.content && (
              <p className="text-[14px] leading-[20px] text-vane-on-surface-muted line-clamp-2 min-w-0">
                {article.content}
              </p>
            )}
            <div className="pt-1 inline-flex items-center gap-1 text-[12px] font-medium text-vane-secondary">
              <span>Выжимка на русском</span>
              <ArrowRight size={14} aria-hidden="true" />
            </div>
          </div>
        </a>
      )}
    </article>
  );
};

export default NewsArticleWidget;
