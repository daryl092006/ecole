import assert from 'node:assert/strict';
import { COURSE_TEAMS_ORGANIZER, createTeamsOnlineMeeting, syncTeamsMeetingRecording, TeamsIntegrationError } from './microsoftGraphService';
import { reconcileTeamsRecordings } from '../server/reconcileTeamsRecordings';
import { confirmedMeetingUrl } from '../utils/meetingLinks';

export async function verifyMicrosoftTeamsIntegration() {
  const previousFetch = globalThis.fetch;
  const keys = ['AZURE_TENANT_ID', 'AZURE_CLIENT_ID', 'AZURE_CLIENT_SECRET'] as const;
  const previous = Object.fromEntries(keys.map(key => [key, process.env[key]]));
  const params = { sessionId: '10000000-0000-4000-8000-000000000001', subject: 'Cours de test', startDateTime: '2026-11-16T18:30:00Z', endDateTime: '2026-11-16T20:30:00Z', organizerEmail: 'organizer@escen.university' };
  const organizerId = '20000000-0000-4000-8000-000000000001';
  const teacherId = '20000000-0000-4000-8000-000000000002';
  const meetingUrl = 'https://teams.microsoft.com/l/meetup-join/real-meeting';
  try {
    for (const key of keys) delete process.env[key];
    globalThis.fetch = async () => { throw new Error('No network request expected'); };
    await assert.rejects(createTeamsOnlineMeeting(params), TeamsIntegrationError);

    for (const key of keys) process.env[key] = 'local-test-value';
    for (const scenario of ['online', 'denied', 'configuration_denied', 'unconfirmed_coorganizer', 'recording', 'recording_denied']) {
      const requests: Array<{ url: string; body: Record<string, unknown> }> = [];
      globalThis.fetch = async (input, init) => {
        const url = String(input);
        requests.push({ url, body: init?.body ? JSON.parse(String(init.body).startsWith('{') ? String(init.body) : '{}') : {} });
        if (url.startsWith('https://login.microsoftonline.com/')) return Response.json({ access_token: 'local-test-token' });
        if (url.endsWith('?$select=id')) return Response.json({ id: url.includes(encodeURIComponent(COURSE_TEAMS_ORGANIZER)) ? organizerId : teacherId });
        if (url.includes('/onlineMeetings/createOrGet')) {
          assert.ok(url.includes(`/users/${organizerId}/`));
          assert.equal(new Headers(init?.headers).get('prefer'), 'include-unknown-enum-members');
          return scenario === 'denied' ? Response.json({ error: { code: 'Forbidden' } }, { status: 403 })
            : Response.json({ id: 'confirmed-meeting', joinWebUrl: meetingUrl, participants: { attendees: [{ upn: 'another@escen.university', role: 'attendee', identity: { user: { id: 'another-user' } } }] } });
        }
        if (init?.method === 'PATCH') {
          assert.ok(url.includes(`/users/${organizerId}/onlineMeetings/confirmed-meeting`));
          assert.equal(new Headers(init?.headers).get('prefer'), 'include-unknown-enum-members');
          if (scenario === 'configuration_denied') return Response.json({}, { status: 403 });
          const body = JSON.parse(String(init.body));
          if (scenario === 'unconfirmed_coorganizer') body.participants.attendees = [];
          return Response.json(body);
        }
        if (url.endsWith('/recordings')) return scenario === 'recording'
          ? Response.json({ value: [{ recordingContentUrl: 'https://graph.microsoft.com/v1.0/protected-recording/content' }] })
          : Response.json({ error: { code: 'Forbidden' } }, { status: 403 });
        throw new Error(`Unexpected endpoint ${url}`);
      };
      if (scenario.startsWith('recording')) {
        const result = await syncTeamsMeetingRecording({ sessionId: params.sessionId, meetingId: 'confirmed-meeting', organizerEmail: params.organizerEmail });
        assert.equal(result.recordingUrl, null);
        if (scenario === 'recording') assert.match(result.message || '', /lien de lecture OneDrive ou SharePoint/);
        assert.equal(requests.filter(r => r.url.includes('/drive/') || r.url.includes('/createLink')).length, 0);
      } else if (scenario === 'online') {
        const result = await createTeamsOnlineMeeting(params);
        assert.equal(result.meetingUrl, meetingUrl);
        assert.equal(result.source, 'GRAPH_API');
        assert.equal(result.meetingId, 'confirmed-meeting');
        assert.equal(requests.find(r => r.url.includes('/createOrGet'))?.body.externalId, params.sessionId);
        const configured = requests.find(r => r.url.endsWith('/confirmed-meeting'))?.body;
        assert.equal(configured?.recordAutomatically, true);
        assert.deepEqual((configured?.participants as { attendees: unknown[] }).attendees, [
          { upn: 'another@escen.university', role: 'attendee', identity: { user: { id: 'another-user' } } },
          { upn: params.organizerEmail, role: 'coorganizer', identity: { user: { id: teacherId } } },
        ]);
      } else await assert.rejects(createTeamsOnlineMeeting(params), TeamsIntegrationError);
      assert.equal(requests.filter(request => request.url.includes('/calendar/events')).length, 0);
    }
    const meetingId = Buffer.from(`1*${organizerId}*0**thread-a`).toString('base64');
    const matching = {
      webUrl: 'https://escen.sharepoint.com/recording.mp4', createdDateTime: params.startDateTime, file: { mimeType: 'video/mp4' },
      source: { meetingOrganizerId: organizerId, meetingOrganizerTenantId: process.env.AZURE_TENANT_ID, threadId: 'thread-a' },
    };
    const pageTwo = 'https://graph.microsoft.com/v1.0/next-recording-page';
    globalThis.fetch = async input => {
      const url = String(input);
      if (url.startsWith('https://login.microsoftonline.com/')) return Response.json({ access_token: 'local-test-token' });
      if (url.endsWith('?$select=id')) return Response.json({ id: organizerId });
      if (url.endsWith('/recordings')) return Response.json({ value: [{ recordingContentUrl: 'protected' }] });
      if (url === pageTwo) return Response.json({ value: [matching] });
      if (url.includes('/drive/')) return Response.json({
        value: [
          { ...matching, webUrl: 'wrong-session', createdDateTime: '2026-11-16T07:00:00Z' },
          { ...matching, webUrl: 'wrong-meeting', source: { ...matching.source, threadId: 'another-thread' } },
        ], '@odata.nextLink': pageTwo,
      });
      throw new Error('Unexpected Microsoft endpoint');
    };
    const discovered = await syncTeamsMeetingRecording({
      sessionId: params.sessionId, meetingId, sessionStartDateTime: params.startDateTime, sessionEndDateTime: params.endDateTime, exactMeetingOnly: true,
    });
    assert.equal(discovered.recordingUrl, matching.webUrl);
    const session = { id: params.sessionId, mode: 'EN_LIGNE', status: 'TERMINE', meeting_id: meetingId,
      starts_at: params.startDateTime, ends_at: params.endDateTime };
    const following = { ...session, id: 'following', starts_at: '2026-11-23T18:30:00Z', ends_at: '2026-11-23T20:30:00Z' };
    const delayed = { ...matching, createdDateTime: following.starts_at, fileSystemInfo: { createdDateTime: params.startDateTime } };
    const writes: string[] = [];
    const attach = async (row: { id: string }, url: string) => { writes.push(row.id, url); return 'rattache'; };
    const tenant = process.env.AZURE_TENANT_ID!;
    const after = Date.parse(following.ends_at);
    const stats = await reconcileTeamsRecordings([session, following], [delayed], tenant, attach, after);
    assert.equal(stats.attached, 1);
    assert.deepEqual(writes, [session.id, matching.webUrl]);
    const ambiguous = await reconcileTeamsRecordings([session], [matching, { ...matching, webUrl: matching.webUrl + '?another' }], tenant, attach, after);
    assert.equal(ambiguous.ambiguous, 1);
    await reconcileTeamsRecordings([{ ...session, recording_url: matching.webUrl }, following], [delayed], tenant, attach, after);
    assert.equal(writes.length, 2);
    const early = { ...matching, createdDateTime: '2026-11-16T18:06:04Z', video: { duration: 11618688 } };
    assert.equal((await reconcileTeamsRecordings([session, following], [early], tenant, attach, after)).attached, 1);
    const previous = { ...session, id: 'previous', starts_at: '2026-11-16T17:00:00Z', ends_at: session.starts_at };
    assert.equal((await reconcileTeamsRecordings([previous, session], [early], tenant, attach, after)).ambiguous, 1);
    await reconcileTeamsRecordings([session], [{ ...early, video: { duration: 60000 } }], tenant, attach, after);
    assert.equal(writes.length, 4);
    const cancelled = { ...session, id: 'cancelled', status: 'ANNULE' };
    await reconcileTeamsRecordings([cancelled, session], [early], tenant, attach, after);
    assert.deepEqual(writes.slice(4), [session.id, matching.webUrl]);
    assert.equal(confirmedMeetingUrl('https://teams.microsoft.com/fabricated', 'teams-old-session'), null);
    assert.equal(confirmedMeetingUrl(meetingUrl, null), meetingUrl);
    console.log('Teams : organisateur réel, réunions confirmées et idempotentes, liens de repli masqués et enregistrements non confondus.');
  } finally {
    globalThis.fetch = previousFetch;
    for (const key of keys) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  }
}
