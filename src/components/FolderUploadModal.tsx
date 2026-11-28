import { useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import { Check, Download, FolderOpen, Images, Upload, X } from 'lucide-react';
import { apiFetch, countOf, formatBytes } from '../api';
import { useToast } from '../context/ToastContext';
import type { GallerySet, UploadResponse } from '../types';

interface FolderUploadModalProps {
  open: boolean;
  collectionId: number;
  collectionTitle: string;
  sets: GallerySet[];
  onClose: () => void;
  onUploaded: () => void;
}

interface QueuedFile {
  file: File;
  relPath: string;
  setName: string | null;
}

const BATCH_SIZE = 10;
const CONCURRENCY = 3;
const MEDIA_EXT = /\.(jpe?g|png|webp|heic|heif|tiff?|gif|avif|mp4|mov|m4v|webm)$/i;

function isMedia(file: File, name: string): boolean {
  if (name.startsWith('.') || name.startsWith('._')) return false;
  return file.type.startsWith('image/') || file.type.startsWith('video/') || MEDIA_EXT.test(name);
}

function readAllEntries(reader: FileSystemDirectoryReader): Promise<FileSystemEntry[]> {
  return new Promise((resolve, reject) => {
    const all: FileSystemEntry[] = [];
    const next = () =>
      reader.readEntries((batch) => {
        if (batch.length === 0) resolve(all);
        else {
          all.push(...batch);
          next();
        }
      }, reject);
    next();
  });
}

function entryFile(entry: FileSystemFileEntry): Promise<File> {
  return new Promise((resolve, reject) => entry.file(resolve, reject));
}

async function walkEntry(entry: FileSystemEntry, out: { file: File; relPath: string }[]): Promise<void> {
  if (entry.isFile) {
    const file = await entryFile(entry as FileSystemFileEntry);
    out.push({ file, relPath: entry.fullPath.replace(/^\//, '') || file.name });
  } else if (entry.isDirectory) {
    const children = await readAllEntries((entry as FileSystemDirectoryEntry).createReader());
    for (const child of children) await walkEntry(child, out);
  }
}

/**
 * Maps exported folder structure to gallery Sets. When every file shares one
 * root folder (e.g. "Thanksgiving/"), that root is the collection itself and
 * the immediate parent folder below it becomes the Set:
 *   Thanksgiving/Portraits/IMG_01.jpg → "Portraits"
 *   Thanksgiving/IMG_02.jpg           → (no set)
 */
function assignSets(raw: { file: File; relPath: string }[]): QueuedFile[] {
  const media = raw.filter(({ file, relPath }) => isMedia(file, relPath.split('/').pop() || file.name));
  const roots = new Set(media.map((m) => (m.relPath.includes('/') ? m.relPath.split('/')[0] : '')));
  const stripRoot = roots.size === 1 && !roots.has('');
  return media.map(({ file, relPath }) => {
    const parts = relPath.split('/').filter(Boolean);
    parts.pop();
    if (stripRoot) parts.shift();
    return { file, relPath, setName: parts.length ? parts[parts.length - 1] : null };
  });
}

export default function FolderUploadModal({
  open,
  collectionId,
  collectionTitle,
  sets,
  onClose,
  onUploaded,
}: FolderUploadModalProps) {
  const { showToast } = useToast();
  const [tab, setTab] = useState<'upload' | 'guide'>('upload');
  const [queue, setQueue] = useState<QueuedFile[]>([]);
  const [targetSetId, setTargetSetId] = useState<string>('');
  const [replaceDuplicates, setReplaceDuplicates] = useState(true);
  const [dragging, setDragging] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState({ processed: 0, uploaded: 0, replaced: 0, failed: 0 });
  const [done, setDone] = useState(false);
  const folderInput = useRef<HTMLInputElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    folderInput.current?.setAttribute('webkitdirectory', '');
    folderInput.current?.setAttribute('directory', '');
  }, [open, tab]);

  useEffect(() => {
    if (!open) {
      setQueue([]);
      setDone(false);
      setProgress({ processed: 0, uploaded: 0, replaced: 0, failed: 0 });
      setTab('upload');
    }
  }, [open]);

  const setSummary = useMemo(() => {
    const map = new Map<string, number>();
    queue.forEach((q) => {
      const key = q.setName ?? '';
      map.set(key, (map.get(key) || 0) + 1);
    });
    return [...map.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [queue]);

  const totalBytes = useMemo(() => queue.reduce((s, q) => s + q.file.size, 0), [queue]);

  if (!open) return null;

  const addFiles = (raw: { file: File; relPath: string }[]) => {
    const next = assignSets(raw);
    if (next.length === 0) {
      showToast('No photos or videos found in that selection', 'info');
      return;
    }
    setDone(false);
    setQueue((prev) => {
      const seen = new Set(prev.map((p) => p.relPath));
      return [...prev, ...next.filter((n) => !seen.has(n.relPath))];
    });
  };

  const onDrop = async (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragging(false);
    // Entries must be captured synchronously, before any await.
    const entries = Array.from(e.dataTransfer.items || [])
      .map((item) => (item.kind === 'file' ? item.webkitGetAsEntry() : null))
      .filter((x): x is FileSystemEntry => Boolean(x));
    const looseFiles = Array.from(e.dataTransfer.files || []);
    setScanning(true);
    try {
      if (entries.length > 0) {
        const out: { file: File; relPath: string }[] = [];
        for (const entry of entries) await walkEntry(entry, out);
        addFiles(out);
      } else {
        addFiles(looseFiles.map((file) => ({ file, relPath: file.name })));
      }
    } catch (err) {
      showToast(`Could not read folder: ${(err as Error).message}`, 'error');
    } finally {
      setScanning(false);
    }
  };

  const onPick = (list: FileList | null) => {
    if (!list) return;
    addFiles(Array.from(list).map((file) => ({ file, relPath: file.webkitRelativePath || file.name })));
  };

  const startUpload = async () => {
    if (queue.length === 0) return;
    setUploading(true);
    setDone(false);
    const tally = { processed: 0, uploaded: 0, replaced: 0, failed: 0 };
    setProgress({ ...tally });

    const batches: QueuedFile[][] = [];
    for (let i = 0; i < queue.length; i += BATCH_SIZE) batches.push(queue.slice(i, i + BATCH_SIZE));

    let cursor = 0;
    const worker = async () => {
      while (cursor < batches.length) {
        const batch = batches[cursor++];
        const form = new FormData();
        batch.forEach((q) => form.append('files', q.file, q.file.name));
        if (targetSetId) form.append('setId', targetSetId);
        if (batch.some((q) => q.setName)) form.append('setNames', JSON.stringify(batch.map((q) => q.setName)));
        form.append('replaceDuplicates', replaceDuplicates ? 'true' : 'false');
        try {
          const res = await apiFetch<UploadResponse>(`/api/collections/${collectionId}/upload`, {
            method: 'POST',
            body: form,
          });
          const replaced = countOf(res.replaced);
          const failed = countOf(res.failed);
          tally.replaced += replaced;
          tally.failed += failed;
          tally.uploaded += Math.max(0, batch.length - replaced - failed);
        } catch {
          tally.failed += batch.length;
        }
        tally.processed += batch.length;
        setProgress({ ...tally });
      }
    };

    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, batches.length) }, worker));
    setUploading(false);
    setDone(true);
    setQueue([]);
    onUploaded();
    showToast(
      `${tally.uploaded} added · ${tally.replaced} replaced${tally.failed ? ` · ${tally.failed} failed` : ''}`,
      tally.failed ? 'error' : 'success',
    );
  };

  const total = uploading || done ? Math.max(progress.processed, 1) : queue.length;
  const pct = uploading ? Math.round((progress.processed / Math.max(queue.length, 1)) * 100) : done ? 100 : 0;

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/30 p-4" role="dialog" aria-modal="true">
      <div className="flex max-h-[92vh] w-full max-w-2xl flex-col bg-white">
        <div className="flex items-start justify-between border-b border-[#E8E8E6] px-7 pb-4 pt-6">
          <div>
            <p className="micro-label text-[#737373]">Upload to</p>
            <h2 className="mt-1 text-2xl">{collectionTitle}</h2>
          </div>
          <button onClick={onClose} disabled={uploading} className="text-[#737373] hover:text-[#171717]" aria-label="Close">
            <X className="h-5 w-5" strokeWidth={1.5} />
          </button>
        </div>

        <div className="flex gap-7 border-b border-[#E8E8E6] px-7">
          {(
            [
              ['upload', 'Upload'],
              ['guide', 'Lightroom / Photoshop / Evoto Guide'],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              onClick={() => setTab(key)}
              className={`micro-label -mb-px border-b py-3.5 ${
                tab === key ? 'border-[#171717] text-[#171717]' : 'border-transparent text-[#737373] hover:text-[#171717]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="overflow-y-auto px-7 py-6">
          {tab === 'upload' ? (
            <>
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragging(true);
                }}
                onDragLeave={() => setDragging(false)}
                onDrop={onDrop}
                className={`flex flex-col items-center justify-center border border-dashed px-6 py-10 text-center transition-colors ${
                  dragging ? 'border-[#171717] bg-[#FAFAFA]' : 'border-[#D4D4D2]'
                }`}
              >
                <Upload className="h-6 w-6 text-[#525252]" strokeWidth={1.25} />
                <p className="mt-4 font-display text-xl">Drop your exported folder here</p>
                <p className="mt-1 max-w-sm text-[13px] text-[#737373]">
                  Subfolders become Sets automatically — <span className="text-[#525252]">Thanksgiving/Portraits/</span> → “Portraits”.
                </p>
                <div className="mt-6 flex flex-wrap justify-center gap-2">
                  <button type="button" className="btn-primary" onClick={() => folderInput.current?.click()} disabled={uploading}>
                    <FolderOpen className="h-3.5 w-3.5" /> Choose Export Folder
                  </button>
                  <button type="button" className="btn-ghost" onClick={() => fileInput.current?.click()} disabled={uploading}>
                    <Images className="h-3.5 w-3.5" /> Select Photos
                  </button>
                </div>
                <input ref={folderInput} type="file" multiple hidden onChange={(e) => { onPick(e.target.files); e.target.value = ''; }} />
                <input
                  ref={fileInput}
                  type="file"
                  multiple
                  hidden
                  accept="image/*,video/*,.heic,.heif"
                  onChange={(e) => { onPick(e.target.files); e.target.value = ''; }}
                />
                {scanning && <p className="mt-4 text-[12px] text-[#737373]">Reading folder…</p>}
              </div>

              <div className="mt-6 grid gap-5 sm:grid-cols-2">
                <label className="block">
                  <span className="micro-label text-[#737373]">Loose files go to</span>
                  <select className="field mt-2" value={targetSetId} onChange={(e) => setTargetSetId(e.target.value)} disabled={uploading}>
                    <option value="">No set (All Photos)</option>
                    {sets.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="flex cursor-pointer items-start gap-3 pt-6">
                  <input
                    type="checkbox"
                    className="mt-0.5 h-4 w-4 accent-[#171717]"
                    checked={replaceDuplicates}
                    onChange={(e) => setReplaceDuplicates(e.target.checked)}
                    disabled={uploading}
                  />
                  <span className="text-[13px] leading-snug text-[#525252]">
                    Replace matching filenames
                    <span className="block text-[12px] text-[#737373]">(Lightroom/Evoto re-exports)</span>
                  </span>
                </label>
              </div>

              {queue.length > 0 && !uploading && (
                <div className="mt-6 border border-[#E8E8E6]">
                  <div className="flex items-center justify-between border-b border-[#E8E8E6] bg-[#FAFAFA] px-4 py-2.5">
                    <span className="micro-label text-[#525252]">
                      {queue.length} files · {formatBytes(totalBytes)}
                    </span>
                    <button onClick={() => setQueue([])} className="text-[12px] text-[#737373] hover:text-[#171717]">
                      Clear
                    </button>
                  </div>
                  <ul className="max-h-40 divide-y divide-[#E8E8E6] overflow-y-auto">
                    {setSummary.map(([name, count]) => (
                      <li key={name || '__none'} className="flex justify-between px-4 py-2 text-[13px]">
                        <span>{name ? `Set · ${name}` : targetSetId ? 'Selected set' : 'All Photos (no set)'}</span>
                        <span className="text-[#737373]">{count}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {(uploading || done) && (
                <div className="mt-6">
                  <div className="h-[3px] w-full bg-[#E8E8E6]">
                    <div className="h-full bg-[#171717] transition-all duration-300" style={{ width: `${pct}%` }} />
                  </div>
                  <div className="mt-3 flex flex-wrap justify-between gap-2 text-[12px] text-[#525252]">
                    <span>
                      {uploading ? `Uploading ${progress.processed} of ${queue.length}…` : `Finished ${total} files`}
                    </span>
                    <span>
                      {progress.uploaded + progress.replaced} done ({progress.replaced} replaced)
                      {progress.failed > 0 && <span className="text-[#8A2B1E]"> · {progress.failed} failed</span>}
                    </span>
                  </div>
                  {done && (
                    <p className="mt-3 flex items-center gap-2 text-[13px] text-[#171717]">
                      <Check className="h-4 w-4" /> Upload complete.
                    </p>
                  )}
                </div>
              )}
            </>
          ) : (
            <div className="space-y-6 text-[13px] leading-relaxed text-[#525252]">
              <p>
                Export once from Lightroom Classic, Photoshop or Evoto, then drop the whole folder here. Re-exporting after
                retouching? Keep the same filenames and they will replace the earlier versions in place — favorites and
                comments stay attached.
              </p>
              <dl className="divide-y divide-[#E8E8E6] border-y border-[#E8E8E6]">
                {[
                  ['Color space', 'sRGB'],
                  ['Format / quality', 'JPEG · 90%'],
                  ['Long edge', '3000–4000 px (originals up to full resolution)'],
                  ['Metadata', 'All except Person & Location info (keeps EXIF)'],
                  ['File naming', 'Keep original filename (e.g. BOND_0423.jpg)'],
                  ['Folder hierarchy', 'Collection / Set / files — subfolders become Sets'],
                ].map(([k, v]) => (
                  <div key={k} className="flex justify-between gap-4 py-2.5">
                    <dt className="micro-label shrink-0 text-[10px] text-[#737373]">{k}</dt>
                    <dd className="text-right text-[#171717]">{v}</dd>
                  </div>
                ))}
              </dl>
              <div>
                <p className="micro-label text-[#171717]">Example</p>
                <pre className="mt-2 bg-[#FAFAFA] p-4 font-mono text-[12px] text-[#525252]">{`Thanksgiving 2026/
  Portraits/   BOND_0101.jpg …
  Dinner/      BOND_0230.jpg …
  Kids Table/  BOND_0311.jpg …`}</pre>
              </div>
              <ul className="list-disc space-y-1 pl-5">
                <li>Lightroom: File → Export → choose the preset below → Export To a folder named after the event.</li>
                <li>Photoshop: File → Export → Export As… JPG 90%, “Convert to sRGB” checked.</li>
                <li>Evoto: Export → JPEG, quality 90, sRGB, keep original names; export each Set into its own subfolder.</li>
              </ul>
              <a href="/api/studio/lightroom-preset" className="btn-primary">
                <Download className="h-3.5 w-3.5" /> Download Lightroom Export Preset
              </a>
            </div>
          )}
        </div>

        {tab === 'upload' && (
          <div className="flex justify-end gap-2 border-t border-[#E8E8E6] px-7 py-4">
            <button className="btn-ghost" onClick={onClose} disabled={uploading}>
              {done ? 'Close' : 'Cancel'}
            </button>
            <button className="btn-primary" onClick={startUpload} disabled={uploading || queue.length === 0}>
              {uploading ? 'Uploading…' : `Upload ${queue.length || ''} ${queue.length === 1 ? 'file' : 'files'}`}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
