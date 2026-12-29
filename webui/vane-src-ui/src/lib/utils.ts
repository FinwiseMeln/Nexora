import clsx, { ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

export const cn = (...classes: ClassValue[]) => twMerge(clsx(...classes));

export const formatTimeDifference = (
  date1: Date | string,
  date2: Date | string,
): string => {
  date1 = new Date(date1);
  date2 = new Date(date2);

  const diffInSeconds = Math.floor(
    Math.abs(date2.getTime() - date1.getTime()) / 1000,
  );

  if (diffInSeconds < 60)
    return `${diffInSeconds} second${diffInSeconds !== 1 ? 's' : ''}`;
  else if (diffInSeconds < 3600)
    return `${Math.floor(diffInSeconds / 60)} minute${Math.floor(diffInSeconds / 60) !== 1 ? 's' : ''}`;
  else if (diffInSeconds < 86400)
    return `${Math.floor(diffInSeconds / 3600)} hour${Math.floor(diffInSeconds / 3600) !== 1 ? 's' : ''}`;
  else if (diffInSeconds < 31536000)
    return `${Math.floor(diffInSeconds / 86400)} day${Math.floor(diffInSeconds / 86400) !== 1 ? 's' : ''}`;
  else
    return `${Math.floor(diffInSeconds / 31536000)} year${Math.floor(diffInSeconds / 31536000) !== 1 ? 's' : ''}`;
};

export const formatTimeDifferenceRu = (
  date1: Date | string,
  date2: Date | string,
): string => {
  const d1 = new Date(date1).getTime();
  const d2 = new Date(date2).getTime();
  const diffInSeconds = Math.floor(Math.abs(d2 - d1) / 1000);

  if (diffInSeconds < 60) return 'только что';
  if (diffInSeconds < 3600) {
    return `${Math.floor(diffInSeconds / 60)} мин назад`;
  }
  if (diffInSeconds < 86400) {
    return `${Math.floor(diffInSeconds / 3600)} ч назад`;
  }
  const days = Math.floor(diffInSeconds / 86400);
  if (days === 1) return 'Вчера';
  if (days < 365) return `${days} дн. назад`;
  return `${Math.floor(days / 365)} г. назад`;
};
