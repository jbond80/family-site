import type { Collection, Photo, PhotoVariant } from './types';

export async function apiFetch<T = unknown>(url: string, options: RequestInit = {}): Promise<T> {
  const isFormData = typeof FormData !== 'undefined' && options.body instanceof FormData;
  const headers: Record<string, string> = {
    ...(options.headers as Record<string, string> | undefined),
  };
  if (!isFormData && options.body && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }

  const res = await fetch(url, { credentials: 'include', ...options, headers });
  const contentType = res.headers.get('content-type') || '';
  const data = contentType.includes('application/json') ? await res.json() : await res.text();

  if (!res.ok) {
    const message =
      typeof data === 'object' && data && 'error' in data && typeof (data as { error: unknown }).error === 'string'
        ? (data as { error: string }).error
        : `Request failed (${res.status})`;
    throw new Error(message);
  }
  return data as T;
}

export function jsonBody(body: unknown): RequestInit['body'] {
  return JSON.stringify(body);
}

export function photoUrl(
  photoId: number | null | undefined,
  variant: PhotoVariant = 'web',
  opts?: { download?: boolean; portalSlug?: string | null },
): string {
  if (!photoId) return '';
  const params = new URLSearchParams({ variant });
  if (opts?.download) params.set('download', '1');
  if (opts?.portalSlug) params.set('portalSlug', opts.portalSlug);
  return `/api/photos/${photoId}/file?${params.toString()}`;
}

export function zipUrl(
  slug: string,
  size: 'web' | 'original',
  scope: 'all' | 'set' | 'favorites',
  setId?: number | null,
): string {
  const params = new URLSearchParams({ size, scope });
  if (scope === 'set' && setId) params.set('setId', String(setId));
  return `/api/g/${encodeURIComponent(slug)}/download.zip?${params.toString()}`;
}

export function focalPosition(c: Pick<Collection, 'cover_focal_x' | 'cover_focal_y'>): string {
  const x = c.cover_focal_x ?? 50;
  const y = c.cover_focal_y ?? 50;
  return `${x}% ${y}%`;
}

export function truthy(v: boolean | number | null | undefined): boolean {
  return v === true || v === 1;
}

function parseDate(value: string): Date | null {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const [y, m, d] = value.split('-').map(Number);
    return new Date(y, m - 1, d);
  }
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function formatDate(value: string | null | undefined): string {
  if (!value) return '';
  const date = parseDate(value);
  if (!date) return value;
  return date.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
}

export function formatDateTime(value: string | null | undefined): string {
  if (!value) return '';
  const date = parseDate(value);
  if (!date) return value;
  return date.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function yearOf(value: string | null | undefined): string | null {
  if (!value) return null;
  const match = /^(\d{4})/.exec(value);
  return match ? match[1] : null;
}

export function formatBytes(bytes: number): string {
  if (!bytes) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let i = 0;
  let n = bytes;
  while (n >= 1024 && i < units.length - 1) {
    n /= 1024;
    i += 1;
  }
  return `${n.toFixed(n >= 10 || i === 0 ? 0 : 1)} ${units[i]}`;
}

export function photoAspect(p: Pick<Photo, 'width' | 'height'>): number {
  if (p.width && p.height) return p.width / p.height;
  return 3 / 2;
}

export function countOf(v: number | unknown[] | null | undefined): number {
  if (Array.isArray(v)) return v.length;
  return typeof v === 'number' ? v : 0;
}

export const ACCESS_LABELS: Record<string, string> = {
  immediate: 'Immediate family',
  family: 'All family',
  pin: 'PIN protected',
  link: 'Anyone with link',
};

export const DOWNLOAD_LABELS: Record<string, string> = {
  full: 'Web + Original',
  web: 'Web size only',
  off: 'Downloads off',
};

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  }
}

export function galleryShareUrl(slug: string, primaryDomain?: string | null): string {
  const host = primaryDomain ? `https://${primaryDomain.replace(/^https?:\/\//, '').replace(/\/$/, '')}` : window.location.origin;
  return `${host}/g/${slug}`;
}
