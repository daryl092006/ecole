export interface TeamsRecordingFile {
  name?: string;
  webUrl?: string;
  createdDateTime?: string;
  fileSystemInfo?: { createdDateTime?: string };
  video?: { duration?: number };
  file?: { mimeType?: string };
  source?: { meetingOrganizerId?: string; meetingOrganizerTenantId?: string; threadId?: string };
}

export function recordingMeetingId(item: TeamsRecordingFile, tenant: string | undefined) {
  const source = item.source;
  if (!tenant || source?.meetingOrganizerTenantId !== tenant || !source.threadId || !source.meetingOrganizerId) return null;
  return Buffer.from(`1*${source.meetingOrganizerId}*0**${source.threadId}`).toString('base64');
}

export function recordingStart(item: TeamsRecordingFile) {
  return Date.parse(item.fileSystemInfo?.createdDateTime || item.createdDateTime || '');
}

export function recordingOverlaps(item: TeamsRecordingFile, from: number, until: number) {
  const start = recordingStart(item);
  const duration = item.video?.duration;
  return start < until && (start >= from ||
    (typeof duration === 'number' && Number.isFinite(duration) && duration > 0 && start + duration > from));
}

export async function readTeamsRecordingDirectory(token: string, organizer: string): Promise<TeamsRecordingFile[]> {
  const files: TeamsRecordingFile[] = [];
  let next: string | undefined = `https://graph.microsoft.com/v1.0/users/${encodeURIComponent(organizer)}/drive/root:/Recordings:/children?$select=name,webUrl,createdDateTime,fileSystemInfo,source,file,video&$top=200`;
  const seen = new Set<string>();
  while (next) {
    if (seen.has(next) || new URL(next).origin !== 'https://graph.microsoft.com') throw new Error('Pagination Microsoft invalide.');
    seen.add(next);
    const response: Response = await fetch(next, {
      headers: { Authorization: `Bearer ${token}` }, redirect: 'error', signal: AbortSignal.timeout(15000), cache: 'no-store',
    });
    if (!response.ok) throw new Error('Dossier Microsoft indisponible.');
    const page = await response.json() as { value: TeamsRecordingFile[]; '@odata.nextLink'?: string };
    files.push(...page.value);
    next = page['@odata.nextLink'];
  }
  return files;
}
