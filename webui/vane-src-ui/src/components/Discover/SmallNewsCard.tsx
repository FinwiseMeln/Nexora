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

const SmallNewsCard = ({ item }: { item: Discover }) => {
  const thumbSrc = buildThumbnailSrc(item.thumbnail);

  return (
    <Link
      href={newsSummaryHref(item.url)}
      className="rounded-[20px] overflow-hidden bg-vane-surface-container-lowest border border-vane-outline-variant shadow-sm hover:border-vane-secondary transition-colors duration-state-change group flex flex-col min-w-0"
      target="_blank"
    >
      <div className="relative aspect-video overflow-hidden bg-vane-surface-container">
        {thumbSrc && (
          <img
            className="object-cover w-full h-full group-hover:scale-105 transition-transform duration-300"
            src={thumbSrc}
            alt={item.title}
          />
        )}
      </div>
      <div className="p-4 min-w-0">
        <h3 className="font-title font-semibold text-[14px] leading-snug mb-1.5 line-clamp-2 text-vane-on-surface group-hover:text-vane-primary transition-colors duration-state-change">
          {item.title}
        </h3>
        <p className="text-vane-on-surface-muted text-[12px] leading-relaxed line-clamp-2">
          {item.content}
        </p>
      </div>
    </Link>
  );
};

export default SmallNewsCard;
