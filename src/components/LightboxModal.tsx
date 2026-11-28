import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { ChevronLeft, ChevronRight, Download, Heart, Info, MessageCircle, Trash2, X } from 'lucide-react';
import { apiFetch, formatBytes, formatDateTime, jsonBody, photoUrl } from '../api';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import type { Collection, Comment, Photo } from '../types';

interface LightboxModalProps {
  collection: Collection;
  photos: Photo[];
  index: number;
  onIndexChange: (index: number) => void;
  onClose: () => void;
  favoriteIds: Set<number>;
  onToggleFavorite: (photo: Photo) => void;
  comments: Comment[];
  onCommentsChange: (comments: Comment[]) => void;
  visitorName: string;
}

function formatShutter(v: Photo['shutter_speed']): string {
  if (v === null || v === undefined || v === '') return '';
  if (typeof v === 'number') return v >= 1 ? `${v}s` : `1/${Math.round(1 / v)}s`;
  return /s$/.test(v) ? v : `${v}s`;
}

function formatAperture(v: Photo['aperture']): string {
  if (v === null || v === undefined || v === '') return '';
  const s = String(v);
  return s.toLowerCase().startsWith('f') ? s : `ƒ/${s}`;
}

function formatFocal(v: Photo['focal_length']): string {
  if (v === null || v === undefined || v === '') return '';
  const s = String(v);
  return /mm$/i.test(s) ? s : `${s}mm`;
}

export default function LightboxModal({
  collection,
  photos,
  index,
  onIndexChange,
  onClose,
  favoriteIds,
  onToggleFavorite,
  comments,
  onCommentsChange,
  visitorName,
}: LightboxModalProps) {
  const { user, isAdmin } = useAuth();
  const { showToast } = useToast();
  const [panel, setPanel] = useState<'none' | 'info' | 'comments'>('none');
  const [draft, setDraft] = useState('');
  const [posting, setPosting] = useState(false);

  const photo = photos[index];
  const total = photos.length;

  const go = useCallback(
    (delta: number) => {
      if (total === 0) return;
      onIndexChange((index + delta + total) % total);
    },
    [index, total, onIndexChange],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'TEXTAREA' || target.tagName === 'INPUT')) {
        if (e.key === 'Escape') target.blur();
        return;
      }
      if (e.key === 'ArrowRight') go(1);
      else if (e.key === 'ArrowLeft') go(-1);
      else if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [go, onClose]);

  // Preload neighbours for snappy navigation.
  useEffect(() => {
    [photos[index + 1], photos[index - 1]].forEach((p) => {
      if (p && p.kind === 'photo') {
        const img = new Image();
        img.src = photoUrl(p.id, 'large');
      }
    });
  }, [index, photos]);

  const photoComments = useMemo(
    () => (photo ? comments.filter((c) => c.photo_id === photo.id) : []),
    [comments, photo],
  );

  if (!photo) return null;

  const fav = favoriteIds.has(photo.id);
  const downloadMode = collection.download_mode;
  const canWeb = isAdmin || downloadMode === 'full' || downloadMode === 'web';
  const canOriginal = isAdmin || downloadMode === 'full';

  const exif: [string, string][] = (
    [
      ['Camera', [photo.camera_make, photo.camera_model].filter(Boolean).join(' ')],
      ['Lens', photo.lens_model || ''],
      ['Focal length', formatFocal(photo.focal_length)],
      ['Aperture', formatAperture(photo.aperture)],
      ['Shutter', formatShutter(photo.shutter_speed)],
      ['ISO', photo.iso ? String(photo.iso) : ''],
      ['Captured', formatDateTime(photo.taken_at)],
      ['Dimensions', photo.width && photo.height ? `${photo.width} × ${photo.height}` : ''],
      ['File', `${photo.original_filename} · ${formatBytes(photo.size_bytes)}`],
    ] as [string, string][]
  ).filter(([, v]) => v);

  const refreshComments = async () => {
    const res = await apiFetch<{ comments: Comment[] }>(`/api/g/${encodeURIComponent(collection.slug)}/comments`);
    onCommentsChange(res.comments || []);
  };

  const postComment = async (e: FormEvent) => {
    e.preventDefault();
    const body = draft.trim();
    if (!body) return;
    setPosting(true);
    try {
      await apiFetch(`/api/g/${encodeURIComponent(collection.slug)}/comments`, {
        method: 'POST',
        body: jsonBody({ photoId: photo.id, authorName: user ? undefined : visitorName || undefined, body }),
      });
      setDraft('');
      await refreshComments();
    } catch (err) {
      showToast((err as Error).message, 'error');
    } finally {
      setPosting(false);
    }
  };

  const deleteComment = async (id: number) => {
    try {
      await apiFetch(`/api/comments/${id}`, { method: 'DELETE' });
      await refreshComments();
    } catch (err) {
      showToast((err as Error).message, 'error');
    }
  };

  const iconBtn = 'flex h-10 w-10 items-center justify-center text-white/70 transition-colors hover:text-white';

  return (
    <div className="fixed inset-0 z-[70] flex bg-[#0F0F0F]/[0.97]" role="dialog" aria-modal="true">
      <div className="relative flex min-w-0 flex-1 flex-col">
        <div className="flex items-center justify-between px-4 py-3 text-white sm:px-6">
          <span className="micro-label text-white/60">
            {index + 1} / {total}
            {photo.set_name ? <span className="ml-3 hidden sm:inline">{photo.set_name}</span> : null}
          </span>
          <div className="flex items-center gap-1">
            <button
              className={iconBtn}
              onClick={() => onToggleFavorite(photo)}
              aria-label={fav ? 'Remove favorite' : 'Add favorite'}
              aria-pressed={fav}
            >
              <Heart className={`h-[18px] w-[18px] ${fav ? 'fill-white text-white' : ''}`} strokeWidth={1.5} />
            </button>
            <button
              className={`${iconBtn} ${panel === 'comments' ? 'text-white' : ''}`}
              onClick={() => setPanel((p) => (p === 'comments' ? 'none' : 'comments'))}
              aria-label="Comments"
            >
              <MessageCircle className="h-[18px] w-[18px]" strokeWidth={1.5} />
              {photoComments.length > 0 && <span className="ml-0.5 text-[11px]">{photoComments.length}</span>}
            </button>
            <button
              className={`${iconBtn} ${panel === 'info' ? 'text-white' : ''}`}
              onClick={() => setPanel((p) => (p === 'info' ? 'none' : 'info'))}
              aria-label="Photo details"
            >
              <Info className="h-[18px] w-[18px]" strokeWidth={1.5} />
            </button>
            {canWeb && (
              <a className={iconBtn} href={photoUrl(photo.id, 'web', { download: true })} aria-label="Download">
                <Download className="h-[18px] w-[18px]" strokeWidth={1.5} />
              </a>
            )}
            <button className={iconBtn} onClick={onClose} aria-label="Close">
              <X className="h-5 w-5" strokeWidth={1.5} />
            </button>
          </div>
        </div>

        <div className="relative flex min-h-0 flex-1 items-center justify-center px-2 pb-4 sm:px-16">
          {photo.kind === 'video' ? (
            <video
              key={photo.id}
              src={photoUrl(photo.id, 'original')}
              poster={photoUrl(photo.id, 'large')}
              controls
              playsInline
              className="max-h-full max-w-full"
            />
          ) : (
            <img
              key={photo.id}
              src={photoUrl(photo.id, 'large')}
              alt={photo.title || photo.caption || photo.original_filename}
              className="max-h-full max-w-full select-none object-contain"
              draggable={false}
            />
          )}
          {total > 1 && (
            <>
              <button
                onClick={() => go(-1)}
                className="absolute left-1 top-1/2 flex h-14 w-10 -translate-y-1/2 items-center justify-center text-white/50 hover:text-white sm:left-4"
                aria-label="Previous"
              >
                <ChevronLeft className="h-7 w-7" strokeWidth={1} />
              </button>
              <button
                onClick={() => go(1)}
                className="absolute right-1 top-1/2 flex h-14 w-10 -translate-y-1/2 items-center justify-center text-white/50 hover:text-white sm:right-4"
                aria-label="Next"
              >
                <ChevronRight className="h-7 w-7" strokeWidth={1} />
              </button>
            </>
          )}
        </div>

        {(photo.title || photo.caption) && (
          <div className="px-6 pb-5 text-center">
            {photo.title && <p className="font-display text-lg text-white">{photo.title}</p>}
            {photo.caption && <p className="mt-1 text-[13px] text-white/60">{photo.caption}</p>}
          </div>
        )}
      </div>

      {panel !== 'none' && (
        <aside className="absolute inset-x-0 bottom-0 max-h-[60vh] overflow-y-auto border-t border-white/10 bg-white text-[#171717] sm:static sm:max-h-none sm:w-[360px] sm:border-l sm:border-t-0">
          <div className="flex items-center justify-between border-b border-[#E8E8E6] px-6 py-4">
            <div className="flex gap-6">
              {(['info', 'comments'] as const).map((p) => (
                <button
                  key={p}
                  onClick={() => setPanel(p)}
                  className={`micro-label pb-1 ${panel === p ? 'border-b border-[#171717] text-[#171717]' : 'text-[#737373]'}`}
                >
                  {p === 'info' ? 'Details' : `Comments (${photoComments.length})`}
                </button>
              ))}
            </div>
            <button onClick={() => setPanel('none')} className="text-[#737373] hover:text-[#171717]" aria-label="Close panel">
              <X className="h-4 w-4" />
            </button>
          </div>

          {panel === 'info' ? (
            <div className="px-6 py-5">
              {exif.length === 0 ? (
                <p className="text-[13px] text-[#737373]">No camera data was embedded in this file.</p>
              ) : (
                <dl className="divide-y divide-[#E8E8E6]">
                  {exif.map(([k, v]) => (
                    <div key={k} className="flex items-baseline justify-between gap-4 py-2.5">
                      <dt className="micro-label shrink-0 text-[10px] text-[#737373]">{k}</dt>
                      <dd className="break-all text-right text-[13px]">{v}</dd>
                    </div>
                  ))}
                </dl>
              )}
              {(canWeb || canOriginal) && (
                <div className="mt-6 flex flex-col gap-2">
                  {canWeb && (
                    <a href={photoUrl(photo.id, 'web', { download: true })} className="btn-ghost w-full">
                      <Download className="h-3.5 w-3.5" /> Download Web
                    </a>
                  )}
                  {canOriginal && (
                    <a href={photoUrl(photo.id, 'original', { download: true })} className="btn-primary w-full">
                      <Download className="h-3.5 w-3.5" /> Download Original
                    </a>
                  )}
                </div>
              )}
            </div>
          ) : (
            <div className="flex flex-col px-6 py-5">
              {photoComments.length === 0 ? (
                <p className="text-[13px] text-[#737373]">No comments on this frame yet.</p>
              ) : (
                <ul className="space-y-4">
                  {photoComments.map((c) => {
                    const canDelete = isAdmin || c.can_delete || (user && c.user_id === user.id);
                    return (
                      <li key={c.id} className="group">
                        <div className="flex items-baseline justify-between gap-2">
                          <span className="text-[13px] font-medium">{c.author_name}</span>
                          <span className="text-[11px] text-[#737373]">{formatDateTime(c.created_at)}</span>
                        </div>
                        <p className="mt-1 whitespace-pre-wrap text-[13px] leading-relaxed text-[#525252]">{c.body}</p>
                        {canDelete && (
                          <button
                            onClick={() => deleteComment(c.id)}
                            className="mt-1 flex items-center gap-1 text-[11px] text-[#737373] opacity-0 hover:text-[#8A2B1E] group-hover:opacity-100"
                          >
                            <Trash2 className="h-3 w-3" /> Delete
                          </button>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
              <form onSubmit={postComment} className="mt-6 border-t border-[#E8E8E6] pt-4">
                <textarea
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  rows={3}
                  placeholder={user ? 'Leave a note for Amber…' : `Comment as ${visitorName || 'Guest'}…`}
                  className="field resize-none"
                />
                <button type="submit" disabled={posting || !draft.trim()} className="btn-primary mt-2 w-full">
                  {posting ? 'Posting…' : 'Post comment'}
                </button>
              </form>
            </div>
          )}
        </aside>
      )}
    </div>
  );
}
