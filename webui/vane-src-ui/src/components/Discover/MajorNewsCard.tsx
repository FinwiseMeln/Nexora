import { newsSummaryHref } from '@/lib/newsSummary';
import { Discover } from '@/app/discover/page';
import Link from 'next/link';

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

const MajorNewsCard = ({
  item,
  isLeft = true,
}: {
  item: Discover;
  isLeft?: boolean;
}) => {
  const thumbSrc = buildThumbnailSrc(item.thumbnail);

  const image = (
    <div className="relative w-80 h-full overflow-hidden rounded-[20px] flex-shrink-0 bg-vane-surface-container border border-vane-outline-variant">
      {thumbSrc && (
        <img
          className="object-cover w-full h-full group-hover:scale-105 transition-transform duration-500"
          src={thumbSrc}
          alt={item.title}
        />
      )}
    </div>
  );

  const content = (
    <div className="flex flex-col justify-center flex-1 py-4 min-w-0">
      <h2 className="font-headline text-[26px] leading-8 font-semibold mb-3 line-clamp-3 text-vane-on-surface group-hover:text-vane-primary transition-colors duration-state-change">
        {item.title}
      </h2>
      <p className="text-vane-on-surface-muted text-[15px] leading-relaxed line-clamp-3">
        {item.content}
      </p>
    </div>
  );

  return (
    <Link
      href={newsSummaryHref(item.url)}
      className="w-full group flex flex-row items-stretch gap-6 h-56 py-2 min-w-0"
      target="_blank"
    >
      {isLeft ? (
        <>
          {image}
          {content}
        </>
      ) : (
        <>
          {content}
          {image}
        </>
      )}
    </Link>
  );
};

export default MajorNewsCard;
