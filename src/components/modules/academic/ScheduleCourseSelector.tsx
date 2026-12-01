'use client';
import { useState } from 'react';
import Link from 'next/link';
import type { ScheduleDirectory } from '@/types/scheduleManagement';
import SearchableSelect from '@/components/ui/SearchableSelect';

export default function ScheduleCourseSelector({ directory, assignmentId, initialGroupId = '', initialComponentId = '', canAssign, onChange, onAssign }: {
  directory: ScheduleDirectory; assignmentId: string; initialGroupId?: string; initialComponentId?: string; canAssign: boolean;
  onChange: (id: string) => void; onAssign: (context: { groupId: string; offeringId: string; componentId: string }) => void;
}) {
  const selected = directory.assignments.find(row => row.id === assignmentId);
  const initialComponent = directory.components.find(row => row.id === initialComponentId);
  const relatedGroups = initialComponent ? directory.groups.filter(group => group.offeringIds.some(id => directory.offerings.some(offering => offering.id === id && offering.curriculumId === initialComponent.curriculumId))) : [];
  const [groupId, setGroupId] = useState(selected?.groupId || initialGroupId || (relatedGroups.length === 1 ? relatedGroups[0].id : ''));
  const [componentId, setComponent] = useState(selected?.componentId || initialComponentId);
  const group = directory.groups.find(row => row.id === groupId);
  const offerings = directory.offerings.filter(row => group?.offeringIds.includes(row.id));
  const components = directory.components.filter(row => offerings.some(o => o.curriculumId === row.curriculumId));
  const component = components.find(row => row.id === componentId);
  const offering = (component ? offerings.find(row => row.curriculumId === component.curriculumId) : undefined)
    || offerings.find(row => directory.components.some(c => c.curriculumId === row.curriculumId))
    || offerings[0];
  const assignments = directory.assignments.filter(row => row.groupId === groupId && (!offering || row.offeringId === offering.id || offerings.some(o => o.id === row.offeringId)) && row.componentId === component?.id && directory.teachers.some(teacher => teacher.id === row.teacherId && teacher.active));
  const createSubjectHref = `/academique/referentiel?${new URLSearchParams({
    collection: 'subjects',
    action: 'create',
    retour: 'emploi-du-temps',
    ...(groupId ? { groupe: groupId } : {}),
    ...(offering?.curriculumId ? { curriculum: offering.curriculumId } : {}),
  }).toString()}`;

  return (
    <fieldset>
      <legend>Cours à programmer</legend>
      <div className="form-grid">
        <div className="form-group">
          <label className="form-label" htmlFor="schedule-single-group-select">Groupe du cours</label>
          <SearchableSelect
            id="schedule-single-group-select"
            label="Groupe du cours"
            required
            placeholder="Choisir un groupe"
            searchPlaceholder="Rechercher une classe ou un groupe…"
            value={groupId}
            options={directory.groups.map(row => ({ value: row.id, label: row.label }))}
            onChange={nextGroupId => {
              setGroupId(nextGroupId);
              setComponent('');
              onChange('');
            }}
          />
        </div>
        <div className="form-group">
          <label className="form-label" htmlFor="schedule-single-subject-select">Matière du cours</label>
          <SearchableSelect
            id="schedule-single-subject-select"
            label="Matière du cours"
            required
            disabled={!group}
            placeholder={group ? 'Choisir une matière' : 'Sélectionnez d’abord un groupe'}
            searchPlaceholder="Rechercher par nom ou code…"
            value={component?.id || ''}
            options={components.map(row => ({ value: row.id, label: row.label }))}
            onChange={nextCompId => {
              setComponent(nextCompId);
              const nextAss = directory.assignments.filter(row => row.groupId === groupId && row.componentId === nextCompId && directory.teachers.some(t => t.id === row.teacherId && t.active));
              onChange(nextAss.length === 1 ? nextAss[0].id : '');
            }}
          />
          {group && (
            <div className="mt-1">
              <Link className="btn btn-sm btn-outline" href={createSubjectHref}>
                + Créer une matière
              </Link>
            </div>
          )}
        </div>
      </div>
      {group && !components.length && (
        <p className="cell-sub">
          Aucune matière disponible pour ce groupe. <Link href="/academique/filieres">Compléter le programme</Link> ou <Link href="/academique/referentiel?collection=group_offerings">rattacher le groupe à une formation</Link>.
        </p>
      )}
      <div className="form-group">
        <label className="form-label" htmlFor="schedule-single-teacher-select">Enseignant du cours</label>
        <SearchableSelect
          id="schedule-single-teacher-select"
          label="Enseignant du cours"
          required
          disabled={!component || !assignments.length}
          placeholder={!component ? 'Sélectionnez d’abord une matière' : assignments.length ? 'Choisir l’enseignant' : 'Aucun enseignant affecté'}
          searchPlaceholder="Rechercher un enseignant…"
          value={assignmentId}
          options={assignments.map(row => ({
            value: row.id,
            label: directory.teachers.find(teacher => teacher.id === row.teacherId)?.name || 'Enseignant',
            meta: `du ${row.validFrom}${row.validUntil ? ` au ${row.validUntil}` : ''}`,
          }))}
          onChange={onChange}
        />
      </div>
      {component && !assignments.length && (
        <div className="btn-group">
          <span className="cell-sub">Aucun enseignant n’est encore affecté à cette matière pour ce groupe.</span>
          {offering && canAssign && (
            <button type="button" className="btn btn-sm btn-outline" onClick={() => onAssign({ groupId, offeringId: offering.id, componentId: component.id })}>
              Affecter un enseignant ici
            </button>
          )}
        </div>
      )}
      {!directory.groups.length && (
        <p className="cell-sub">
          Aucun groupe disponible. <Link href="/academique/referentiel?collection=groups">Créer une classe / un groupe</Link>.
        </p>
      )}
    </fieldset>
  );
}
