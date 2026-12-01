import 'server-only';
import type { RelationalSnapshot } from '@/types/persistence';
import { COURSE_TEAMS_ORGANIZER, getGraphAccessToken } from '@/services/microsoftGraphService';
import { confirmedMeetingUrl } from '@/utils/meetingLinks';

const graph = 'https://graph.microsoft.com/v1.0';
const calendar = `${graph}/users/${encodeURIComponent(COURSE_TEAMS_ORGANIZER)}/calendar/events`;
const prefix = 'escen-session-';
type Entry = { key: string; subject: string; start: string; end: string; url: string };
type Event = {
  id: string; transactionId?: string; subject: string; start: { dateTime: string }; end: { dateTime: string };
  body?: { content?: string }; location?: { displayName?: string }; onlineMeeting?: { joinUrl?: string }; attendees?: unknown[]; showAs?: string;
  '@odata.etag'?: string;
};

function teamsUrl(raw: unknown) {
  try {
    const url = new URL(String(raw));
    decodeURIComponent(url.pathname);
    if (url.protocol === 'https:' && !url.username && !url.password && ['teams.microsoft.com', 'teams.cloud.microsoft'].includes(url.hostname)) return url.href;
  } catch { /* An unconfirmed link has no calendar entry. */ }
  return '';
}

function meetingPath(url: string) {
  return decodeURIComponent(new URL(url).pathname);
}

export function class5Entries({ tables }: RelationalSnapshot): Entry[] {
  const grouped = new Map<string, typeof tables.sessions>();
  for (const session of tables.sessions) {
    const url = teamsUrl(confirmedMeetingUrl(session.meeting_url, session.meeting_id));
    if (!url || session.mode !== 'EN_LIGNE') continue;
    const start = Date.parse(String(session.starts_at)), end = Date.parse(String(session.ends_at));
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue;
    const key = JSON.stringify([meetingPath(url), start, end]);
    const group = grouped.get(key) || [];
    group.push(session);
    grouped.set(key, group);
  }
  const entries: Entry[] = [];
  for (const sessions of grouped.values()) {
    const active = sessions.filter(s => !['ANNULE', 'REPORTE'].includes(String(s.status)));
    if (!active.length) continue;
    const first = active[0];
    const assignment = tables.teaching_assignments.find(a => a.id === first.assignment_id);
    const component = tables.curriculum_components.find(c => c.id === assignment?.component_id);
    const subject = tables.subjects.find(s => s.id === component?.subject_id);
    const groups = new Set(active.map(s => s.group_id));
    for (const participant of tables.session_participants || []) {
      if (participant.active !== false && active.some(s => s.id === participant.session_id)) groups.add(participant.group_id);
    }
    const labels = tables.groups.filter(g => groups.has(g.id)).map(g => String(g.name)).sort();
    const title = [component?.code || subject?.code, subject?.name || 'Cours ESCEN', labels.join(' + ')].filter(Boolean).join(' · ');
    entries.push({ key: prefix + sessions.map(s => s.id).sort()[0], subject: title,
      start: new Date(String(first.starts_at)).toISOString(), end: new Date(String(first.ends_at)).toISOString(), url: String(first.meeting_url) });
  }
  return entries;
}

function utc(value: string) {
  return Date.parse(value.endsWith('Z') ? value : value + 'Z');
}

export async function reconcileClass5Calendar(snapshot: RelationalSnapshot, options: { onlySessionId?: string; token?: string; send?: typeof fetch } = {}) {
  const token = options.token || await getGraphAccessToken();
  if (!token) throw new Error('Connexion Microsoft indisponible.');
  const send = options.send || fetch;
  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Prefer: 'outlook.timezone="UTC"' };
  async function readPages(next: string) {
    const events: Event[] = [];
    while (next) {
      if (new URL(next).origin !== 'https://graph.microsoft.com') throw new Error('Pagination Microsoft invalide.');
      const response = await send(next, { headers, redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(15000) });
      if (!response.ok) throw new Error(`Lecture du calendrier Class5 refusée (${response.status}).`);
      const page = await response.json() as { value: Event[]; '@odata.nextLink'?: string };
      events.push(...page.value);
      next = page['@odata.nextLink'] || '';
    }
    return events;
  }
  const fields = 'id,transactionId,subject,start,end,location,attendees,onlineMeeting,showAs';
  const events = await readPages(`${calendar}?$select=${fields}&$top=250`);
  const entries = class5Entries(snapshot);
  const session = options.onlySessionId && snapshot.tables.sessions.find(s => s.id === options.onlySessionId);
  const trackedKeys = new Set(events.map(event => event.transactionId));
  const targetEntries = options.onlySessionId ? entries.filter(entry => session && teamsUrl(session.meeting_url) === entry.url &&
    Date.parse(String(session.starts_at)) === Date.parse(entry.start))
    : entries.filter(entry => Date.parse(entry.end) >= Date.now() || trackedKeys.has(entry.key));
  const view = calendar.replace('/calendar/events', '/calendarView');
  const nativeEvents = targetEntries.length ? await readPages(`${view}?${new URLSearchParams({
    startDateTime: targetEntries.map(e => e.start).sort()[0], endDateTime: targetEntries.map(e => e.end).sort().at(-1)!,
    '$select': 'id,transactionId,start,end,onlineMeeting,location,body', '$top': '250',
  })}`) : [];
  const known = new Set(snapshot.tables.sessions.map(s => prefix + s.id));
  const desired = new Set(entries.map(e => e.key));
  const counts = { created: 0, updated: 0, cancelled: 0, unchanged: 0 };
  async function write(body: object, event?: Event) {
    const response = await send(event ? calendar + '/' + encodeURIComponent(event.id) : calendar, {
      method: event ? 'PATCH' : 'POST', redirect: 'error', signal: AbortSignal.timeout(15000),
      headers: { ...headers, ...(event?.['@odata.etag'] ? { 'If-Match': event['@odata.etag'] } : {}) }, body: JSON.stringify(body),
    });
    if (!response.ok) throw new Error(`Synchronisation Class5 refusée (${response.status}).`);
  }
  for (const entry of targetEntries) {
    const owned = events.find(e => e.transactionId === entry.key);
    const path = meetingPath(entry.url);
    const existing = nativeEvents.find(e => {
      if (e.transactionId?.startsWith(prefix) || utc(e.start.dateTime) !== Date.parse(entry.start)) return false;
      const links = [e.onlineMeeting?.joinUrl, e.location?.displayName, ...(e.body?.content?.match(/https:\/\/[^\s<>"']+/gi) || [])];
      return links.some(link => teamsUrl(link) && meetingPath(String(link)) === path);
    });
    const upToDate = owned && owned.subject === entry.subject && owned.location?.displayName === entry.url
      && utc(owned.start.dateTime) === Date.parse(entry.start) && utc(owned.end.dateTime) === Date.parse(entry.end)
      && owned.showAs === 'busy';
    if ((!owned && existing) || owned?.attendees?.length || upToDate) {
      counts.unchanged++;
      continue;
    }
    await write({ subject: entry.subject, start: { dateTime: entry.start, timeZone: 'UTC' }, end: { dateTime: entry.end, timeZone: 'UTC' },
      location: { displayName: entry.url }, body: { contentType: 'text', content: `Rejoindre le cours Teams : ${entry.url}` },
      showAs: 'busy', isReminderOn: false, ...(!owned ? { transactionId: entry.key } : {}) }, owned);
    if (owned) counts.updated++; else counts.created++;
  }
  for (const event of events) {
    if (!event.transactionId || !known.has(event.transactionId) || desired.has(event.transactionId) || event.attendees?.length ||
      (options.onlySessionId && event.transactionId !== prefix + options.onlySessionId) || event.subject.startsWith('[Annulé] ')) continue;
    await write({ subject: '[Annulé] ' + event.subject, showAs: 'free', location: { displayName: '' }, body: { contentType: 'text', content: 'Séance annulée ou reportée dans le planning ESCEN.' } }, event);
    counts.cancelled++;
  }
  return counts;
}
