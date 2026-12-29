export interface MediaPreviewItem {
  url: string;
  img_src: string;
  title: string;
  iframe_src?: string;
}

export function previewWorks(item: MediaPreviewItem): Promise<boolean> {
  return new Promise((resolve) => {
    const img = new Image();
    const timer = setTimeout(() => {
      img.removeAttribute('src');
      resolve(false);
    }, 6000);
    img.onload = img.onerror = () => {
      clearTimeout(timer);
      resolve(img.naturalWidth > 1 && img.naturalHeight > 1);
    };
    img.referrerPolicy = 'no-referrer';
    img.src = item.img_src;
  });
}

export async function usableMedia<T extends MediaPreviewItem>(
  response: Response | null,
  kind: 'images' | 'videos',
): Promise<T[]> {
  if (!response) return [];
  try {
    const data = await response.json();
    const items = (data?.[kind] ?? []).filter(
      (item: MediaPreviewItem) =>
        /^https?:\/\//i.test(item.img_src) &&
        /^https?:\/\//i.test(item.url) &&
        (kind === 'images' || /^https:\/\//i.test(item.iframe_src ?? '')),
    ) as T[];
    const valid = await Promise.all(items.map(previewWorks));
    return items.filter((_, index) => valid[index]);
  } catch {
    return [];
  }
}

export function renderMediaSourceLink(slide?: {
  url?: string;
  iframe_src?: string;
}) {
  if (!slide?.url) return null;
  return (
    <a
      href={slide.url}
      target="_blank"
      rel="noopener noreferrer"
      style={{
        position: 'absolute',
        bottom: 12,
        left: '50%',
        transform: 'translateX(-50%)',
        color: 'white',
        background: '#171b22',
        borderRadius: 12,
        padding: '8px 14px',
        zIndex: 5,
        pointerEvents: 'auto',
      }}
    >
      {slide.iframe_src ? 'Открыть на YouTube ↗' : 'Открыть источник ↗'}
    </a>
  );
}
