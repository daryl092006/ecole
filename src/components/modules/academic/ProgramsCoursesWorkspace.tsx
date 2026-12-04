'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePortal } from '@/hooks/usePortal';
import WorkPage from '@/components/ui/WorkPage';
import PageHeader from '@/components/ui/PageHeader';
import DataPanel from '@/components/ui/DataPanel';
import SecondaryDetails from '@/components/ui/SecondaryDetails';
import ResponsiveTable from '@/components/ui/ResponsiveTable';
import ReferenceCrudWorkspace from './ReferenceCrudWorkspace';
import CourseAssignmentDialog from './CourseAssignmentDialog';
import { formatSubjectCode } from '@/services/resaoCodeService';
import { ROLES } from '@/types/permissions';
import { sessionParticipants } from '@/services/sessionParticipantsService';

export default function ProgramsCoursesWorkspace() {
  const portal = usePortal();
  const tables = portal.relationalSnapshot.tables;
  const teacherView = portal.activeRole === ROLES.ENS;
  const visibleAssignments = (tables.teaching_assignments || []).filter(row => !row.archived_at);
  const belongsToGroup = (componentId: string, id?: string) => !teacherView || visibleAssignments.some(a => a.group_id === id && a.component_id === componentId);
  const scheduledAssignmentIds = new Set(teacherView ? (tables.sessions || []).filter(s => !['ANNULE', 'REPORTE'].includes(String(s.status)))
    .flatMap(s => sessionParticipants(portal.relationalSnapshot, s).map(p => p.assignment_id)) : []);
  const [groupId, setGroupId] = useState('');
  const [semesterId, setSemesterId] = useState('');
  const [subjectQuery, setSubjectQuery] = useState('');
  const [task, setTask] = useState<{ collection: string; create?: boolean; editId?: string } | null>(null);
  const [assigning, setAssigning] = useState<{ groupId: string; offeringId: string; componentId: string } | null>(null);
  const refreshedEmptySemesters = useRef(false);
  const refreshedSem5 = useRef(false);
  const canEdit = portal.globalAccess && portal.perms.permissions.includes('academic.structure.manage');
  const canAssign = portal.perms.permissions.includes('academic.assignment.manage');
  const canSchedule = portal.perms.permissions.includes('schedule.create');
  const year = portal.academicYearContext?.years.find(row => row.id === portal.academicYearContext?.selectedYearId);

  useEffect(() => {
    const hasV2 = (tables.curricula || []).some(row => !row.archived_at && Number(row.version) >= 2);
    if (!refreshedEmptySemesters.current && (!(tables.curriculum_semesters || []).length || (year?.name === '2026-2027' && !hasV2))) {
      refreshedEmptySemesters.current = true;
      portal.refreshCampus();
    }
  }, [tables.curriculum_semesters, tables.curricula, year?.name, portal]);

  useEffect(() => {
    const hasSem5 = (tables.curriculum_semesters || []).some(row => !row.archived_at && row.name === 'Semestre 5');
    if (!refreshedSem5.current && year?.name === '2026-2027' && !hasSem5) {
      refreshedSem5.current = true;
      portal.refreshCampus();
    }
  }, [tables.curriculum_semesters, year?.name, portal]);

  const yearGroups = (tables.groups || []).filter(row => !row.archived_at && (!year || row.academic_year_id === year.id)
    && (!teacherView || visibleAssignments.some(a => a.group_id === row.id)));
  const programs = (tables.programs || []).filter(row => !row.archived_at && row.active !== false);
  const allCurricula = (tables.curricula || []).filter(row => !row.archived_at && row.status !== 'ARCHIVED');

  const groupOptions = yearGroups.length > 0
    ? yearGroups.map(grp => {
        const lvl = (tables.levels || []).find(l => l.id === grp.level_id);
        const grpOfferingIds = new Set(
          (tables.group_offerings || [])
            .filter(row => !row.archived_at && row.group_id === grp.id
              && (!teacherView || visibleAssignments.some(a => a.group_id === grp.id && a.offering_id === row.offering_id)))
            .map(row => String(row.offering_id))
        );
        const grpOfferings = (tables.academic_offerings || []).filter(row => !row.archived_at && grpOfferingIds.has(row.id));
        const candidateCurricula = allCurricula.filter(c => grpOfferings.some(o => o.curriculum_id === c.id));
        const bestCurriculum =
          candidateCurricula.find(c => (tables.curriculum_components || []).some(comp => !comp.archived_at && comp.curriculum_id === c.id)) ||
          candidateCurricula.find(c => (tables.curriculum_semesters || []).some(sem => !sem.archived_at && sem.curriculum_id === c.id)) ||
          candidateCurricula[0] ||
          (!teacherView ? allCurricula.find(c => c.level_id === grp.level_id) : undefined);
        const rawName = String(grp.name);
        const suffix =
          lvl &&
          !rawName.toLowerCase().includes(String(lvl.code || '').toLowerCase()) &&
          !rawName.toLowerCase().includes(String(lvl.name || '').toLowerCase())
            ? ` (${String(lvl.name)})`
            : '';
        return {
          id: String(grp.id),
          name: rawName,
          label: `${rawName}${suffix}`,
          level: lvl,
          curriculum: bestCurriculum,
          isRealGroup: true,
        };
      })
    : teacherView ? [] : [
        ...allCurricula.map(c => {
          const lvl = (tables.levels || []).find(l => l.id === c.level_id);
          const prog = programs.find(p => p.id === c.program_id);
          const singleForProgram = allCurricula.filter(other => other.program_id === c.program_id).length === 1;
          const id = singleForProgram && c.program_id ? String(c.program_id) : String(c.id);
          const name = [lvl?.name, prog?.name || c.name].filter(Boolean).join(' · ') || String(c.name || c.id);
          return {
            id,
            name,
            label: name,
            level: lvl,
            curriculum: c,
            isRealGroup: false,
          };
        }),
        ...programs
          .filter(p => !allCurricula.some(c => c.program_id === p.id))
          .map(p => ({
            id: String(p.id),
            name: String(p.name),
            label: String(p.name),
            level: undefined,
            curriculum: undefined,
            isRealGroup: false,
          })),
      ];

  const selectedOption = groupOptions.find(opt => opt.id === groupId || opt.curriculum?.id === groupId);
  const curriculum = selectedOption?.curriculum;
  const semesters = (tables.curriculum_semesters || [])
    .filter(row => !row.archived_at && row.curriculum_id === curriculum?.id)
    .sort((a, b) => Number(a.position) - Number(b.position));
  const effectiveSemesterId = semesterId || semesters[0]?.id || '';
  const showAllSemesters = effectiveSemesterId === 'ALL';
  const semester = semesters.find(row => row.id === effectiveSemesterId);
  const allCurriculumComponents = (tables.curriculum_components || []).filter(row => !row.archived_at && row.curriculum_id === curriculum?.id && belongsToGroup(row.id, selectedOption?.id));
  const components = allCurriculumComponents.filter(row => {
    if (showAllSemesters) return true;
    if (!semester) return false;
    if (!row.unit_id) return Number(semester.position) === 1 || semesters[0]?.id === semester.id;
    return tables.teaching_units?.some(unit => !unit.archived_at && unit.id === row.unit_id && unit.semester_id === semester.id);
  });
  const selectedLevel = selectedOption?.level || (tables.levels || []).find(row => row.id === curriculum?.level_id);
  const semLabel = (row: Record<string, unknown> | undefined) => {
    if (!row) return '';
    const raw = String(row.name || '');
    const code = String(selectedLevel?.code || '').toUpperCase();
    const rawPos = Number(selectedLevel?.position || 1);
    const levelPos = code === 'EM' || rawPos > 3 || rawPos < 1 ? 1 : rawPos;
    if (levelPos > 1 && /^Semestre [12]$/.test(raw)) {
      return `Semestre ${(levelPos - 1) * 2 + Number(row.position || 1)}`;
    }
    return raw;
  };
  const activeSemesterLabel = showAllSemesters ? 'Tous les semestres' : semester ? semLabel(semester) : '';
  const contextParts = [selectedOption?.name, selectedLevel?.name && !String(selectedOption?.name || '').includes(String(selectedLevel.name)) ? String(selectedLevel.name) : '', activeSemesterLabel].filter(Boolean);
  const context = contextParts.join(' · ');
  const editableProgram = canEdit && !!year && curriculum?.status === 'DRAFT';
  const unassigned = (tables.subjects || []).filter(subject => !subject.archived_at && !(tables.curriculum_components || []).some(component => !component.archived_at && component.subject_id === subject.id));
  const changed = () => { setTask(null); portal.refreshCampus(); };

  const selectGroup = (nextGroupId: string) => {
    setGroupId(nextGroupId);
    if (!nextGroupId) {
      setSemesterId('');
      return;
    }
    const opt = groupOptions.find(o => o.id === nextGroupId || o.curriculum?.id === nextGroupId);
    const nextSemesters = (tables.curriculum_semesters || [])
      .filter(row => !row.archived_at && row.curriculum_id === opt?.curriculum?.id)
      .sort((a, b) => Number(a.position) - Number(b.position));
    setSemesterId(nextSemesters[0]?.id || '');
  };

  const onlyGroupOption = groupOptions.length === 1 ? groupOptions[0] : undefined;
  const onlyGroupId = onlyGroupOption?.id || '';
  const onlyCurriculumId = onlyGroupOption?.curriculum?.id || '';

  useEffect(() => {
    if (!groupId && portal.perms.scope.ownDataOnly && onlyGroupId) {
      setGroupId(onlyGroupId);
      const nextSemesters = (tables.curriculum_semesters || [])
        .filter(row => !row.archived_at && row.curriculum_id === onlyCurriculumId)
        .sort((a, b) => Number(a.position) - Number(b.position));
      setSemesterId(nextSemesters.length > 1 ? 'ALL' : (nextSemesters[0]?.id || ''));
    }
  }, [groupId, portal.perms.scope.ownDataOnly, onlyGroupId, onlyCurriculumId, tables.curriculum_semesters]);

  const normalizedSubjectQuery = subjectQuery.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
  const componentRows = components.map(component => {
    const subject = tables.subjects?.find(row => row.id === component.subject_id && !row.archived_at);
    if (!subject) return null;
    const unit = tables.teaching_units?.find(u => u.id === component.unit_id && !u.archived_at);
    const compSem = semesters.find(s => s.id === unit?.semester_id);
    const code = formatSubjectCode(component.code || subject.code, subject.name, Number(compSem?.position) || undefined);
    const scheduleHref = canSchedule
      ? `/academique/emploi-du-temps?matiere=${encodeURIComponent(component.id)}${selectedOption?.isRealGroup ? `&groupe=${encodeURIComponent(selectedOption.id)}` : ''}`
      : '/academique/emploi-du-temps';
    const groupOffering = selectedOption?.isRealGroup
      ? (tables.academic_offerings || []).find(o => !o.archived_at && o.curriculum_id === curriculum?.id && (tables.group_offerings || []).some(go => !go.archived_at && go.group_id === selectedOption.id && go.offering_id === o.id))
      : undefined;
    const compAssignments = selectedOption?.isRealGroup
      ? (tables.teaching_assignments || []).filter(a => !a.archived_at && a.group_id === selectedOption.id && a.component_id === component.id)
      : [];
    const assignedTeacherNames = [...new Set(compAssignments.map(a => {
      const t = (tables.teachers || []).find(row => row.id === a.teacher_id);
      const s = t ? (tables.staff || []).find(row => row.id === t.staff_id) : undefined;
      const p = s ? (tables.people || []).find(row => row.id === s.person_id) : undefined;
      return p ? `${String(p.firstname || '').trim()} ${String(p.lastname || '').trim()}`.trim() : '';
    }).filter(Boolean))];
    return { component, subject, compSem, code, scheduleHref, groupOffering, assignedTeacherNames, scheduled: compAssignments.some(a => scheduledAssignmentIds.has(a.id)) };
  }).filter((row): row is NonNullable<typeof row> => Boolean(row));

  const visibleComponentRows = normalizedSubjectQuery
    ? componentRows.filter(row => {
        const hay = `${String(row.subject.name)} ${row.code || ''} ${row.assignedTeacherNames.join(' ')}`
          .normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
        return hay.includes(normalizedSubjectQuery);
      })
    : componentRows;

  const totalCredits = componentRows.reduce((sum, row) => sum + (Number(row.component.credits) || 0), 0);

  return <div className="domain-workspace workspace-stack">
    <PageHeader
      eyebrow="PÉDAGOGIE & PROGRAMMES"
      title="Programmes de cours et matières"
      description="Maquettes pédagogiques, unités d’enseignement et affectations par groupe et semestre."
    >
      {editableProgram && (
        <button type="button" className="btn btn-primary" onClick={() => { if (showAllSemesters && semesters[0]) setSemesterId(semesters[0].id); setTask({ collection: 'subjects', create: true }); }}>
          Ajouter une matière
        </button>
      )}
      {editableProgram && (
        <button type="button" className="btn btn-outline" onClick={() => setTask({ collection: 'curriculum_semesters', create: true })}>
          Ajouter un semestre
        </button>
      )}
      {editableProgram && semester && (
        <button type="button" className="btn btn-outline" onClick={() => setTask({ collection: 'curriculum_semesters', editId: semester.id })}>
          Modifier le semestre
        </button>
      )}
    </PageHeader>
    {!year && <p className="restricted-box">Choisissez une année scolaire précise avant d’ajouter ou de modifier des matières.</p>}

    <DataPanel
      title={selectedOption ? `${selectedOption.name}${activeSemesterLabel ? ` · ${activeSemesterLabel}` : ''}` : 'Sélection du programme'}
      description={
        selectedOption && (semester || showAllSemesters)
          ? `${componentRows.length} matière${componentRows.length > 1 ? 's' : ''}${totalCredits > 0 ? ` · ${totalCredits.toLocaleString('fr-FR')} crédit(s)` : ''}`
          : 'Choisissez un groupe puis un semestre pour consulter ou compléter les matières du programme.'
      }
      meta={
        curriculum ? (
          <span className={`pill ${curriculum.status === 'APPROVED' ? 'pill-success' : 'pill-default'}`}>
            {curriculum.status === 'APPROVED' ? 'Programme approuvé' : 'Maquette modifiable'}
          </span>
        ) : undefined
      }
      toolbar={
        <div className="panel-filter-grid">
          <label className="form-group">
            1. Groupe
            <select className="select-input" value={groupId} onChange={event => { selectGroup(event.target.value); setSubjectQuery(''); }}>
              <option value="">Choisir un groupe</option>
              {groupOptions.map(opt => (
                <option key={opt.id} value={opt.id}>{opt.label}</option>
              ))}
            </select>
          </label>
          <label className="form-group">
            2. Semestre
            <select className="select-input" disabled={!curriculum} value={semesterId} onChange={event => setSemesterId(event.target.value)}>
              <option value="">Choisir un semestre</option>
              {semesters.map(row => <option key={row.id} value={row.id}>{semLabel(row)}</option>)}
              {semesters.length > 1 && <option value="ALL">Tous les semestres ({allCurriculumComponents.length} matières)</option>}
            </select>
          </label>
          {(semester || showAllSemesters) && (semesterId || groupId) && (
            <label className="form-group">
              Rechercher
              <input
                type="search"
                className="input"
                placeholder="Matière, code ou enseignant…"
                value={subjectQuery}
                onChange={event => setSubjectQuery(event.target.value)}
              />
            </label>
          )}
        </div>
      }
      footer={
        (semester || showAllSemesters) && (semesterId || groupId)
          ? `${visibleComponentRows.length} sur ${componentRows.length} matière(s) affichée(s)`
          : `${groupOptions.length} groupe(s) disponible(s)`
      }
    >
      {!groupId ? (
        <div className="table-wrap">
          <ResponsiveTable className="data-table">
            <thead>
              <tr>
                <th>Classe / Groupe</th>
                <th>Niveau</th>
                <th>Matières</th>
                <th>Statut</th>
                <th style={{ textAlign: 'right' }}>Action</th>
              </tr>
            </thead>
            <tbody>
              {groupOptions.map(opt => {
                const count = opt.curriculum
                  ? (tables.curriculum_components || []).filter(c => !c.archived_at && c.curriculum_id === opt.curriculum?.id && belongsToGroup(c.id, opt.id)).length
                  : 0;
                return (
                  <tr key={opt.id} style={{ cursor: 'pointer' }} onClick={() => selectGroup(opt.id)}>
                    <td><strong>{opt.name}</strong></td>
                    <td>{opt.level ? String(opt.level.name) : <span className="cell-sub">—</span>}</td>
                    <td>
                      <span className={`pill ${count > 0 ? 'pill-info' : 'pill-default'}`}>
                        {count} matière{count > 1 ? 's' : ''}
                      </span>
                    </td>
                    <td>
                      {opt.curriculum ? (
                        <span className={`pill ${opt.curriculum.status === 'APPROVED' ? 'pill-success' : 'pill-default'}`}>
                          {opt.curriculum.status === 'APPROVED' ? 'Approuvé' : 'Brouillon'}
                        </span>
                      ) : (
                        <span className="cell-sub">Sans programme</span>
                      )}
                    </td>
                    <td style={{ textAlign: 'right' }}>
                      <button type="button" className="btn btn-sm btn-outline" onClick={e => { e.stopPropagation(); selectGroup(opt.id); }}>
                        Ouvrir
                      </button>
                    </td>
                  </tr>
                );
              })}
              {!groupOptions.length && (
                <tr><td colSpan={5} style={{ textAlign: 'center', padding: '32px' }}>Aucun groupe disponible pour cette année.</td></tr>
              )}
            </tbody>
          </ResponsiveTable>
        </div>
      ) : !curriculum ? (
        <p className="cell-sub">Aucun programme de cours n’est rattaché à ce groupe.</p>
      ) : !semesters.length ? (
        <p className="cell-sub">Ce programme ne contient pas encore de semestre.</p>
      ) : (
        <div className="table-wrap" role="region" aria-label="Matières du semestre">
          <ResponsiveTable className="data-table">
            <thead>
              <tr>
                <th>Matière</th>
                <th>Code</th>
                {showAllSemesters && <th>Semestre</th>}
                <th>Crédits</th>
                {selectedOption?.isRealGroup && <th>Enseignant</th>}
                <th style={{ textAlign: 'right' }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {visibleComponentRows.map(({ component, subject, compSem, code, scheduleHref, groupOffering, assignedTeacherNames, scheduled }) => (
                <tr key={component.id}>
                  <td><strong>{String(subject.name)}</strong>{teacherView && !scheduled && <div className="cell-sub">Aucune séance programmée</div>}</td>
                  <td><code>{code || '—'}</code></td>
                  {showAllSemesters && <td>{semLabel(compSem || semesters[0]) || 'Semestre 1'}</td>}
                  <td>{component.credits != null ? String(component.credits) : <span className="cell-sub">—</span>}</td>
                  {selectedOption?.isRealGroup && (
                    <td>{assignedTeacherNames.join(', ') || <span className="cell-sub">Non affecté</span>}</td>
                  )}
                  <td style={{ textAlign: 'right' }}>
                    <div className="btn-group" style={{ justifyContent: 'flex-end' }}>
                      {canEdit && year && (
                        <button type="button" className="btn btn-sm btn-outline" onClick={() => setTask({ collection: 'subjects', editId: subject.id })}>
                          Modifier la matière
                        </button>
                      )}
                      {selectedOption?.isRealGroup && groupOffering && canAssign && year && (
                        <button type="button" className="btn btn-sm btn-outline" onClick={() => setAssigning({ groupId: selectedOption.id, offeringId: String(groupOffering.id), componentId: String(component.id) })}>
                          {assignedTeacherNames.length ? 'Changer l’enseignant' : 'Affecter un enseignant'}
                        </button>
                      )}
                      {portal.perms.permissions.includes('schedule.view') && (
                        <Link className="btn btn-sm btn-outline" href={scheduleHref}>
                          {canSchedule ? 'Programmer un cours' : 'Voir l’emploi du temps'}
                        </Link>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
              {!visibleComponentRows.length && (
                <tr>
                  <td colSpan={(showAllSemesters ? 5 : 4) + (selectedOption?.isRealGroup ? 1 : 0)} style={{ textAlign: 'center', padding: '32px' }}>
                    {subjectQuery
                      ? `Aucune matière ne correspond à « ${subjectQuery} ».`
                      : 'Aucune matière dans ce semestre. Ajoutez la première matière pour préparer les cours.'}
                  </td>
                </tr>
              )}
            </tbody>
          </ResponsiveTable>
        </div>
      )}
    </DataPanel>

    {canEdit && unassigned.length > 0 && (
      <SecondaryDetails title={`Matières sans semestre associé (${unassigned.length})`}>
        <p className="cell-sub">Ces matières sont conservées dans le catalogue, sans semestre associé.</p>
        <div className="schedule-secondary-list">
          {unassigned.map(subject => (
            <p key={subject.id} style={{ margin: 0 }}>
              <strong>{String(subject.name)}</strong> · <code>{formatSubjectCode(subject.code, subject.name) || '—'}</code>
            </p>
          ))}
        </div>
      </SecondaryDetails>
    )}
    {task && <WorkPage title={`${task.collection === 'subjects' ? 'Matière' : 'Semestre'} · ${context}`} onClose={() => setTask(null)}>
      <ReferenceCrudWorkspace section="acad_program" setup={{ collection: task.collection, yearId: year?.id || '', yearName: year?.name || '', createOnLoad: task.create ?? false, editId: task.editId,
        contextValues: task.collection === 'curriculum_semesters' ? { curriculum_id: curriculum?.id || '' } : task.create && task.collection === 'subjects' ? { semester_id: semester?.id || semesters[0]?.id || '' } : undefined,
        onSaved: changed, onCancel: () => setTask(null), onDone: () => setTask(null), onChoose: collection => setTask({ collection }) }} />
    </WorkPage>}
    {assigning && <CourseAssignmentDialog {...assigning} onClose={() => setAssigning(null)} onSaved={async () => { setAssigning(null); portal.refreshCampus(); }} />}
  </div>;
}
