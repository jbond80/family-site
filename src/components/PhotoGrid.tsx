import { Heart, Play, EyeOff } from 'lucide-react';
import { photoAspect, photoUrl, truthy } from '../api';
import type { Photo } from '../types';

interface PhotoGridProps {
  photos: Photo[];
  favoriteIds: Set<number>;
  onOpen: (index: number) => void;
  onToggleFavorite?: (photo: Photo) => void;
  showHidden?: boolean;
}

export default function PhotoGrid({ photos, favoriteIds, onOpen, onToggleFavorite, showHidden }: PhotoGridProps) {
  if (photos.length === 0) {
    return (
      <div className="py-28 text-center">
        <p className="font-display text-2xl text-[#171717]">Nothing here yet</p>
        <p className="mt-2 text-[13px] text-[#737373]">Photos will appear here once they are delivered.</p>
      </div>
    );
  }

  return (
    <div className="columns-1 gap-3.5 sm:columns-2 lg:columns-3 xl:columns-4">
      {photos.map((photo, index) => {
        const fav = favoriteIds.has(photo.id);
        const hidden = truthy(photo.is_hidden);
        return (
          <figure key={photo.id} className="group relative mb-3.5 break-inside-avoid">
            <button
              type="button"
              onClick={() => onOpen(index)}
              className="block w-full overflow-hidden bg-[#FAFAFA] focus:outline-none focus-visible:ring-1 focus-visible:ring-[#171717]"
              style={{ aspectRatio: String(photoAspect(photo)) }}
              aria-label={photo.title || photo.original_filename}
            >
              <img
                src={photoUrl(photo.id, 'web')}
                alt={photo.title || photo.caption || ''}
                loading="lazy"
                decoding="async"
                className={`h-full w-full object-cover transition-opacity duration-500 group-hover:opacity-90 ${
                  hidden && showHidden ? 'opacity-40' : ''
                }`}
              />
            </button>
            {photo.kind === 'video' && (
              <span className="pointer-events-none absolute left-3 top-3 flex h-8 w-8 items-center justify-center rounded-full bg-white/90">
                <Play className="ml-0.5 h-3.5 w-3.5 fill-[#171717] text-[#171717]" />
              </span>
            )}
            {hidden && showHidden && (
              <span className="micro-label pointer-events-none absolute left-3 top-3 flex items-center gap-1.5 bg-white/95 px-2 py-1 text-[10px] text-[#525252]">
                <EyeOff className="h-3 w-3" /> Hidden
              </span>
            )}
            {onToggleFavorite && (
              <button
                type="button"
                onClick={() => onToggleFavorite(photo)}
                className={`absolute bottom-3 right-3 flex h-9 w-9 items-center justify-center transition-opacity ${
                  fav ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 focus:opacity-100'
                }`}
                aria-label={fav ? 'Remove from favorites' : 'Add to favorites'}
                aria-pressed={fav}
              >
                <Heart
                  className={`h-5 w-5 drop-shadow-[0_1px_2px_rgba(0,0,0,0.35)] ${fav ? 'fill-white text-white' : 'text-white'}`}
                  strokeWidth={1.5}
                />
              </button>
            )}
          </figure>
        );
      })}
    </div>
  );
}
