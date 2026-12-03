import { recordingMeetingId, recordingOverlaps, type TeamsRecordingFile } from '@/services/teamsRecordingDirectory';
import type { DatabaseRow } from '@/types/persistence';

export async function reconcileTeamsRecordings(
  sessions: DatabaseRow[], files: TeamsRecordingFile[], tenant: string,
  attach: (session: DatabaseRow, url: string) => Promise<string>, now = Date.now(),
) {
  const stats = { attached: 0, ambiguous: 0, conflicts: 0, failed: 0 };
  const candidates = new Map<DatabaseRow, Set<string>>();
  const onlineSessions = sessions.filter(session =>
    session.mode === 'EN_LIGNE' && !['ANNULE', 'REPORTE'].includes(String(session.status))
  );
  for (const file of files) {
    const id = recordingMeetingId(file, tenant);
    if (!id || !file.file?.mimeType?.startsWith('video/') || !file.webUrl || !/^https:\/\/[a-z0-9-]+\.sharepoint\.com\//i.test(file.webUrl)) continue;
    const occurrences = onlineSessions.filter(s => s.meeting_id === id && recordingOverlaps(file, Date.parse(String(s.starts_at)), Date.parse(String(s.ends_at))));
    if (occurrences.length > 1) { stats.ambiguous++; continue; }
    const session = occurrences[0];
    if (!session || session.recording_url || Date.parse(String(session.ends_at)) > now) continue;
    const urls = candidates.get(session) || new Set<string>();
    urls.add(file.webUrl);
    candidates.set(session, urls);
  }
  for (const [session, urls] of candidates) {
    if (urls.size !== 1) { stats.ambiguous++; continue; }
    try {
      const result = await attach(session, [...urls][0]);
      if (result === 'rattache') stats.attached++;
      else if (result === 'enregistrement_existant') stats.conflicts++;
      else if (!['deja_rattache', 'seance_ineligible'].includes(result)) stats.failed++;
    } catch { stats.failed++; }
  }
  return stats;
}
