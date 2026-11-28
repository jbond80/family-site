import { useCallback, useEffect, useMemo, useState, type FormEvent, type MouseEvent, type ReactNode } from 'react';
import { Link, Navigate, useSearchParams } from 'react-router-dom';
import { Copy, Download, ExternalLink, Eye, EyeOff, Image as ImageIcon, Plus, RotateCcw, Share2, Trash2, Upload } from 'lucide-react';
import {
  ACCESS_LABELS,
  DOWNLOAD_LABELS,
  apiFetch,
  copyText,
  focalPosition,
  formatDate,
  jsonBody,
  photoUrl,
  truthy,
} from '../api';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import FolderUploadModal from '../components/FolderUploadModal';
import ShareCollectionModal from '../components/ShareCollectionModal';
import type {
  AccessMode,
  Circle,
  CollectionStatus,
  DomainMode,
  DownloadMode,
  FavoritesSummaryResponse,
  GalleryResponse,
  Invite,
  SiteSettings,
  StudioCollection,
  StudioDomain,
} from '../types';

type Tab = 'collections' | 'invites' | 'domains' | 'settings';

const TABS: [Tab, string][] = [
  ['collections', 'Collections'],
  ['invites', 'Invites'],
  ['domains', 'Personal Domains'],
  ['settings', 'Lightroom / Evoto & Settings'],
];

function Label({ children }: { children: ReactNode }) {
  return <span className="micro-label mb-2 block text-[#737373]">{children}</span>;
}

function SectionTitle({ title, hint }: { title: string; hint?: string }) {
  return (
    <div className="mb-5">
      <h3 className="text-2xl">{title}</h3>
      {hint && <p className="mt-1 text-[13px] text-[#737373]">{hint}</p>}
    </div>
  );
}

export default function StudioPage() {
  const { isAdmin, loading } = useAuth();
  const [params, setParams] = useSearchParams();
  const tab = (params.get('tab') as Tab) || 'collections';

  if (loading) return null;
  if (!isAdmin) return <Navigate to="/login?next=/studio" replace />;

  const setTab = (t: Tab) => {
    const next = new URLSearchParams(params);
    next.set('tab', t);
    if (t !== 'collections') next.delete('collection');
    setParams(next, { replace: true });
  };

  return (
    <div className="mx-auto max-w-7xl px-5 pb-28 sm:px-8">
      <div className="pb-8 pt-14 text-center">
        <p className="micro-label text-[#737373]">Studio</p>
        <h1 className="mt-3 text-[44px] leading-none">Amber&apos;s Studio</h1>
      </div>
      <div className="no-scrollbar mb-10 flex justify-start gap-8 overflow-x-auto border-b border-[#E8E8E6] sm:justify-center">
        {TABS.map(([key, label]) => (
          <button
            key={key}
            onClick={() => setTab(key)}
            className={`micro-label -mb-px shrink-0 border-b py-3.5 ${
              tab === key ? 'border-[#171717] text-[#171717]' : 'border-transparent text-[#737373] hover:text-[#171717]'
            }`}
          >
            {label}
          </button>
        ))}
      </div>
      {tab === 'collections' && <CollectionsTab />}
      {tab === 'invites' && <InvitesTab />}
      {tab === 'domains' && <DomainsTab />}
      {tab === 'settings' && <SettingsTab />}
    </div>
  );
}

/* ───────────────────────── Collections ───────────────────────── */

function CollectionsTab() {
  const { showToast } = useToast();
  const [params, setParams] = useSearchParams();
  const [collections, setCollections] = useState<StudioCollection[]>([]);
  const [portalSlugs, setPortalSlugs] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [newTitle, setNewTitle] = useState('');
  const [newDate, setNewDate] = useState('');
  const [creating, setCreating] = useState(false);

  const selectedId = Number(params.get('collection')) || null;

  const load = useCallback(async () => {
    try {
      const res = await apiFetch<{ collections: StudioCollection[] }>('/api/studio/collections');
      setCollections(res.collections || []);
    } catch (err) {
      showToast((err as Error).message, 'error');
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    void load();
    apiFetch<{ domains: StudioDomain[] }>('/api/studio/domains')
      .then((res) => {
        const slugs = (res.domains || []).map((d) => d.portal_slug).filter((s): s is string => Boolean(s));
        setPortalSlugs([...new Set(slugs)]);
      })
      .catch(() => undefined);
  }, [load]);

  const select = (id: number | null) => {
    const next = new URLSearchParams(params);
    if (id) next.set('collection', String(id));
    else next.delete('collection');
    setParams(next, { replace: true });
  };

  const create = async (e: FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim()) return;
    setCreating(true);
    try {
      const res = await apiFetch<{ collection?: StudioCollection; id?: number }>('/api/collections', {
        method: 'POST',
        body: jsonBody({ title: newTitle.trim(), eventDate: newDate || null }),
      });
      setNewTitle('');
      setNewDate('');
      await load();
      const id = res.collection?.id ?? res.id;
      if (id) select(id);
      showToast('Collection created');
    } catch (err) {
      showToast((err as Error).message, 'error');
    } finally {
      setCreating(false);
    }
  };

  const selected = collections.find((c) => c.id === selectedId) || null;

  return (
    <div className="grid gap-10 lg:grid-cols-[300px_1fr]">
      <aside>
        <form onSubmit={create} className="mb-6 border border-[#E8E8E6] p-4">
          <Label>New collection</Label>
          <input className="field" placeholder="Thanksgiving 2026" value={newTitle} onChange={(e) => setNewTitle(e.target.value)} />
          <input className="field mt-2" type="date" value={newDate} onChange={(e) => setNewDate(e.target.value)} />
          <button className="btn-primary mt-3 w-full" disabled={creating || !newTitle.trim()}>
            <Plus className="h-3.5 w-3.5" /> Create
          </button>
        </form>
        {loading ? (
          <p className="text-[13px] text-[#737373]">Loading…</p>
        ) : (
          <ul className="divide-y divide-[#E8E8E6] border-y border-[#E8E8E6]">
            {collections.map((c) => (
              <li key={c.id}>
                <button
                  onClick={() => select(c.id)}
                  className={`flex w-full items-center gap-3 px-2 py-3 text-left transition-colors ${
                    c.id === selectedId ? 'bg-[#FAFAFA]' : 'hover:bg-[#FAFAFA]'
                  }`}
                >
                  <div className="h-12 w-12 shrink-0 overflow-hidden bg-[#F2F2F0]">
                    {c.cover_photo_id && (
                      <img
                        src={photoUrl(c.cover_photo_id, 'thumb')}
                        alt=""
                        className="h-full w-full object-cover"
                        style={{ objectPosition: focalPosition(c) }}
                      />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-display text-[17px] leading-tight">{c.title}</p>
                    <p className="mt-0.5 text-[11px] text-[#737373]">
                      {c.status === 'draft' ? 'Draft' : 'Published'} · {c.photo_count} · {ACCESS_LABELS[c.access_mode]}
                    </p>
                  </div>
                </button>
              </li>
            ))}
          </ul>
        )}
      </aside>
      <section className="min-w-0">
        {selected ? (
          <CollectionEditor
            key={selected.id}
            collection={selected}
            portalSlugs={portalSlugs}
            onChanged={load}
            onDeleted={async () => {
              select(null);
              await load();
            }}
          />
        ) : (
          <div className="flex min-h-[40vh] items-center justify-center border border-dashed border-[#E8E8E6]">
            <p className="font-display text-xl italic text-[#A3A3A3]">Select a collection to edit</p>
          </div>
        )}
      </section>
    </div>
  );
}

interface EditorProps {
  collection: StudioCollection;
  portalSlugs: string[];
  onChanged: () => Promise<void> | void;
  onDeleted: () => Promise<void> | void;
}

function CollectionEditor({ collection, portalSlugs, onChanged, onDeleted }: EditorProps) {
  const { showToast } = useToast();
  const [form, setForm] = useState({
    title: collection.title,
    subtitle: collection.subtitle ?? '',
    eventDate: collection.event_date ?? '',
    location: collection.location ?? '',
    status: collection.status as CollectionStatus,
    accessMode: collection.access_mode as AccessMode,
    accessPin: collection.access_pin ?? '',
    downloadMode: collection.download_mode as DownloadMode,
    portalSlug: collection.portal_slug ?? '',
  });
  const [saving, setSaving] = useState(false);
  const [gallery, setGallery] = useState<GalleryResponse | null>(null);
  const [favorites, setFavorites] = useState<FavoritesSummaryResponse | null>(null);
  const [focal, setFocal] = useState({ x: collection.cover_focal_x ?? 50, y: collection.cover_focal_y ?? 50 });
  const [newSet, setNewSet] = useState('');
  const [uploadOpen, setUploadOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [photoFilter, setPhotoFilter] = useState<number | 'all' | 'hidden'>('all');

  const loadGallery = useCallback(async () => {
    try {
      const res = await apiFetch<GalleryResponse>(`/api/g/${encodeURIComponent(collection.slug)}?includeHidden=1`);
      setGallery(res);
    } catch (err) {
      showToast((err as Error).message, 'error');
    }
  }, [collection.slug, showToast]);

  const loadFavorites = useCallback(async () => {
    try {
      setFavorites(await apiFetch<FavoritesSummaryResponse>(`/api/studio/collections/${collection.id}/favorites`));
    } catch {
      setFavorites(null);
    }
  }, [collection.id]);

  useEffect(() => {
    void loadGallery();
    void loadFavorites();
  }, [loadGallery, loadFavorites]);

  const refreshAll = async () => {
    await Promise.all([loadGallery(), onChanged()]);
  };

  const patchCollection = async (body: Record<string, unknown>, success?: string) => {
    try {
      await apiFetch(`/api/collections/${collection.id}`, { method: 'PATCH', body: jsonBody(body) });
      if (success) showToast(success);
      await onChanged();
      return true;
    } catch (err) {
      showToast((err as Error).message, 'error');
      return false;
    }
  };

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (form.accessMode === 'pin' && !/^\d{4}$/.test(form.accessPin)) {
      showToast('PIN must be exactly 4 digits', 'error');
      return;
    }
    setSaving(true);
    await patchCollection(
      {
        title: form.title.trim(),
        subtitle: form.subtitle.trim() || null,
        eventDate: form.eventDate || null,
        location: form.location.trim() || null,
        status: form.status,
        accessMode: form.accessMode,
        accessPin: form.accessMode === 'pin' ? form.accessPin : null,
        downloadMode: form.downloadMode,
        portalSlug: form.portalSlug.trim() || null,
      },
      'Collection saved',
    );
    setSaving(false);
  };

  const remove = async () => {
    if (!window.confirm(`Delete “${collection.title}” and all of its photos? This cannot be undone.`)) return;
    try {
      await apiFetch(`/api/collections/${collection.id}`, { method: 'DELETE' });
      showToast('Collection deleted');
      await onDeleted();
    } catch (err) {
      showToast((err as Error).message, 'error');
    }
  };

  const pickFocal = (e: MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = Math.round(((e.clientX - rect.left) / rect.width) * 100);
    const y = Math.round(((e.clientY - rect.top) / rect.height) * 100);
    const next = { x: Math.min(100, Math.max(0, x)), y: Math.min(100, Math.max(0, y)) };
    setFocal(next);
    void patchCollection({ coverFocalX: next.x, coverFocalY: next.y }, 'Focal point saved');
  };

  const setCover = (photoId: number) => {
    setFocal({ x: 50, y: 50 });
    void patchCollection({ coverPhotoId: photoId, coverFocalX: 50, coverFocalY: 50 }, 'Cover photo updated');
  };

  const patchPhoto = async (id: number, body: Record<string, unknown>) => {
    try {
      await apiFetch(`/api/photos/${id}`, { method: 'PATCH', body: jsonBody(body) });
      await refreshAll();
    } catch (err) {
      showToast((err as Error).message, 'error');
    }
  };

  const deletePhoto = async (id: number) => {
    if (!window.confirm('Delete this photo permanently?')) return;
    try {
      await apiFetch(`/api/photos/${id}`, { method: 'DELETE' });
      await refreshAll();
    } catch (err) {
      showToast((err as Error).message, 'error');
    }
  };

  const addSet = async (e: FormEvent) => {
    e.preventDefault();
    if (!newSet.trim()) return;
    try {
      await apiFetch(`/api/collections/${collection.id}/sets`, { method: 'POST', body: jsonBody({ name: newSet.trim() }) });
      setNewSet('');
      await loadGallery();
    } catch (err) {
      showToast((err as Error).message, 'error');
    }
  };

  const renameSet = async (id: number, current: string) => {
    const name = window.prompt('Rename set', current)?.trim();
    if (!name || name === current) return;
    try {
      await apiFetch(`/api/sets/${id}`, { method: 'PATCH', body: jsonBody({ name }) });
      await loadGallery();
    } catch (err) {
      showToast((err as Error).message, 'error');
    }
  };

  const moveSet = async (id: number, direction: -1 | 1) => {
    const sets = gallery?.sets ?? [];
    const idx = sets.findIndex((s) => s.id === id);
    const swap = sets[idx + direction];
    if (idx < 0 || !swap) return;
    try {
      await Promise.all([
        apiFetch(`/api/sets/${id}`, { method: 'PATCH', body: jsonBody({ sortOrder: swap.sort_order }) }),
        apiFetch(`/api/sets/${swap.id}`, { method: 'PATCH', body: jsonBody({ sortOrder: sets[idx].sort_order }) }),
      ]);
      await loadGallery();
    } catch (err) {
      showToast((err as Error).message, 'error');
    }
  };

  const deleteSet = async (id: number, name: string) => {
    if (!window.confirm(`Delete set “${name}”? Photos stay in the collection.`)) return;
    try {
      await apiFetch(`/api/sets/${id}`, { method: 'DELETE' });
      await loadGallery();
    } catch (err) {
      showToast((err as Error).message, 'error');
    }
  };

  const photos = useMemo(() => {
    const all = gallery?.photos ?? [];
    if (photoFilter === 'all') return all;
    if (photoFilter === 'hidden') return all.filter((p) => truthy(p.is_hidden));
    return all.filter((p) => p.set_id === photoFilter);
  }, [gallery, photoFilter]);

  const photoCountMap = useMemo(() => {
    const map = new Map<number, number>();
    const pc = favorites?.photoCounts;
    if (Array.isArray(pc)) pc.forEach((r) => map.set(r.photo_id, r.count));
    else if (pc) Object.entries(pc).forEach(([k, v]) => map.set(Number(k), Number(v)));
    return map;
  }, [favorites]);

  const topFavorites = useMemo(
    () =>
      [...photoCountMap.entries()]
        .filter(([, n]) => n > 0)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 12),
    [photoCountMap],
  );

  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) => setForm((f) => ({ ...f, [key]: value }));
  const sets = gallery?.sets ?? [];

  return (
    <div className="space-y-14">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#E8E8E6] pb-6">
        <div>
          <p className="micro-label text-[#737373]">
            {collection.status === 'draft' ? 'Draft' : 'Published'} · {collection.photo_count} photos
            {collection.hidden_count ? ` · ${collection.hidden_count} hidden` : ''}
          </p>
          <h2 className="mt-2 text-4xl leading-none">{collection.title}</h2>
        </div>
        <div className="flex flex-wrap gap-2">
          <button className="btn-primary" onClick={() => setUploadOpen(true)}>
            <Upload className="h-3.5 w-3.5" /> Upload
          </button>
          <button className="btn-ghost" onClick={() => setShareOpen(true)}>
            <Share2 className="h-3.5 w-3.5" /> Share
          </button>
          <Link className="btn-ghost" to={`/g/${collection.slug}`}>
            <ExternalLink className="h-3.5 w-3.5" /> View
          </Link>
        </div>
      </div>

      <form onSubmit={save} className="grid gap-5 sm:grid-cols-2">
        <label className="sm:col-span-2">
          <Label>Title</Label>
          <input className="field" value={form.title} onChange={(e) => set('title', e.target.value)} required />
        </label>
        <label className="sm:col-span-2">
          <Label>Subtitle</Label>
          <input className="field" value={form.subtitle} onChange={(e) => set('subtitle', e.target.value)} />
        </label>
        <label>
          <Label>Event date</Label>
          <input className="field" type="date" value={form.eventDate} onChange={(e) => set('eventDate', e.target.value)} />
        </label>
        <label>
          <Label>Location</Label>
          <input className="field" value={form.location} onChange={(e) => set('location', e.target.value)} placeholder="Little Rock, Arkansas" />
        </label>
        <label>
          <Label>Status</Label>
          <select className="field" value={form.status} onChange={(e) => set('status', e.target.value as CollectionStatus)}>
            <option value="draft">Draft (only you)</option>
            <option value="published">Published</option>
          </select>
        </label>
        <label>
          <Label>Download mode</Label>
          <select className="field" value={form.downloadMode} onChange={(e) => set('downloadMode', e.target.value as DownloadMode)}>
            {(Object.keys(DOWNLOAD_LABELS) as DownloadMode[]).map((m) => (
              <option key={m} value={m}>
                {DOWNLOAD_LABELS[m]}
              </option>
            ))}
          </select>
        </label>
        <label>
          <Label>Access</Label>
          <select className="field" value={form.accessMode} onChange={(e) => set('accessMode', e.target.value as AccessMode)}>
            {(Object.keys(ACCESS_LABELS) as AccessMode[]).map((m) => (
              <option key={m} value={m}>
                {ACCESS_LABELS[m]}
              </option>
            ))}
          </select>
        </label>
        {form.accessMode === 'pin' ? (
          <label>
            <Label>4-digit PIN</Label>
            <input
              className="field tracking-[0.4em]"
              inputMode="numeric"
              maxLength={4}
              value={form.accessPin}
              onChange={(e) => set('accessPin', e.target.value.replace(/\D/g, '').slice(0, 4))}
              placeholder="0000"
            />
          </label>
        ) : (
          <div />
        )}
        <label className="sm:col-span-2">
          <Label>Personal portal</Label>
          <input
            className="field"
            list="portal-slugs"
            value={form.portalSlug}
            onChange={(e) => set('portalSlug', e.target.value)}
            placeholder="e.g. jimmie (shows on /p/jimmie when access is “Anyone with link”)"
          />
          <datalist id="portal-slugs">
            {portalSlugs.map((s) => (
              <option key={s} value={s} />
            ))}
          </datalist>
        </label>
        <div className="flex items-center justify-between gap-3 sm:col-span-2">
          <button type="button" onClick={remove} className="flex items-center gap-1.5 text-[12px] text-[#8A2B1E] hover:underline">
            <Trash2 className="h-3.5 w-3.5" /> Delete collection
          </button>
          <button className="btn-primary" disabled={saving}>
            {saving ? 'Saving…' : 'Save changes'}
          </button>
        </div>
      </form>

      <div>
        <SectionTitle title="Cover & focal point" hint="Click anywhere on the cover to choose what stays in frame on every crop." />
        {collection.cover_photo_id ? (
          <div className="grid gap-6 md:grid-cols-[1fr_220px]">
            <div className="relative cursor-crosshair select-none overflow-hidden bg-[#FAFAFA]" onClick={pickFocal}>
              <img src={photoUrl(collection.cover_photo_id, 'web')} alt="" className="block w-full" draggable={false} />
              <span
                className="pointer-events-none absolute h-6 w-6 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow-[0_0_0_1px_rgba(0,0,0,0.3)]"
                style={{ left: `${focal.x}%`, top: `${focal.y}%` }}
              />
            </div>
            <div className="space-y-3">
              <p className="micro-label text-[10px] text-[#737373]">Previews</p>
              <div className="aspect-[4/3] overflow-hidden bg-[#FAFAFA]">
                <img
                  src={photoUrl(collection.cover_photo_id, 'web')}
                  alt=""
                  className="h-full w-full object-cover"
                  style={{ objectPosition: `${focal.x}% ${focal.y}%` }}
                />
              </div>
              <div className="aspect-[21/9] overflow-hidden bg-[#FAFAFA]">
                <img
                  src={photoUrl(collection.cover_photo_id, 'web')}
                  alt=""
                  className="h-full w-full object-cover"
                  style={{ objectPosition: `${focal.x}% ${focal.y}%` }}
                />
              </div>
              <p className="text-[12px] text-[#737373]">
                Focal {focal.x}% × {focal.y}%
              </p>
            </div>
          </div>
        ) : (
          <p className="text-[13px] text-[#737373]">Choose a cover from the photos below (“Cover” button on hover).</p>
        )}
      </div>

      <div>
        <SectionTitle title="Sets" hint="Sets become tabs in the gallery. Folder uploads create them automatically." />
        <ul className="divide-y divide-[#E8E8E6] border-y border-[#E8E8E6]">
          {sets.length === 0 && <li className="py-3 text-[13px] text-[#737373]">No sets yet.</li>}
          {sets.map((s, i) => (
            <li key={s.id} className="flex items-center gap-3 py-2.5">
              <span className="flex-1 text-[14px]">{s.name}</span>
              <span className="text-[12px] text-[#737373]">{s.photo_count}</span>
              <button className="px-1 text-[12px] text-[#737373] hover:text-[#171717] disabled:opacity-30" disabled={i === 0} onClick={() => moveSet(s.id, -1)}>
                ↑
              </button>
              <button
                className="px-1 text-[12px] text-[#737373] hover:text-[#171717] disabled:opacity-30"
                disabled={i === sets.length - 1}
                onClick={() => moveSet(s.id, 1)}
              >
                ↓
              </button>
              <button className="text-[12px] text-[#737373] hover:text-[#171717]" onClick={() => renameSet(s.id, s.name)}>
                Rename
              </button>
              <button className="text-[#737373] hover:text-[#8A2B1E]" onClick={() => deleteSet(s.id, s.name)} aria-label={`Delete ${s.name}`}>
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </li>
          ))}
        </ul>
        <form onSubmit={addSet} className="mt-3 flex max-w-md">
          <input className="field border-r-0" placeholder="New set name" value={newSet} onChange={(e) => setNewSet(e.target.value)} />
          <button className="btn-ghost shrink-0" disabled={!newSet.trim()}>
            <Plus className="h-3.5 w-3.5" /> Add
          </button>
        </form>
      </div>

      <div>
        <div className="mb-5 flex flex-wrap items-end justify-between gap-4">
          <SectionTitle title="Photos" hint="Hide frames you don’t want family to see without deleting them." />
          <select
            className="field w-auto"
            value={String(photoFilter)}
            onChange={(e) => {
              const v = e.target.value;
              setPhotoFilter(v === 'all' || v === 'hidden' ? v : Number(v));
            }}
          >
            <option value="all">All ({gallery?.photos.length ?? 0})</option>
            <option value="hidden">Hidden only</option>
            {sets.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </div>
        {photos.length === 0 ? (
          <div className="border border-dashed border-[#E8E8E6] py-14 text-center">
            <ImageIcon className="mx-auto h-5 w-5 text-[#A3A3A3]" strokeWidth={1.25} />
            <p className="mt-3 text-[13px] text-[#737373]">No photos here yet.</p>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5">
            {photos.map((p) => {
              const hidden = truthy(p.is_hidden);
              const isCover = p.id === collection.cover_photo_id;
              const favs = photoCountMap.get(p.id) ?? p.favorite_count;
              return (
                <div key={p.id} className="group">
                  <div className="relative aspect-square overflow-hidden bg-[#FAFAFA]">
                    <img
                      src={photoUrl(p.id, 'thumb')}
                      alt=""
                      loading="lazy"
                      className={`h-full w-full object-cover ${hidden ? 'opacity-35 grayscale' : ''}`}
                    />
                    {isCover && <span className="micro-label absolute left-1.5 top-1.5 bg-white px-1.5 py-0.5 text-[9px]">Cover</span>}
                    {favs > 0 && (
                      <span className="absolute right-1.5 top-1.5 bg-white/95 px-1.5 py-0.5 text-[10px] text-[#525252]">♥ {favs}</span>
                    )}
                    <div className="absolute inset-x-0 bottom-0 flex justify-between bg-white/95 opacity-0 transition-opacity group-hover:opacity-100">
                      <button
                        className="flex flex-1 items-center justify-center py-1.5 text-[#525252] hover:text-[#171717]"
                        onClick={() => patchPhoto(p.id, { isHidden: !hidden })}
                        title={hidden ? 'Show' : 'Hide'}
                      >
                        {hidden ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
                      </button>
                      {p.kind === 'photo' && (
                        <button
                          className="flex flex-1 items-center justify-center py-1.5 text-[10px] uppercase tracking-[0.15em] text-[#525252] hover:text-[#171717]"
                          onClick={() => setCover(p.id)}
                          title="Set as cover"
                        >
                          Cover
                        </button>
                      )}
                      <button
                        className="flex flex-1 items-center justify-center py-1.5 text-[#525252] hover:text-[#8A2B1E]"
                        onClick={() => deletePhoto(p.id)}
                        title="Delete"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                  <select
                    className="field-compact mt-1 w-full truncate border-0 bg-transparent py-1 pl-0 text-[11px] text-[#737373] outline-none"
                    value={p.set_id ?? ''}
                    onChange={(e) => patchPhoto(p.id, { setId: e.target.value ? Number(e.target.value) : null })}
                    title={p.original_filename}
                  >
                    <option value="">No set</option>
                    {sets.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <div>
        <SectionTitle title="Family favorites" hint="Who hearted what — handy for print orders and albums." />
        {!favorites || favorites.summaryByVisitor.length === 0 ? (
          <p className="text-[13px] text-[#737373]">No favorites yet.</p>
        ) : (
          <div className="grid gap-10 md:grid-cols-2">
            <ul className="divide-y divide-[#E8E8E6] border-y border-[#E8E8E6]">
              {favorites.summaryByVisitor.map((v, i) => {
                const name = v.name || v.display_name || v.visitor_name || 'Guest';
                const ids = v.photo_ids || v.photoIds || [];
                const count = v.count ?? ids.length;
                return (
                  <li key={`${name}-${i}`} className="py-3">
                    <div className="flex items-baseline justify-between">
                      <span className="text-[14px]">{name}</span>
                      <span className="text-[12px] text-[#737373]">{count} ♥</span>
                    </div>
                    {ids.length > 0 && (
                      <div className="mt-2 flex items-center gap-1 overflow-hidden">
                        {ids.slice(0, 8).map((id) => (
                          <img key={id} src={photoUrl(id, 'thumb')} alt="" className="h-9 w-9 object-cover" loading="lazy" />
                        ))}
                        {ids.length > 8 && <span className="pl-1 text-[11px] text-[#737373]">+{ids.length - 8}</span>}
                        <button
                          className="ml-auto text-[#737373] hover:text-[#171717]"
                          title="Copy filenames"
                          onClick={async () => {
                            const names = ids
                              .map((id) => gallery?.photos.find((p) => p.id === id)?.original_filename)
                              .filter(Boolean)
                              .join(', ');
                            if (await copyText(names)) showToast(`Copied ${name}'s filenames — paste into Lightroom's filter`);
                          }}
                        >
                          <Copy className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
            <div>
              <p className="micro-label mb-3 text-[#737373]">Most loved</p>
              <div className="grid grid-cols-4 gap-2">
                {topFavorites.map(([id, n]) => (
                  <div key={id} className="relative aspect-square overflow-hidden bg-[#FAFAFA]">
                    <img src={photoUrl(id, 'thumb')} alt="" className="h-full w-full object-cover" loading="lazy" />
                    <span className="absolute bottom-1 right-1 bg-white/95 px-1 text-[10px]">♥ {n}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>

      <FolderUploadModal
        open={uploadOpen}
        collectionId={collection.id}
        collectionTitle={collection.title}
        sets={sets}
        onClose={() => setUploadOpen(false)}
        onUploaded={() => void refreshAll()}
      />
      <ShareCollectionModal open={shareOpen} onClose={() => setShareOpen(false)} collection={collection} onUpdated={() => void onChanged()} />
    </div>
  );
}

/* ───────────────────────── Invites ───────────────────────── */

function InvitesTab() {
  const { showToast } = useToast();
  const [invites, setInvites] = useState<Invite[]>([]);
  const [label, setLabel] = useState('');
  const [circle, setCircle] = useState<Circle>('immediate');

  const load = useCallback(async () => {
    try {
      const res = await apiFetch<{ invites: Invite[] }>('/api/invites');
      setInvites(res.invites || []);
    } catch (err) {
      showToast((err as Error).message, 'error');
    }
  }, [showToast]);

  useEffect(() => {
    void load();
  }, [load]);

  const create = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/invites', {
        method: 'POST',
        body: jsonBody({ label: label.trim(), circle }),
      });
      setLabel('');
      await load();
      showToast('Invite created');
    } catch (err) {
      showToast((err as Error).message, 'error');
    }
  };

  const revoke = async (code: string) => {
    if (!window.confirm('Revoke this invite link?')) return;
    try {
      await apiFetch(`/api/invites/${encodeURIComponent(code)}`, { method: 'DELETE' });
      await load();
    } catch (err) {
      showToast((err as Error).message, 'error');
    }
  };

  const linkFor = (code: string) => `${window.location.origin}/join/${code}`;

  return (
    <div className="mx-auto max-w-3xl">
      <SectionTitle
        title="Family invites"
        hint="Send a one-time link — family choose their own password and land straight in the galleries."
      />
      <form onSubmit={create} className="grid gap-3 border border-[#E8E8E6] p-5 sm:grid-cols-[1fr_180px_auto] sm:items-end">
        <label>
          <Label>Label</Label>
          <input className="field" placeholder="Aunt Carol" value={label} onChange={(e) => setLabel(e.target.value)} required />
        </label>
        <label>
          <Label>Circle</Label>
          <select className="field" value={circle} onChange={(e) => setCircle(e.target.value as Circle)}>
            <option value="immediate">Immediate family</option>
            <option value="extended">Extended family</option>
          </select>
        </label>
        <button className="btn-primary">
          <Plus className="h-3.5 w-3.5" /> Create
        </button>
      </form>
      <ul className="mt-8 divide-y divide-[#E8E8E6] border-y border-[#E8E8E6]">
        {invites.length === 0 && <li className="py-4 text-[13px] text-[#737373]">No invites yet.</li>}
        {invites.map((inv) => (
          <li key={inv.code} className="flex flex-wrap items-center gap-4 py-4">
            <div className="min-w-0 flex-1">
              <p className="text-[14px]">{inv.label || 'Untitled invite'}</p>
              <p className="mt-0.5 truncate text-[12px] text-[#737373]">
                {linkFor(inv.code)} · {inv.circle === 'extended' ? 'Extended' : 'Immediate'}
                {inv.used_at
                  ? ` · used ${formatDate(inv.used_at)}${inv.used_by_name ? ` by ${inv.used_by_name}` : ''}`
                  : ' · unused'}
              </p>
            </div>
            {!inv.used_at && (
              <button
                className="btn-ghost px-3 py-2"
                onClick={async () => (await copyText(linkFor(inv.code))) && showToast('Invite link copied')}
              >
                <Copy className="h-3.5 w-3.5" /> Copy
              </button>
            )}
            <button className="text-[#737373] hover:text-[#8A2B1E]" onClick={() => revoke(inv.code)} aria-label="Revoke invite">
              <Trash2 className="h-4 w-4" />
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/* ───────────────────────── Personal Domains ───────────────────────── */

const emptyDomain = { hostname: '', mode: 'portal' as DomainMode, portalSlug: '', displayName: '', tagline: '', bio: '' };

function DomainsTab() {
  const { showToast } = useToast();
  const { siteSettings } = useAuth();
  const [domains, setDomains] = useState<StudioDomain[]>([]);
  const [draft, setDraft] = useState(emptyDomain);

  const load = useCallback(async () => {
    try {
      const res = await apiFetch<{ domains: StudioDomain[] }>('/api/studio/domains');
      setDomains(res.domains || []);
    } catch (err) {
      showToast((err as Error).message, 'error');
    }
  }, [showToast]);

  useEffect(() => {
    void load();
  }, [load]);

  const create = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/studio/domains', {
        method: 'POST',
        body: jsonBody({
          hostname: draft.hostname.trim().toLowerCase(),
          mode: draft.mode,
          portalSlug: draft.portalSlug.trim() || null,
          displayName: draft.displayName.trim() || null,
          tagline: draft.tagline.trim() || null,
          bio: draft.bio.trim() || null,
        }),
      });
      setDraft(emptyDomain);
      await load();
      showToast('Domain added');
    } catch (err) {
      showToast((err as Error).message, 'error');
    }
  };

  const patch = async (id: number, body: Record<string, unknown>) => {
    try {
      await apiFetch(`/api/studio/domains/${id}`, { method: 'PATCH', body: jsonBody(body) });
      await load();
    } catch (err) {
      showToast((err as Error).message, 'error');
    }
  };

  const remove = async (id: number) => {
    if (!window.confirm('Remove this domain?')) return;
    try {
      await apiFetch(`/api/studio/domains/${id}`, { method: 'DELETE' });
      await load();
    } catch (err) {
      showToast((err as Error).message, 'error');
    }
  };

  const primary = siteSettings?.primary_domain || 'bondfamilyarkansas.com';

  return (
    <div className="mx-auto max-w-3xl">
      <SectionTitle
        title="Personal domains"
        hint={`Point a family member's own domain at this server. “Portal” shows their public page; “Redirect” forwards to ${primary}.`}
      />
      <form onSubmit={create} className="grid gap-4 border border-[#E8E8E6] p-5 sm:grid-cols-2">
        <label>
          <Label>Hostname</Label>
          <input className="field" placeholder="jimmiebond.com" value={draft.hostname} onChange={(e) => setDraft({ ...draft, hostname: e.target.value })} required />
        </label>
        <label>
          <Label>Mode</Label>
          <select className="field" value={draft.mode} onChange={(e) => setDraft({ ...draft, mode: e.target.value as DomainMode })}>
            <option value="portal">Personal portal</option>
            <option value="redirect">Redirect to main site</option>
          </select>
        </label>
        {draft.mode === 'portal' && (
          <>
            <label>
              <Label>Portal slug</Label>
              <input className="field" placeholder="jimmie" value={draft.portalSlug} onChange={(e) => setDraft({ ...draft, portalSlug: e.target.value })} />
            </label>
            <label>
              <Label>Display name</Label>
              <input className="field" placeholder="Jimmie Bond" value={draft.displayName} onChange={(e) => setDraft({ ...draft, displayName: e.target.value })} />
            </label>
            <label className="sm:col-span-2">
              <Label>Tagline</Label>
              <input className="field" value={draft.tagline} onChange={(e) => setDraft({ ...draft, tagline: e.target.value })} />
            </label>
            <label className="sm:col-span-2">
              <Label>Bio</Label>
              <textarea className="field resize-none" rows={3} value={draft.bio} onChange={(e) => setDraft({ ...draft, bio: e.target.value })} />
            </label>
          </>
        )}
        <div className="flex justify-end sm:col-span-2">
          <button className="btn-primary">
            <Plus className="h-3.5 w-3.5" /> Add domain
          </button>
        </div>
      </form>

      <ul className="mt-8 divide-y divide-[#E8E8E6] border-y border-[#E8E8E6]">
        {domains.length === 0 && <li className="py-4 text-[13px] text-[#737373]">No personal domains yet.</li>}
        {domains.map((d) => (
          <li key={d.id} className="flex flex-wrap items-center gap-4 py-4">
            <div className="min-w-0 flex-1">
              <p className="text-[14px]">{d.hostname || <span className="text-[#737373]">No custom domain</span>}</p>
              <p className="mt-0.5 text-[12px] text-[#737373]">
                {d.mode === 'portal' ? (
                  <>
                    Portal ·{' '}
                    {d.portal_slug ? (
                      <Link to={`/p/${d.portal_slug}`} className="underline underline-offset-2 hover:text-[#171717]">
                        /p/{d.portal_slug}
                      </Link>
                    ) : (
                      'no slug'
                    )}
                    {d.display_name ? ` · ${d.display_name}` : ''}
                  </>
                ) : (
                  `Redirects to ${primary}`
                )}
              </p>
            </div>
            <select className="field w-auto py-1.5 text-[12px]" value={d.mode} onChange={(e) => patch(d.id, { mode: e.target.value })}>
              <option value="portal">Portal</option>
              <option value="redirect">Redirect</option>
            </select>
            <button className="text-[#737373] hover:text-[#8A2B1E]" onClick={() => remove(d.id)} aria-label={`Remove ${d.hostname || d.display_name}`}>
              <Trash2 className="h-4 w-4" />
            </button>
          </li>
        ))}
      </ul>

      <div className="mt-10 bg-[#FAFAFA] p-6 text-[13px] leading-relaxed text-[#525252]">
        <p className="micro-label mb-3 text-[#171717]">DNS setup</p>
        <ol className="list-decimal space-y-1 pl-5">
          <li>At the registrar, add an A record for the domain (and www) pointing at this server&apos;s public IP.</li>
          <li>Add the hostname to your reverse proxy / TLS certificate (Caddy or Cloudflare work well).</li>
          <li>Add it here. Only collections set to “Anyone with link” and assigned to the portal appear publicly.</li>
        </ol>
      </div>
    </div>
  );
}

/* ───────────────────────── Settings ───────────────────────── */

const SETTING_LABELS: Record<string, string> = {
  family_name: 'Family name',
  primary_domain: 'Primary domain',
  subtitle: 'Homepage subtitle',
  photographer_name: 'Photographer name',
};

function SettingsTab() {
  const { showToast } = useToast();
  const { refreshMe } = useAuth();
  const [settings, setSettings] = useState<SiteSettings | null>(null);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [resetting, setResetting] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await apiFetch<{ settings?: SiteSettings; siteSettings?: SiteSettings } & SiteSettings>('/api/settings');
      const s = res.settings ?? res.siteSettings ?? res;
      setSettings(s);
      const strings: Record<string, string> = {};
      Object.entries(s).forEach(([k, v]) => {
        if (typeof v === 'string' && !/(_at|^id)$/.test(k)) strings[k] = v;
      });
      setDraft(strings);
    } catch (err) {
      showToast((err as Error).message, 'error');
    }
  }, [showToast]);

  useEffect(() => {
    void load();
  }, [load]);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await apiFetch('/api/settings', { method: 'PATCH', body: jsonBody(draft) });
      await Promise.all([load(), refreshMe()]);
      showToast('Settings saved');
    } catch (err) {
      showToast((err as Error).message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const reset = async () => {
    if (!window.confirm('Reset ALL collections, photos and favorites to the sample data? This cannot be undone.')) return;
    setResetting(true);
    try {
      await apiFetch('/api/admin/reset-sample-data', { method: 'POST' });
      await refreshMe();
      showToast('Sample data restored');
    } catch (err) {
      showToast((err as Error).message, 'error');
    } finally {
      setResetting(false);
    }
  };

  const keys = Object.keys(draft);

  return (
    <div className="mx-auto grid max-w-5xl gap-14 lg:grid-cols-2">
      <div>
        <SectionTitle title="Lightroom, Photoshop & Evoto" hint="Export once, drop the folder, done." />
        <ol className="space-y-4 text-[13px] leading-relaxed text-[#525252]">
          <li>
            <span className="micro-label mr-2 text-[#171717]">01</span>
            Install the export preset below in Lightroom Classic (File → Import Profiles & Presets, or drop it into the Export
            Presets folder). It sets <b className="font-medium text-[#171717]">sRGB, JPEG 90%</b>, keeps the original filename
            and EXIF.
          </li>
          <li>
            <span className="micro-label mr-2 text-[#171717]">02</span>
            Export into one folder per event, with a subfolder per Set — e.g. <code>Thanksgiving/Portraits</code>,{' '}
            <code>Thanksgiving/Dinner</code>. In Evoto/Photoshop use JPEG 90 + sRGB and the same folder layout.
          </li>
          <li>
            <span className="micro-label mr-2 text-[#171717]">03</span>
            In a collection, click <b className="font-medium text-[#171717]">Upload</b> and drop the whole folder. Subfolders become
            Sets; re-exports with the same filenames replace earlier versions and keep favorites.
          </li>
        </ol>
        <a href="/api/studio/lightroom-preset" className="btn-primary mt-6">
          <Download className="h-3.5 w-3.5" /> Download Lightroom preset (.lrtemplate)
        </a>
      </div>

      <div>
        <SectionTitle title="Site settings" />
        {!settings ? (
          <p className="text-[13px] text-[#737373]">Loading…</p>
        ) : (
          <form onSubmit={save} className="space-y-4">
            {keys.map((k) => (
              <label key={k} className="block">
                <Label>{SETTING_LABELS[k] || k.replace(/_/g, ' ')}</Label>
                <input className="field" value={draft[k]} onChange={(e) => setDraft({ ...draft, [k]: e.target.value })} />
              </label>
            ))}
            <div className="flex justify-end">
              <button className="btn-primary" disabled={saving}>
                {saving ? 'Saving…' : 'Save settings'}
              </button>
            </div>
          </form>
        )}

        <ChangePasswordForm />

        <div className="mt-12 border-t border-[#E8E8E6] pt-6">
          <p className="micro-label text-[#737373]">Local preview</p>
          <p className="mt-2 text-[13px] text-[#525252]">
            Restore the demo collections. Accounts are kept; your real uploads in <code>./data/</code> will be replaced.
          </p>
          <button className="btn-ghost mt-4" onClick={reset} disabled={resetting}>
            <RotateCcw className="h-3.5 w-3.5" /> {resetting ? 'Resetting…' : 'Reset sample data'}
          </button>
        </div>
      </div>
    </div>
  );
}

const emptyPasswords = { currentPassword: '', newPassword: '', confirmPassword: '' };

function ChangePasswordForm() {
  const { showToast } = useToast();
  const [form, setForm] = useState(emptyPasswords);
  const [saving, setSaving] = useState(false);

  const mismatch = form.confirmPassword.length > 0 && form.newPassword !== form.confirmPassword;
  const canSubmit = !!form.currentPassword && form.newPassword.length >= 8 && form.newPassword === form.confirmPassword;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;
    setSaving(true);
    try {
      await apiFetch('/api/auth/change-password', {
        method: 'POST',
        body: jsonBody({ currentPassword: form.currentPassword, newPassword: form.newPassword }),
      });
      setForm(emptyPasswords);
      showToast('Password updated — other devices were signed out');
    } catch (err) {
      showToast((err as Error).message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const field = (key: keyof typeof emptyPasswords, label: string, autoComplete: string) => (
    <label className="block">
      <Label>{label}</Label>
      <input
        type="password"
        className="field"
        autoComplete={autoComplete}
        value={form[key]}
        onChange={(e) => setForm({ ...form, [key]: e.target.value })}
      />
    </label>
  );

  return (
    <div className="mt-12 border-t border-[#E8E8E6] pt-6">
      <SectionTitle title="Change password" hint="At least 8 characters. Signs out your other devices." />
      <form onSubmit={submit} className="space-y-4">
        {field('currentPassword', 'Current password', 'current-password')}
        {field('newPassword', 'New password', 'new-password')}
        {field('confirmPassword', 'Confirm new password', 'new-password')}
        {mismatch && <p className="text-[12px] text-[#8A2B1E]">Passwords do not match.</p>}
        <div className="flex justify-end">
          <button className="btn-primary" disabled={saving || !canSubmit}>
            {saving ? 'Updating…' : 'Update password'}
          </button>
        </div>
      </form>
    </div>
  );
}
