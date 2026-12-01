'use client';

import Link from 'next/link';
import { ROLES } from '@/types/permissions';
import { teacherPersonalEmailSchema, teacherAccessMessage } from '@/services/teacherIdentityService';
import { useEffect, useState } from 'react';
import { usePortal } from '@/hooks/usePortal';
import { loadTeachers, manageTeacher } from '@/services/remoteCampusService';
import { evaluationGradeIsComplete } from '@/services/evaluationGradePolicy';
import type { TeacherCommand, TeacherDirectory, TeacherProfile, TeachingAssignmentRecord } from '@/types/teachers';
import LoadingState from '@/components/ui/LoadingState';
import ErrorState from '@/components/ui/ErrorState';
import ResponsiveTable from '@/components/ui/ResponsiveTable';
import PageHeader from '@/components/ui/PageHeader';
import DataPanel from '@/components/ui/DataPanel';
import WorkPage from '@/components/ui/WorkPage';
import ReviewedForm, { type ReviewField } from '@/components/ui/ReviewedForm';
import DrawerActions from '@/components/ui/DrawerActions';
import { DrawerCloseButton } from '@/components/ui/DetailDrawer';

type Operation = { kind: 'create_profile' } | { kind: 'configure_access'; teacher: TeacherProfile } | { kind: 'set_active'; teacher: TeacherProfile }
  | { kind: 'create_assignment' } | { kind: 'end_assignment'; assignment: TeachingAssignmentRecord };
const blank = () => ({ staffId: '', personalEmail: '', teacherId: '', offeringId: '', groupId: '', componentId: '',
  validFrom: new Date().toISOString().slice(0, 10), validUntil: '', endOn: '', reason: '' });

export default function TeachersWorkspace() {
  const portal = usePortal();
  const { activeRole, academicYearSelection } = portal;
  const [directory, setDirectory] = useState<TeacherDirectory | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [reload, setReload] = useState(0);
  const [query, setQuery] = useState('');
  const [section, setSection] = useState<'teachers' | 'assignments'>('teachers');
  const [operation, setOperation] = useState<Operation | null>(null);
  const [form, setForm] = useState(blank);
  const [teacherModalQuery, setTeacherModalQuery] = useState('');
  const [subjectModalQuery, setSubjectModalQuery] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const normalizeSearch = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true); setError(''); setOperation(null);
    void loadTeachers(activeRole, controller.signal).then(result => { if (!controller.signal.aborted) setDirectory(result); })
      .catch(cause => { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'Chargement impossible.'); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [activeRole, academicYearSelection, reload]);
  const open = (next: Operation, teacherId = '') => {
    setOperation(next); setSaveError(''); setTeacherModalQuery(''); setSubjectModalQuery('');
    setForm({ ...blank(), teacherId,
      ...(next.kind === 'end_assignment' ? { endOn: next.assignment.validUntil || new Date().toISOString().slice(0, 10) } : {}) });
  };
  if (loading) return <LoadingState label="Chargement des enseignants et affectations…" variant="table" />;
  if (error || !directory) return <ErrorState title="Annuaire indisponible" message={error || 'Les enseignants et leurs affectations n’ont pas pu être chargés.'} onRetry={() => setReload(value => value + 1)} />;
  const offering = directory.offerings.find(row => row.id === form.offeringId);
  const teacherName = (id: string) => directory.teachers.find(row => row.id === id)?.name || 'Enseignant indisponible';
  const offeringName = (id: string) => directory.offerings.find(row => row.id === id)?.label || 'Formation indisponible';
  const groupName = (id: string) => directory.groups.find(row => row.id === id)?.label || 'Groupe indisponible';
  const componentName = (id: string) => directory.components.find(row => row.id === id)?.label || 'Matière indisponible';
  const effectiveReason = form.reason.trim() || (operation?.kind === 'create_profile'
    ? 'Ouverture du profil enseignant'
    : operation?.kind === 'configure_access'
      ? 'Configuration de l’e-mail personnel et des accès numériques enseignant'
    : operation?.kind === 'create_assignment'
      ? 'Affectation pédagogique de l’enseignant'
      : operation?.kind === 'set_active'
        ? (operation.teacher.active ? 'Désactivation du profil enseignant' : 'Activation du profil enseignant')
        : 'Clôture de l’affectation pédagogique');
  const title = operation?.kind === 'create_profile' ? 'Créer un profil enseignant'
    : operation?.kind === 'configure_access' ? `Configurer l’accès portail · ${operation.teacher.name}`
    : operation?.kind === 'set_active' ? `${operation.teacher.active ? 'Désactiver' : 'Activer'} l’enseignant`
    : operation?.kind === 'end_assignment' ? 'Terminer l’affectation' : 'Nouvelle affectation';
  const consequence = operation?.kind === 'create_profile' || operation?.kind === 'configure_access' ? 'L’e-mail personnel sera enregistré sur le dossier de l’enseignant. Son compte Microsoft 365 existant sera conservé ; sinon un compte sera créé, et ses identifiants d’accès au portail enseignant lui seront transmis par e-mail.'
    : operation?.kind === 'set_active' ? 'Le statut pédagogique sera modifié avec son motif. La désactivation est bloquée si des séances restent à assurer ; aucune séance ni aucun compte ne sera modifié automatiquement.'
      : operation?.kind === 'end_assignment' ? 'La date de fin sera enregistrée avec son motif. Les séances et l’historique restent conservés ; toute séance non annulée doit rester comprise dans les dates de l’affectation.'
        : 'L’enseignant sera affecté à ce groupe, cette formation et cette matière pour les dates indiquées, et recevra un e-mail de notification si son adresse est renseignée.';
  const fields: ReviewField[] = operation?.kind === 'create_profile' ? [
    { label: 'Membre du personnel', value: directory.staff.find(row => row.id === form.staffId)?.name || '' },
    { label: 'E-mail personnel', value: form.personalEmail, previous: directory.staff.find(row => row.id === form.staffId)?.personalEmail || '' },
  ] : operation?.kind === 'configure_access' ? [
    { label: 'Enseignant', value: operation.teacher.name },
    { label: 'E-mail personnel', value: form.personalEmail },
  ] : operation?.kind === 'set_active' ? [
    { label: 'Enseignant', value: operation.teacher.name }, { label: 'Statut', value: operation.teacher.active ? 'Inactif' : 'Actif', previous: operation.teacher.active ? 'Actif' : 'Inactif' },
  ] : operation?.kind === 'end_assignment' ? [
    { label: 'Enseignant', value: teacherName(operation.assignment.teacherId) }, { label: 'Groupe', value: groupName(operation.assignment.groupId) },
    { label: 'Fin de l’affectation', value: form.endOn, previous: operation.assignment.validUntil || 'Sans date de fin' },
  ] : [
    { label: 'Enseignant', value: teacherName(form.teacherId) }, { label: 'Formation annuelle', value: offeringName(form.offeringId) },
    { label: 'Groupe', value: groupName(form.groupId) }, { label: 'Matière du programme', value: componentName(form.componentId) },
    { label: 'Début', value: form.validFrom }, { label: 'Fin', value: form.validUntil || 'Sans date de fin' },
  ];
  const teacherSubjects = (teacherId: string) => [...new Set(directory.assignments
    .filter(assignment => assignment.teacherId === teacherId)
    .map(assignment => componentName(assignment.componentId)))];
  const filtered = directory.teachers.filter(teacher => `${teacher.name} ${teacher.employeeNumber} ${teacherSubjects(teacher.id).join(' ')}`.toLocaleLowerCase('fr').includes(query.toLocaleLowerCase('fr')));
  return <div className="domain-workspace workspace-stack">
    <PageHeader
      eyebrow="RESSOURCES HUMAINES"
      title="Enseignants et affectations"
      description="Gestion des profils enseignants, compétences et attributions de cours par filière et groupe."
    >
      {directory.canManageProfiles && <button className="btn btn-primary" onClick={() => open({ kind: 'create_profile' })}>Créer un profil enseignant</button>}
      {directory.canManageAssignments && <button className={`btn ${directory.canManageProfiles ? 'btn-outline' : 'btn-primary'}`} onClick={() => open({ kind: 'create_assignment' })}>Nouvelle affectation</button>}
      {activeRole === ROLES.IT && portal.globalAccess && portal.perms.permissions.includes('user.manage') && (
        <Link className="btn btn-outline" href="/personnel/utilisateurs?role=ENS">Voir les connexions</Link>
      )}
    </PageHeader>
    {success && <p className="card" role="status">{success}</p>}
    {!directory.selectedYearId && <p className="restricted-box">Choisissez une année scolaire précise pour consulter et gérer ses affectations.</p>}
    <nav className="workspace-section-tabs" aria-label="Données enseignants"><button aria-pressed={section === 'teachers'} onClick={() => setSection('teachers')}>Enseignants ({directory.teachers.length})</button><button aria-pressed={section === 'assignments'} onClick={() => setSection('assignments')}>Affectations ({directory.assignments.length})</button></nav>
    {section === 'teachers' ? <DataPanel title="Annuaire des enseignants" meta={<span className="data-panel-title-count">{filtered.length} / {directory.teachers.length} enseignant(s)</span>}
      toolbar={<div className="panel-filter-grid"><label className="form-group">Rechercher un enseignant<input className="input" type="search" value={query} onChange={event => setQuery(event.target.value)} /></label></div>}
      footer={directory.canManageProfiles ? <Link href="/personnel">Ouvrir les dossiers du personnel pour créer ou modifier une identité</Link> : undefined}>
      <ResponsiveTable className="data-table"><thead><tr><th>Enseignant</th><th>Matières enseignées</th><th>Statut</th><th>Actions</th></tr></thead><tbody>{filtered.map(teacher => {
        const teacherAssignments = directory.assignments.filter(a => a.teacherId === teacher.id);
        const teacherAssignmentIds = new Set(teacherAssignments.map(a => a.id));
        const sessionCount = (portal.relationalSnapshot.tables.sessions || []).filter(
          s => (s.replacement_teacher_id || s.teacher_id) === teacher.id && s.status !== 'ANNULE',
        ).length;
        const teacherEvals = (portal.relationalSnapshot.tables.evaluations || []).filter(e =>
          teacherAssignmentIds.has(String(e.assignment_id)) && !e.cancelled_at,
        );
        const teacherEvalIds = new Set(teacherEvals.map(e => String(e.id)));
        const teacherCandidates = (portal.relationalSnapshot.tables.evaluation_candidates || []).filter(c =>
          teacherEvalIds.has(String(c.evaluation_id)),
        );
        const gradesByCand = new Map(
          (portal.relationalSnapshot.tables.grades || []).map(g => [String(g.candidate_id), g]),
        );
        const pendingCandidates = teacherCandidates.filter(c =>
          c.eligibility === 'ELIGIBLE' && !evaluationGradeIsComplete(gradesByCand.get(String(c.id))),
        );
        const latestAttempts = new Map<string, { attemptNumber: number; status: string }>();
        for (const attempt of portal.relationalSnapshot.tables.exam_attempts || []) {
          const candidateId = String(attempt.candidate_id);
          const attemptNumber = Number(attempt.attempt_number || 1);
          if (!latestAttempts.has(candidateId) || attemptNumber > latestAttempts.get(candidateId)!.attemptNumber) {
            latestAttempts.set(candidateId, { attemptNumber, status: String(attempt.status) });
          }
        }
        const pendingCopiesCount = pendingCandidates.filter(c =>
          ['REMISE', 'EXPIREE'].includes(latestAttempts.get(String(c.id))?.status || ''),
        ).length;

        const hasPortalAccount = (portal.relationalSnapshot.tables.accounts || []).some(
          acc => acc.person_id === teacher.personId && acc.active !== false && !acc.archived_at,
        );

        return <tr key={teacher.id}>
          <td>
            <strong>{teacher.name}</strong>
            <div className="cell-sub" style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 4 }}>
              <span>{teacherAssignments.length} affectation{teacherAssignments.length > 1 ? 's' : ''}</span>
              <span>· {sessionCount} séance{sessionCount > 1 ? 's' : ''}</span>
              {teacherEvals.length > 0 && <span>· {teacherEvals.length} épreuve{teacherEvals.length > 1 ? 's' : ''}</span>}
              <span className={`pill ${hasPortalAccount ? 'pill-success' : 'pill-warning'}`} style={{ fontSize: '0.75rem', padding: '1px 6px' }}>
                {hasPortalAccount ? 'Compte portail actif' : teacher.requiresPersonalEmail ? 'E-mail à renseigner' : 'Compte à activer'}
              </span>
              {pendingCopiesCount > 0 && (
                <span className="pill pill-warning" style={{ fontSize: '0.75rem', padding: '1px 6px' }}>
                  {pendingCopiesCount} copie{pendingCopiesCount > 1 ? 's' : ''} en ligne à corriger
                </span>
              )}
              {pendingCandidates.length > pendingCopiesCount && <span>{pendingCandidates.length - pendingCopiesCount} résultat(s) à renseigner</span>}
            </div>
          </td><td>{teacherSubjects(teacher.id).join(', ') || 'Aucune matière affectée'}</td><td>{teacher.active ? 'Actif' : 'Inactif'}</td><td><div className="btn-group">
            {directory.canManageProfiles && (!hasPortalAccount || teacher.requiresPersonalEmail) && (
              <button className="btn btn-sm btn-primary" onClick={() => open({ kind: 'configure_access', teacher }, teacher.id)}>
                Configurer accès
              </button>
            )}
            {directory.canManageProfiles && <button className="btn btn-sm btn-outline" onClick={() => open({ kind: 'set_active', teacher })}>{teacher.active ? 'Désactiver' : 'Activer'}</button>}
            {directory.canManageAssignments && teacher.active && <button className="btn btn-sm btn-outline" onClick={() => open({ kind: 'create_assignment' }, teacher.id)}>Affecter</button>}
          </div></td></tr>;
      })}{!filtered.length && <tr><td colSpan={4}>Aucun enseignant pour cette recherche.</td></tr>}</tbody></ResponsiveTable>
    </DataPanel> : <DataPanel title="Affectations pédagogiques" meta={<span className="data-panel-title-count">{directory.assignments.length} affectation(s)</span>}><ResponsiveTable className="data-table"><thead><tr><th>Enseignant</th><th>Groupe et formation</th><th>Matière</th><th>Dates</th><th>Actions</th></tr></thead><tbody>{directory.assignments.map(assignment => {
      const assignmentSessions = (portal.relationalSnapshot.tables.sessions || []).filter(
        s => s.assignment_id === assignment.id,
      ).length;
      const assignmentEvals = (portal.relationalSnapshot.tables.evaluations || []).filter(
        e => e.assignment_id === assignment.id && !e.cancelled_at,
      ).length;

      return <tr key={assignment.id}>
        <td>{teacherName(assignment.teacherId)}</td>
        <td>
          <strong>{groupName(assignment.groupId)}</strong>
          <div className="cell-sub">{offeringName(assignment.offeringId)}</div>
          <div className="cell-sub" style={{ display: 'flex', gap: 6, marginTop: 4 }}>
            <Link href="/academique/emploi-du-temps" style={{ fontSize: '0.8rem' }}>{assignmentSessions} séance{assignmentSessions > 1 ? 's' : ''} →</Link>
            <span>·</span>
            <Link href="/academique/evaluations" style={{ fontSize: '0.8rem' }}>{assignmentEvals} épreuve{assignmentEvals > 1 ? 's' : ''} →</Link>
          </div>
        </td>
        <td>{componentName(assignment.componentId)}</td>
        <td>{assignment.validFrom} → {assignment.validUntil || 'Sans date de fin'}</td>
        <td>{directory.canManageAssignments && <button className="btn btn-sm btn-outline" onClick={() => open({ kind: 'end_assignment', assignment })}>Terminer l’affectation</button>}</td>
      </tr>;
    })}{!directory.assignments.length && <tr><td colSpan={5}>Aucune affectation dans cette année et ce périmètre.</td></tr>}</tbody></ResponsiveTable></DataPanel>}
    {operation && <WorkPage busy={saving} title={title} onClose={() => setOperation(null)}><ReviewedForm busy={saving} error={saveError}
      confirmLabel={`Confirmer : ${title.toLocaleLowerCase('fr')}`} fields={fields} consequence={consequence}
      validate={() => (operation.kind === 'create_profile' || operation.kind === 'configure_access') && !teacherPersonalEmailSchema.safeParse(form.personalEmail).success ? 'Indiquez un e-mail personnel valide, différent du compte ESCEN.' : operation.kind === 'create_assignment' && form.validUntil && form.validUntil < form.validFrom ? 'La date de fin ne peut pas précéder la date de début.' : null}
      onConfirm={event => {
        event.preventDefault(); setSaving(true); setSaveError('');
        const common = { revision: directory.revision, reason: effectiveReason };
        const command: TeacherCommand = operation.kind === 'create_profile' ? { ...common, action: 'create_profile', staffId: form.staffId, specialty: '', personalEmail: form.personalEmail }
          : operation.kind === 'configure_access' ? { ...common, action: 'configure_access', teacherId: operation.teacher.id, personalEmail: form.personalEmail }
          : operation.kind === 'set_active' ? { ...common, action: 'set_active', teacherId: operation.teacher.id, active: !operation.teacher.active }
              : operation.kind === 'end_assignment' ? { ...common, action: 'end_assignment', assignmentId: operation.assignment.id, endOn: form.endOn }
                : { ...common, action: 'create_assignment', teacherId: form.teacherId, offeringId: form.offeringId, groupId: form.groupId, componentId: form.componentId, validFrom: form.validFrom, validUntil: form.validUntil || null };
        void manageTeacher(activeRole, command).then(result => {
          setOperation(null);
          setSuccess(operation.kind === 'create_assignment'
            ? 'Affectation enregistrée et notification préparée pour l’enseignant.'
            : (operation.kind === 'create_profile' || operation.kind === 'configure_access') ? `Profil enseignant mis à jour. ${teacherAccessMessage(result.digitalAccess)}` : 'Enregistrement effectué. L’historique est conservé.');
          setReload(value => value + 1);
          portal.refreshCampus();
        }).catch(cause => setSaveError(cause instanceof Error ? cause.message : 'Enregistrement impossible.')).finally(() => setSaving(false));
      }}>
      {operation.kind === 'create_profile' && <label className="form-group">Membre du personnel<select className="select-input" required value={form.staffId} onChange={event => setForm({ ...form, staffId: event.target.value, personalEmail: directory.staff.find(row => row.id === event.target.value)?.personalEmail || '' })}><option value="">Choisir un dossier existant</option>{directory.staff.map(member => <option key={member.id} value={member.id}>{member.name}</option>)}</select></label>}
      {operation.kind === 'set_active' && <p>{operation.teacher.name} : {operation.teacher.active ? 'Actif → Inactif' : 'Inactif → Actif'}</p>}
      {(operation.kind === 'create_profile' || operation.kind === 'configure_access') && <label className="form-group">E-mail personnel<input className="input" aria-label="E-mail personnel" type="email" required maxLength={254} value={form.personalEmail} onChange={event => setForm({ ...form, personalEmail: event.target.value })} /><span className="cell-sub">Les accès Microsoft 365 et au portail enseignant seront envoyés à cette adresse.</span></label>}
      {operation.kind === 'create_assignment' && <div className="form-grid">
        <div className="form-group">
          <label className="form-label" htmlFor="teachers-assign-teacher-select">Enseignant</label>
          <input
            type="search"
            aria-label="Rechercher un enseignant pour l’affectation"
            className="input mb-1"
            placeholder="Rechercher un enseignant par nom…"
            value={teacherModalQuery}
            onChange={event => {
              const nextQuery = event.target.value;
              setTeacherModalQuery(nextQuery);
              const norm = normalizeSearch(nextQuery);
              if (norm) {
                const match = directory.teachers.find(t => t.active && normalizeSearch(t.name).includes(norm));
                if (match) setForm(prev => ({ ...prev, teacherId: match.id }));
              }
            }}
          />
          <select id="teachers-assign-teacher-select" aria-label="Enseignant" className="select-input" required value={form.teacherId} onChange={event => setForm({ ...form, teacherId: event.target.value })}><option value="">Choisir un enseignant actif</option>{directory.teachers.filter(teacher => teacher.active && (!normalizeSearch(teacherModalQuery) || teacher.id === form.teacherId || normalizeSearch(teacher.name).includes(normalizeSearch(teacherModalQuery)))).map(teacher => <option key={teacher.id} value={teacher.id}>{teacher.name}</option>)}</select>
        </div>
        <label className="form-group">Formation annuelle<select className="select-input" required value={form.offeringId} onChange={event => {
          const nextOfferingId = event.target.value;
          const matchingGroups = directory.groups.filter(group => group.offeringIds.includes(nextOfferingId));
          setSubjectModalQuery('');
          setForm({ ...form, offeringId: nextOfferingId, groupId: matchingGroups.length === 1 ? matchingGroups[0].id : '', componentId: '' });
        }}><option value="">Choisir une formation</option>{directory.offerings.map(row => <option key={row.id} value={row.id}>{row.label}</option>)}</select></label>
        <label className="form-group">Groupe<select className="select-input" required disabled={!offering} value={form.groupId} onChange={event => setForm({ ...form, groupId: event.target.value })}><option value="">Choisir un groupe rattaché</option>{directory.groups.filter(group => group.offeringIds.includes(form.offeringId)).map(group => <option key={group.id} value={group.id}>{group.label}</option>)}</select></label>
        <div className="form-group">
          <label className="form-label" htmlFor="teachers-assign-subject-select">Matière du programme</label>
          <input
            type="search"
            aria-label="Rechercher une matière du programme"
            className="input mb-1"
            placeholder="Rechercher une matière par nom ou code…"
            disabled={!offering}
            value={subjectModalQuery}
            onChange={event => {
              const nextQuery = event.target.value;
              setSubjectModalQuery(nextQuery);
              const norm = normalizeSearch(nextQuery);
              if (norm) {
                const match = directory.components.find(c => c.curriculumId === offering?.curriculumId && normalizeSearch(c.label).includes(norm));
                if (match) setForm(prev => ({ ...prev, componentId: match.id }));
              }
            }}
          />
          <select id="teachers-assign-subject-select" aria-label="Matière du programme" className="select-input" required disabled={!offering} value={form.componentId} onChange={event => setForm({ ...form, componentId: event.target.value })}><option value="">Choisir une matière de la maquette</option>{directory.components.filter(component => component.curriculumId === offering?.curriculumId && (!normalizeSearch(subjectModalQuery) || component.id === form.componentId || normalizeSearch(component.label).includes(normalizeSearch(subjectModalQuery)))).map(component => <option key={component.id} value={component.id}>{component.label}</option>)}</select>
        </div>
        <label className="form-group">Début de l’affectation<input className="input" type="date" required value={form.validFrom} onChange={event => setForm({ ...form, validFrom: event.target.value })} /></label>
        <label className="form-group">Fin prévue (facultative)<input className="input" type="date" min={form.validFrom} value={form.validUntil} onChange={event => setForm({ ...form, validUntil: event.target.value })} /></label>
      </div>}
      {operation.kind === 'end_assignment' && <label className="form-group">Fin de l’affectation<input className="input" type="date" required min={operation.assignment.validFrom} max={operation.assignment.validUntil || undefined} value={form.endOn} onChange={event => setForm({ ...form, endOn: event.target.value })} /></label>}
      <DrawerActions><DrawerCloseButton className="btn btn-outline" disabled={saving}>Annuler</DrawerCloseButton><button className="btn btn-primary">Vérifier les informations</button></DrawerActions>
    </ReviewedForm></WorkPage>}
  </div>;
}
