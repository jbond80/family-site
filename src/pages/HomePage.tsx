import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Lock } from 'lucide-react';
import { apiFetch, focalPosition, formatDate, photoUrl, truthy, yearOf } from '../api';
import { useAuth } from '../context/AuthContext';
import type { Collection, SiteSettings } from '../types';

export function CollectionCard({ collection, portalSlug }: { collection: Collection; portalSlug?: string }) {
  const locked = collection.access_mode === 'pin' && truthy(collection.has_pin);
  return (
    <Link to={`/g/${collection.slug}`} className="group block">
      <div className="relative aspect-[4/3] overflow-hidden bg-[#FAFAFA]">
        {collection.cover_photo_id ? (
          <img
            src={photoUrl(collection.cover_photo_id, 'web', { portalSlug })}
            alt=""
            loading="lazy"
            className="h-full w-full object-cover transition-transform duration-[900ms] ease-out group-hover:scale-[1.03]"
            style={{ objectPosition: focalPosition(collection) }}
          />
        ) : (
          <div className="flex h-full items-center justify-center">
            <span className="font-display text-3xl italic text-[#D4D4D2]">{collection.title.charAt(0)}</span>
          </div>
        )}
        {locked && (
          <span className="absolute right-3 top-3 flex h-7 w-7 items-center justify-center bg-white/90" title="PIN protected">
            <Lock className="h-3 w-3 text-[#525252]" strokeWidth={1.75} />
          </span>
        )}
        {collection.status === 'draft' && (
          <span className="micro-label absolute left-3 top-3 bg-white/95 px-2 py-1 text-[10px] text-[#525252]">Draft</span>
        )}
      </div>
      <div className="pt-4 text-center">
        <h3 className="text-[22px] leading-tight text-[#171717]">{collection.title}</h3>
        <p className="micro-label mt-2 text-[10px] text-[#737373]">
          {[formatDate(collection.event_date), `${collection.photo_count} ${collection.photo_count === 1 ? 'photo' : 'photos'}`]
            .filter(Boolean)
            .join(' · ')}
        </p>
      </div>
    </Link>
  );
}

export default function HomePage() {
  const { user, siteSettings: authSettings } = useAuth();
  const [collections, setCollections] = useState<Collection[]>([]);
  const [settings, setSettings] = useState<SiteSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [year, setYear] = useState<string>('all');

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    apiFetch<{ collections: Collection[]; siteSettings: SiteSettings | null }>('/api/collections')
      .then((res) => {
        if (cancelled) return;
        setCollections(res.collections || []);
        setSettings(res.siteSettings);
        setError(null);
      })
      .catch((err: Error) => !cancelled && setError(err.message))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [user?.id]);

  const years = useMemo(() => {
    const set = new Set<string>();
    collections.forEach((c) => {
      const y = yearOf(c.event_date);
      if (y) set.add(y);
    });
    return [...set].sort((a, b) => b.localeCompare(a));
  }, [collections]);

  const visible = useMemo(
    () => (year === 'all' ? collections : collections.filter((c) => yearOf(c.event_date) === year)),
    [collections, year],
  );

  const s = settings || authSettings;
  const familyName = s?.family_name || 'The Bond Family';
  const tagline = s?.subtitle || 'Photographs by Amber';

  return (
    <div className="mx-auto max-w-7xl px-5 pb-28 sm:px-8">
      <section className="py-16 text-center sm:py-24">
        <p className="micro-label text-[#737373]">Galleries</p>
        <h1 className="mt-4 text-[44px] leading-none text-[#171717] sm:text-[60px]">{familyName}</h1>
        <p className="mx-auto mt-5 max-w-md font-display text-lg italic text-[#525252]">{tagline}</p>
      </section>

      {years.length > 1 && (
        <div className="mb-12 flex flex-wrap justify-center gap-2">
          {['all', ...years].map((y) => (
            <button
              key={y}
              onClick={() => setYear(y)}
              className={`micro-label border px-4 py-1.5 transition-colors ${
                year === y ? 'border-[#171717] text-[#171717]' : 'border-transparent text-[#737373] hover:text-[#171717]'
              }`}
            >
              {y === 'all' ? 'All' : y}
            </button>
          ))}
        </div>
      )}

      {loading ? (
        <div className="grid gap-x-8 gap-y-14 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i}>
              <div className="aspect-[4/3] animate-pulse bg-[#FAFAFA]" />
              <div className="mx-auto mt-4 h-5 w-1/2 animate-pulse bg-[#FAFAFA]" />
            </div>
          ))}
        </div>
      ) : error ? (
        <p className="py-20 text-center text-[13px] text-[#8A2B1E]">{error}</p>
      ) : visible.length === 0 ? (
        <div className="py-20 text-center">
          <p className="font-display text-2xl">No galleries to show yet</p>
          {!user && (
            <p className="mt-3 text-[13px] text-[#737373]">
              Family member?{' '}
              <Link to="/login" className="text-[#171717] underline underline-offset-4">
                Sign in
              </Link>{' '}
              to see private galleries.
            </p>
          )}
        </div>
      ) : (
        <div className="grid gap-x-8 gap-y-14 sm:grid-cols-2 lg:grid-cols-3">
          {visible.map((c) => (
            <CollectionCard key={c.id} collection={c} />
          ))}
        </div>
      )}
    </div>
  );
}
