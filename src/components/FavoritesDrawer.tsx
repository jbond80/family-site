import { useEffect } from 'react';
import { Download, Heart, X } from 'lucide-react';
import { photoUrl, zipUrl } from '../api';
import type { Collection, Photo } from '../types';

interface FavoritesDrawerProps {
  open: boolean;
  onClose: () => void;
  collection: Collection;
  photos: Photo[];
  canDownload: boolean;
  visitorName: string;
  onChangeVisitorName?: () => void;
  onOpenPhoto: (photo: Photo) => void;
  onRemove: (photo: Photo) => void;
}

export default function FavoritesDrawer({
  open,
  onClose,
  collection,
  photos,
  canDownload,
  visitorName,
  onChangeVisitorName,
  onOpenPhoto,
  onRemove,
}: FavoritesDrawerProps) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  return (
    <div className={`fixed inset-0 z-[60] ${open ? '' : 'pointer-events-none'}`} aria-hidden={!open}>
      <div
        className={`absolute inset-0 bg-black/20 transition-opacity duration-300 ${open ? 'opacity-100' : 'opacity-0'}`}
        onClick={onClose}
      />
      <aside
        className={`absolute right-0 top-0 flex h-full w-full max-w-md flex-col bg-white transition-transform duration-300 ${
          open ? 'translate-x-0' : 'translate-x-full'
        }`}
        role="dialog"
        aria-label="Favorites"
      >
        <div className="flex items-start justify-between border-b border-[#E8E8E6] px-7 pb-5 pt-7">
          <div>
            <p className="micro-label text-[#737373]">Favorites</p>
            <h2 className="mt-1 text-2xl">{photos.length} selected</h2>
            {visitorName && onChangeVisitorName && (
              <p className="mt-1 text-[12px] text-[#737373]">
                Saving as {visitorName} ·{' '}
                <button onClick={onChangeVisitorName} className="underline underline-offset-2 hover:text-[#171717]">
                  change
                </button>
              </p>
            )}
          </div>
          <button onClick={onClose} className="text-[#737373] hover:text-[#171717]" aria-label="Close favorites">
            <X className="h-5 w-5" strokeWidth={1.5} />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-7 py-6">
          {photos.length === 0 ? (
            <div className="py-16 text-center">
              <Heart className="mx-auto h-6 w-6 text-[#D4D4D2]" strokeWidth={1.25} />
              <p className="mt-4 font-display text-xl">No favorites yet</p>
              <p className="mt-1 text-[13px] text-[#737373]">Tap the heart on any photo to save it here for Amber.</p>
            </div>
          ) : (
            <div className="grid grid-cols-3 gap-2">
              {photos.map((p) => (
                <div key={p.id} className="group relative aspect-square overflow-hidden bg-[#FAFAFA]">
                  <button className="h-full w-full" onClick={() => onOpenPhoto(p)} aria-label={`Open ${p.original_filename}`}>
                    <img src={photoUrl(p.id, 'thumb')} alt="" loading="lazy" className="h-full w-full object-cover" />
                  </button>
                  <button
                    onClick={() => onRemove(p)}
                    className="absolute right-1 top-1 flex h-6 w-6 items-center justify-center bg-white/90 opacity-0 group-hover:opacity-100"
                    aria-label="Remove favorite"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {canDownload && photos.length > 0 && (
          <div className="border-t border-[#E8E8E6] px-7 py-5">
            <a
              href={zipUrl(collection.slug, collection.download_mode === 'full' ? 'original' : 'web', 'favorites')}
              className="btn-primary w-full"
            >
              <Download className="h-3.5 w-3.5" /> Download favorites
            </a>
          </div>
        )}
      </aside>
    </div>
  );
}
