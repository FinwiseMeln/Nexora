'use client';

import DeleteChat from '@/components/DeleteChat';
import { formatTimeDifferenceRu } from '@/lib/utils';
import { Bookmark, ClockIcon, FileText, Globe2Icon } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';

export interface Chat {
  id: string;
  title: string;
  createdAt: string;
  sources: string[];
  files: { fileId: string; name: string }[];
}

const SOURCE_LABELS: Record<string, string> = {
  web: 'Веб',
  academic: 'Наука',
  discussions: 'Соцсети',
};

const Page = () => {
  const [chats, setChats] = useState<Chat[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const fetchChats = async () => {
      setLoading(true);
      try {
        const res = await fetch('/api/chats', {
          method: 'GET',
          headers: {
            'Content-Type': 'application/json',
          },
        });
        const data = await res.json();
        setChats(Array.isArray(data?.chats) ? data.chats : []);
      } catch {
        setChats([]);
      } finally {
        setLoading(false);
      }
    };

    fetchChats();
  }, []);

  return (
    <div className="py-6 sm:py-8 min-w-0">
      <div className="flex flex-col border-b border-vane-outline-variant pb-5 gap-3">
        <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3 min-w-0">
          <div className="flex items-center gap-3 min-w-0">
            <span className="w-11 h-11 rounded-2xl bg-vane-primary-tint text-vane-primary flex items-center justify-center shrink-0">
              <Bookmark size={22} aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <h1 className="font-headline text-[28px] sm:text-[34px] leading-tight font-semibold tracking-[-0.02em] text-vane-on-surface">
                Библиотека
              </h1>
              <p className="text-[13px] text-vane-on-surface-muted">
                История запросов, источников и загруженных файлов
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 text-[12px] text-vane-on-surface-muted shrink-0">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-vane-surface-container-low border border-vane-outline-variant px-3 py-1 tabular-nums">
              <Bookmark size={13} aria-hidden="true" />
              {loading ? 'Загрузка…' : `Записей: ${chats.length}`}
            </span>
          </div>
        </div>
      </div>

      {loading ? (
        <div className="flex flex-row items-center justify-center min-h-[50vh]">
          <div
            className="w-8 h-8 rounded-full border-2 border-vane-outline-variant border-t-vane-primary animate-spin"
            aria-label="Загрузка библиотеки"
          />
        </div>
      ) : chats.length === 0 ? (
        <div className="flex flex-col items-center justify-center min-h-[55vh] px-2 text-center gap-2">
          <div className="flex items-center justify-center w-12 h-12 rounded-2xl border border-vane-outline-variant bg-vane-surface-container-low">
            <Bookmark className="text-vane-on-surface-muted" aria-hidden="true" />
          </div>
          <p className="mt-1 text-vane-on-surface text-[14px] font-medium">
            Сохранённых запросов пока нет
          </p>
          <p className="text-vane-on-surface-muted text-[13px]">
            <Link href="/" className="text-vane-secondary hover:underline">
              Начните новый поиск
            </Link>
            , чтобы он появился здесь.
          </p>
        </div>
      ) : (
        <div className="pt-5 pb-16 min-w-0">
          <div className="rounded-[20px] border border-vane-outline-variant overflow-hidden bg-vane-surface-container-lowest shadow-sm divide-y divide-vane-outline-variant">
            {chats.map((chat) => {
              const sourcesList = (chat.sources || []).map(
                (s) => SOURCE_LABELS[s] || s,
              );
              const sourcesLabel =
                sourcesList.length === 0
                  ? null
                  : sourcesList.length <= 3
                    ? sourcesList.join(', ')
                    : `${sourcesList.slice(0, 2).join(', ')} + ${sourcesList.length - 2}`;

              return (
                <div
                  key={chat.id}
                  className="group flex flex-col gap-2 p-4 hover:bg-vane-surface-container-low transition-colors duration-state-change min-w-0"
                >
                  <div className="flex items-start justify-between gap-3 min-w-0">
                    <Link
                      href={`/c/${chat.id}`}
                      className="flex-1 min-w-0 text-vane-on-surface text-[15px] sm:text-[16px] font-medium leading-snug line-clamp-2 group-hover:text-vane-primary transition-colors duration-state-change"
                      style={{ overflowWrap: 'anywhere' }}
                      title={chat.title}
                    >
                      {chat.title}
                    </Link>
                    <div className="pt-0.5 shrink-0">
                      <DeleteChat
                        chatId={chat.id}
                        chats={chats}
                        setChats={setChats}
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 text-vane-on-surface-muted text-[12px]">
                    <span className="inline-flex items-center gap-1 tabular-nums">
                      <ClockIcon size={13} aria-hidden="true" />
                      {formatTimeDifferenceRu(new Date(), chat.createdAt)}
                    </span>

                    {sourcesLabel && (
                      <span className="inline-flex items-center gap-1 bg-vane-surface-container-low border border-vane-outline-variant rounded-full px-2 py-0.5">
                        <Globe2Icon size={12} aria-hidden="true" />
                        {sourcesLabel}
                      </span>
                    )}
                    {chat.files && chat.files.length > 0 && (
                      <span className="inline-flex items-center gap-1 bg-vane-surface-container-low border border-vane-outline-variant rounded-full px-2 py-0.5 tabular-nums">
                        <FileText size={12} aria-hidden="true" />
                        Файлов: {chat.files.length}
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};

export default Page;
