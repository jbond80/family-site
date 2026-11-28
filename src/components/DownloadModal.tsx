import { useEffect, useState } from 'react';
import { Download, X } from 'lucide-react';
import { zipUrl } from '../api';
import type { Collection, GallerySet } from '../types';

interface DownloadModalProps {
  open: boolean;
  onClose: () => void;
  collection: Collection;
  sets: GallerySet[];
  activeSetId: number | null;
  favoriteCount: number;
  allowOriginal: boolean;
}

type Scope = 'all' | 'set' | 'favorites';

export default function DownloadModal({
  open,
  onClose,
  collection,
  sets,
  activeSetId,
  favoriteCount,
  allowOriginal,
}: DownloadModalProps) {
  const [size, setSize] = useState<'web' | 'original'>(allowOriginal ? 'original' : 'web');
  const [scope, setScope] = useState<Scope>(activeSetId ? 'set' : 'all');
  const [setId, setSetId] = useState<number | null>(activeSetId ?? sets[0]?.id ?? null);

  useEffect(() => {
    if (open) {
      setScope(activeSetId ? 'set' : 'all');
      setSetId(activeSetId ?? sets[0]?.id ?? null);
      setSize(allowOriginal ? 'original' : 'web');
    }
  }, [open, activeSetId, sets, allowOriginal]);

  if (!open) return null;

  const option = (active: boolean) =>
    `flex w-full items-center justify-between border px-4 py-3 text-left text-[13px] transition-colors ${
      active ? 'border-[#171717] text-[#171717]' : 'border-[#E8E8E6] text-[#525252] hover:border-[#A3A3A3]'
    }`;

  const ready = scope !== 'set' || setId !== null;

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/30 p-4" role="dialog" aria-modal="true">
      <div className="w-full max-w-md bg-white">
        <div className="flex items-start justify-between px-7 pb-2 pt-7">
          <div>
            <p className="micro-label text-[#737373]">Download</p>
            <h2 className="mt-1 text-2xl">{collection.title}</h2>
          </div>
          <button onClick={onClose} className="text-[#737373] hover:text-[#171717]" aria-label="Close">
            <X className="h-5 w-5" strokeWidth={1.5} />
          </button>
        </div>

        <div className="space-y-6 px-7 py-5">
          <div>
            <p className="micro-label mb-2.5 text-[#737373]">Photo size</p>
            <div className="space-y-2">
              <button className={option(size === 'web')} onClick={() => setSize('web')}>
                <span>Web size</span>
                <span className="text-[12px] text-[#737373]">Sharing & screens</span>
              </button>
              {allowOriginal && (
                <button className={option(size === 'original')} onClick={() => setSize('original')}>
                  <span>Original</span>
                  <span className="text-[12px] text-[#737373]">Full resolution, for prints</span>
                </button>
              )}
            </div>
          </div>

          <div>
            <p className="micro-label mb-2.5 text-[#737373]">Include</p>
            <div className="space-y-2">
              <button className={option(scope === 'all')} onClick={() => setScope('all')}>
                <span>All photos</span>
                <span className="text-[12px] text-[#737373]">{collection.photo_count}</span>
              </button>
              {sets.length > 0 && (
                <button className={option(scope === 'set')} onClick={() => setScope('set')}>
                  <span>One set</span>
                </button>
              )}
              {scope === 'set' && sets.length > 0 && (
                <select
                  className="field"
                  value={setId ?? ''}
                  onChange={(e) => setSetId(e.target.value ? Number(e.target.value) : null)}
                >
                  {sets.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} ({s.photo_count})
                    </option>
                  ))}
                </select>
              )}
              <button
                className={option(scope === 'favorites')}
                onClick={() => setScope('favorites')}
                disabled={favoriteCount === 0}
              >
                <span>My favorites</span>
                <span className="text-[12px] text-[#737373]">{favoriteCount}</span>
              </button>
            </div>
          </div>
        </div>

        <div className="flex justify-end gap-2 border-t border-[#E8E8E6] px-7 py-4">
          <button className="btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <a
            href={ready ? zipUrl(collection.slug, size, scope, setId) : undefined}
            onClick={() => ready && window.setTimeout(onClose, 300)}
            className={`btn-primary ${ready ? '' : 'pointer-events-none opacity-45'}`}
          >
            <Download className="h-3.5 w-3.5" /> Download .zip
          </a>
        </div>
      </div>
    </div>
  );
}
