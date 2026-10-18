'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import type { ChangeEvent, FormEvent } from 'react';
import { REQUIRED_ELICITATIONS } from '../src/elicitations.js';

export function NewTripForm() {
  const router = useRouter();
  const [text, setText] = useState('');
  const [name, setName] = useState('');
  // Only an invite deployment asks for this; the field is harmless where it is
  // not needed, and the server decides, not the page.
  const [code, setCode] = useState('');
  // The three things no description can settle. They used to be asked mid-run,
  // one at a time, and none of them can be deferred -- so a run would open and
  // then stop on a question that was answerable before it started. The form is
  // the asker for these.
  const [elicited, setElicited] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);

  const answered = REQUIRED_ELICITATIONS.every((r) => (elicited[r.id] ?? '').trim().length > 0);

  // An upload fills the same box a paste does, so there is one thing to read
  // over before starting, however it got there.
  async function onFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    setText(await file.text());
    if (!name) setName(file.name.replace(/\.[^.]+$/, ''));
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setStarting(true);
    setError(null);
    try {
      const res = await fetch('/api/trips', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ text, name, code, elicited }),
      });
      const body = (await res.json()) as { trip_id?: string; error?: string };
      if (!res.ok || !body.trip_id) {
        setError(body.error ?? `Could not start the run (${res.status}).`);
        setStarting(false);
        return;
      }
      router.push(`/trips/${body.trip_id}`);
    } catch {
      setError('Could not reach the server.');
      setStarting(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="new-trip">
      <label>
        Trip description
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={14}
          placeholder="Paste the trip here, or choose a text file below."
          required
        />
      </label>
      <div className="row">
        <label>
          Or upload a text file
          <input type="file" accept=".txt,.md,text/plain" onChange={onFile} />
        </label>
        <label>
          Name <span className="hint">(optional)</span>
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="france-winter"
          />
        </label>
        <label>
          Invite code <span className="hint">(if you were given one)</span>
          <input
            type="text"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            placeholder="abcde-fghjk-mnpqr"
            autoComplete="off"
          />
        </label>
      </div>
      <fieldset className="elicited">
        <legend>Three things the description cannot tell us</legend>
        {REQUIRED_ELICITATIONS.map((r) => (
          <label key={r.id}>
            {r.question}
            <input
              type="text"
              value={elicited[r.id] ?? ''}
              onChange={(e) => setElicited((prev) => ({ ...prev, [r.id]: e.target.value }))}
              placeholder={r.placeholder}
              required
            />
            <span className="hint">{r.whatItChanges}</span>
          </label>
        ))}
      </fieldset>
      {error && <p className="error">{error}</p>}
      <button type="submit" disabled={starting || text.trim().length === 0 || !answered}>
        {starting ? 'Starting...' : 'Start planning'}
      </button>
      <p className="hint">
        A run researches every leg of the trip. It takes several minutes and spends real money on
        model calls.
      </p>
    </form>
  );
}
