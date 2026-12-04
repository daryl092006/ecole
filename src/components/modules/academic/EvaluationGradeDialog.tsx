'use client';
import SecondaryDetails from '@/components/ui/SecondaryDetails';
import { DrawerCloseButton, useDrawer } from '@/components/ui/DetailDrawer';
import { useEffect, useRef, useState } from 'react';
import { usePortal } from '@/hooks/usePortal';
import WorkPage from '@/components/ui/WorkPage';
import ResponsiveTable from '@/components/ui/ResponsiveTable';
import WorkflowStepper from '@/components/ui/WorkflowStepper';
import IconButton from '@/components/ui/IconButton';
import LoadingState from '@/components/ui/LoadingState';
import ReviewedForm from '@/components/ui/ReviewedForm';
import DrawerActions from '@/components/ui/DrawerActions';
import { downloadCsv } from '@/utils/csv';
import { manageEvaluation } from '@/services/remoteCampusService';
import { connectedRecordName } from '@/services/connectedRecordDisplayService';
import {
  evaluationCandidateStatusLabel,
  evaluationGradeIsComplete,
  evaluationGradeNoteLabel,
  evaluationGradeValue,
} from '@/services/evaluationGradePolicy';
import type { DatabaseRow } from '@/types/persistence';
import type { GradeWorkflowStatus } from '@/types/academic';
import PersistentExamCopies from './PersistentExamCopies';

const STEPS = [
  { id: 'BROUILLON', label: 'Programmée', owner: 'Enseignant / Administration' },
  { id: 'SAISIES', label: 'Saisie', owner: 'Enseignant correcteur' },
  { id: 'SOUMISES', label: 'Soumission', owner: 'Enseignant correcteur' },
  { id: 'A_CONTROLER', label: 'Contrôle', owner: 'Direction académique' },
  { id: 'VALIDEES', label: 'Validation', owner: 'Direction académique' },
  { id: 'PUBLIEES', label: 'Publication', owner: 'Résultats officiels' },
];

function formatWorkflowStatusLabel(st: unknown): string {
  if (st === 'BROUILLON') return 'Programmée / À saisir';
  if (st === 'SAISIES') return 'Saisie en cours';
  if (st === 'SOUMISES') return 'Notes soumises';
  if (st === 'A_CONTROLER') return 'À contrôler';
  if (st === 'VALIDEES') return 'Notes validées';
  if (st === 'PUBLIEES') return 'Résultats publiés';
  return String(st || '');
}

export default function EvaluationGradeDialog({
  evaluationId,
  evaluationIds,
  onClose,
}: {
  evaluationId: string;
  evaluationIds?: string[];
  onClose: () => void;
}) {
  const portal = usePortal();
  const availableIds = evaluationIds?.length ? evaluationIds : [evaluationId];
  const [selectedEvaluationId, setSelectedEvaluationId] = useState(evaluationId);
  const evaluation = portal.relationalSnapshot.tables.evaluations?.find(row => row.id === selectedEvaluationId);
  const evalContextLabel = (() => {
    if (!evaluation) return 'Évaluation introuvable';
    const tables = portal.relationalSnapshot.tables;
    const assign = (tables.teaching_assignments || []).find(a => String(a.id) === String(evaluation.assignment_id));
    const compId = evaluation.component_id || assign?.component_id;
    const comp = (tables.curriculum_components || []).find(c => String(c.id) === String(compId));
    const subj = comp && (tables.subjects || []).find(s => String(s.id) === String(comp.subject_id));
    const groupId = evaluation.group_id || assign?.group_id;
    const group = groupId ? (tables.groups || []).find(g => String(g.id) === String(groupId)) : undefined;
    const evalName = String(evaluation.name || 'Évaluation');
    const subjName = subj ? String(subj.name || subj.code || '') : '';
    const groupName = group ? String(group.name || '') : '';
    const baseTitle = subjName && !evalName.toLocaleLowerCase('fr').includes(subjName.toLocaleLowerCase('fr'))
      ? `${subjName} · ${evalName}`
      : evalName;
    return groupName ? `Notes · ${baseTitle} (${groupName})` : `Notes · ${baseTitle}`;
  })();
  const [busy, setBusy] = useState(false);
  return <WorkPage title={evalContextLabel} onClose={onClose} busy={busy}>
    {availableIds.length > 1 && (
      <div className="filter-bar mb-2">
        <label className="form-group">
          Offre de formation à corriger
          <select
            aria-label="Offre de formation à corriger"
            className="select-input"
            disabled={busy}
            value={selectedEvaluationId}
            onChange={e => setSelectedEvaluationId(e.target.value)}
          >
            {availableIds.map(id => {
              const ev = portal.relationalSnapshot.tables.evaluations?.find(row => row.id === id);
              const off = portal.relationalSnapshot.tables.academic_offerings?.find(row => row.id === ev?.offering_id);
              const offLabel = off ? connectedRecordName('academic_offerings', off, portal.relationalSnapshot) : id;
              const candCount = (portal.relationalSnapshot.tables.evaluation_candidates || []).filter(c => c.evaluation_id === id).length;
              return (
                <option key={id} value={id}>
                  {offLabel} ({candCount} candidat{candCount > 1 ? 's' : ''} · {formatWorkflowStatusLabel(ev?.status)})
                </option>
              );
            })}
          </select>
        </label>
      </div>
    )}
    {evaluation ? <EvaluationGrades key={selectedEvaluationId} evaluationId={selectedEvaluationId} busy={busy} setBusy={setBusy} /> : <p>L’évaluation demandée est introuvable.</p>}
  </WorkPage>;
}

function EvaluationGrades({ evaluationId, busy, setBusy }: { evaluationId: string; busy: boolean; setBusy: (busy: boolean) => void }) {
  const portal = usePortal();
  const drawer = useDrawer();
  const snapshot = portal.relationalSnapshot;
  const evaluation = snapshot.tables.evaluations!.find(e => e.id === evaluationId)!;
  const revision = useRef(snapshot.revision);
  useEffect(() => { revision.current = Math.max(revision.current, snapshot.revision); }, [snapshot.revision]);
  const candidates = (snapshot.tables.evaluation_candidates || []).filter(c => c.evaluation_id === evaluationId);
  const grades = snapshot.tables.grades || [];
  const gradeMap = new Map<string, DatabaseRow>();
  for (const g of grades) gradeMap.set(String(g.candidate_id), g);

  const transitions = (snapshot.tables.evaluation_transitions || [])
    .filter(t => t.evaluation_id === evaluationId)
    .sort((a, b) => String(b.happened_at || '').localeCompare(String(a.happened_at || '')));

  const candidateGradeIds = new Set(candidates.map(c => gradeMap.get(String(c.id))?.id).filter(Boolean));
  const revisions = (snapshot.tables.grade_revisions || []).filter(r => candidateGradeIds.has(String(r.grade_id)));

  const [inputGrades, setInputGrades] = useState<Record<string, { value: string; absence: string }>>(() => {
    const map: Record<string, { value: string; absence: string }> = {};
    for (const c of candidates) {
      const g = gradeMap.get(String(c.id));
      const lastAttempt = snapshot.tables.exam_attempts?.filter(attempt => attempt.candidate_id === c.id).sort((a, b) => Number(b.attempt_number) - Number(a.attempt_number))[0];
      const blankCopy = !g?.absence_status && g?.value == null && lastAttempt && ['REMISE', 'EXPIREE'].includes(String(lastAttempt.status)) && lastAttempt.completion_status === 'NON_TRAITE';
      const value = blankCopy ? 0 : evaluationGradeValue(g);
      map[String(c.id)] = {
        value: value != null ? String(value) : '',
        absence: blankCopy ? 'NON_TRAITE' : g?.absence_status && g.absence_status !== 'PRESENT' ? String(g.absence_status) : '',
      };
    }
    return map;
  });

  const [pendingTransition, setPendingTransition] = useState<GradeWorkflowStatus | null>(null);
  const confirmPanelRef = useRef<HTMLDivElement>(null);
  const feedbackRef = useRef<HTMLDivElement>(null);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [returnOpen, setReturnOpen] = useState(false);
  const [returnReason, setReturnReason] = useState('');
  const [correctingGradeId, setCorrectingGradeId] = useState<string | null>(null);

  useEffect(() => {
    if (pendingTransition || correctingGradeId || returnOpen) {
      confirmPanelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, [pendingTransition, correctingGradeId, returnOpen]);

  useEffect(() => {
    if (error || success) {
      feedbackRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [error, success]);
  const [correctionValue, setCorrectionValue] = useState('');
  const [correctionReason, setCorrectionReason] = useState('');
  const [copyCandidateId, setCopyCandidateId] = useState('');
  const [candidateSearch, setCandidateSearch] = useState('');
  const copyCandidateIds = new Set((snapshot.tables.exam_attempts || []).filter(attempt => attempt.evaluation_id === evaluationId).map(attempt => String(attempt.candidate_id)));
  const delivery = (snapshot.tables.exam_deliveries || []).find(d => d.evaluation_id === evaluationId);
  const session = delivery && (snapshot.tables.sessions || []).find(s => s.id === delivery.session_id);
  const isPaper = session ? session.mode === 'PAPIER' : copyCandidateIds.size === 0;
  const evalAssignment = (snapshot.tables.teaching_assignments || []).find(a => String(a.id) === String(evaluation.assignment_id));
  const evalComponent = (snapshot.tables.curriculum_components || []).find(c => String(c.id) === String(evaluation.component_id || evalAssignment?.component_id || ''));
  const evalSubject = evalComponent && (snapshot.tables.subjects || []).find(s => String(s.id) === String(evalComponent.subject_id));
  const evalGroup = (snapshot.tables.groups || []).find(g => String(g.id) === String(evaluation.group_id || evalAssignment?.group_id || ''));
  const evalSubjectName = evalSubject ? String(evalSubject.name || evalSubject.code || '') : '';
  const evalGroupName = evalGroup ? String(evalGroup.name || '') : '';

  const status = evaluation.status as GradeWorkflowStatus;
  const canEnter = portal.perms.permissions.includes('grade.enter') && ['BROUILLON', 'SAISIES'].includes(status) && !evaluation.cancelled_at;
  const canSubmit = portal.perms.permissions.includes('grade.submit') && ['BROUILLON', 'SAISIES'].includes(status) && !evaluation.cancelled_at;
  const canReview = portal.perms.permissions.includes('grade.review');
  const canApprove = portal.perms.permissions.includes('grade.approve');
  const canPublish = portal.perms.permissions.includes('grade.publish');

  const payloadGrades = () => candidates.map(candidate => {
    const item = inputGrades[String(candidate.id)] || { value: '', absence: '' };
    const value = item.absence === 'NON_TRAITE' ? 0 : item.absence || !item.value.trim() ? null : Number(item.value);
    if (value !== null && (!Number.isFinite(value) || value < 0 || value > 20)) throw new Error('Chaque note doit être un nombre compris entre 0 et 20.');
    return { candidateId: String(candidate.id), value, absenceStatus: (item.absence || null) as 'ABSENT' | 'JUSTIFIE' | 'NON_TRAITE' | null };
  });
  const saveCurrentGrades = async (advance = false) => {
    const saved = await manageEvaluation(portal.activeRole, {
      action: 'enter_grades', evaluationId: evaluation.id, advanceToSaisies: advance,
      grades: payloadGrades(), revision: revision.current,
    });
    revision.current = saved.revision;
    drawer?.markSaved();
    return saved;
  };
  const summaryRows = candidates.map(candidate => canEnter ? inputGrades[String(candidate.id)] : {
    value: String(evaluationGradeValue(gradeMap.get(String(candidate.id))) ?? ''), absence: gradeMap.get(String(candidate.id))?.absence_status === 'PRESENT' ? '' : String(gradeMap.get(String(candidate.id))?.absence_status || ''),
  });
  const numericGrades = summaryRows.map(item => evaluationGradeValue(item ? { value: item.value, absence_status: item.absence } : null)).filter((value): value is number => value !== null);
  const absenceCount = summaryRows.filter(item => item && ['ABSENT', 'JUSTIFIE'].includes(item.absence)).length;
  const unprocessedCount = summaryRows.filter(item => item?.absence === 'NON_TRAITE').length;
  const pendingCorrectionCount = candidates.length - numericGrades.length - absenceCount;
  const allCandidatesHandled = candidates.length > 0 && pendingCorrectionCount === 0 && unprocessedCount === 0;
  const hasAnyDraftEntry = numericGrades.length > 0 || absenceCount > 0 || unprocessedCount > 0;
  const nextCandidate = canEnter && candidates.find(candidate => {
    const draft = inputGrades[String(candidate.id)];
    return !evaluationGradeIsComplete(draft ? { value: draft.value.trim() || null, absence_status: draft.absence } : null);
  });
  const validCorrection = correctionValue.trim() !== '' && Number.isFinite(Number(correctionValue)) && Number(correctionValue) >= 0 && Number(correctionValue) <= 20;
  const transitionLabels: Partial<Record<GradeWorkflowStatus, string>> = {
    SOUMISES: 'Confirmer la soumission des notes', A_CONTROLER: 'Confirmer la prise en contrôle',
    VALIDEES: 'Confirmer la validation des notes', PUBLIEES: 'Confirmer la publication des résultats',
  };
  const transitionConsequences: Partial<Record<GradeWorkflowStatus, string>> = {
    SOUMISES: 'Les notes saisies seront enregistrées puis transmises à la direction académique. Les absences (injustifiées ou justifiées) comptent comme traitées ; toute copie en attente de correction ou marquée non traitée bloque la soumission. La saisie sera verrouillée jusqu’à un éventuel retour à l’enseignant.',
    A_CONTROLER: 'Les notes passeront en contrôle académique. Elles ne seront pas encore publiées.',
    VALIDEES: 'Les notes seront validées par la direction académique. Leur publication reste une étape distincte.',
    PUBLIEES: 'Les résultats deviendront officiels et visibles par les étudiants autorisés. Toute correction ultérieure devra être motivée et tracée.',
  };

  const handleSaveGrades = async (advance = false) => {
    if (busy) return;
    setBusy(true);
    setError('');
    setSuccess('');
    try {
      const shouldAdvance = advance || (status === 'BROUILLON' && hasAnyDraftEntry);
      await saveCurrentGrades(shouldAdvance);

      portal.refreshCampus();
      setSuccess('Notes enregistrées avec succès.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur d’enregistrement des notes.');
    } finally {
      setBusy(false);
    }
  };

  const handleTransition = async (toStatus: GradeWorkflowStatus, reason?: string) => {
    if (busy) return;
    setBusy(true);
    setError('');
    setSuccess('');
    try {
      // Si on soumet, on s'assure d'abord d'enregistrer les notes actuelles
      let fromStatus = status;
      if (toStatus === 'SOUMISES' && canEnter) {
        const rows = payloadGrades();
        if (rows.some(row => row.absenceStatus === 'NON_TRAITE')) {
          throw new Error('Traitez toutes les copies marquées « non traitée » avant de soumettre les notes.');
        }
        if (!rows.length || rows.some(row => !evaluationGradeIsComplete({ value: row.value, absence_status: row.absenceStatus }))) {
          throw new Error('Renseignez une note ou un statut d’absence (injustifiée ou justifiée) pour chaque candidat.');
        }
        await saveCurrentGrades(status === 'BROUILLON');
        if (status === 'BROUILLON') fromStatus = 'SAISIES';
      }

      const saved = await manageEvaluation(portal.activeRole, {
        action: 'transition_workflow',
        evaluationId: evaluation.id,
        fromStatus,
        toStatus,
        reason: reason?.trim() || undefined,
        revision: revision.current,
      });
      revision.current = saved.revision;
      drawer?.markSaved();
      portal.refreshCampus();
      setPendingTransition(null);
      setReturnOpen(false);
      setReturnReason('');
      setSuccess(`Statut mis à jour : ${formatWorkflowStatusLabel(toStatus)}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur lors du changement d’état.');
    } finally {
      setBusy(false);
    }
  };

  const handleCorrectGradeSubmit = async (gradeId: string) => {
    if (busy || !validCorrection) return;
    setBusy(true);
    setError('');
    setSuccess('');
    try {
      const val = Number(correctionValue);
      if (!correctionValue.trim() || !Number.isFinite(val) || val < 0 || val > 20) {
        throw new Error('La note doit être comprise entre 0 et 20.');
      }
      const saved = await manageEvaluation(portal.activeRole, {
        action: 'correct_grade',
        gradeId,
        newValue: val,
        reason: correctionReason.trim() || 'Correction de note publiée',
        revision: revision.current,
      });
      revision.current = saved.revision;
      drawer?.markSaved();
      portal.refreshCampus();
      setCorrectingGradeId(null);
      setCorrectionValue('');
      setCorrectionReason('');
      setSuccess('Correction enregistrée avec succès dans l’historique des révisions.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur lors de la correction.');
    } finally {
      setBusy(false);
    }
  };

  return (
      <div className="evaluation-grade-workspace">
        {busy && !pendingTransition && !correctingGradeId && <LoadingState compact label="Enregistrement en cours…" />}
        <section className="workspace-context-panel" aria-label="Étapes de validation des notes">
          <WorkflowStepper steps={STEPS} currentStep={status} title="Cycle d’évaluation" />
        </section>

        <div className="kpi-grid kpi-grid-3 mb-2">
          <div className="kpi-card">
            <span className="kpi-label">{isPaper ? 'Copies papier notées' : 'Copies corrigées (notées)'}</span>
            <strong className="kpi-value">{numericGrades.length - unprocessedCount} / {candidates.length}</strong>
            {numericGrades.length > 0 && (
              <span className="cell-sub">
                {unprocessedCount ? 'Moyenne provisoire' : 'Moy.'} {(numericGrades.reduce((sum, v) => sum + v, 0) / numericGrades.length).toLocaleString('fr-FR', { maximumFractionDigits: 2 })} / 20 · Min {Math.min(...numericGrades).toLocaleString('fr-FR', { maximumFractionDigits: 2 })} · Max {Math.max(...numericGrades).toLocaleString('fr-FR', { maximumFractionDigits: 2 })}
              </span>
            )}
          </div>
          <div className="kpi-card">
            <span className="kpi-label">{isPaper ? 'Copies en attente de note' : 'En attente de correction'}</span>
            <strong className="kpi-value">{pendingCorrectionCount + unprocessedCount}</strong>
          </div>
          <div className="kpi-card">
            <span className="kpi-label">{isPaper ? 'Absents à l’épreuve' : 'Absents (injustifiés / justifiés)'}</span>
            <strong className="kpi-value">{absenceCount}</strong>
          </div>
        </div>

        <div ref={feedbackRef}>
          {error && !pendingTransition && !correctingGradeId && <div className="restricted-box mb-2" role="alert">{error}</div>}
          {success && <div role="status" className="info-box mb-2">{success}</div>}
        </div>

        <div ref={confirmPanelRef}>
          {pendingTransition && (
            <ReviewedForm
              key={pendingTransition}
              className="card mb-2"
              reviewInitially
              busy={busy}
              error={error}
              confirmLabel={transitionLabels[pendingTransition]!}
              consequence={transitionConsequences[pendingTransition]!}
              fields={[
                { label: 'Évaluation', value: String(evaluation.name) },
                ...(evalSubjectName ? [{ label: 'Matière', value: evalSubjectName }] : []),
                ...(evalGroupName ? [{ label: 'Classe / Groupe', value: evalGroupName }] : []),
                { label: 'Copies notées', value: `${numericGrades.length - unprocessedCount} / ${candidates.length}` },
                {
                  label: unprocessedCount ? 'Moyenne provisoire /20' : 'Moyenne /20',
                  value: numericGrades.length
                    ? `${(numericGrades.reduce((sum, value) => sum + value, 0) / numericGrades.length).toLocaleString('fr-FR', { maximumFractionDigits: 2 })} / 20 (Min ${Math.min(...numericGrades).toLocaleString('fr-FR', { maximumFractionDigits: 2 })} · Max ${Math.max(...numericGrades).toLocaleString('fr-FR', { maximumFractionDigits: 2 })})`
                    : 'Aucune note chiffrée',
                },
                ...(absenceCount > 0 ? [{ label: 'Absences', value: String(absenceCount) }] : []),
                ...(pendingCorrectionCount > 0 ? [{ label: 'En attente de note', value: String(pendingCorrectionCount) }] : []),
                ...(unprocessedCount > 0 ? [{ label: 'Copies non traitées (soumission bloquée)', value: String(unprocessedCount) }] : []),
              ]}
              onCancelReview={() => setPendingTransition(null)}
              onConfirm={() => { void handleTransition(pendingTransition); }}
            />
          )}

          {correctingGradeId && (
            <ReviewedForm className="card mb-2" aria-label="Formulaire de correction de note" busy={busy} error={error}
              confirmLabel="Confirmer la révision de note" validate={() => validCorrection ? null : 'La note doit être un nombre compris entre 0 et 20.'}
              fields={[{ label: 'Note /20', previous: String(evaluationGradeValue(grades.find(grade => grade.id === correctingGradeId)) ?? ''), value: correctionValue }]}
              consequence="La note publiée sera corrigée. L’ancienne valeur et l’auteur resteront conservés dans l’historique."
              onConfirm={() => { void handleCorrectGradeSubmit(correctingGradeId); }}>
              <h3>Corriger une note publiée</h3>
              <p className="cell-sub">
                Conformément aux règles institutionnelles ESCEN, toute modification d’une note publiée est conservée à vie dans le registre d’audit.
              </p>
              <div className="form-grid mb-2">
                <label className="form-group">
                  Nouvelle note / 20
                  <input
                    type="number"
                    min="0"
                    max="20"
                    step="0.25"
                    required
                    className="input"
                    value={correctionValue}
                    onChange={e => setCorrectionValue(e.target.value)}
                  />
                </label>
              </div>
              <DrawerActions>
                <DrawerCloseButton className="btn btn-outline" onClose={() => setCorrectingGradeId(null)}>
                  Annuler
                </DrawerCloseButton>
                <button
                  className="btn btn-primary"
                  disabled={busy || !validCorrection}
                  type="submit"
                >
                  Valider la révision
                </button>
              </DrawerActions>
            </ReviewedForm>
          )}

          {returnOpen && (
            <form className="card mb-2" aria-label="Renvoyer à l'enseignant" aria-busy={busy} onSubmit={event => { event.preventDefault(); void handleTransition('SAISIES', returnReason.trim() || 'Retour des notes pour vérification'); }}>
              <fieldset className="permission-fieldset" disabled={busy}>
                <h3>Renvoyer les notes à l’enseignant</h3>
                <p className="cell-sub">
                  Confirmez le retour des notes à l’enseignant pour corrections ou vérifications avant nouvelle soumission.
                </p>
                <DrawerActions>
                  <DrawerCloseButton className="btn btn-outline" onClose={() => setReturnOpen(false)}>
                    Annuler
                  </DrawerCloseButton>
                  <button
                    className="btn btn-primary"
                    disabled={busy}
                    type="submit"
                  >
                    Confirmer le retour
                  </button>
                </DrawerActions>
              </fieldset>
            </form>
          )}
        </div>

        <form aria-label="Saisie des notes" aria-busy={busy} onSubmit={event => { event.preventDefault(); void handleSaveGrades(); }}>
        <fieldset className="permission-fieldset" disabled={busy || !!pendingTransition}>
        <div className="card mb-2">
          <div className="card-header">
            <div>
              <h3>{isPaper ? 'Bordereau de notes (épreuve sur table)' : 'Candidats'} ({candidates.length})</h3>
              <p className="cell-sub">
                {canEnter
                  ? isPaper
                    ? 'Saisie des notes issues de la correction des copies papier (par l’enseignant ou le secrétariat). Saisissez la note sur 20 ou indiquez une absence (ABSENT / JUSTIFIÉ). Une case vide correspond à une copie en cours de correction. Enregistrez le brouillon au fur et à mesure, puis soumettez le bordereau à la direction académique.'
                    : 'Saisissez les notes (sur 20) pour les copies corrigées ou indiquez une absence. Une case vide sans motif d’absence correspond à une copie en attente de correction par l’enseignant (l’étudiant n’est pas compté absent).'
                  : status === 'PUBLIEES'
                  ? 'Résultats officiels publiés. Les corrections nécessitent une décision motivée.'
                  : 'Notes en cours de contrôle ou validation.'}
              </p>
            </div>
            <div className="btn-group" style={{ alignItems: 'flex-end', flexWrap: 'wrap' }}>
              <label className="form-group" style={{ marginBottom: 0 }}>
                Rechercher un candidat
                <input
                  className="input"
                  type="search"
                  value={candidateSearch}
                  onChange={e => setCandidateSearch(e.target.value)}
                  placeholder="Nom ou matricule…"
                />
              </label>
              {nextCandidate && (
                <button type="button" className="btn btn-sm btn-outline" onClick={() => {
                  setCandidateSearch('');
                  const field = inputGrades[String(nextCandidate.id)]?.absence ? 'status' : 'note';
                  requestAnimationFrame(() => document.getElementById(`grade-${field}-${nextCandidate.id}`)?.focus());
                }}>
                  Aller à la première copie à traiter
                </button>
              )}
              {candidates.length > 0 && (
                <button
                  type="button"
                  className="btn btn-sm btn-outline"
                  onClick={() => {
                    const csvRows = candidates.map(c => {
                      const enrollment = snapshot.tables.enrollments?.find(e => e.id === c.enrollment_id);
                      const stud = snapshot.tables.students?.find(s => s.id === enrollment?.student_id);
                      const studentName = connectedRecordName('enrollments', enrollment || { id: String(c.enrollment_id) }, snapshot);
                      const grade = gradeMap.get(String(c.id));
                      const item = inputGrades[String(c.id)] || { value: '', absence: '' };
                      const lastAttempt = snapshot.tables.exam_attempts
                        ?.filter(attempt => attempt.candidate_id === c.id)
                        .sort((a, b) => Number(b.attempt_number) - Number(a.attempt_number))[0];
                      const currentGradeObj = canEnter
                        ? { value: item.absence === 'NON_TRAITE' ? 0 : item.absence || !item.value.trim() ? null : Number(item.value), absence_status: item.absence || null }
                        : grade;
                      return [
                        String(stud?.matricule || ''),
                        studentName,
                        evaluationGradeNoteLabel(currentGradeObj, lastAttempt?.status),
                        evaluationCandidateStatusLabel(currentGradeObj, lastAttempt?.status),
                      ];
                    });
                    downloadCsv(`notes-${String(evaluation.name || evaluation.id)}.csv`, ['Matricule', 'Étudiant', 'Note / 20', 'Statut'], csvRows);
                  }}
                >
                  Exporter CSV
                </button>
              )}
            </div>
          </div>

          <ResponsiveTable className="data-table">
            <thead>
              <tr>
                <th>Étudiant</th>
                <th>Note / 20</th>
                <th>Présence & État de correction</th>
                {copyCandidateIds.size > 0 && <th>Copie en ligne</th>}
                {status === 'PUBLIEES' && canApprove && <th>Action</th>}
              </tr>
            </thead>
            <tbody>
              {candidates.filter(c => {
                if (!candidateSearch.trim()) return true;
                const enrollment = snapshot.tables.enrollments?.find(e => e.id === c.enrollment_id);
                const stud = snapshot.tables.students?.find(s => s.id === enrollment?.student_id);
                const studentName = connectedRecordName('enrollments', enrollment || { id: String(c.enrollment_id) }, snapshot);
                return `${studentName} ${String(stud?.matricule || '')}`.toLocaleLowerCase('fr').includes(candidateSearch.trim().toLocaleLowerCase('fr'));
              }).map(c => {
                const enrollment = snapshot.tables.enrollments?.find(e => e.id === c.enrollment_id);
                const studentName = connectedRecordName('enrollments', enrollment || { id: String(c.enrollment_id) }, snapshot);
                const grade = gradeMap.get(String(c.id));
                const gradeValue = evaluationGradeValue(grade);
                const item = inputGrades[String(c.id)] || { value: '', absence: '' };
                const lastAttempt = snapshot.tables.exam_attempts
                  ?.filter(attempt => attempt.candidate_id === c.id)
                  .sort((a, b) => Number(b.attempt_number) - Number(a.attempt_number))[0];
                const hasSubmittedOnlineCopy = lastAttempt && ['REMISE', 'EXPIREE'].includes(String(lastAttempt.status));
                const statusLabel = evaluationCandidateStatusLabel(grade, lastAttempt?.status);
                const noteLabel = evaluationGradeNoteLabel(grade, lastAttempt?.status);
                const candidateComplaint = (snapshot.tables.complaints || []).find(comp => comp.candidate_id === c.id || (grade && comp.grade_id === grade.id));
                const assignmentSessionIds = new Set(
                  (snapshot.tables.sessions || [])
                    .filter(s => s.assignment_id === evaluation.assignment_id)
                    .map(s => String(s.id)),
                );
                const candidateAttendances = (snapshot.tables.attendances || []).filter(
                  att => att.enrollment_id === c.enrollment_id && assignmentSessionIds.has(String(att.session_id)),
                );
                const candidateAttendanceIds = new Set(candidateAttendances.map(att => String(att.id)));
                const candidateJustifications = (snapshot.tables.absence_justifications || []).filter(j =>
                  candidateAttendanceIds.has(String(j.attendance_id)),
                );
                const hasValidatedJustification =
                  candidateAttendances.some(att => att.status === 'ABSENT_JUSTIFIE') ||
                  candidateJustifications.some(j => j.status === 'VALIDE');
                const hasPendingJustification = candidateJustifications.some(j => j.status === 'EN_ATTENTE');

                return (
                  <tr key={c.id}>
                    <td>
                      <strong>{studentName}</strong>
                      {(candidateComplaint || hasValidatedJustification || hasPendingJustification) && (
                        <div className="cell-sub" style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 4 }}>
                          {hasValidatedJustification && (
                            <span className="pill pill-success">Justificatif d’absence validé en séance</span>
                          )}
                          {!hasValidatedJustification && hasPendingJustification && (
                            <span className="pill pill-warning">Justificatif d’absence en attente</span>
                          )}
                          {candidateComplaint && (
                            <span className={`pill ${candidateComplaint.status === 'CLOTUREE' ? 'pill-default' : 'pill-warning'}`}>
                              Réclamation : {String(candidateComplaint.status)}
                            </span>
                          )}
                        </div>
                      )}
                    </td>
                    <td>
                      {canEnter ? (
                        <input
                          id={`grade-note-${c.id}`}
                          aria-label={`Note de ${studentName}`}
                          className="input grade-input"
                          type="number"
                          min="0"
                          max="20"
                          step="0.25"
                          disabled={busy || !!item.absence}
                          value={item.absence ? '' : item.value}
                          onChange={e => {
                            const val = e.target.value;
                            setInputGrades(prev => ({ ...prev, [String(c.id)]: { ...prev[String(c.id)], value: val } }));
                          }}
                          placeholder={item.absence === 'NON_TRAITE' ? 'À traiter' : item.absence ? '—' : 'À corriger'}
                          style={{ width: '110px' }}
                        />
                      ) : (
                        <span>{noteLabel}</span>
                      )}
                    </td>
                    <td>
                      {canEnter ? (
                        <select
                          className="select-input"
                          id={`grade-status-${c.id}`}
                          aria-label={`Présence de ${studentName}`}
                          disabled={busy}
                          value={item.absence}
                          onChange={e => {
                            const abs = e.target.value;
                            setInputGrades(prev => ({
                              ...prev,
                              [String(c.id)]: { value: abs === 'NON_TRAITE' ? '0' : abs || prev[String(c.id)]?.absence === 'NON_TRAITE' ? '' : prev[String(c.id)]?.value || '', absence: abs },
                            }));
                          }}
                        >
                          <option value="">
                            {item.value.trim() !== ''
                              ? 'Présent · Note saisie'
                              : isPaper
                              ? 'Présent · En attente de note'
                              : hasSubmittedOnlineCopy
                              ? 'Présent · Copie remise (à corriger)'
                              : 'Aucune copie en ligne (à traiter)'}
                          </option>
                          <option value="ABSENT">Absent (injustifié)</option>
                          <option value="JUSTIFIE">Absent justifié</option>
                          <option value="NON_TRAITE">Copie non traitée (bloquant)</option>
                        </select>
                      ) : (
                        <span className={`pill ${grade?.absence_status ? 'pill-warning' : gradeValue != null ? 'pill-success' : 'pill-default'}`}>
                          {statusLabel}
                        </span>
                      )}
                    </td>
                    {copyCandidateIds.size > 0 && <td>{copyCandidateIds.has(String(c.id)) ? <IconButton className="btn btn-outline" label={`Lire la copie de ${studentName}`} disabled={busy} onClick={() => setCopyCandidateId(String(c.id))} /> : 'Aucune copie en ligne'}</td>}
                    {status === 'PUBLIEES' && canApprove && (
                      <td>
                        {grade && gradeValue != null && (
                          <IconButton
                            className="btn btn-sm btn-outline"
                            label="Corriger"
                            onClick={() => {
                              setCorrectingGradeId(grade.id);
                              setCorrectionValue(String(gradeValue));
                              setCorrectionReason('');
                            }}
                          />
                        )}
                      </td>
                    )}
                  </tr>
                );
              })}
              {!candidates.length && (
                <tr>
                  <td colSpan={3 + (status === 'PUBLIEES' && canApprove ? 1 : 0) + (copyCandidateIds.size > 0 ? 1 : 0)}>
                    Aucun candidat rattaché à cette évaluation.
                  </td>
                </tr>
              )}
            </tbody>
          </ResponsiveTable>
        </div>
        </fieldset>
        </form>

        {/* Actions du workflow */}
        {!pendingTransition && !correctingGradeId && !returnOpen && <DrawerActions>
          {canEnter && (
            <button
              className={allCandidatesHandled && canSubmit ? 'btn btn-outline' : 'btn btn-primary'}
              disabled={busy}
              onClick={() => handleSaveGrades(false)}
            >
              Enregistrer les notes
            </button>
          )}

          {canSubmit && (
            <button
              className={allCandidatesHandled ? 'btn btn-primary' : 'btn btn-outline'}
              disabled={busy || !allCandidatesHandled}
              title={!allCandidatesHandled ? `${pendingCorrectionCount + unprocessedCount} copie(s) encore à traiter avant soumission` : undefined}
              onClick={() => { setError(''); setPendingTransition('SOUMISES'); }}
            >
              Soumettre à la direction académique
            </button>
          )}

          {canReview && status === 'SOUMISES' && (
            <button
              className={canApprove ? 'btn btn-outline' : 'btn btn-primary'}
              disabled={busy}
              onClick={() => { setError(''); setPendingTransition('A_CONTROLER'); }}
            >
              Prendre en contrôle
            </button>
          )}

          {canApprove && (status === 'SOUMISES' || status === 'A_CONTROLER') && (
            <button
              className="btn btn-primary"
              disabled={busy}
              onClick={() => { setError(''); setPendingTransition('VALIDEES'); }}
            >
              Valider les notes
            </button>
          )}

          {canPublish && status === 'VALIDEES' && (
            <button
              className="btn btn-success"
              disabled={busy}
              onClick={() => { setError(''); setPendingTransition('PUBLIEES'); }}
            >
              Publier les résultats
            </button>
          )}

          {canReview && (status === 'SOUMISES' || status === 'A_CONTROLER') && (
            <button
              className="btn btn-outline"
              disabled={busy}
              onClick={() => setReturnOpen(true)}
            >
              Renvoyer à l’enseignant
            </button>
          )}
        </DrawerActions>}

        {/* Historique des transitions et révisions */}
        {(transitions.length > 0 || revisions.length > 0) && (
          <SecondaryDetails className="mt-2" title={`Historique et traçabilité (${transitions.length + revisions.length} événements)`}>
            {revisions.map(r => (
              <p key={r.id} className="cell-sub" style={{ color: 'var(--primary)' }}>
                <strong>Révision de note :</strong> {Number(r.old_value)}/20 → {Number(r.new_value)}/20 · {String(r.actor_role)} · {String(r.reason)} · {new Date(String(r.happened_at || '')).toLocaleString('fr-FR')}
              </p>
            ))}
            {transitions.map(t => (
              <p key={t.id} className="cell-sub">
                {formatWorkflowStatusLabel(t.from_status)} → <strong>{formatWorkflowStatusLabel(t.to_status)}</strong>
                {t.reason ? ` · Motif : ${String(t.reason)}` : ''} · {new Date(String(t.happened_at || '')).toLocaleString('fr-FR')}
              </p>
            ))}
          </SecondaryDetails>
        )}
        {copyCandidateId && <PersistentExamCopies evaluationId={evaluationId} candidateId={copyCandidateId} onClose={() => setCopyCandidateId('')} />}
      </div>
  );
}
