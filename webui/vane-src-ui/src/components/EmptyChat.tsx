'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { BatteryCharging, Cpu } from 'lucide-react';
import EmptyChatMessageInput from './EmptyChatMessageInput';
import WeatherWidget from './WeatherWidget';
import NewsArticleWidget from './NewsArticleWidget';
import {
  getShowNewsWidget,
  getShowWeatherWidget,
} from '@/lib/config/clientRegistry';
import { formatTimeDifferenceRu } from '@/lib/utils';

interface RecentChat {
  id: string;
  title: string;
  createdAt: string;
}

const PROMPT_TEMPLATES = [
  {
    icon: BatteryCharging,
    accentClass: 'text-vane-primary',
    title: 'Твердотельные батареи',
    description: 'Технология, плотность энергии и сроки выхода на рынок',
    prompt:
      'Как устроены твердотельные аккумуляторы для электромобилей и когда они выйдут на массовый рынок?',
  },
  {
    icon: Cpu,
    accentClass: 'text-vane-secondary',
    title: 'Локальные LLM в Ollama',
    description: 'Сравнение моделей для запуска через Ollama',
    prompt:
      'Сравни открытые локальные LLM модели для работы на русском языке в Ollama',
  },
];

function formatRussianDate(): string {
  const formatted = new Intl.DateTimeFormat('ru-RU', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  }).format(new Date());
  return formatted.charAt(0).toUpperCase() + formatted.slice(1);
}

const EmptyChat = () => {
  const [showWeather, setShowWeather] = useState(() =>
    typeof window !== 'undefined' ? getShowWeatherWidget() : true,
  );
  const [showNews, setShowNews] = useState(() =>
    typeof window !== 'undefined' ? getShowNewsWidget() : true,
  );
  const [message, setMessage] = useState('');
  const [focusToken, setFocusToken] = useState(0);
  const [todayLabel, setTodayLabel] = useState('');
  const [recentChats, setRecentChats] = useState<RecentChat[]>([]);
  const [recentLoaded, setRecentLoaded] = useState(false);

  useEffect(() => {
    setTodayLabel(formatRussianDate());

    const updateWidgetVisibility = () => {
      setShowWeather(getShowWeatherWidget());
      setShowNews(getShowNewsWidget());
    };

    updateWidgetVisibility();
    window.addEventListener('client-config-changed', updateWidgetVisibility);
    window.addEventListener('storage', updateWidgetVisibility);

    return () => {
      window.removeEventListener(
        'client-config-changed',
        updateWidgetVisibility,
      );
      window.removeEventListener('storage', updateWidgetVisibility);
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();

    async function loadRecent() {
      try {
        const res = await fetch('/api/chats', { signal: controller.signal });
        if (!res.ok) throw new Error('Failed to load chats');
        const data = await res.json();
        const items = Array.isArray(data?.chats) ? data.chats.slice(0, 3) : [];
        setRecentChats(items);
      } catch {
        if (!controller.signal.aborted) {
          setRecentChats([]);
        }
      } finally {
        if (!controller.signal.aborted) {
          setRecentLoaded(true);
        }
      }
    }

    loadRecent();
    return () => controller.abort();
  }, []);

  const handleTemplateClick = (prompt: string) => {
    setMessage(prompt);
    setFocusToken((n) => n + 1);
  };

  return (
    <div className="py-6 sm:py-10 lg:py-12 w-full min-w-0">
      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1.62fr)_minmax(0,1fr)] gap-8 items-start min-w-0">
        {/* Left Column: Research Omnibox & Prompt Templates */}
        <section className="flex flex-col gap-6 min-w-0">
          <div className="flex flex-col gap-2.5 min-w-0">
            <h1 className="font-headline text-[28px] leading-[34px] sm:text-[40px] sm:leading-[48px] font-semibold tracking-[-0.02em] text-vane-on-surface">
              Исследование начинается здесь
            </h1>
            <p className="text-[15px] sm:text-[16px] leading-[24px] sm:leading-[26px] text-vane-on-surface-muted max-w-prose">
              Задайте вопрос на русском или вставьте ссылку. Vane проверит веб,
              научные статьи и обсуждения, чтобы собрать точный ответ со
              ссылками.
            </p>
          </div>

          <EmptyChatMessageInput
            message={message}
            setMessage={setMessage}
            focusToken={focusToken}
          />

          <div className="flex flex-col gap-2.5 min-w-0">
            <h2 className="text-[12px] font-medium text-vane-on-surface-muted">
              Примеры исследовательских запросов
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 min-w-0">
              {PROMPT_TEMPLATES.map((template) => (
                <button
                  key={template.title}
                  type="button"
                  onClick={() => handleTemplateClick(template.prompt)}
                  className="text-left rounded-[16px] bg-vane-surface-container-low border border-vane-outline-variant p-4 hover:bg-vane-surface-container transition-colors duration-state-change flex flex-col gap-1.5 min-w-0"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <template.icon
                      size={18}
                      aria-hidden="true"
                      className={`${template.accentClass} shrink-0`}
                    />
                    <span className="font-title text-[15px] leading-5 font-semibold text-vane-on-surface truncate">
                      {template.title}
                    </span>
                  </div>
                  <p className="text-[13px] leading-[19px] text-vane-on-surface-muted">
                    {template.description}
                  </p>
                </button>
              ))}
            </div>
          </div>
        </section>

        {/* Right Column: Live Daily Briefing */}
        <aside className="flex flex-col gap-4 min-w-0">
          <div className="flex items-center justify-between gap-2 text-[12px] text-vane-on-surface-muted">
            <h2 className="font-medium">Сводка дня</h2>
            {todayLabel && <span className="tabular-nums">{todayLabel}</span>}
          </div>

          {showWeather && <WeatherWidget />}
          {showNews && <NewsArticleWidget />}

          <section
            aria-label="Недавние запросы"
            className="rounded-[20px] bg-vane-surface-container-low border border-vane-outline-variant p-4 flex flex-col gap-2 min-w-0"
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-[12px] font-medium text-vane-on-surface">
                Недавние запросы
              </h3>
              <Link
                href="/library"
                className="text-[12px] font-medium text-vane-secondary hover:underline"
              >
                Библиотека
              </Link>
            </div>

            {!recentLoaded ? (
              <div className="animate-pulse flex flex-col gap-2 py-1">
                <div className="h-4 w-3/4 rounded bg-vane-surface-container" />
                <div className="h-4 w-2/3 rounded bg-vane-surface-container" />
              </div>
            ) : recentChats.length === 0 ? (
              <p className="text-[13px] text-vane-on-surface-muted py-1">
                История запросов пока пуста.
              </p>
            ) : (
              <div className="flex flex-col divide-y divide-vane-outline-variant min-w-0">
                {recentChats.map((chat) => (
                  <Link
                    key={chat.id}
                    href={`/c/${chat.id}`}
                    className="py-2.5 flex items-center justify-between gap-3 group min-w-0"
                    title={chat.title}
                  >
                    <span className="text-[13px] sm:text-[14px] text-vane-on-surface group-hover:text-vane-primary transition-colors duration-state-change truncate min-w-0">
                      {chat.title}
                    </span>
                    <span className="text-[12px] text-vane-on-surface-muted shrink-0 tabular-nums whitespace-nowrap">
                      {formatTimeDifferenceRu(new Date(), chat.createdAt)}
                    </span>
                  </Link>
                ))}
              </div>
            )}
          </section>
        </aside>
      </div>
    </div>
  );
};

export default EmptyChat;
