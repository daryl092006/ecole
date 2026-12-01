'use client';

import { useEffect, useId, useRef, useState } from 'react';

import type { RoleName } from '@/types/permissions';
import { courseRecordingAvailability } from '@/services/remoteCampusService';

interface Props {
  role: RoleName;
  sessionId: string;
  meetingId?: string | null;
  past: boolean;
  status: string;
  meetingUrl?: string | null;
  hasRecording: boolean;
  onPlayback: () => void;
  onRecordingAvailable?: () => void;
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

export default function SessionAccessAction({ role, sessionId, meetingId, past, status, meetingUrl, hasRecording, onPlayback, onRecordingAvailable }: Props) {
  const hintId = useId();
  const onAvailableRef = useRef(onRecordingAvailable);
  useEffect(() => { onAvailableRef.current = onRecordingAvailable; }, [onRecordingAvailable]);
  const [lookup, setLookup] = useState<{ key: string; state: 'available' | 'missing' | 'error' } | null>(null);
  const key = JSON.stringify([role, sessionId, meetingId]);
  const discover = past && !hasRecording && !!meetingId && !meetingId.startsWith('teams-') && !['ANNULE', 'REPORTE'].includes(status);
  const state = discover && lookup?.key === key ? lookup.state : null;
  useEffect(() => {
    if (!discover) return;
    const controller = new AbortController();
    let timer: number;
    const check = async () => {
      try {
        const { available } = await courseRecordingAvailability(role, sessionId, controller.signal);
        if (controller.signal.aborted) return;
        setLookup({ key, state: available ? 'available' : 'missing' });
        if (available) {
          onAvailableRef.current?.();
          return;
        }
      } catch {
        if (controller.signal.aborted) return;
        setLookup({ key, state: 'error' });
      }
      timer = window.setTimeout(check, 120000);
    };
    void check();
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [discover, key, role, sessionId]);
  if (status === 'ANNULE' || status === 'REPORTE') return null;
  if (!past && meetingUrl) return <a className="btn btn-primary" href={meetingUrl} target="_blank" rel="noopener noreferrer">Rejoindre</a>;
  if (past && (hasRecording || state === 'available')) return <button type="button" className="btn btn-primary" onClick={onPlayback}>Voir l’enregistrement</button>;
  let hint = past ? 'Aucun enregistrement publié' : 'Aucun lien de réunion disponible';
  if (discover) {
    if (!state) hint = 'Recherche de l’enregistrement Teams…';
    else if (state === 'error') hint = 'Microsoft est temporairement indisponible. La recherche sera relancée.';
    else hint = 'Enregistrement Teams pas encore disponible. Nouvelle vérification automatique.';
  }
  return <div className="session-detail-cta">
    <button type="button" className="btn btn-outline" disabled aria-describedby={hintId}>{past ? 'Voir l’enregistrement' : 'Rejoindre'}</button>
    <span className="cell-sub" id={hintId}>{hint}</span>
  </div>;
}
