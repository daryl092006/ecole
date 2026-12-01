'use client';

import { useEffect, useId, useState } from 'react';

interface Props {
  past: boolean;
  status: string;
  meetingUrl?: string | null;
  hasRecording: boolean;
  onPlayback: () => void;
}

export function useSessionClock(endsAt?: string | null) {
  const end = Date.parse(endsAt || '');
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!Number.isFinite(end)) return;
    let timer: number;
    const sync = () => {
      window.clearTimeout(timer);
      const current = Date.now();
      setNow(current);
      if (end > current) timer = window.setTimeout(sync, Math.min(end - current, 2147483647));
    };
    sync();
    document.addEventListener('visibilitychange', sync);
    return () => { window.clearTimeout(timer); document.removeEventListener('visibilitychange', sync); };
  }, [end]);

  return now;
}

export default function SessionAccessAction({ past, status, meetingUrl, hasRecording, onPlayback }: Props) {
  const hintId = useId();
  if (status === 'ANNULE' || status === 'REPORTE') return null;
  if (!past && meetingUrl) return <a className="btn btn-primary" href={meetingUrl} target="_blank" rel="noopener noreferrer">Rejoindre</a>;
  if (past && hasRecording) return <button type="button" className="btn btn-primary" onClick={onPlayback}>Voir l’enregistrement</button>;
  return <div className="session-detail-cta">
    <button type="button" className="btn btn-outline" disabled aria-describedby={hintId}>{past ? 'Voir l’enregistrement' : 'Rejoindre'}</button>
    <span className="cell-sub" id={hintId}>{past ? 'Aucun enregistrement publié' : 'Aucun lien de réunion disponible'}</span>
  </div>;
}
