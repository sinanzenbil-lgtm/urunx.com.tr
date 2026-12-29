import { cache } from 'react';
import { getMemberAccess } from '@/lib/member-access';

// Yerleşim ve sayfa aynı sunucu isteğinde tek yetki kontrolü paylaşır.
export const canViewDifferences = cache(async () => {
  try {
    return (await getMemberAccess()).canViewDifferences;
  } catch {
    return false;
  }
});
