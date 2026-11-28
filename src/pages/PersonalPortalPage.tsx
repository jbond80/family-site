import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { apiFetch } from '../api';
import type { Collection, PortalResponse } from '../types';
import { CollectionCard } from './HomePage';

export default function PersonalPortalPage({ hostSlug }: { hostSlug?: string }) {
  const params = useParams();
  const slug = hostSlug || params.slug || '';
  const [data, setData] = useState<PortalResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    apiFetch<PortalResponse>(`/api/public/portal/${encodeURIComponent(slug)}`)
      .then((res) => !cancelled && setData(res))
      .catch((err: Error) => !cancelled && setError(err.message));
    return () => {
      cancelled = true;
    };
  }, [slug]);

  if (error) {
    return (
      <div className="mx-auto max-w-md px-6 py-32 text-center">
        <p className="micro-label text-[#737373]">Portal</p>
        <h1 className="mt-4 text-3xl">This page isn&apos;t available.</h1>
        {!hostSlug && (
          <Link to="/" className="micro-label mt-8 inline-block text-[#737373] hover:text-[#171717]">
            ← Galleries
          </Link>
        )}
      </div>
    );
  }

  if (!data) return <div className="mx-auto mt-24 h-10 w-48 animate-pulse bg-[#FAFAFA]" />;

  const { portal, siteSettings } = data;
  // Defensive: only ever render published, link-shared collections publicly.
  const collections: Collection[] = (data.collections || []).filter(
    (c) => c.status === 'published' && c.access_mode === 'link',
  );

  return (
    <div className="mx-auto max-w-6xl px-5 pb-28 sm:px-8">
      <section className="mx-auto max-w-2xl py-20 text-center sm:py-28">
        <p className="micro-label text-[#737373]">{siteSettings?.family_name || 'The Bond Family'}</p>
        <h1 className="mt-4 text-[46px] leading-none sm:text-[64px]">{portal.display_name}</h1>
        {portal.tagline && <p className="mt-5 font-display text-xl italic text-[#525252]">{portal.tagline}</p>}
        {portal.bio && <p className="mx-auto mt-8 max-w-xl whitespace-pre-line text-[14px] leading-7 text-[#525252]">{portal.bio}</p>}
      </section>

      {collections.length === 0 ? (
        <p className="py-10 text-center font-display text-xl italic text-[#A3A3A3]">Galleries coming soon.</p>
      ) : (
        <div className="grid gap-x-8 gap-y-14 sm:grid-cols-2 lg:grid-cols-3">
          {collections.map((c) => (
            <CollectionCard key={c.id} collection={c} portalSlug={portal.slug} />
          ))}
        </div>
      )}

      <footer className="mt-28 border-t border-[#E8E8E6] pt-8 text-center">
        <p className="micro-label text-[10px] text-[#A3A3A3]">Photographs by Amber Bond</p>
      </footer>
    </div>
  );
}
