'use client';
import SubjectRichText from '@/components/ui/SubjectRichText';
import { useEffect, useRef, useState } from 'react';
import { usePortal } from '@/hooks/usePortal';
import WorkPage from '@/components/ui/WorkPage';
import ReviewedForm from '@/components/ui/ReviewedForm';
import { connectedRecordName } from '@/services/connectedRecordDisplayService';
import {
  evaluationGradeIsComplete,
  evaluationGradeValue,
} from '@/services/evaluationGradePolicy';
import { manageEvaluation } from '@/services/remoteCampusService';
import type { OnlineExamAnswer } from '@/types/onlineExam';

export default function PersistentExamCopies({ evaluationId, candidateId, onClose }: { evaluationId: string; candidateId?: string; onClose: () => void }) {
  const portal = usePortal();
  const snapshot = portal.relationalSnapshot;
  const tables = snapshot.tables;
  const allAttempts = (tables.exam_attempts || []).filter(row => row.evaluation_id === evaluationId && (!candidateId || row.candidate_id === candidateId));
  const [selected, setSelected] = useState(candidateId && allAttempts.length === 1 ? String(allAttempts[0].id) : '');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'TO_GRADE' | 'GRADED' | 'IN_PROGRESS'>('ALL');
  const [showAllQuestionsByAttempt, setShowAllQuestionsByAttempt] = useState<Record<string, boolean>>({});
  const [questionScores, setQuestionScores] = useState<Record<string, Record<string, string>>>({});
  const [manualFinals, setManualFinals] = useState<Record<string, string>>({});
  const [busyAttemptId, setBusyAttemptId] = useState('');
  const [batchBusy, setBatchBusy] = useState(false);
  const [batchFeedback, setBatchFeedback] = useState('');
  const [batchError, setBatchError] = useState('');
  const [errorByAttempt, setErrorByAttempt] = useState<Record<string, string>>({});
  const [savedByAttempt, setSavedByAttempt] = useState<Record<string, string>>({});
  const revisionRef = useRef(snapshot.revision);
  useEffect(() => {
    if (snapshot.revision > revisionRef.current) revisionRef.current = snapshot.revision;
  }, [snapshot.revision]);

  const evaluation = (tables.evaluations || []).find(row => row.id === evaluationId);
  const canGrade =
    portal.perms.permissions.includes('grade.enter') &&
    evaluation &&
    ['BROUILLON', 'SAISIES'].includes(String(evaluation.status)) &&
    !evaluation.cancelled_at;

  const attempts = allAttempts.filter(attempt => {
    const candidate = tables.evaluation_candidates?.find(row => row.id === attempt.candidate_id);
    const enrollment = tables.enrollments?.find(row => row.id === candidate?.enrollment_id);
    const grade = tables.grades?.find(row => row.candidate_id === attempt.candidate_id);
    const studentName = enrollment ? connectedRecordName('enrollments', enrollment, snapshot) : 'Candidat';
    if (search.trim() && !studentName.toLocaleLowerCase('fr').includes(search.trim().toLocaleLowerCase('fr'))) {
      return false;
    }
    if (statusFilter === 'IN_PROGRESS') return attempt.status === 'EN_COURS';
    if (statusFilter === 'GRADED') return evaluationGradeIsComplete(grade);
    if (statusFilter === 'TO_GRADE') return attempt.status !== 'EN_COURS' && !evaluationGradeIsComplete(grade);
    return true;
  });

  const roundMark = (value: number) => Math.round(Math.min(20, Math.max(0, value)) * 100) / 100;

  const partsByPaper = (paperId: unknown) =>
    [...(tables.exam_parts || []).filter(row => row.paper_id === paperId)].sort(
      (a, b) => Number(a.position || 0) - Number(b.position || 0)
    );

  const sortedQuestionsForPaper = (paperId: unknown) => {
    const parts = partsByPaper(paperId);
    const partOrder = new Map(parts.map((part, idx) => [String(part.id), Number(part.position ?? idx + 1)]));
    return [...(tables.exam_questions || []).filter(row => row.paper_id === paperId)].sort((a, b) => {
      const pa = partOrder.get(String(a.part_id || '')) ?? 999;
      const pb = partOrder.get(String(b.part_id || '')) ?? 999;
      if (pa !== pb) return pa - pb;
      return Number(a.position || 0) - Number(b.position || 0);
    });
  };

  const computeAttemptFinalMark = (attempt: (typeof allAttempts)[number]): number | null => {
    if (!['REMISE', 'EXPIREE'].includes(String(attempt.status))) return null;
    const manual = manualFinals[String(attempt.id)];
    if (manual !== undefined && manual.trim() !== '') {
      const val = Number(manual);
      return Number.isFinite(val) && val >= 0 && val <= 20 ? roundMark(val) : null;
    }
    const grade = tables.grades?.find(row => row.candidate_id === attempt.candidate_id);
    const existing = evaluationGradeValue(grade);
    if (existing !== null) return existing;
    const questions = sortedQuestionsForPaper(attempt.paper_id);
    const totalPaperPoints = questions.reduce((sum, q) => sum + (Number(q.points) || 0), 0);
    if (totalPaperPoints <= 0) return null;
    const attemptScores = questionScores[String(attempt.id)] || {};
    const hasUngradedManual = questions.some(q => {
      if (['QCM_SIMPLE', 'QCM_MULTIPLE'].includes(String(q.kind))) return false;
      const raw = attemptScores[String(q.id)];
      return raw === undefined || raw === '' || !Number.isFinite(Number(raw));
    });
    if (hasUngradedManual) return null;
    const hasQcm = questions.some(q => ['QCM_SIMPLE', 'QCM_MULTIPLE'].includes(String(q.kind)));
    if (!hasQcm && Object.keys(attemptScores).length === 0) return null;
    const answers = (tables.exam_answers || []).filter(row => row.attempt_id === attempt.id);
    const rawTotal = questions.reduce((sum, q) => {
      const raw = attemptScores[String(q.id)];
      if (raw !== undefined && raw !== '' && Number.isFinite(Number(raw))) return sum + Number(raw);
      if (!['QCM_SIMPLE', 'QCM_MULTIPLE'].includes(String(q.kind))) return sum;
      const opts = (tables.exam_options || []).filter(row => row.question_id === q.id);
      const correctIds = opts.filter(row => row.is_correct === true).map(row => String(row.id)).sort();
      if (!correctIds.length) return sum;
      const resp = answers.find(row => row.question_id === q.id)?.response as OnlineExamAnswer | undefined;
      const chosenIds = [...new Set((resp?.option_ids || []).map(String))].sort();
      const exact = chosenIds.length === correctIds.length && chosenIds.every((id, idx) => id === correctIds[idx]);
      return sum + (exact ? Number(q.points) || 0 : 0);
    }, 0);
    return roundMark((rawTotal / totalPaperPoints) * 20);
  };

  const batchReadyGrades = canGrade
    ? allAttempts.flatMap(attempt => {
        const candidate = tables.evaluation_candidates?.find(row => row.id === attempt.candidate_id);
        const val = computeAttemptFinalMark(attempt);
        return candidate && val !== null ? [{ candidateId: String(candidate.id), value: val, absenceStatus: null as null }] : [];
      })
    : [];

  const handleBatchSaveGrades = async () => {
    if (!canGrade || !batchReadyGrades.length || batchBusy) return;
    setBatchBusy(true);
    setBatchError('');
    setBatchFeedback('');
    try {
      const saved = await manageEvaluation(portal.activeRole, {
        action: 'enter_grades',
        evaluationId,
        advanceToSaisies: evaluation?.status === 'BROUILLON',
        grades: batchReadyGrades,
        revision: revisionRef.current,
      });
      if (saved?.revision) revisionRef.current = saved.revision;
      portal.refreshCampus();
      setBatchFeedback(`${batchReadyGrades.length} note(s) enregistrée(s) avec succès sur le relevé de l’épreuve.`);
    } catch (cause) {
      setBatchError(cause instanceof Error ? cause.message : 'Enregistrement groupé impossible.');
    } finally {
      setBatchBusy(false);
    }
  };

  return (
    <WorkPage title="Copies en ligne" onClose={onClose}>
      <div className="btn-group mb-2">
        <button type="button" className="btn btn-outline" onClick={() => portal.refreshCampus()}>
          Actualiser les copies
        </button>
        {canGrade && batchReadyGrades.length > 0 && (
          <button
            type="button"
            className="btn btn-primary"
            disabled={batchBusy}
            onClick={() => void handleBatchSaveGrades()}
          >
            {batchBusy ? 'Enregistrement en cours…' : `Enregistrer toutes les notes calculées (${batchReadyGrades.length})`}
          </button>
        )}
      </div>
      {batchFeedback && <p className="info-box mb-2" role="status">{batchFeedback}</p>}
      {batchError && <p className="restricted-box mb-2" role="alert">{batchError}</p>}
      {allAttempts.length > 1 && (
        <div className="form-grid mb-2">
          <label className="form-group">
            Rechercher un candidat
            <input
              className="input"
              type="search"
              value={search}
              onChange={event => setSearch(event.target.value)}
              placeholder="Nom ou matricule…"
            />
          </label>
          <label className="form-group">
            Filtrer les copies
            <select
              className="select-input"
              value={statusFilter}
              onChange={event => setStatusFilter(event.target.value as typeof statusFilter)}
            >
              <option value="ALL">Toutes les copies ({allAttempts.length})</option>
              <option value="TO_GRADE">À corriger</option>
              <option value="GRADED">Notées</option>
              <option value="IN_PROGRESS">En cours de composition</option>
            </select>
          </label>
        </div>
      )}
      {!attempts.length && <p>Aucune copie trouvée pour ces critères.</p>}
      {attempts.map(attempt => {
        const candidate = tables.evaluation_candidates?.find(row => row.id === attempt.candidate_id);
        const enrollment = tables.enrollments?.find(row => row.id === candidate?.enrollment_id);
        const studentName = enrollment ? connectedRecordName('enrollments', enrollment, snapshot) : 'Candidat';
        const grade = tables.grades?.find(row => row.candidate_id === attempt.candidate_id);
        const answers = (tables.exam_answers || []).filter(row => row.attempt_id === attempt.id);
        const paperParts = partsByPaper(attempt.paper_id);
        const partById = new Map(paperParts.map(part => [String(part.id), part]));
        const questions = sortedQuestionsForPaper(attempt.paper_id);
        const totalPaperPoints = questions.reduce((sum, q) => sum + (Number(q.points) || 0), 0);
        const attemptScores = questionScores[String(attempt.id)] || {};
        const ungradedManualCount = questions.filter(q => {
          if (['QCM_SIMPLE', 'QCM_MULTIPLE'].includes(String(q.kind))) return false;
          const raw = attemptScores[String(q.id)];
          return raw === undefined || raw === '' || !Number.isFinite(Number(raw));
        }).length;

        const getDefaultQuestionScore = (questionId: string): number | null => {
          const q = questions.find(item => item.id === questionId);
          if (!q || !['QCM_SIMPLE', 'QCM_MULTIPLE'].includes(String(q.kind))) return null;
          const opts = (tables.exam_options || []).filter(row => row.question_id === questionId);
          const correctIds = opts.filter(row => row.is_correct === true).map(row => String(row.id)).sort();
          if (!correctIds.length) return null;
          const resp = answers.find(row => row.question_id === questionId)?.response as OnlineExamAnswer | undefined;
          const chosenIds = [...new Set((resp?.option_ids || []).map(String))].sort();
          const exact =
            chosenIds.length === correctIds.length && chosenIds.every((id, index) => id === correctIds[index]);
          return exact ? Number(q.points) || 0 : 0;
        };

        const rawTotal = questions.reduce((sum, q) => {
          const raw = attemptScores[String(q.id)];
          if (raw !== undefined && raw !== '' && Number.isFinite(Number(raw))) {
            return sum + Number(raw);
          }
          const def = getDefaultQuestionScore(String(q.id));
          return sum + (def ?? 0);
        }, 0);

        const hasQcmQuestions = questions.some(q => ['QCM_SIMPLE', 'QCM_MULTIPLE'].includes(String(q.kind)));
        const manualQuestionsCount = questions.filter(q => !['QCM_SIMPLE', 'QCM_MULTIPLE'].includes(String(q.kind))).length;
        const qcmPointsMax = roundMark(questions.reduce((sum, q) => (
          ['QCM_SIMPLE', 'QCM_MULTIPLE'].includes(String(q.kind)) ? sum + (Number(q.points) || 0) : sum
        ), 0));
        const qcmScore = roundMark(questions.reduce((sum, q) => {
          if (!['QCM_SIMPLE', 'QCM_MULTIPLE'].includes(String(q.kind))) return sum;
          const raw = attemptScores[String(q.id)];
          if (raw !== undefined && raw !== '' && Number.isFinite(Number(raw))) return sum + Number(raw);
          return sum + (getDefaultQuestionScore(String(q.id)) ?? 0);
        }, 0));
        const hasMixedQuestionTypes = hasQcmQuestions && manualQuestionsCount > 0;
        const showAllQuestions = !hasMixedQuestionTypes || Boolean(showAllQuestionsByAttempt[String(attempt.id)]);
        const visibleQuestions = showAllQuestions
          ? questions.map((question, originalIndex) => ({ question, originalIndex }))
          : questions
              .map((question, originalIndex) => ({ question, originalIndex }))
              .filter(({ question }) => !['QCM_SIMPLE', 'QCM_MULTIPLE'].includes(String(question.kind)));
        const suggestedMarkOn20 = totalPaperPoints > 0 ? roundMark((rawTotal / totalPaperPoints) * 20) : roundMark(rawTotal);
        const existingNumericGrade = evaluationGradeValue(grade);
        const finalInput =
          manualFinals[String(attempt.id)] !== undefined
            ? manualFinals[String(attempt.id)]
            : existingNumericGrade !== null
            ? String(existingNumericGrade)
            : totalPaperPoints > 0 && (hasQcmQuestions || Object.keys(attemptScores).length > 0)
            ? String(suggestedMarkOn20)
            : '';

        const canGradeThisAttempt = Boolean(
          canGrade && candidate && ['REMISE', 'EXPIREE'].includes(String(attempt.status))
        );

        const studentInitials = studentName.split(' ').map(w => w[0]).filter(Boolean).slice(0, 2).join('').toUpperCase() || 'ET';
        const statusPillClass = attempt.status === 'EN_COURS' ? 'pill-warning' : attempt.status === 'REMISE' ? 'pill-success' : 'pill-info';

        return (
          <article className="online-exam-entry" key={attempt.id}>
            <div className="online-exam-entry-header">
              <div className="online-exam-student">
                <div className="online-exam-avatar">{studentInitials}</div>
                <div className="online-exam-info">
                  <h2>{studentName}</h2>
                  <div className="online-exam-badges">
                    <span className={`pill ${statusPillClass}`}>
                      {attempt.status === 'EN_COURS' ? 'En cours' : attempt.status === 'EXPIREE' ? 'Remise automatique' : attempt.status === 'INTERROMPUE' ? 'Interrompue' : 'Remise volontaire'}
                    </span>
                    <span className="pill pill-subtle">
                      {attempt.completion_status === 'NON_TRAITE' ? 'Non traitée' : attempt.completion_status === 'PARTIELLE' ? 'Partielle' : attempt.completion_status === 'COMPLETE' ? 'Complète' : 'En cours'}
                    </span>
                    {hasQcmQuestions && qcmPointsMax > 0 && (
                      <span className="pill pill-default">
                        QCM : {qcmScore.toLocaleString('fr-FR')} / {qcmPointsMax.toLocaleString('fr-FR')}
                      </span>
                    )}
                    {ungradedManualCount > 0 && existingNumericGrade === null && (
                      <span className="pill pill-warning">{ungradedManualCount} question(s) ouverte(s) à noter</span>
                    )}
                    {Boolean(attempt.submitted_at) && (
                      <span className="cell-sub">
                        Remise : {new Date(String(attempt.submitted_at)).toLocaleString('fr-FR')}
                      </span>
                    )}
                  </div>
                </div>
              </div>
              <div className="online-exam-score-box">
                {existingNumericGrade !== null ? (
                  <span className="online-exam-grade-badge">Note : {existingNumericGrade} / 20</span>
                ) : (
                  <span className="pill pill-warning">
                    {attempt.status === 'EN_COURS' ? 'En cours de composition' : 'Copie remise · À corriger'}
                  </span>
                )}
                <button
                  type="button"
                  className="btn btn-sm btn-outline"
                  onClick={() => setSelected(selected === attempt.id ? '' : attempt.id)}
                >
                  {selected === attempt.id ? 'Masquer les réponses' : 'Lire les réponses'}
                </button>
              </div>
            </div>

            {selected === attempt.id && (
              <div style={{ marginTop: '1rem', paddingTop: '1rem', borderTop: '1px solid var(--border)' }}>
                {hasMixedQuestionTypes && (
                  <div className="btn-group mb-2" style={{ justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                    <div className="btn-group" style={{ gap: 6 }}>
                      <button
                        type="button"
                        className={`btn btn-sm ${!showAllQuestions ? 'btn-primary' : 'btn-outline'}`}
                        onClick={() => setShowAllQuestionsByAttempt(prev => ({ ...prev, [String(attempt.id)]: false }))}
                      >
                        Questions ouvertes à noter ({manualQuestionsCount})
                      </button>
                      <button
                        type="button"
                        className={`btn btn-sm ${showAllQuestions ? 'btn-primary' : 'btn-outline'}`}
                        onClick={() => setShowAllQuestionsByAttempt(prev => ({ ...prev, [String(attempt.id)]: true }))}
                      >
                        Toutes les questions ({questions.length})
                      </button>
                    </div>
                    <span className="cell-sub">
                      QCM auto-corrigé : <strong>{qcmScore.toLocaleString('fr-FR')} / {qcmPointsMax.toLocaleString('fr-FR')}</strong>
                    </span>
                  </div>
                )}
                {visibleQuestions.map(({ question, originalIndex }, visibleIdx) => {
                  const response = answers.find(row => row.question_id === question.id)?.response as OnlineExamAnswer | undefined;
                  const choices = response?.option_ids || [];
                  const optionsForQuestion = (tables.exam_options || []).filter(row => row.question_id === question.id);
                  const choiceLabels = optionsForQuestion.filter(row => choices.includes(row.id)).map(row => String(row.label));
                  const correctLabels = optionsForQuestion.filter(row => row.is_correct === true).map(row => String(row.label));
                  const maxPts = Number(question.points) || 0;
                  const config = (question.configuration || {}) as { correction?: string; presentation?: string; requiresJustification?: boolean };
                  const defaultScore = getDefaultQuestionScore(String(question.id));
                  const currentScore =
                    attemptScores[String(question.id)] !== undefined
                      ? attemptScores[String(question.id)]
                      : defaultScore !== null
                      ? String(defaultScore)
                      : '';
                  const isTrueFalse = config.presentation === 'TRUE_FALSE';

                  const prevPartId = visibleIdx > 0 ? String(visibleQuestions[visibleIdx - 1]?.question.part_id || '') : '';
                  const currentPartId = String(question.part_id || '');
                  const partHeader = currentPartId && currentPartId !== prevPartId ? partById.get(currentPartId) : null;

                  return (
                    <section className="online-exam-question" key={question.id}>
                      {partHeader && (
                        <p className="cell-sub" style={{ margin: '0 0 8px', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                          {String(partHeader.title || `Partie ${partHeader.position}`)}
                        </p>
                      )}
                      <div className="online-exam-question-header">
                        <strong>Question {originalIndex + 1}</strong>
                        <span className="pill pill-default">Barème : {maxPts} pt{maxPts > 1 ? 's' : ''}</span>
                      </div>
                      <div className="subject-text">
                        <SubjectRichText value={String(question.prompt)} />
                      </div>
                      <div className="online-exam-answer-box">
                        {choiceLabels.length > 0 && (
                          <p style={{ margin: '0.2rem 0' }}>
                            Choix : <strong>{choiceLabels.join(', ')}</strong>
                          </p>
                        )}
                        {Boolean(response?.text) && (
                          <p className="subject-text" style={{ margin: '0.2rem 0' }}>
                            {choiceLabels.length > 0 || isTrueFalse ? <>Justification : {response?.text}</> : response?.text}
                          </p>
                        )}
                        {!choiceLabels.length && !response?.text && (
                          <p style={{ color: 'var(--text-subtle)', fontStyle: 'italic', margin: '0.2rem 0' }}>
                            Sans réponse
                          </p>
                        )}
                      </div>
                      {correctLabels.length > 0 && (
                        <div className="online-exam-expected-box">
                          <strong>Réponse(s) attendue(s) :</strong> {correctLabels.join(', ')}
                        </div>
                      )}
                      {Boolean(config.correction) && (
                        <div className="online-exam-expected-box">
                          <strong>Corrigé indicatif :</strong> {config.correction}
                        </div>
                      )}
                      {canGradeThisAttempt && maxPts > 0 && (
                        <label className="form-group" style={{ maxWidth: 220, marginTop: '0.65rem' }}>
                          Points attribués (sur {maxPts})
                          <input
                            className="input"
                            type="number"
                            min={0}
                            max={maxPts}
                            step="0.25"
                            value={currentScore}
                            onChange={event => {
                              const nextScores = { ...attemptScores, [String(question.id)]: event.target.value };
                              setQuestionScores(prev => ({ ...prev, [String(attempt.id)]: nextScores }));
                              const nextSum = questions.reduce((sum, q) => {
                                const val = nextScores[String(q.id)];
                                if (val !== undefined && val !== '' && Number.isFinite(Number(val))) return sum + Number(val);
                                const def = getDefaultQuestionScore(String(q.id));
                                return sum + (def ?? 0);
                              }, 0);
                              const nextMark = totalPaperPoints > 0 ? roundMark((nextSum / totalPaperPoints) * 20) : roundMark(nextSum);
                              setManualFinals(prev => ({ ...prev, [String(attempt.id)]: String(nextMark) }));
                            }}
                            placeholder={`0 à ${maxPts}`}
                          />
                        </label>
                      )}
                    </section>
                  );
                })}

                {canGradeThisAttempt && candidate && (
                  <div className="card mt-2" style={{ backgroundColor: 'var(--surface-sunken)' }}>
                    {savedByAttempt[String(attempt.id)] && (
                      <p role="status" className="info-box mb-1">
                        {savedByAttempt[String(attempt.id)]}
                      </p>
                    )}
                    <ReviewedForm
                      inlineActions
                      completionKey={savedByAttempt[String(attempt.id)] || ''}
                      busy={busyAttemptId === String(attempt.id)}
                      error={errorByAttempt[String(attempt.id)] || ''}
                      confirmLabel="Confirmer la note de cette copie"
                      fields={[
                        { label: 'Candidat', value: studentName },
                        { label: 'Total points épreuve', value: `${roundMark(rawTotal)} / ${totalPaperPoints} pts` },
                        { label: 'Note finale retenue (/20)', value: finalInput ? `${finalInput} / 20` : 'Non renseignée' },
                      ]}
                      validate={() => {
                        if (!finalInput.trim()) return 'Renseignez une note sur 20 avant d’enregistrer.';
                        const val = Number(finalInput);
                        if (!Number.isFinite(val) || val < 0 || val > 20) return 'La note doit être comprise entre 0 et 20.';
                        return null;
                      }}
                      consequence="La note chiffrée de ce candidat sera enregistrée sur le relevé de l’épreuve."
                      onConfirm={async event => {
                        event.preventDefault();
                        const val = Number(finalInput);
                        if (!finalInput.trim() || !Number.isFinite(val) || val < 0 || val > 20) return;
                        setBusyAttemptId(String(attempt.id));
                        setErrorByAttempt(prev => ({ ...prev, [String(attempt.id)]: '' }));
                        setSavedByAttempt(prev => ({ ...prev, [String(attempt.id)]: '' }));
                        try {
                          const saved = await manageEvaluation(portal.activeRole, {
                            action: 'enter_grades',
                            evaluationId,
                            advanceToSaisies: evaluation?.status === 'BROUILLON',
                            grades: [{ candidateId: String(candidate.id), value: val, absenceStatus: null }],
                            revision: revisionRef.current,
                          });
                          if (saved?.revision) revisionRef.current = saved.revision;
                          portal.refreshCampus();
                          setSavedByAttempt(prev => ({
                            ...prev,
                            [String(attempt.id)]: `Note de ${val}/20 enregistrée pour ${studentName}.`,
                          }));
                        } catch (cause) {
                          setErrorByAttempt(prev => ({
                            ...prev,
                            [String(attempt.id)]: cause instanceof Error ? cause.message : 'Enregistrement impossible.',
                          }));
                        } finally {
                          setBusyAttemptId('');
                        }
                      }}
                    >
                      <div className="form-grid">
                        <label className="form-group">
                          Note finale sur 20 pour {studentName}
                          <input
                            className="input"
                            type="number"
                            min={0}
                            max={20}
                            step="0.25"
                            value={finalInput}
                            onChange={event =>
                              setManualFinals(prev => ({ ...prev, [String(attempt.id)]: event.target.value }))
                            }
                            placeholder={totalPaperPoints > 0 ? `Suggérée : ${suggestedMarkOn20}` : '0 à 20'}
                          />
                        </label>
                      </div>
                      <div className="btn-group mt-1">
                        <button type="submit" className="btn btn-primary" disabled={busyAttemptId === String(attempt.id)}>
                          Enregistrer la note de cette copie
                        </button>
                      </div>
                    </ReviewedForm>
                  </div>
                )}
              </div>
            )}
          </article>
        );
      })}
    </WorkPage>
  );
}
