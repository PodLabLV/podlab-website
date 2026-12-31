'use client';

import { useRef, useState } from 'react';
import { csvContacts, FIELD_LABELS, planCsv, type CsvPlan, type Field } from '@/lib/messenger/csv';
import { parseVcf } from '@/lib/messenger/vcf';
import type { Contact, SourceKind } from '@/lib/messenger/normalize';
import { Card } from '@/components/portal/Shared';
import { Notice, primaryBtn, quietBtn, useMessengerApi } from './ui';

const BATCH = 1000;
const MAX_BYTES = 25 * 1024 * 1024;

type Stage =
  | { kind: 'idle' }
  | { kind: 'mapping'; file: string; plan: CsvPlan }
  | { kind: 'ready'; file: string; source: SourceKind; contacts: Contact[]; skipped: number; rows: number }
  | { kind: 'sending'; done: number; total: number }
  | { kind: 'done'; added: number; merged: number; skipped: number }
  | { kind: 'error'; message: string };

/** Pick a file, match columns (spreadsheets only), send. Nothing leaves the browser until they confirm. */
export default function Upload({ onDone, disabled }: { onDone: () => void; disabled?: boolean }) {
  const api = useMessengerApi();
  const input = useRef<HTMLInputElement>(null);
  const [stage, setStage] = useState<Stage>({ kind: 'idle' });

  async function pick(f: File | undefined) {
    if (!f) return;
    if (f.size > MAX_BYTES) return setStage({ kind: 'error', message: 'That file is over 25 MB. Split it into smaller files and upload each one.' });
    const text = await f.text();
    const name = f.name;
    if (/\.vcf$|\.vcard$/i.test(name) || /^BEGIN:VCARD/im.test(text.slice(0, 2000))) {
      const r = parseVcf(text);
      if (!r.cards) return setStage({ kind: 'error', message: "That file has no contacts in it. On iPhone, open Contacts, select all, and choose Export." });
      return setStage({ kind: 'ready', file: name, source: 'vcf', contacts: r.contacts, skipped: r.skipped, rows: r.cards });
    }
    if (/\.(csv|txt|tsv)$/i.test(name)) return setStage({ kind: 'mapping', file: name, plan: planCsv(text) });
    setStage({ kind: 'error', message: "We read contact files (.vcf) and spreadsheets saved as CSV. In Excel or Google Sheets, use File, then Download or Save As, then CSV." });
  }

  function confirmMapping(plan: CsvPlan, file: string) {
    const { contacts, skipped } = csvContacts(plan);
    if (!contacts.length) return setStage({ kind: 'error', message: 'No row had a name, phone or email under the columns you picked.' });
    setStage({ kind: 'ready', file, source: plan.source, contacts, skipped, rows: plan.rows.length });
  }

  async function send(s: Extract<Stage, { kind: 'ready' }>) {
    try {
      setStage({ kind: 'sending', done: 0, total: s.contacts.length });
      const { importId } = await api<{ importId: string }>('/imports', { method: 'POST', body: JSON.stringify({ action: 'start', source: s.source, label: s.file }) });
      for (let i = 0; i < s.contacts.length; i += BATCH) {
        await api('/imports', { method: 'POST', body: JSON.stringify({ action: 'batch', importId, contacts: s.contacts.slice(i, i + BATCH) }) });
        setStage({ kind: 'sending', done: Math.min(i + BATCH, s.contacts.length), total: s.contacts.length });
      }
      const r = await api<{ added: number; merged: number; skipped: number }>('/imports', {
        method: 'POST',
        body: JSON.stringify({ action: 'finish', importId, rowsRead: s.rows, skipped: s.skipped }),
      });
      setStage({ kind: 'done', added: r.added, merged: r.merged, skipped: r.skipped });
      onDone();
    } catch (e) {
      setStage({ kind: 'error', message: e instanceof Error ? e.message : 'The upload failed.' });
    }
  }

  const reset = () => {
    setStage({ kind: 'idle' });
    if (input.current) input.current.value = '';
  };

  return (
    <div>
      <input
        ref={input}
        type="file"
        accept=".vcf,.vcard,.csv,.tsv,.txt,text/vcard,text/csv"
        className="sr-only"
        id="messenger-upload"
        onChange={(e) => pick(e.target.files?.[0])}
        disabled={disabled}
      />
      {stage.kind === 'idle' && (
        <label htmlFor="messenger-upload" className={`${primaryBtn} inline-flex cursor-pointer ${disabled ? 'pointer-events-none opacity-40' : ''}`}>
          Choose a file
        </label>
      )}

      {stage.kind === 'mapping' && (
        <Card className="mt-2 p-5">
          <p className="text-sm text-p-ink/80">
            <strong className="text-p-ink">{stage.file}</strong>: {stage.plan.rows.length.toLocaleString()} rows
            {stage.plan.source === 'linkedin' && ' from LinkedIn'}. Check what each column holds.
          </p>
          {stage.plan.problems.map((p) => (
            <div key={p} className="mt-3">
              <Notice tone="warn">{p}</Notice>
            </div>
          ))}
          <div className="mt-4 max-h-80 overflow-y-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="text-p-ink/60">
                  <th className="py-2 pr-3 font-medium">Column</th>
                  <th className="py-2 pr-3 font-medium">Example</th>
                  <th className="py-2 font-medium">Holds</th>
                </tr>
              </thead>
              <tbody>
                {stage.plan.headers.map((h, i) => (
                  <tr key={`${h}-${i}`} className="border-t border-p-line">
                    <td className="py-2 pr-3 text-p-ink">{h || `Column ${i + 1}`}</td>
                    <td className="max-w-[14rem] truncate py-2 pr-3 text-p-ink/60">{stage.plan.rows.find((r) => r[i]?.trim())?.[i] ?? ''}</td>
                    <td className="py-2">
                      <select
                        aria-label={`What ${h || `column ${i + 1}`} holds`}
                        value={stage.plan.mapping[i]}
                        onChange={(e) => {
                          const mapping = [...stage.plan.mapping];
                          mapping[i] = e.target.value as Field;
                          setStage({ ...stage, plan: { ...stage.plan, mapping, problems: [] } });
                        }}
                        className="border border-p-line bg-p-paper px-2 py-1.5 text-p-ink"
                      >
                        {(Object.keys(FIELD_LABELS) as Field[]).map((f) => (
                          <option key={f} value={f}>
                            {FIELD_LABELS[f]}
                          </option>
                        ))}
                      </select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="mt-5 flex gap-3">
            <button type="button" className={primaryBtn} onClick={() => confirmMapping(stage.plan, stage.file)}>
              Looks right
            </button>
            <button type="button" className={quietBtn} onClick={reset}>
              Cancel
            </button>
          </div>
        </Card>
      )}

      {stage.kind === 'ready' && (
        <Card className="mt-2 p-5">
          <p className="text-p-ink">
            <strong>{stage.contacts.length.toLocaleString()}</strong> contacts ready from {stage.file}
            {stage.skipped > 0 && <span className="text-p-ink/70"> ({stage.skipped.toLocaleString()} had no name, phone or email and will be left out)</span>}.
          </p>
          <p className="mt-2 text-sm text-p-ink/70">People already on your list are merged on phone or email. Uploading the same file again adds nobody.</p>
          <div className="mt-5 flex gap-3">
            <button type="button" className={primaryBtn} onClick={() => send(stage)}>
              Add to my list
            </button>
            <button type="button" className={quietBtn} onClick={reset}>
              Cancel
            </button>
          </div>
        </Card>
      )}

      {stage.kind === 'sending' && (
        <Card className="mt-2 p-5" >
          <p className="text-p-ink" role="status">
            Adding {stage.done.toLocaleString()} of {stage.total.toLocaleString()}…
          </p>
          <div className="mt-3 h-1.5 w-full bg-p-line">
            <div className="h-1.5 bg-p-brand transition-all" style={{ width: `${Math.round((stage.done / Math.max(stage.total, 1)) * 100)}%` }} />
          </div>
          <p className="mt-2 text-sm text-p-ink/60">Keep this page open until it finishes.</p>
        </Card>
      )}

      {stage.kind === 'done' && (
        <Card className="mt-2 p-5">
          <p className="text-p-ink" role="status">
            Done: {stage.added.toLocaleString()} new, {stage.merged.toLocaleString()} merged with people you already had, {stage.skipped.toLocaleString()} skipped.
          </p>
          <button type="button" className={`${quietBtn} mt-4`} onClick={reset}>
            Upload another file
          </button>
        </Card>
      )}

      {stage.kind === 'error' && (
        <div className="mt-2 space-y-3">
          <Notice tone="bad">{stage.message}</Notice>
          <button type="button" className={quietBtn} onClick={reset}>
            Try another file
          </button>
        </div>
      )}
    </div>
  );
}
