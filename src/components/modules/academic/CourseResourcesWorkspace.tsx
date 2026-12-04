'use client';

import { useEffect, useState } from 'react';
import { usePortal } from '@/hooks/usePortal';
import { roleHeaderValue } from '@/services/remoteCampusService';
import { academicYearRequestHeaders } from '@/services/academicYearSelection';
import { getSupabaseBrowserClient } from '@/lib/supabase/client';
import {
  COURSE_RESOURCE_KIND_LABELS,
  type CourseResourceItem,
  type CourseResourceKind,
  type CourseResourcesDirectory,
  type OnlineCourseSessionItem,
} from '@/types/courseResources';
import PageHeader from '@/components/ui/PageHeader';
import LoadingState from '@/components/ui/LoadingState';
import ErrorState from '@/components/ui/ErrorState';
import ResponsiveTable from '@/components/ui/ResponsiveTable';
import { ROLES } from '@/types/permissions';
import WorkPage from '@/components/ui/WorkPage';
import ReviewedForm from '@/components/ui/ReviewedForm';
import DrawerActions from '@/components/ui/DrawerActions';
import { DrawerCloseButton } from '@/components/ui/DetailDrawer';

type ActiveView = 'courses' | 'resources' | 'online';
type ModalOperation =
  | { kind: 'create_resource'; preselectedAssignmentId?: string; preselectedSessionId?: string }
  | { kind: 'archive_resource'; resource: CourseResourceItem }
  | { kind: 'generate_meeting_link'; session: OnlineCourseSessionItem }
  | { kind: 'save_recording'; session: OnlineCourseSessionItem }
  | { kind: 'create_online_session'; preselectedAssignmentId?: string };

const SESSION_STATUS_LABELS: Record<string, string> = {
  PLANIFIE: 'Planifiée',
  REALISE: 'Réalisée',
  TERMINE: 'Terminée',
  ANNULE: 'Annulée',
  REPORTE: 'Reportée',
};

const formatDate = (value: string | null) =>
  value ? new Date(value).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Africa/Lome' }) : '—';

const formatSessionWindow = (startsAt: string, endsAt: string) => {
  const start = new Date(startsAt);
  const end = new Date(endsAt);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    return { dateLabel: formatDate(startsAt), timeLabel: formatDate(endsAt) };
  }
  const dateFmt = new Intl.DateTimeFormat('fr-FR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    timeZone: 'Africa/Lome',
  });
  const timeFmt = new Intl.DateTimeFormat('fr-FR', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Africa/Lome',
  });
  const startDay = dateFmt.format(start);
  const endDay = dateFmt.format(end);
  return {
    dateLabel: startDay === endDay ? startDay : `${startDay} → ${endDay}`,
    timeLabel: `${timeFmt.format(start)} – ${timeFmt.format(end)}`,
  };
};

const formatBytes = (bytes: number | null) => {
  if (bytes == null) return '';
  if (bytes < 1024) return `${bytes} o`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} Ko`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} Mo`;
};

const RESOURCE_CHUNK_BYTES = 1_500_000;

async function apiFetch<T>(role: string, path: string, init?: RequestInit): Promise<T> {
  const { data } = await getSupabaseBrowserClient().auth.getSession();
  if (!data.session) throw new Error('Session expirée. Veuillez vous reconnecter.');
  const isFormData = typeof FormData !== 'undefined' && init?.body instanceof FormData;
  const response = await fetch(path, {
    ...init,
    headers: {
      Authorization: `Bearer ${data.session.access_token}`,
      'x-escen-role': roleHeaderValue(role as Parameters<typeof roleHeaderValue>[0]),
      ...academicYearRequestHeaders(),
      ...(init?.body && !isFormData ? { 'Content-Type': 'application/json' } : {}),
      ...(init?.headers || {}),
    },
    cache: 'no-store',
  });
  if (response.status === 413) {
    throw new Error('Le fichier est trop volumineux pour un envoi direct (limite dépassée).');
  }
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || `Opération impossible (erreur ${response.status}).`);
  return body as T;
}

export default function CourseResourcesWorkspace() {
  const portal = usePortal();
  const { activeRole, academicYearSelection } = portal;
  const [directory, setDirectory] = useState<CourseResourcesDirectory | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [downloadError, setDownloadError] = useState('');
  const [reload, setReload] = useState(0);
  const [view, setView] = useState<ActiveView>('courses');
  const [groupFilter, setGroupFilter] = useState('');
  const [kindFilter, setKindFilter] = useState<CourseResourceKind | ''>('');
  const [search, setSearch] = useState('');
  const [operation, setOperation] = useState<ModalOperation | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [success, setSuccess] = useState('');
  const [playback, setPlayback] = useState<{ sessionId: string; title: string; url: string | null; inline: boolean; error: string } | null>(null);

  // Form states
  const [assignmentId, setAssignmentId] = useState('');
  const [sessionId, setSessionId] = useState('');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [resourceKind, setResourceKind] = useState<CourseResourceKind>('SUPPORT');
  const [resourceUrl, setResourceUrl] = useState('');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [fileName, setFileName] = useState('');
  const [mimeType, setMimeType] = useState('');
  const [fileContentBase64, setFileContentBase64] = useState('');
  const [reason, setReason] = useState('');
  const [sessionDate, setSessionDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [startTime, setStartTime] = useState('08:00');
  const [endTime, setEndTime] = useState('10:00');

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError('');
    void apiFetch<CourseResourcesDirectory>(activeRole, '/api/course-resources', { signal: controller.signal })
      .then(result => {
        if (!controller.signal.aborted) setDirectory(result);
      })
      .catch(cause => {
        if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'Chargement impossible.');
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [activeRole, academicYearSelection, reload]);

  if (loading) return <LoadingState label="Chargement de la liste des cours, supports et enregistrements…" variant="table" />;
  if (error || !directory) {
    return (
      <ErrorState
        title="Espace cours et supports indisponible"
        message={error || 'Les cours et supports n’ont pas pu être chargés.'}
        onRetry={() => setReload(v => v + 1)}
      />
    );
  }

  const teacherView = activeRole === ROLES.ENS;
  const scheduledGroups = directory.onlineSessions.filter(s => s.mode === 'EN_LIGNE').flatMap(s =>
    (s.groupIds?.length ? s.groupIds : [s.groupId]).map(id => [id, directory.courses.find(c => c.groupId === id)?.groupName || s.groupName] as const));
  const groups = Array.from(
    new Map(
      teacherView && view === 'online' ? scheduledGroups : [
        ...directory.resources.map(r => [r.groupId, r.groupName] as const),
        ...directory.courses.map(c => [c.groupId, c.groupName] as const),
        ...directory.onlineSessions.map(s => [s.groupId, s.groupName] as const),
      ]
    ).entries()
  ).map(([id, name]) => ({ id, name }));

  const q = search.trim().toLowerCase();
  const filteredCourses = directory.courses.filter(course => {
    if (groupFilter && course.groupId !== groupFilter) return false;
    if (q && !`${course.subjectName} ${course.subjectCode} ${course.groupName} ${course.teacherName} ${course.semesterName}`.toLowerCase().includes(q)) {
      return false;
    }
    return true;
  });

  const filteredResources = directory.resources.filter(res => {
    if (groupFilter && res.groupId !== groupFilter && !res.groupIds?.includes(groupFilter)) return false;
    if (kindFilter && res.kind !== kindFilter) return false;
    if (q && !`${res.title} ${res.fileName || ''} ${res.subjectCode} ${res.subjectName} ${res.groupName} ${res.teacherName} ${res.description || ''}`.toLowerCase().includes(q)) {
      return false;
    }
    return true;
  });

  const onlineOnlySessions = directory.onlineSessions.filter(s => {
    if (s.mode !== 'EN_LIGNE') return false;
    if (groupFilter && s.groupId !== groupFilter && !s.groupIds?.includes(groupFilter)) return false;
    if (q && !`${s.subjectName} ${s.groupName} ${s.teacherName}`.toLowerCase().includes(q)) return false;
    return true;
  });

  const openCreateOnlineSessionModal = (preselectedAssignment?: string) => {
    const defaultCourse = directory.courses.find(c => c.assignmentId === preselectedAssignment) || directory.courses[0];
    setAssignmentId(defaultCourse?.assignmentId || '');
    setSessionDate(new Date().toISOString().slice(0, 10));
    setStartTime('08:00');
    setEndTime('10:00');
    setResourceUrl('');
    setReason('Création d’un cours en ligne avec lien Microsoft Teams automatique');
    setSaveError('');
    setOperation({ kind: 'create_online_session', preselectedAssignmentId: preselectedAssignment });
  };

  const openCreateModal = (preselectedAssignment?: string, preselectedSession?: string, defaultKind: CourseResourceKind = 'SUPPORT') => {
    const defaultCourse = directory.courses.find(c => c.assignmentId === preselectedAssignment) || directory.courses[0];
    setAssignmentId(defaultCourse?.assignmentId || '');
    setSessionId(preselectedSession || '');
    setTitle('');
    setDescription('');
    setResourceKind(defaultKind);
    setResourceUrl('');
    setSelectedFile(null);
    setFileName('');
    setMimeType('');
    setFileContentBase64('');
    setReason('Mise à disposition de support pédagogique');
    setSaveError('');
    setOperation({ kind: 'create_resource', preselectedAssignmentId: preselectedAssignment, preselectedSessionId: preselectedSession });
  };

  const handleFileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) {
      setSelectedFile(null);
      setFileName('');
      setMimeType('');
      setFileContentBase64('');
      return;
    }
    if (file.size > 35 * 1024 * 1024) {
      setSaveError('Ce fichier dépasse 35 Mo. Pour les fichiers très volumineux, privilégiez un lien OneDrive / SharePoint.');
      setSelectedFile(null);
      setFileName('');
      setMimeType('');
      setFileContentBase64('');
      return;
    }
    setSaveError('');
    setSelectedFile(file);
    setFileName(file.name);
    setMimeType(file.type || 'application/octet-stream');
    if (!title.trim()) {
      setTitle(file.name.replace(/\.[^.]+$/, ''));
    }
    if (file.size <= RESOURCE_CHUNK_BYTES) {
      const reader = new FileReader();
      reader.onload = () => {
        const result = typeof reader.result === 'string' ? reader.result : '';
        const base64 = result.includes(',') ? result.split(',')[1] : result;
        setFileContentBase64(base64);
      };
      reader.readAsDataURL(file);
    } else {
      setFileContentBase64('');
    }
  };

  const handleOpenResource = async (res: CourseResourceItem) => {
    setDownloadError('');
    if (res.kind === 'ENREGISTREMENT') {
      const playbackKey = res.id;
      setPlayback({ sessionId: playbackKey, title: res.title || `Enregistrement · ${res.subjectName}`, url: null, inline: false, error: '' });
      try {
        const endpoint = `/api/course-resources?downloadId=${encodeURIComponent(res.id)}`;
        const result = await apiFetch<{ url: string; inline?: boolean }>(activeRole, endpoint);
        setPlayback(current => current?.sessionId === playbackKey ? { ...current, url: result.url, inline: Boolean(result.inline) } : current);
      } catch (cause) {
        setPlayback(current => current?.sessionId === playbackKey ? { ...current, error: cause instanceof Error ? cause.message : 'Lecture impossible.' } : current);
      }
      return;
    }
    try {
      if (res.hasStorageFile) {
        const { url } = await apiFetch<{ url: string }>(activeRole, `/api/course-resources?downloadId=${encodeURIComponent(res.id)}`);
        window.location.assign(url);
      } else if (res.resourceUrl) {
        window.open(res.resourceUrl, '_blank', 'noopener,noreferrer');
      }
    } catch (cause) {
      setDownloadError(`${res.title} · ${cause instanceof Error ? cause.message : 'Téléchargement impossible.'}`);
    }
  };

  const selectedCourse = directory.courses.find(c => c.assignmentId === assignmentId);

  const playRecording = async (session: OnlineCourseSessionItem) => {
    setPlayback({ sessionId: session.id, title: `Enregistrement · ${session.subjectName}`, url: null, inline: false, error: '' });
    try {
      const result = await apiFetch<{ url: string; inline: boolean }>(activeRole, `/api/course-resources?playbackSessionId=${encodeURIComponent(session.id)}`);
      setPlayback(current => current?.sessionId === session.id ? { ...current, url: result.url, inline: result.inline } : current);
    } catch (cause) {
      setPlayback(current => current?.sessionId === session.id ? { ...current, error: cause instanceof Error ? cause.message : 'Lecture impossible.' } : current);
    }
  };

  return (
    <div className="domain-workspace workspace-stack">
      <PageHeader
        eyebrow="PÉDAGOGIE & NUMÉRIQUE"
        title="Cours, supports et enregistrements"
        description="Liste des enseignements de l’année, supports de cours téléchargeables et suivi des séances en ligne."
      >
        {directory.canManage && directory.courses.length > 0 && (
          <button type="button" className="btn btn-primary" onClick={() => openCreateModal()}>
            + Déposer un support de cours
          </button>
        )}
        {view === 'online' && directory.canScheduleOnline && directory.courses.length > 0 && (
          <button type="button" className="btn btn-outline" onClick={() => openCreateOnlineSessionModal()}>
            + Programmer un cours en ligne
          </button>
        )}
      </PageHeader>

      {downloadError && view === 'resources' && <p role="alert">{downloadError}</p>}
      {success && <p className="attendance-success" role="status">{success}</p>}

      <section className="card card-full">
        <div className="btn-group courses-resources-tabs">
          <button
            type="button"
            className={`btn ${view === 'courses' ? 'btn-primary' : 'btn-outline'}`}
            aria-pressed={view === 'courses'}
            onClick={() => { setView('courses'); setGroupFilter(''); }}
          >
            Cours ({filteredCourses.length})
          </button>
          <button
            type="button"
            className={`btn ${view === 'resources' ? 'btn-primary' : 'btn-outline'}`}
            aria-pressed={view === 'resources'}
            onClick={() => setView('resources')}
          >
            Supports & Documents ({filteredResources.length})
          </button>
          <button
            type="button"
            className={`btn ${view === 'online' ? 'btn-primary' : 'btn-outline'}`}
            aria-pressed={view === 'online'}
            onClick={() => { setView('online'); setGroupFilter(''); }}
          >
            Séances en ligne et enregistrements ({onlineOnlySessions.length})
          </button>
        </div>

        <div className="form-grid mb-2">
          <label className="form-group">
            Classe / Groupe
            <select className="select-input" value={groupFilter} onChange={e => setGroupFilter(e.target.value)}>
              <option value="">Tous les groupes ({groups.length})</option>
              {groups.map(g => (
                <option key={g.id} value={g.id}>{g.name}</option>
              ))}
            </select>
          </label>
          {view === 'resources' && (
            <label className="form-group">
              Type de ressource
              <select className="select-input" value={kindFilter} onChange={e => setKindFilter(e.target.value as CourseResourceKind | '')}>
                <option value="">Tous les types</option>
                {(Object.keys(COURSE_RESOURCE_KIND_LABELS) as CourseResourceKind[]).map(k => (
                  <option key={k} value={k}>{COURSE_RESOURCE_KIND_LABELS[k]}</option>
                ))}
              </select>
            </label>
          )}
          <label className="form-group">
            Rechercher un cours, enseignant ou support
            <input
              className="input"
              type="search"
              placeholder="Ex. Marketing, Algorithmique, Licence 1..."
              value={search}
              onChange={e => setSearch(e.target.value)}
            />
          </label>
        </div>

        {view === 'courses' && (
          <ResponsiveTable className="data-table courses-resources-table">
            <thead>
              <tr>
                <th>Matière</th>
                <th>Classe</th>
                <th>Enseignant</th>
                <th>Séances & Supports</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {filteredCourses.map(course => (
                <tr key={course.assignmentId}>
                  <td>
                    <strong>{course.subjectName}</strong>
                    <div className="cell-sub">{course.semesterName} · {course.credits} cr.</div>
                  </td>
                  <td>
                    <strong>{course.groupName}</strong>
                    <div className="cell-sub">{course.offeringLabel}</div>
                  </td>
                  <td>{course.teacherName}</td>
                  <td className="course-metric-cell">
                    <div>
                      {teacherView && course.totalSessions === 0 ? 'Aucune séance programmée' : `${course.totalSessions} ${course.totalSessions > 1 ? 'séances' : 'séance'}`} · {course.resourcesCount} {course.resourcesCount > 1 ? 'supports' : 'support'}
                    </div>
                    {course.onlineSessions > 0 && (
                      <div className="cell-sub">
                        {course.onlineSessions} en ligne{course.recordingsCount > 0 ? ` · ${course.recordingsCount} replay(s)` : ''}
                      </div>
                    )}
                  </td>
                  <td className="course-actions-cell">
                    <div className="btn-group course-actions-group">
                      {course.resourcesCount > 0 && (
                        <button
                          type="button"
                          className="btn btn-sm btn-outline"
                          onClick={() => {
                            setGroupFilter(course.groupId);
                            setSearch(course.subjectName);
                            setKindFilter('');
                            setView('resources');
                          }}
                        >
                          Supports ({course.resourcesCount})
                        </button>
                      )}
                      {directory.canManage && (
                        <button
                          type="button"
                          className="btn btn-sm btn-primary"
                          onClick={() => openCreateModal(course.assignmentId)}
                        >
                          + Support
                        </button>
                      )}
                      {course.onlineSessions > 0 && (
                        <button
                          type="button"
                          className="btn btn-sm btn-outline"
                          onClick={() => {
                            setGroupFilter(course.groupId);
                            setSearch(course.subjectName);
                            setView('online');
                          }}
                        >
                          En ligne ({course.onlineSessions})
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
              {!filteredCourses.length && (
                <tr>
                  <td colSpan={5}>Aucun cours ne correspond aux critères sélectionnés dans cette année scolaire.</td>
                </tr>
              )}
            </tbody>
          </ResponsiveTable>
        )}

        {view === 'resources' && (
          <ResponsiveTable className="data-table courses-resources-table">
            <thead>
              <tr>
                <th>Intitulé du support</th>
                <th>Type</th>
                <th>Cours & Classe</th>
                <th>Date</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {filteredResources.map(res => (
                <tr key={res.id}>
                  <td>
                    <strong>{res.title}</strong>
                    {res.description && <div className="cell-sub">{res.description}</div>}
                    {res.fileName && (
                      <div className="cell-sub">
                        {res.fileName} {res.byteSize ? `(${formatBytes(res.byteSize)})` : ''}
                      </div>
                    )}
                  </td>
                  <td className="course-metric-cell">
                    <span className="pill pill-default">{COURSE_RESOURCE_KIND_LABELS[res.kind] || res.kind}</span>
                  </td>
                  <td>
                    <strong>{res.subjectName}</strong>
                    <div className="cell-sub">{res.groupName} · {res.teacherName}</div>
                  </td>
                  <td className="course-metric-cell">{formatDate(res.createdAt)}</td>
                  <td className="course-actions-cell">
                    <div className="btn-group course-actions-group">
                      <button
                        type="button"
                        className="btn btn-sm btn-primary"
                        onClick={() => void handleOpenResource(res)}
                      >
                        {res.kind === 'ENREGISTREMENT' ? 'Voir l’enregistrement' : res.hasStorageFile ? 'Télécharger' : 'Ouvrir'}
                      </button>
                      {directory.canManage && (res.kind !== 'ENREGISTREMENT' || directory.canScheduleOnline) && (
                        <button
                          type="button"
                          className="btn btn-sm btn-danger"
                          onClick={() => {
                            setReason('');
                            setSaveError('');
                            setOperation({ kind: 'archive_resource', resource: res });
                          }}
                        >
                          Retirer
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
              {!filteredResources.length && (
                <tr>
                  <td colSpan={5}>Aucun support de cours déposé pour cette sélection.</td>
                </tr>
              )}
            </tbody>
          </ResponsiveTable>
        )}

        {view === 'online' && (
          <ResponsiveTable className="data-table courses-resources-table">
            <thead>
              <tr>
                <th>Date & Horaires (Lomé)</th>
                <th>Matière & Classe</th>
                <th>Enseignant</th>
                <th>Accès au cours et enregistrement</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {onlineOnlySessions.map(session => {
                const win = formatSessionWindow(session.startsAt, session.endsAt);
                const nowMs = Date.now();
                const startMs = Date.parse(session.startsAt);
                const endMs = Date.parse(session.endsAt);
                const isCancelledOrPostponed = ['ANNULE', 'REPORTE'].includes(session.status);
                const isPast = !isCancelledOrPostponed && (session.status === 'TERMINE' || (Number.isFinite(endMs) && endMs <= nowMs));
                const isOngoing = !isCancelledOrPostponed && !isPast && (session.status === 'EN_COURS' || (Number.isFinite(startMs) && Number.isFinite(endMs) && startMs <= nowMs && endMs >= nowMs));
                const statusLabel = session.status === 'ANNULE' ? 'Annulé' : session.status === 'REPORTE' ? 'Reporté' : isPast ? 'Terminé' : isOngoing ? 'En cours' : (SESSION_STATUS_LABELS[session.status] || 'Planifié');
                const statusPill = isCancelledOrPostponed ? 'pill-warning' : isPast ? 'pill-success' : isOngoing ? 'pill-info' : 'pill-default';
                return (
                  <tr key={session.id}>
                    <td className="course-metric-cell">
                      <strong>{win.dateLabel}</strong>
                      <div className="cell-sub">{win.timeLabel}</div>
                      <span className={`pill ${statusPill}`}>{statusLabel}</span>
                    </td>
                    <td>
                      <strong>{session.subjectName}</strong>
                      <div className="cell-sub">{session.groupName}</div>
                    </td>
                    <td>{session.teacherName}</td>
                    <td className="course-metric-cell">
                      <div className="btn-group course-actions-group">
                        {!isPast && !isCancelledOrPostponed && (session.meetingUrl ? (
                          <a
                            className="btn btn-sm btn-primary"
                            href={session.meetingUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                          >
                            Rejoindre Teams
                          </a>
                        ) : (
                          <span className="cell-sub">Lien non généré</span>
                        ))}
                        {session.recordingUrl ? (
                          <button
                            type="button"
                            className={`btn btn-sm ${isPast ? 'btn-primary' : 'btn-outline'}`}
                            onClick={() => void playRecording(session)}
                          >
                            Voir l’enregistrement de la séance
                          </button>
                        ) : <span className="cell-sub">Aucun enregistrement publié</span>}
                      </div>
                    </td>
                    <td className="course-actions-cell">
                      <div className="btn-group course-actions-group">
                        {directory.canScheduleOnline && (
                          <>
                            {!isPast && !isCancelledOrPostponed && (
                              <button
                                type="button"
                                className="btn btn-sm btn-outline"
                                onClick={() => {
                                  setResourceUrl(session.meetingUrl || '');
                                  setReason('Création automatique du lien de cours en ligne Teams');
                                  setSaveError('');
                                  setOperation({ kind: 'generate_meeting_link', session });
                                }}
                              >
                                {session.meetingUrl ? 'Lien Teams' : 'Créer lien Teams'}
                              </button>
                            )}
                            <button
                              type="button"
                              className="btn btn-sm btn-outline"
                              onClick={() => {
                                setResourceUrl(session.recordingUrl || '');
                                setReason('Mise à disposition de l’enregistrement du cours en ligne');
                                setSaveError('');
                                setOperation({ kind: 'save_recording', session });
                              }}
                            >
                              {session.recordingUrl ? 'Modifier l’enregistrement' : 'Publier un enregistrement'}
                            </button>
                          </>
                        )}
                        {directory.canManage && (
                          <button
                            type="button"
                            className="btn btn-sm btn-outline"
                            onClick={() => openCreateModal(session.assignmentId, session.id)}
                          >
                            + Support
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
              {!onlineOnlySessions.length && (
                <tr>
                  <td colSpan={5}>Aucune séance en ligne programmée pour ce filtre.</td>
                </tr>
              )}
            </tbody>
          </ResponsiveTable>
        )}
      </section>

      {playback && (
        <WorkPage title={playback.title} onClose={() => setPlayback(null)}>
          {playback.error ? <p role="alert">{playback.error}</p> : playback.url && playback.inline ? (
            <video className="course-recording-player" controls playsInline preload="metadata" src={playback.url}>
              Votre navigateur ne prend pas en charge la lecture vidéo.
            </video>
          ) : playback.url ? <a className="btn btn-primary" href={playback.url} target="_blank" rel="noopener noreferrer">Ouvrir l’enregistrement</a>
            : <LoadingState label="Préparation de l’enregistrement…" />}
        </WorkPage>
      )}

      {operation && (
        <WorkPage
          busy={saving}
          title={
            operation.kind === 'create_resource'
              ? 'Déposer un support de cours ou un enregistrement'
              : operation.kind === 'archive_resource'
              ? 'Retirer le support de cours'
              : operation.kind === 'create_online_session'
              ? 'Programmer un cours en ligne (Lien Microsoft Teams automatique)'
              : operation.kind === 'generate_meeting_link'
              ? 'Générer ou modifier le lien Microsoft Teams'
              : 'Synchroniser ou associer l’enregistrement (Replay)'
          }
          onClose={() => setOperation(null)}
        >
          <ReviewedForm
            busy={saving}
            error={saveError}
            danger={operation.kind === 'archive_resource'}
            confirmLabel={
              operation.kind === 'create_resource'
                ? 'Confirmer le dépôt du support'
                : operation.kind === 'archive_resource'
                ? 'Confirmer le retrait du support'
                : operation.kind === 'create_online_session'
                ? 'Créer la séance et générer le lien Teams'
                : operation.kind === 'generate_meeting_link'
                ? 'Confirmer le lien du cours en ligne'
                : 'Confirmer la publication de l’enregistrement'
            }
            fields={
              operation.kind === 'create_resource'
                ? [
                    { label: 'Cours', value: selectedCourse ? `${selectedCourse.subjectName} · ${selectedCourse.groupName}` : '' },
                    { label: 'Intitulé', value: title.trim() },
                    { label: 'Type', value: COURSE_RESOURCE_KIND_LABELS[resourceKind] },
                    { label: 'Fichier joint', value: fileName || 'Aucun fichier' },
                    { label: 'Lien URL', value: resourceUrl.trim() || 'Aucun lien externe' },
                  ]
                : operation.kind === 'archive_resource'
                ? [
                    { label: 'Support', value: operation.resource.title },
                    { label: 'Cours', value: `${operation.resource.subjectName} · ${operation.resource.groupName}` },
                  ]
                : operation.kind === 'create_online_session'
                ? [
                    { label: 'Cours', value: selectedCourse ? `${selectedCourse.subjectName} · ${selectedCourse.groupName} (${selectedCourse.teacherName})` : '' },
                    { label: 'Date & Horaires (UTC/Lomé)', value: `${sessionDate} de ${startTime} à ${endTime}` },
                    { label: 'Lien Microsoft Teams', value: resourceUrl.trim() || 'Création automatique Microsoft Teams (@escen.university)' },
                  ]
                : operation.kind === 'generate_meeting_link'
                ? [
                    { label: 'Séance en ligne', value: `${operation.session.subjectName} · ${operation.session.groupName} (${formatDate(operation.session.startsAt)})` },
                    { label: 'Lien Microsoft Teams', value: resourceUrl.trim() || 'Création automatique via Microsoft Graph (@escen.university)' },
                  ]
                : [
                    { label: 'Séance en ligne', value: `${operation.session.subjectName} · ${operation.session.groupName} (${formatDate(operation.session.startsAt)})` },
                    { label: 'Lien de l’enregistrement', value: resourceUrl.trim() || 'Synchronisation automatique Microsoft Teams / OneDrive' },
                  ]
            }
            consequence={
              operation.kind === 'create_resource'
                ? 'Le support sera immédiatement accessible aux étudiants inscrits dans cette classe ainsi qu’à l’équipe pédagogique.'
                : operation.kind === 'archive_resource'
                ? 'Le support sera archivé et ne sera plus affiché aux étudiants.'
                : operation.kind === 'create_online_session'
                ? 'La séance en ligne sera créée dans l’emploi du temps, la réunion Microsoft Teams sera automatiquement générée sur @escen.university, et les étudiants y auront accès depuis cet espace.'
                : operation.kind === 'generate_meeting_link'
                ? 'Le lien de visioconférence Microsoft Teams sera rattaché à la séance et visible par les étudiants et l’enseignant.'
                : 'L’enregistrement vidéo sera rattaché à la séance et publié automatiquement dans l’espace Supports & Replays des étudiants.'
            }
            validate={() => {
              if (operation.kind === 'create_resource') {
                if (!assignmentId) return 'Choisissez un cours.';
                if (title.trim().length < 2) return 'Renseignez l’intitulé du support.';
                if (!selectedFile && !fileContentBase64 && !resourceUrl.trim()) {
                  return 'Sélectionnez un fichier à téléverser ou renseignez un lien URL.';
                }
              }
              if (operation.kind === 'create_online_session') {
                if (!assignmentId) return 'Choisissez un cours.';
                if (!sessionDate || !startTime || !endTime) return 'Renseignez la date et les horaires.';
                if (endTime <= startTime) return 'L’heure de fin doit être postérieure à l’heure de début.';
              }
              return null;
            }}
            onConfirm={event => {
              event.preventDefault();
              setSaving(true);
              setSaveError('');
              const effectiveReason = reason.trim() || 'Opération sur les supports et cours en ligne';

              void (async () => {
                let chunkUploadId: string | null = null;
                let chunkCount: number | null = null;

                if (operation.kind === 'create_resource' && selectedFile && selectedFile.size > RESOURCE_CHUNK_BYTES) {
                  chunkUploadId = crypto.randomUUID();
                  chunkCount = Math.ceil(selectedFile.size / RESOURCE_CHUNK_BYTES);
                  for (let idx = 0; idx < chunkCount; idx++) {
                    const start = idx * RESOURCE_CHUNK_BYTES;
                    const end = Math.min(selectedFile.size, start + RESOURCE_CHUNK_BYTES);
                    const slice = selectedFile.slice(start, end, selectedFile.type || 'application/octet-stream');
                    const chunkFile = new File([slice], selectedFile.name, { type: selectedFile.type || 'application/octet-stream' });
                    const form = new FormData();
                    form.append('upload_id', chunkUploadId);
                    form.append('index', String(idx));
                    form.append('chunk', chunkFile);
                    await apiFetch(activeRole, '/api/course-resources', {
                      method: 'POST',
                      body: form,
                    });
                  }
                }

                const payload =
                  operation.kind === 'create_resource'
                    ? {
                        action: 'create_resource',
                        revision: directory.revision,
                        assignmentId,
                        sessionId: sessionId || null,
                        title: title.trim(),
                        description: description.trim() || null,
                        kind: resourceKind,
                        resourceUrl: resourceUrl.trim() || null,
                        fileName: fileName || null,
                        mimeType: mimeType || null,
                        byteSize: selectedFile ? selectedFile.size : null,
                        fileContentBase64: chunkUploadId ? null : (fileContentBase64 || null),
                        chunkUploadId,
                        chunkCount,
                        reason: effectiveReason,
                      }
                    : operation.kind === 'archive_resource'
                    ? {
                        action: 'archive_resource',
                        revision: directory.revision,
                        resourceId: operation.resource.id,
                        reason: effectiveReason,
                      }
                    : operation.kind === 'create_online_session'
                    ? {
                        action: 'create_online_session',
                        revision: directory.revision,
                        assignmentId,
                        startsAt: `${sessionDate}T${startTime}:00Z`,
                        endsAt: `${sessionDate}T${endTime}:00Z`,
                        customMeetingUrl: resourceUrl.trim() || null,
                        reason: effectiveReason,
                      }
                    : operation.kind === 'generate_meeting_link'
                    ? {
                        action: 'generate_meeting_link',
                        revision: directory.revision,
                        sessionId: operation.session.id,
                        customMeetingUrl: resourceUrl.trim() || null,
                        reason: effectiveReason,
                      }
                    : {
                        action: 'save_recording',
                        revision: directory.revision,
                        sessionId: operation.session.id,
                        recordingUrl: resourceUrl.trim() || null,
                        reason: effectiveReason,
                      };

                await apiFetch(activeRole, '/api/course-resources', {
                  method: 'POST',
                  body: JSON.stringify(payload),
                });
                setOperation(null);
                setSuccess('Enregistrement effectué avec succès.');
                setReload(v => v + 1);
                portal.refreshCampus();
              })()
                .catch(cause => {
                  setSaveError(cause instanceof Error ? cause.message : 'Enregistrement impossible.');
                })
                .finally(() => setSaving(false));
            }}
          >
            {operation.kind === 'create_resource' && (
              <>
                <label className="form-group">
                  Cours concerné
                  <select className="select-input" required value={assignmentId} onChange={e => setAssignmentId(e.target.value)}>
                    <option value="">Choisir un cours</option>
                    {directory.courses.map(c => (
                      <option key={c.assignmentId} value={c.assignmentId}>
                        {c.groupName} · {c.subjectName} ({c.teacherName})
                      </option>
                    ))}
                  </select>
                </label>
                <div className="form-grid">
                  <label className="form-group">
                    Intitulé du support
                    <input
                      className="input"
                      required
                      maxLength={200}
                      placeholder="Ex. Chapitre 1 — Support de cours PDF"
                      value={title}
                      onChange={e => setTitle(e.target.value)}
                    />
                  </label>
                  <label className="form-group">
                    Catégorie
                    <select className="select-input" value={resourceKind} onChange={e => setResourceKind(e.target.value as CourseResourceKind)}>
                      {(Object.keys(COURSE_RESOURCE_KIND_LABELS) as CourseResourceKind[]).filter(k => k !== 'ENREGISTREMENT' || directory.canScheduleOnline).map(k => (
                        <option key={k} value={k}>{COURSE_RESOURCE_KIND_LABELS[k]}</option>
                      ))}
                    </select>
                  </label>
                </div>
                <label className="form-group">
                  Fichier à téléverser (PDF, Word, PowerPoint, Archive...)
                  <input className="input" type="file" onChange={handleFileChange} />
                </label>
                <label className="form-group">
                  {directory.canScheduleOnline ? 'Ou lien externe / lien de l’enregistrement (Teams, OneDrive, SharePoint, Web)' : 'Ou lien externe vers le support de cours'}
                  <input
                    className="input"
                    type="url"
                    placeholder="https://..."
                    value={resourceUrl}
                    onChange={e => setResourceUrl(e.target.value)}
                  />
                </label>
                <label className="form-group">
                  Description / Consignes (optionnel)
                  <textarea
                    className="input"
                    maxLength={2000}
                    placeholder="Précisions pour les étudiants..."
                    value={description}
                    onChange={e => setDescription(e.target.value)}
                  />
                </label>
              </>
            )}

            {operation.kind === 'create_online_session' && (
              <>
                <p className="info-box mb-1">
                  Cette action programme la séance en mode <strong>En ligne</strong> et crée automatiquement sa salle Microsoft Teams officielle sur <code>@escen.university</code>.
                </p>
                <label className="form-group">
                  Cours concerné
                  <select className="select-input" required value={assignmentId} onChange={e => setAssignmentId(e.target.value)}>
                    <option value="">Choisir un cours</option>
                    {directory.courses.map(c => (
                      <option key={c.assignmentId} value={c.assignmentId}>
                        {c.groupName} · {c.subjectName} ({c.teacherName})
                      </option>
                    ))}
                  </select>
                </label>
                <div className="form-grid">
                  <label className="form-group">
                    Date du cours
                    <input className="input" type="date" required value={sessionDate} onChange={e => setSessionDate(e.target.value)} />
                  </label>
                  <label className="form-group">
                    Heure de début (Lomé / UTC)
                    <input className="input" type="time" required value={startTime} onChange={e => setStartTime(e.target.value)} />
                  </label>
                  <label className="form-group">
                    Heure de fin (Lomé / UTC)
                    <input className="input" type="time" required value={endTime} onChange={e => setEndTime(e.target.value)} />
                  </label>
                </div>
                <label className="form-group">
                  Lien de réunion personnalisé (optionnel — laissez vide pour création automatique Microsoft Teams)
                  <input
                    className="input"
                    type="url"
                    placeholder="Création automatique via Microsoft Graph (@escen.university) si laissé vide"
                    value={resourceUrl}
                    onChange={e => setResourceUrl(e.target.value)}
                  />
                </label>
              </>
            )}

            {operation.kind === 'generate_meeting_link' && (
              <>
                <p className="info-box mb-1">
                  Laissez le champ vide pour créer automatiquement un lien de réunion Microsoft Teams depuis l’espace via Microsoft 365 (@escen.university), ou collez un lien de réunion personnalisé.
                </p>
                <label className="form-group">
                  Lien de la réunion (optionnel — automatique si laissé vide)
                  <input
                    className="input"
                    type="url"
                    placeholder="https://teams.microsoft.com/l/meetup-join/..."
                    value={resourceUrl}
                    onChange={e => setResourceUrl(e.target.value)}
                  />
                </label>
              </>
            )}

            {operation.kind === 'save_recording' && (
              <>
                <p className="info-box mb-1">
                  Collez le lien de l’enregistrement (OneDrive / SharePoint / Teams) ou laissez vide pour interroger automatiquement Microsoft Graph. L’enregistrement sera immédiatement accessible aux étudiants dans leur espace.
                </p>
                <label className="form-group">
                  Lien de l’enregistrement vidéo (Replay)
                  <input
                    className="input"
                    type="url"
                    placeholder="https://escenuniversity-my.sharepoint.com/..."
                    value={resourceUrl}
                    onChange={e => setResourceUrl(e.target.value)}
                  />
                </label>
              </>
            )}

            <DrawerActions>
              <DrawerCloseButton className="btn btn-outline" disabled={saving}>Annuler</DrawerCloseButton>
              <button type="submit" className="btn btn-primary">Vérifier les informations</button>
            </DrawerActions>
          </ReviewedForm>
        </WorkPage>
      )}
    </div>
  );
}

