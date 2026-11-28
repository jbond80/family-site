import { useEffect, useMemo, useState } from 'react';
import { Check, Copy, X } from 'lucide-react';
import { ACCESS_LABELS, apiFetch, copyText, formatDate, galleryShareUrl, jsonBody } from '../api';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import type { AccessMode, Collection, StudioCollection } from '../types';

interface ShareCollectionModalProps {
  open: boolean;
  onClose: () => void;
  collection: Collection & Partial<Pick<StudioCollection, 'access_pin'>>;
  onUpdated?: () => void;
}

export default function ShareCollectionModal({ open, onClose, collection, onUpdated }: ShareCollectionModalProps) {
  const { isAdmin, siteSettings } = useAuth();
  const { showToast } = useToast();
  const [accessMode, setAccessMode] = useState<AccessMode>(collection.access_mode);
  const [pin, setPin] = useState(collection.access_pin ?? '');
  const [originalPin, setOriginalPin] = useState(collection.access_pin ?? '');
  const [saving, setSaving] = useState(false);
  const [copied, setCopied] = useState<'link' | 'message' | null>(null);

  useEffect(() => {
    if (!open) return;
    setAccessMode(collection.access_mode);
    setPin(collection.access_pin ?? '');
    setOriginalPin(collection.access_pin ?? '');
    // Public gallery payloads only expose has_pin; fetch the actual PIN for admins.
    if (isAdmin && collection.access_pin === undefined) {
      apiFetch<{ collections: StudioCollection[] }>('/api/studio/collections')
        .then((res) => {
          const match = res.collections.find((c) => c.id === collection.id);
          if (match) {
            setPin(match.access_pin ?? '');
            setOriginalPin(match.access_pin ?? '');
          }
        })
        .catch(() => undefined);
    }
  }, [open, collection, isAdmin]);

  const url = galleryShareUrl(collection.slug, siteSettings?.primary_domain);

  const message = useMemo(() => {
    const lines = [
      `Amber's photos from ${collection.title} are ready! 📸`,
      collection.event_date ? formatDate(collection.event_date) : '',
      '',
      url,
    ];
    if (accessMode === 'pin' && pin) lines.push(`PIN: ${pin}`);
    if (accessMode === 'family' || accessMode === 'immediate') lines.push('Sign in with your family account to view.');
    lines.push('', 'Tap the ♡ on your favorites so Amber knows which ones to print.');
    return lines.filter((l, i, arr) => !(l === '' && arr[i - 1] === '')).join('\n').trim();
  }, [collection.title, collection.event_date, url, accessMode, pin]);

  if (!open) return null;

  const doCopy = async (kind: 'link' | 'message') => {
    const ok = await copyText(kind === 'link' ? url : message);
    if (ok) {
      setCopied(kind);
      window.setTimeout(() => setCopied(null), 1800);
    } else showToast('Copy failed — select and copy manually', 'error');
  };

  const pinValid = accessMode !== 'pin' || /^\d{4}$/.test(pin);
  const dirty = accessMode !== collection.access_mode || (accessMode === 'pin' && pin !== originalPin);

  const save = async () => {
    if (!pinValid) return;
    setSaving(true);
    try {
      await apiFetch(`/api/collections/${collection.id}`, {
        method: 'PATCH',
        body: jsonBody({ accessMode, accessPin: accessMode === 'pin' ? pin : null }),
      });
      setOriginalPin(accessMode === 'pin' ? pin : '');
      showToast('Sharing settings saved');
      onUpdated?.();
    } catch (err) {
      showToast((err as Error).message, 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/30 p-4" role="dialog" aria-modal="true">
      <div className="max-h-[92vh] w-full max-w-lg overflow-y-auto bg-white">
        <div className="flex items-start justify-between px-7 pb-2 pt-7">
          <div>
            <p className="micro-label text-[#737373]">Share</p>
            <h2 className="mt-1 text-2xl">{collection.title}</h2>
          </div>
          <button onClick={onClose} className="text-[#737373] hover:text-[#171717]" aria-label="Close">
            <X className="h-5 w-5" strokeWidth={1.5} />
          </button>
        </div>

        <div className="space-y-6 px-7 py-5">
          <div>
            <p className="micro-label mb-2 text-[#737373]">Gallery link</p>
            <div className="flex">
              <input readOnly value={url} className="field flex-1 border-r-0 text-[13px]" onFocus={(e) => e.target.select()} />
              <button onClick={() => doCopy('link')} className="btn-ghost shrink-0 px-4">
                {copied === 'link' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              </button>
            </div>
          </div>

          {isAdmin && (
            <div className="grid gap-4 sm:grid-cols-[1fr_120px]">
              <label className="block">
                <span className="micro-label text-[#737373]">Who can view</span>
                <select className="field mt-2" value={accessMode} onChange={(e) => setAccessMode(e.target.value as AccessMode)}>
                  {(Object.keys(ACCESS_LABELS) as AccessMode[]).map((m) => (
                    <option key={m} value={m}>
                      {ACCESS_LABELS[m]}
                    </option>
                  ))}
                </select>
              </label>
              {accessMode === 'pin' && (
                <label className="block">
                  <span className="micro-label text-[#737373]">4-digit PIN</span>
                  <input
                    className="field mt-2 text-center tracking-[0.4em]"
                    inputMode="numeric"
                    maxLength={4}
                    value={pin}
                    onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
                    placeholder="0000"
                  />
                </label>
              )}
            </div>
          )}
          {isAdmin && (dirty || !pinValid) && (
            <div className="flex items-center justify-between gap-3">
              <span className="text-[12px] text-[#737373]">{pinValid ? 'Unsaved changes' : 'PIN must be 4 digits'}</span>
              <button className="btn-primary" disabled={!pinValid || saving} onClick={save}>
                {saving ? 'Saving…' : 'Save access'}
              </button>
            </div>
          )}

          <div>
            <p className="micro-label mb-2 text-[#737373]">Ready-to-text message</p>
            <textarea readOnly value={message} rows={7} className="field resize-none bg-[#FAFAFA] text-[13px] leading-relaxed" />
            <button onClick={() => doCopy('message')} className="btn-primary mt-2 w-full">
              {copied === 'message' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              {copied === 'message' ? 'Copied' : 'Copy message'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
