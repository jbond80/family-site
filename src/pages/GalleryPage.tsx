import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Download, Heart, Lock, Pencil, Share2, Upload } from 'lucide-react';
import { apiFetch, focalPosition, formatDate, jsonBody, photoUrl, truthy } from '../api';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import PhotoGrid from '../components/PhotoGrid';
import LightboxModal from '../components/LightboxModal';
import FavoritesDrawer from '../components/FavoritesDrawer';
import DownloadModal from '../components/DownloadModal';
import ShareCollectionModal from '../components/ShareCollectionModal';
import FolderUploadModal from '../components/FolderUploadModal';
import type { Comment, FavoriteToggleResponse, GalleryResponse, Photo } from '../types';

const VISITOR_KEY = 'bond.visitorName';

function readVisitorName(): string {
  try {
    return localStorage.getItem(VISITOR_KEY) || '';
  } catch {
    return '';
  }
}

export default function GalleryPage() {
  const { slug = '' } = useParams();
  const { user, isAdmin } = useAuth();
  const { showToast } = useToast();

  const [data, setData] = useState<GalleryResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeSetId, setActiveSetId] = useState<number | null>(null);
  const [favoriteIds, setFavoriteIds] = useState<Set<number>>(new Set());
  const [comments, setComments] = useState<Comment[]>([]);
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const [favoritesOpen, setFavoritesOpen] = useState(false);
  const [downloadOpen, setDownloadOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [visitorName, setVisitorName] = useState(readVisitorName);
  const [namePrompt, setNamePrompt] = useState<{ open: boolean; pending: Photo | null }>({ open: false, pending: null });
  const [nameDraft, setNameDraft] = useState('');
  const [pin, setPin] = useState('');
  const [unlocking, setUnlocking] = useState(false);
  const barRef = useRef<HTMLDivElement>(null);

  const load = useCallback(
    async (quiet = false) => {
      if (!quiet) setLoading(true);
      try {
        const res = await apiFetch<GalleryResponse>(`/api/g/${encodeURIComponent(slug)}`);
        setData(res);
        setFavoriteIds(new Set(res.myFavoriteIds || []));
        setComments(res.comments || []);
        setError(null);
      } catch (err) {
        setError((err as Error).message);
      } finally {
        setLoading(false);
      }
    },
    [slug],
  );

  useEffect(() => {
    void load();
  }, [load, user?.id]);

  const collection = data?.collection;
  const sets = data?.sets ?? [];

  const visiblePhotos = useMemo(() => {
    const all = (data?.photos ?? []).filter((p) => isAdmin || !truthy(p.is_hidden));
    return activeSetId === null ? all : all.filter((p) => p.set_id === activeSetId);
  }, [data, activeSetId, isAdmin]);

  const favoritePhotos = useMemo(
    () => (data?.photos ?? []).filter((p) => favoriteIds.has(p.id)),
    [data, favoriteIds],
  );

  const toggleFavorite = useCallback(
    async (photo: Photo, nameOverride?: string) => {
      const name = nameOverride ?? visitorName;
      if (!user && !name) {
        setNameDraft('');
        setNamePrompt({ open: true, pending: photo });
        return;
      }
      const wasFav = favoriteIds.has(photo.id);
      setFavoriteIds((prev) => {
        const next = new Set(prev);
        if (wasFav) next.delete(photo.id);
        else next.add(photo.id);
        return next;
      });
      try {
        const res = await apiFetch<FavoriteToggleResponse>(`/api/g/${encodeURIComponent(slug)}/favorites/toggle`, {
          method: 'POST',
          body: jsonBody({ photoId: photo.id, visitorName: user ? undefined : name }),
        });
        setFavoriteIds(new Set(res.myFavoriteIds || []));
      } catch (err) {
        setFavoriteIds((prev) => {
          const next = new Set(prev);
          if (wasFav) next.add(photo.id);
          else next.delete(photo.id);
          return next;
        });
        showToast((err as Error).message, 'error');
      }
    },
    [favoriteIds, slug, user, visitorName, showToast],
  );

  const saveVisitorName = (e: FormEvent) => {
    e.preventDefault();
    const name = nameDraft.trim();
    if (!name) return;
    try {
      localStorage.setItem(VISITOR_KEY, name);
    } catch {
      /* private mode — keep in memory only */
    }
    setVisitorName(name);
    const pending = namePrompt.pending;
    setNamePrompt({ open: false, pending: null });
    if (pending) void toggleFavorite(pending, name);
  };

  const unlock = async (e: FormEvent) => {
    e.preventDefault();
    if (!/^\d{4}$/.test(pin)) {
      showToast('Enter the 4-digit PIN', 'error');
      return;
    }
    setUnlocking(true);
    try {
      await apiFetch(`/api/g/${encodeURIComponent(slug)}/unlock`, { method: 'POST', body: jsonBody({ pin }) });
      setPin('');
      await load();
    } catch (err) {
      showToast((err as Error).message || 'Incorrect PIN', 'error');
    } finally {
      setUnlocking(false);
    }
  };

  const closeLightbox = useCallback(() => setLightboxIndex(null), []);

  if (loading && !data) {
    return <div className="min-h-[55vh] animate-pulse bg-[#FAFAFA]" />;
  }

  if (error || !collection) {
    return (
      <div className="mx-auto max-w-md px-6 py-32 text-center">
        <p className="micro-label text-[#737373]">Gallery unavailable</p>
        <h1 className="mt-4 text-3xl">{error || 'This gallery could not be found.'}</h1>
        {!user && (
          <Link to={`/login?next=${encodeURIComponent(`/g/${slug}`)}`} className="btn-primary mt-8">
            Family sign in
          </Link>
        )}
        <div className="mt-6">
          <Link to="/" className="micro-label text-[#737373] hover:text-[#171717]">
            ← All galleries
          </Link>
        </div>
      </div>
    );
  }

  const coverStyle = { objectPosition: focalPosition(collection) };

  if (data?.locked) {
    return (
      <div className="relative flex min-h-[calc(100vh-var(--header-h,64px))] items-center justify-center overflow-hidden bg-[#171717] px-4">
        {collection.cover_photo_id && (
          <img
            src={photoUrl(collection.cover_photo_id, 'large')}
            alt=""
            className="absolute inset-0 h-full w-full object-cover opacity-80"
            style={coverStyle}
            onError={(e) => (e.currentTarget.style.display = 'none')}
          />
        )}
        <div className="absolute inset-0 bg-black/25" />
        <form onSubmit={unlock} className="relative w-full max-w-sm bg-white px-8 py-10 text-center">
          <Lock className="mx-auto h-4 w-4 text-[#525252]" strokeWidth={1.5} />
          <h1 className="mt-5 text-3xl leading-tight">{collection.title}</h1>
          {collection.event_date && (
            <p className="micro-label mt-2 text-[10px] text-[#737373]">{formatDate(collection.event_date)}</p>
          )}
          <p className="mt-6 text-[13px] text-[#525252]">Enter the 4-digit PIN Amber shared with you.</p>
          <input
            autoFocus
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={4}
            value={pin}
            onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
            className="field mt-4 text-center text-xl tracking-[0.6em]"
            placeholder="• • • •"
            aria-label="Gallery PIN"
          />
          <button type="submit" className="btn-primary mt-3 w-full" disabled={unlocking || pin.length !== 4}>
            {unlocking ? 'Checking…' : 'View Gallery'}
          </button>
          {!user && (
            <p className="mt-6 text-[12px] text-[#737373]">
              Family member?{' '}
              <Link to={`/login?next=${encodeURIComponent(`/g/${slug}`)}`} className="text-[#171717] underline underline-offset-4">
                Sign in
              </Link>
            </p>
          )}
        </form>
      </div>
    );
  }

  const downloadMode = collection.download_mode;
  const canDownload = isAdmin || downloadMode !== 'off';
  const allowOriginal = isAdmin || downloadMode === 'full';
  const subtitleBits = [formatDate(collection.event_date), collection.location].filter(Boolean);
  const totalVisible = (data?.photos ?? []).filter((p) => isAdmin || !truthy(p.is_hidden)).length;

  const tabClass = (active: boolean) =>
    `micro-label shrink-0 border-b py-4 transition-colors ${
      active ? 'border-[#171717] text-[#171717]' : 'border-transparent text-[#737373] hover:text-[#171717]'
    }`;
  const actionClass = 'micro-label flex shrink-0 items-center gap-1.5 text-[#525252] transition-colors hover:text-[#171717]';

  return (
    <div>
      <section className="relative flex min-h-[55vh] items-center justify-center overflow-hidden bg-[#171717]">
        {collection.cover_photo_id && (
          <img
            src={photoUrl(collection.cover_photo_id, 'large')}
            alt=""
            className="absolute inset-0 h-full w-full object-cover"
            style={coverStyle}
          />
        )}
        <div className="absolute inset-0 bg-black/30" />
        <div className="relative px-6 py-20 text-center text-white">
          {collection.status === 'draft' && <p className="micro-label mb-4 text-white/70">Draft — only Amber can see this</p>}
          <h1 className="text-[44px] leading-[1.05] sm:text-[68px]">{collection.title}</h1>
          {collection.subtitle && <p className="mt-3 font-display text-xl italic text-white/85">{collection.subtitle}</p>}
          {subtitleBits.length > 0 && <p className="micro-label mt-5 text-white/80">{subtitleBits.join(' · ')}</p>}
          <button
            onClick={() => barRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
            className="micro-label mt-10 border border-white/80 px-7 py-3 text-white transition-colors hover:bg-white hover:text-[#171717]"
          >
            View Gallery
          </button>
        </div>
      </section>

      <div
        ref={barRef}
        className="sticky z-30 border-b border-[#E8E8E6] bg-white/95 backdrop-blur"
        style={{ top: 'var(--header-h, 64px)', scrollMarginTop: 'var(--header-h, 64px)' }}
      >
        <div className="mx-auto flex max-w-[1600px] items-center justify-between gap-6 px-5 sm:px-8">
          <div className="no-scrollbar flex min-w-0 gap-7 overflow-x-auto">
            <button className={tabClass(activeSetId === null)} onClick={() => setActiveSetId(null)}>
              All Photos <span className="text-[#A3A3A3]">{totalVisible}</span>
            </button>
            {sets.map((s) => (
              <button key={s.id} className={tabClass(activeSetId === s.id)} onClick={() => setActiveSetId(s.id)}>
                {s.name}
              </button>
            ))}
          </div>
          <div className="no-scrollbar flex shrink-0 items-center gap-5 overflow-x-auto">
            <button className={actionClass} onClick={() => setFavoritesOpen(true)}>
              <Heart className={`h-3.5 w-3.5 ${favoriteIds.size ? 'fill-[#171717] text-[#171717]' : ''}`} strokeWidth={1.5} />
              <span className="hidden sm:inline">Favorites</span> ({favoriteIds.size})
            </button>
            {canDownload && (
              <button className={actionClass} onClick={() => setDownloadOpen(true)}>
                <Download className="h-3.5 w-3.5" strokeWidth={1.5} />
                <span className="hidden sm:inline">Download</span>
              </button>
            )}
            {isAdmin && (
              <>
                <span className="h-4 w-px bg-[#E8E8E6]" />
                <button className={actionClass} onClick={() => setUploadOpen(true)}>
                  <Upload className="h-3.5 w-3.5" strokeWidth={1.5} />
                  <span className="hidden md:inline">Upload</span>
                </button>
                <button className={actionClass} onClick={() => setShareOpen(true)}>
                  <Share2 className="h-3.5 w-3.5" strokeWidth={1.5} />
                  <span className="hidden md:inline">Share / PIN</span>
                </button>
                <Link className={actionClass} to={`/studio?collection=${collection.id}`}>
                  <Pencil className="h-3.5 w-3.5" strokeWidth={1.5} />
                  <span className="hidden lg:inline">Edit in Studio</span>
                </Link>
              </>
            )}
          </div>
        </div>
      </div>

      <div className="mx-auto max-w-[1600px] px-3.5 pb-24 pt-8 sm:px-8">
        <PhotoGrid
          photos={visiblePhotos}
          favoriteIds={favoriteIds}
          onOpen={setLightboxIndex}
          onToggleFavorite={(p) => void toggleFavorite(p)}
          showHidden={isAdmin}
        />
      </div>

      {lightboxIndex !== null && (
        <LightboxModal
          collection={collection}
          photos={visiblePhotos}
          index={lightboxIndex}
          onIndexChange={setLightboxIndex}
          onClose={closeLightbox}
          favoriteIds={favoriteIds}
          onToggleFavorite={(p) => void toggleFavorite(p)}
          comments={comments}
          onCommentsChange={setComments}
          visitorName={visitorName}
        />
      )}

      <FavoritesDrawer
        open={favoritesOpen}
        onClose={() => setFavoritesOpen(false)}
        collection={collection}
        photos={favoritePhotos}
        canDownload={canDownload}
        visitorName={user ? '' : visitorName}
        onChangeVisitorName={() => {
          setNameDraft(visitorName);
          setNamePrompt({ open: true, pending: null });
        }}
        onOpenPhoto={(p) => {
          setActiveSetId(null);
          const all = (data?.photos ?? []).filter((x) => isAdmin || !truthy(x.is_hidden));
          const idx = all.findIndex((x) => x.id === p.id);
          setFavoritesOpen(false);
          if (idx >= 0) setLightboxIndex(idx);
        }}
        onRemove={(p) => void toggleFavorite(p)}
      />

      <DownloadModal
        open={downloadOpen}
        onClose={() => setDownloadOpen(false)}
        collection={collection}
        sets={sets}
        activeSetId={activeSetId}
        favoriteCount={favoriteIds.size}
        allowOriginal={allowOriginal}
      />

      {isAdmin && (
        <>
          <ShareCollectionModal
            open={shareOpen}
            onClose={() => setShareOpen(false)}
            collection={collection}
            onUpdated={() => void load(true)}
          />
          <FolderUploadModal
            open={uploadOpen}
            collectionId={collection.id}
            collectionTitle={collection.title}
            sets={sets}
            onClose={() => setUploadOpen(false)}
            onUploaded={() => void load(true)}
          />
        </>
      )}

      {namePrompt.open && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/30 p-4" role="dialog" aria-modal="true">
          <form onSubmit={saveVisitorName} className="w-full max-w-sm bg-white px-8 py-9 text-center">
            <Heart className="mx-auto h-4 w-4 text-[#525252]" strokeWidth={1.5} />
            <h2 className="mt-4 text-2xl">Who&apos;s choosing?</h2>
            <p className="mt-2 text-[13px] text-[#737373]">Add your name so Amber knows whose favorites these are.</p>
            <input
              autoFocus
              className="field mt-5 text-center"
              value={nameDraft}
              onChange={(e) => setNameDraft(e.target.value)}
              placeholder="Your name"
              maxLength={60}
            />
            <div className="mt-4 flex gap-2">
              <button type="button" className="btn-ghost flex-1" onClick={() => setNamePrompt({ open: false, pending: null })}>
                Cancel
              </button>
              <button type="submit" className="btn-primary flex-1" disabled={!nameDraft.trim()}>
                Continue
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
