import assert from 'node:assert/strict';
import type { RelationalSnapshot } from '@/types/persistence';
import { reconcileClass5Calendar } from './class5Calendar';

export async function verifyClass5Calendar() {
  const session = { id: 's1', group_id: 'g1', mode: 'EN_LIGNE', status: 'PLANIFIE', starts_at: '2099-11-30T18:30:00Z',
    ends_at: '2099-11-30T20:30:00Z', meeting_url: 'https://teams.microsoft.com/l/meetup-join/test', meeting_id: 'confirmed' };
  const data: RelationalSnapshot = { revision: 1, tables: { sessions: [session, { ...session, id: 's2', group_id: 'g2' }],
    groups: [{ id: 'g1', name: 'Master 1' }, { id: 'g2', name: 'Master 2' }], teaching_assignments: [], curriculum_components: [], subjects: [] } };
  const events: Record<string, unknown>[] = [];
  const send: typeof fetch = async (url, init) => {
    assert.match(String(url), /users\/class5%40escen.university\/calendar(?:\/events|View)/);
    if (!init?.method) return Response.json({ value: events });
    const payload = JSON.parse(String(init.body));
    assert.equal(payload.attendees, undefined);
    assert.equal(payload.isOnlineMeeting, undefined);
    if (init.method === 'POST') events.push({ id: 'event-1', ...payload });
    else Object.assign(events[0], payload);
    return Response.json({});
  };
  const sync = () => reconcileClass5Calendar(data, { token: 'test', send });
  assert.equal((await sync()).created, 1);
  assert.match(String(events[0].subject), /Master 1 \+ Master 2/);
  assert.equal((await sync()).unchanged, 1);
  for (const row of data.tables.sessions) row.starts_at = '2099-11-30T19:00:00Z';
  assert.equal((await sync()).updated, 1);
  for (const row of data.tables.sessions) row.status = 'ANNULE';
  assert.equal((await sync()).cancelled, 1);
  assert.equal(events[0].showAs, 'free');
  assert.equal((await sync()).cancelled, 0);
  assert.equal(events.length, 1);
  events.splice(0);
  for (const row of data.tables.sessions) row.status = 'PLANIFIE';
  events.push({ id: 'native', start: { dateTime: '2099-11-30T19:00:00' }, onlineMeeting: { joinUrl: session.meeting_url }, attendees: [{ emailAddress: 'existing' }] });
  assert.equal((await sync()).unchanged, 1);
  assert.equal(events.length, 1);
  for (const row of data.tables.sessions) row.status = 'ANNULE';
  assert.equal((await sync()).cancelled, 0);
}
