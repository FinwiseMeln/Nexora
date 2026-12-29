/* eslint-disable @next/next/no-img-element */
import { ImagesIcon, PlusIcon, RefreshCw } from 'lucide-react';
import { useMemo, useState } from 'react';
import Lightbox from 'yet-another-react-lightbox';
import 'yet-another-react-lightbox/styles.css';
import { renderMediaSourceLink } from './mediaUtils';
import { MediaSearchProps, useMediaSearch } from './useMediaSearch';

type ImageItem = {
  url: string;
  img_src: string;
  title: string;
};

const SearchImages = (props: MediaSearchProps) => {
  const { messageId } = props;
  const { items: images, loading, runSearch } = useMediaSearch<ImageItem>('images', props);
  const [open, setOpen] = useState(false);
  const [currentIndex, setCurrentIndex] = useState(0);
  const slides = useMemo(
    () => (images ?? []).map((item) => ({ src: item.img_src, url: item.url })),
    [images],
  );
  return (
    <section
      aria-label="Изображения"
      className="rounded-[20px] bg-vane-surface-container-low border border-vane-outline-variant p-3.5 flex flex-col gap-3 w-full min-w-0"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-vane-on-surface">
          <ImagesIcon
            size={16}
            className="text-vane-secondary shrink-0"
            aria-hidden="true"
          />
          <h3 className="font-headline text-[14px] font-semibold">
            Изображения
          </h3>
        </div>
        {images !== null && images.length > 0 && (
          <span className="text-[11px] text-vane-on-surface-muted tabular-nums">
            {images.length}
          </span>
        )}
      </div>

      {!loading && !images?.length && (
        <button
          id={`search-images-${messageId}`}
          type="button"
          onClick={runSearch}
          className="rounded-xl border border-dashed border-vane-outline hover:border-vane-secondary bg-vane-surface-container-lowest hover:bg-vane-surface-container px-3 py-2.5 flex items-center justify-between gap-2 text-[13px] font-medium text-vane-on-surface transition-colors duration-state-change w-full"
        >
          <span>
            {images ? 'Повторить поиск картинок' : 'Найти изображения'}
          </span>
          {images ? (
            <RefreshCw size={15} className="text-vane-secondary shrink-0" aria-hidden="true" />
          ) : (
            <PlusIcon size={15} className="text-vane-secondary shrink-0" aria-hidden="true" />
          )}
        </button>
      )}

      {loading && (
        <div className="grid grid-cols-2 gap-2" role="status" aria-label="Загрузка изображений">
          {[...Array(4)].map((_, i) => (
            <div
              key={i}
              className="bg-vane-surface-container rounded-xl animate-pulse aspect-video w-full"
            />
          ))}
        </div>
      )}

      {images !== null && images.length > 0 && (
        <>
          <div className="grid grid-cols-2 gap-2">
            {(images.length > 4 ? images.slice(0, 3) : images).map((image, i) => (
              <button
                key={i}
                type="button"
                aria-label={image.title || `Изображение ${i + 1}`}
                onClick={() => {
                  setCurrentIndex(i);
                  setOpen(true);
                }}
                className="group overflow-hidden rounded-xl border border-vane-outline-variant bg-vane-surface-container aspect-video focus-visible:outline focus-visible:outline-2 focus-visible:outline-vane-primary"
              >
                <img
                  src={image.img_src}
                  referrerPolicy="no-referrer"
                  alt={image.title}
                  className="h-full w-full object-cover group-hover:scale-105 transition-transform duration-200"
                />
              </button>
            ))}

            {images.length > 4 && (
              <button
                type="button"
                onClick={() => {
                  setCurrentIndex(3);
                  setOpen(true);
                }}
                className="rounded-xl border border-vane-outline-variant bg-vane-surface-container-lowest hover:bg-vane-surface-container p-2.5 flex flex-col justify-between gap-2 text-left transition-colors duration-state-change"
              >
                <div className="flex items-center gap-1">
                  {images.slice(3, 6).map((image, i) => (
                    <img
                      key={i}
                      src={image.img_src}
                      referrerPolicy="no-referrer"
                      alt=""
                      className="h-5 w-7 rounded object-cover"
                    />
                  ))}
                </div>
                <span className="text-[12px] font-medium text-vane-on-surface tabular-nums">
                  Ещё {images.length - 3}
                </span>
              </button>
            )}
          </div>

          <Lightbox
            open={open}
            close={() => setOpen(false)}
            slides={slides}
            index={currentIndex}
            on={{ view: ({ index }) => setCurrentIndex(index) }}
            render={{
              controls: () => renderMediaSourceLink(slides[currentIndex]),
              iconError: () => <span>Изображение недоступно</span>,
            }}
          />
        </>
      )}
    </section>
  );
};

export default SearchImages;
