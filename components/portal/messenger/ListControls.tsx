'use client';

import { useState } from 'react';
import { usePortal } from '@/lib/portal-data';
import { inputClass, quietBtn, useMessengerApi } from './ui';

interface ListControlsProps {
  onDeleted: () => void;
}

/** "Download my list" and "Delete everything", in the privacy card. */
export default function ListControls({ onDeleted }: ListControlsProps) {
  const { accessToken } = usePortal();
  const api = useMessengerApi();
  const [busy, setBusy] = useState<'' | 'download' | 'delete'>('');
  const [asking, setAsking] = useState(false);
  const [typed, setTyped] = useState('');
  const [note, setNote] = useState<{ tone: 'ok' | 'bad'; text: string } | null>(null);

  async function download() {
    if (!accessToken) return;
    setBusy('download');
    setNote(null);
    try {
      const r = await fetch('/api/portal/messenger/everything', { headers: { Authorization: `Bearer ${accessToken}` }, cache: 'no-store' });
      if (!r.ok) throw new Error(((await r.json().catch(() => ({}))) as { error?: string }).error || "Couldn't download. Try again.");
      const name = /filename="([^"]+)"/.exec(r.headers.get('Content-Disposition') ?? '')?.[1] ?? 'messenger-lab-list.csv';
      const url = URL.createObjectURL(await r.blob());
      const a = document.createElement('a');
      a.href = url;
      a.download = name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      setNote({ tone: 'ok', text: 'Downloaded. It opens in Excel, Numbers or Google Sheets.' });
    } catch (e) {
      setNote({ tone: 'bad', text: e instanceof Error ? e.message : "Couldn't download. Try again." });
    } finally {
      setBusy('');
    }
  }

  async function wipe() {
    setBusy('delete');
    setNote(null);
    try {
      const r = await api<{ people: number }>('/everything', { method: 'DELETE', body: JSON.stringify({ confirm: typed.trim().toUpperCase() }) });
      setAsking(false);
      setTyped('');
      setNote({ tone: 'ok', text: `Deleted. ${r.people.toLocaleString()} people removed, and Google is disconnected.` });
      onDeleted();
    } catch (e) {
      setNote({ tone: 'bad', text: e instanceof Error ? e.message : "Couldn't delete. Try again." });
    } finally {
      setBusy('');
    }
  }

  return (
    <div className="mt-5 border-t border-p-line pt-5">
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className={quietBtn} disabled={Boolean(busy)} onClick={download}>
          {busy === 'download' ? 'Getting your list…' : 'Download my list'}
        </button>
        {!asking && (
          <button type="button" className={`${quietBtn} !text-p-bad`} disabled={Boolean(busy)} onClick={() => setAsking(true)}>
            Delete everything
          </button>
        )}
      </div>

      {asking && (
        <div className="mt-4 max-w-xl border border-p-bad p-4">
          <p className="text-sm font-semibold text-p-ink">Delete your whole list?</p>
          <p className="mt-1 text-sm text-p-ink/75">
            This removes every person, every upload and your Google connection. It can&apos;t be undone. Download your list first if you want a copy.
            People you marked do not contact stay blocked, so they&apos;re never messaged if you start again.
          </p>
          <label htmlFor="messenger-delete-confirm" className="mt-3 block text-sm text-p-ink">
            Type DELETE to confirm
          </label>
          <input
            id="messenger-delete-confirm"
            className={`${inputClass} mt-1 max-w-xs`}
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            autoComplete="off"
            autoCapitalize="characters"
          />
          <div className="mt-3 flex flex-wrap gap-3">
            <button
              type="button"
              className={`${quietBtn} !border-p-bad !text-p-bad`}
              disabled={busy === 'delete' || typed.trim().toUpperCase() !== 'DELETE'}
              onClick={wipe}
            >
              {busy === 'delete' ? 'Deleting…' : 'Delete everything'}
            </button>
            <button type="button" className={quietBtn} disabled={busy === 'delete'} onClick={() => { setAsking(false); setTyped(''); }}>
              Keep my list
            </button>
          </div>
        </div>
      )}

      {note && <p className={`mt-3 text-sm ${note.tone === 'ok' ? 'text-p-brandink' : 'text-p-bad'}`}>{note.text}</p>}
    </div>
  );
}
