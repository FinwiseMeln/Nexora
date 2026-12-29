'use client';

import { Newspaper } from 'lucide-react';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import SmallNewsCard from '@/components/Discover/SmallNewsCard';
import MajorNewsCard from '@/components/Discover/MajorNewsCard';

export interface Discover {
  title: string;
  content: string;
  url: string;
  thumbnail: string;
}

const topics: { key: string; display: string }[] = [
  {
    display: 'Технологии и наука',
    key: 'tech',
  },
  {
    display: 'Финансы',
    key: 'finance',
  },
  {
    display: 'Искусство и культура',
    key: 'art',
  },
  {
    display: 'Спорт',
    key: 'sports',
  },
  {
    display: 'Развлечения',
    key: 'entertainment',
  },
];

const Page = () => {
  const [discover, setDiscover] = useState<Discover[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [activeTopic, setActiveTopic] = useState<string>(topics[0].key);

  const fetchArticles = async (topic: string) => {
    setLoading(true);
    try {
      const res = await fetch(`/api/discover?topic=${topic}`, {
        method: 'GET',
        headers: {
          'Content-Type': 'application/json',
        },
      });

      const data = await res.json();

      if (!res.ok) {
        throw new Error(data.message);
      }

      data.blogs = (Array.isArray(data.blogs) ? data.blogs : []).filter(
        (blog: Discover) => blog.thumbnail,
      );

      setDiscover(data.blogs);
    } catch (err: any) {
      console.error('Error fetching data:', err.message);
      toast.error('Не удалось загрузить материалы обзора');
      setDiscover([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchArticles(activeTopic);
  }, [activeTopic]);

  return (
    <div className="py-6 sm:py-8 min-w-0">
      <div className="flex flex-col border-b border-vane-outline-variant pb-5 gap-4">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 min-w-0">
          <div className="flex items-center gap-3 min-w-0">
            <span className="w-11 h-11 rounded-2xl bg-vane-primary-tint text-vane-primary flex items-center justify-center shrink-0">
              <Newspaper size={22} aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <h1 className="font-headline text-[28px] sm:text-[34px] leading-tight font-semibold tracking-[-0.02em] text-vane-on-surface">
                Обзор
              </h1>
              <p className="text-[13px] text-vane-on-surface-muted">
                Подборка актуальных новостей и исследований
              </p>
            </div>
          </div>

          <div
            className="flex flex-row flex-wrap items-center gap-1.5"
            role="group"
            aria-label="Темы обзора"
          >
            {topics.map((t) => {
              const active = activeTopic === t.key;
              return (
                <button
                  key={t.key}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setActiveTopic(t.key)}
                  className={cn(
                    'border rounded-full text-[12px] font-medium px-3 py-1.5 whitespace-nowrap transition-colors duration-state-change',
                    active
                      ? 'bg-vane-secondary-container text-vane-on-secondary-container border-vane-secondary'
                      : 'bg-vane-surface-container-low border-vane-outline-variant text-vane-on-surface-muted hover:text-vane-on-surface hover:bg-vane-surface-container',
                  )}
                >
                  {t.display}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {loading ? (
        <div className="flex flex-row items-center justify-center min-h-[50vh]">
          <div
            className="w-8 h-8 rounded-full border-2 border-vane-outline-variant border-t-vane-primary animate-spin"
            aria-label="Загрузка материалов"
          />
        </div>
      ) : !discover || discover.length === 0 ? (
        <div className="flex flex-col items-center justify-center min-h-[40vh] text-center gap-3">
          <p className="text-[14px] text-vane-on-surface-muted">
            Материалы по выбранной теме пока недоступны.
          </p>
          <button
            type="button"
            onClick={() => fetchArticles(activeTopic)}
            className="rounded-full bg-vane-surface-container-low border border-vane-outline-variant px-4 py-1.5 text-[12px] font-medium text-vane-on-surface hover:bg-vane-surface-container transition-colors duration-state-change"
          >
            Повторить
          </button>
        </div>
      ) : (
        <div className="flex flex-col gap-4 pb-16 pt-5 w-full min-w-0">
          <div className="block lg:hidden">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {discover.map((item, i) => (
                <SmallNewsCard key={`mobile-${i}`} item={item} />
              ))}
            </div>
          </div>

          <div className="hidden lg:flex lg:flex-col gap-4">
            {(() => {
              const sections = [];
              let index = 0;

              while (index < discover.length) {
                if (sections.length > 0) {
                  sections.push(
                    <hr
                      key={`sep-${index}`}
                      className="border-t border-vane-outline-variant my-1 w-full"
                    />,
                  );
                }

                if (index < discover.length) {
                  sections.push(
                    <MajorNewsCard
                      key={`major-${index}`}
                      item={discover[index]}
                      isLeft={false}
                    />,
                  );
                  index++;
                }

                if (index < discover.length) {
                  sections.push(
                    <hr
                      key={`sep-${index}-after`}
                      className="border-t border-vane-outline-variant my-1 w-full"
                    />,
                  );
                }

                if (index < discover.length) {
                  const smallCards = discover.slice(index, index + 3);
                  sections.push(
                    <div
                      key={`small-group-${index}`}
                      className="grid lg:grid-cols-3 sm:grid-cols-2 grid-cols-1 gap-4"
                    >
                      {smallCards.map((item, i) => (
                        <SmallNewsCard
                          key={`small-${index + i}`}
                          item={item}
                        />
                      ))}
                    </div>,
                  );
                  index += 3;
                }

                if (index < discover.length) {
                  sections.push(
                    <hr
                      key={`sep-${index}-after-small`}
                      className="border-t border-vane-outline-variant my-1 w-full"
                    />,
                  );
                }

                if (index < discover.length - 1) {
                  const twoMajorCards = discover.slice(index, index + 2);
                  twoMajorCards.forEach((item, i) => {
                    sections.push(
                      <MajorNewsCard
                        key={`double-${index + i}`}
                        item={item}
                        isLeft={i === 0}
                      />,
                    );
                    if (i === 0) {
                      sections.push(
                        <hr
                          key={`sep-double-${index + i}`}
                          className="border-t border-vane-outline-variant my-1 w-full"
                        />,
                      );
                    }
                  });
                  index += 2;
                } else if (index < discover.length) {
                  sections.push(
                    <MajorNewsCard
                      key={`final-major-${index}`}
                      item={discover[index]}
                      isLeft={true}
                    />,
                  );
                  index++;
                }

                if (index < discover.length) {
                  sections.push(
                    <hr
                      key={`sep-${index}-after-major`}
                      className="border-t border-vane-outline-variant my-1 w-full"
                    />,
                  );
                }

                if (index < discover.length) {
                  const smallCards = discover.slice(index, index + 3);
                  sections.push(
                    <div
                      key={`small-group-2-${index}`}
                      className="grid lg:grid-cols-3 sm:grid-cols-2 grid-cols-1 gap-4"
                    >
                      {smallCards.map((item, i) => (
                        <SmallNewsCard
                          key={`small-2-${index + i}`}
                          item={item}
                        />
                      ))}
                    </div>,
                  );
                  index += 3;
                }
              }

              return sections;
            })()}
          </div>
        </div>
      )}
    </div>
  );
};

export default Page;
