/**
 * `cn` — the class-merging helper every shadcn component uses.
 *
 * Vendored rather than depended on, which is the whole shadcn premise: the
 * components below `lib/components/ui/` are our source, not a library, so they
 * come with their own two-line utility instead of a package.
 */

import { type ClassValue, clsx } from 'clsx';
import { twMerge } from 'tailwind-merge';

export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}
