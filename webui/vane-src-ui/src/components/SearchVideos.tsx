/* eslint-disable @next/next/no-img-element */
import { PlayCircle, PlusIcon, RefreshCw, VideoIcon } from 'lucide-react';
import { useRef, useMemo, useState } from 'react';
import Lightbox, { GenericSlide, VideoSlide } from 'yet-another-react-lightbox';
import 'yet-another-react-lightbox/styles.css';
import { renderMediaSourceLink } from './mediaUtils';
import { MediaSearchProps, useMediaSearch } from './useMediaSearch';

type VideoItem = {
  url: string;
  img_src: string;
  title: string;
  iframe_src: string;
};

declare module 'yet-another-react-lightbox' {
  export interface VideoSlide extends GenericSlide {
    type: 'video-slide';
    src: string;
    iframe_src: string;
    url?: string;
  }

  interface SlideTypes {
    'video-slide': VideoSlide;
  }
}

const SearchVideos = (props: MediaSearchProps) => {
  const { messageId } = props;
  const { items: videos, loading, runSearch } = useMediaSearch<VideoItem>('videos', props);
  const [open, setOpen] = useState(false);
  const [currentIndex, setCurrentIndex] = useState(0);
  const videoRefs = useRef<(HTMLIFrameElement | null)[]>([]);
  const slides = useMemo(
    () => (videos ?? []).map((item): VideoSlide => ({ type: 'video-slide', iframe_src: item.iframe_src, src: item.img_src, url: item.url })),
    [videos],
  );
  return (
    <section
      aria-label="Видео"
      className="rounded-[20px] bg-vane-surface-container-low border border-vane-outline-variant p-3.5 flex flex-col gap-3 w-full min-w-0"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-vane-on-surface">
          <VideoIcon
            size={16}
            className="text-vane-primary shrink-0"
            aria-hidden="true"
          />
          <h3 className="font-headline text-[14px] font-semibold">Видео</h3>
        </div>
        {videos !== null && videos.length > 0 && (
          <span className="text-[11px] text-vane-on-surface-muted tabular-nums">
            {videos.length}
          </span>
        )}
      </div>

      {!loading && !videos?.length && (
        <button
          id={`search-videos-${messageId}`}
          type="button"
          onClick={runSearch}
          className="rounded-xl border border-dashed border-vane-outline hover:border-vane-primary bg-vane-surface-container-lowest hover:bg-vane-surface-container px-3 py-2.5 flex items-center justify-between gap-2 text-[13px] font-medium text-vane-on-surface transition-colors duration-state-change w-full"
        >
          <span>{videos ? 'Повторить поиск видео' : 'Найти видео'}</span>
          {videos ? (
            <RefreshCw size={15} className="text-vane-primary shrink-0" aria-hidden="true" />
          ) : (
            <PlusIcon size={15} className="text-vane-primary shrink-0" aria-hidden="true" />
          )}
        </button>
      )}

      {loading && (
        <div className="grid grid-cols-2 gap-2" role="status" aria-label="Загрузка видео">
          {[...Array(4)].map((_, i) => (
            <div
              key={i}
              className="bg-vane-surface-container rounded-xl animate-pulse aspect-video w-full"
            />
          ))}
        </div>
      )}

      {videos !== null && videos.length > 0 && (
        <>
          <div className="grid grid-cols-1 gap-2.5">
            {(videos.length > 3 ? videos.slice(0, 2) : videos).map((video, i) => (
              <button
                key={i}
                type="button"
                onClick={() => {
                  setCurrentIndex(i);
                  setOpen(true);
                }}
                className="group rounded-xl overflow-hidden border border-vane-outline-variant bg-vane-surface-container-lowest text-left transition-colors duration-state-change hover:border-vane-primary"
              >
                <div className="relative aspect-video bg-vane-surface-container overflow-hidden">
                  <img
                    src={video.img_src}
                    referrerPolicy="no-referrer"
                    alt={video.title}
                    className="h-full w-full object-cover group-hover:scale-105 transition-transform duration-200"
                  />
                  <span className="absolute bottom-2 right-2 inline-flex items-center gap-1 rounded-full bg-black/75 text-white px-2 py-0.5 text-[11px] font-medium">
                    <PlayCircle size={13} aria-hidden="true" />
                    <span>Видео</span>
                  </span>
                </div>
                {video.title && (
                  <p className="p-2.5 text-[12px] leading-4 font-medium text-vane-on-surface line-clamp-2 break-words">
                    {video.title}
                  </p>
                )}
              </button>
            ))}

            {videos.length > 3 && (
              <button
                type="button"
                onClick={() => {
                  setCurrentIndex(2);
                  setOpen(true);
                }}
                className="rounded-xl border border-vane-outline-variant bg-vane-surface-container-lowest hover:bg-vane-surface-container px-3 py-2 text-[12px] font-medium text-vane-on-surface text-center transition-colors duration-state-change tabular-nums"
              >
                Показать ещё {videos.length - 2}
              </button>
            )}
          </div>

          <Lightbox
            open={open}
            close={() => setOpen(false)}
            slides={slides}
            index={currentIndex}
            on={{
              view: ({ index }) => {
                const previousIframe = videoRefs.current[currentIndex];
                if (previousIframe?.contentWindow) {
                  previousIframe.contentWindow.postMessage(
                    '{"event":"command","func":"pauseVideo","args":""}',
                    '*',
                  );
                }
                setCurrentIndex(index);
              },
            }}
            render={{
              controls: () => renderMediaSourceLink(slides[currentIndex]),
              slide: ({ slide }) => {
                const index = slides.findIndex((s) => s === slide);
                return slide.type === 'video-slide' ? (
                  <div className="h-full w-full flex flex-row items-center justify-center">
                    <iframe
                      src={`${slide.iframe_src}${slide.iframe_src.includes('?') ? '&' : '?'}enablejsapi=1`}
                      ref={(el) => {
                        if (el) {
                          videoRefs.current[index] = el;
                        }
                      }}
                      className="aspect-video max-h-[95vh] w-[95vw] rounded-2xl md:w-[80vw]"
                      allowFullScreen
                      allow="accelerometer; autoplay; encrypted-media; gyroscope; picture-in-picture"
                    />
                  </div>
                ) : null;
              },
            }}
          />
        </>
      )}
    </section>
  );
};

export default SearchVideos;
