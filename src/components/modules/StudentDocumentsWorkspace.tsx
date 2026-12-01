'use client';
import ListFilters from '@/components/ui/ListFilters';
import SecondaryDetails from '@/components/ui/SecondaryDetails';
import { useEffect, useState } from 'react';
import { usePortal } from '@/hooks/usePortal';
import { loadStudentDocuments, uploadStudentDocument, reviewStudentDocument, studentDocumentUrl } from '@/services/remoteCampusService';
import type { StudentDocumentDirectory } from '@/types/studentDocumentWorkspace';
import type { DatabaseRow } from '@/types/persistence';
import LoadingState from '@/components/ui/LoadingState';
import DocumentPreview from '@/components/ui/DocumentPreview';
import ErrorState from '@/components/ui/ErrorState';
import WorkPage from '@/components/ui/WorkPage';
import ReviewedForm from '@/components/ui/ReviewedForm';
import DrawerActions from '@/components/ui/DrawerActions';
import ConnectedDomainWorkspace from './ConnectedDomainWorkspace';
import TranscriptPrintAction from './academic/TranscriptPrintAction';
import PageHeader from '@/components/ui/PageHeader';
import DataPanel from '@/components/ui/DataPanel';
import SearchableSelect from '@/components/ui/SearchableSelect';
import { connectedRecordValue } from '@/services/connectedRecordDisplayService';
import { printDocument } from '@/utils/printDocument';
import { schoolCertificateMarkup } from '@/services/schoolCertificateService';
const labels: Record<string, string> = { A_VERIFIER: 'À vérifier', CONFORME: 'Conforme', NON_CONFORME: 'Non conforme' };
type Action = { kind: 'upload'; previous?: DatabaseRow } | { kind: 'review'; row: DatabaseRow; status: 'CONFORME' | 'NON_CONFORME' };
export default function StudentDocumentsWorkspace({ studentMatricule }: { studentMatricule?: string }) {
  const portal = usePortal();
  const [directory, setDirectory] = useState<StudentDocumentDirectory | null>(null);
  const [loadError, setLoadError] = useState(''); const [reload, setReload] = useState(0);
  const [filter, setFilter] = useState(''); const [statusFilter, setStatusFilter] = useState(''); const [action, setAction] = useState<Action | null>(null);
  const [studentId, setStudentId] = useState(''); const [enrollmentId, setEnrollmentId] = useState(''); const [typeId, setTypeId] = useState('');
  const [file, setFile] = useState<File | null>(null); const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false); const [error, setError] = useState(''); const [success, setSuccess] = useState('');
  const [issued, setIssued] = useState(false);
  const [previewDoc, setPreviewDoc] = useState<DatabaseRow | null>(null);
  useEffect(() => { const controller = new AbortController(); setLoadError(''); void loadStudentDocuments(portal.activeRole, controller.signal).then(data => { if (!controller.signal.aborted) setDirectory(data); }).catch(cause => { if (!controller.signal.aborted) setLoadError(cause instanceof Error ? cause.message : 'Chargement impossible.'); }); return () => controller.abort(); }, [portal.activeRole, portal.academicYearSelection, reload]);
  function open(next: Action) { setAction(next); setFile(null); setReason(''); setError(''); setStudentId(String(next.kind === 'upload' && next.previous?.student_id || '')); setEnrollmentId(String(next.kind === 'upload' && next.previous?.enrollment_id || '')); setTypeId(String(next.kind === 'upload' && next.previous?.document_type_id || '')); }
  if (issued && !studentMatricule) return <div className="workspace-stack"><button className="btn btn-outline" onClick={() => setIssued(false)}>Revenir aux pièces et vérifications</button><ConnectedDomainWorkspace section="stud_cards" studentMatricule={studentMatricule} onlyCollection="generated_documents" /></div>;
  if (!directory) return loadError ? <ErrorState title="Pièces indisponibles" message={loadError} onRetry={() => setReload(value => value + 1)} /> : <LoadingState label="Chargement des pièces étudiantes…" variant="cards" />;
  const students = directory.students.filter(row => !studentMatricule || row.matricule === studentMatricule);
  const selectedStudentId = studentId || (students.length === 1 ? students[0].id : '');
  const enrollments = directory.enrollments.filter(row => row.student_id === selectedStudentId);
  const selectedEnrollmentId = enrollmentId || (enrollments.length === 1 ? enrollments[0].id : '');
  const selectedTypeId = typeId || (directory.types.length === 1 ? directory.types[0].id : '');
  const selectedType = directory.types.find(row => row.id === selectedTypeId);
  const studentName = (id: unknown) => String(directory.students.find(row => row.id === id)?.name || 'Étudiant');
  const superseded = new Set(directory.documents.map(row => row.supersedes_id));
  const issuedDocuments = (portal.relationalSnapshot.tables.generated_documents || []).filter(row => students.some(student => student.id === row.student_id) && !row.archived_at);
  const certificateStudent = studentMatricule
    ? portal.students.find(s => s.matricule === studentMatricule)
    : undefined;
  const printSchoolCertificate = () => {
    if (!certificateStudent) return;
    const yearLabel =
      portal.academicYearContext?.years.find(y => y.id === portal.academicYearContext?.selectedYearId)?.name ||
      '2026-2027';
    printDocument(
      `Certificat-Scolarite-${certificateStudent.matricule}`,
      schoolCertificateMarkup({
        studentName: `${certificateStudent.firstname} ${certificateStudent.lastname}`.trim(),
        matricule: certificateStudent.matricule,
        birthDate: certificateStudent.birthDate,
        nationality: certificateStudent.nationality,
        academicYear: yearLabel,
        program: certificateStudent.filiere || 'Formation ESCEN',
        level: certificateStudent.niveau || 'Niveau',
        group: certificateStudent.groupe,
        status: certificateStudent.status,
      })
    );
  };
  const studentsById = new Map(students.map(student => [student.id, student]));
  const typeNames = new Map(directory.types.map(type => [type.id, type.name]));
  const normalize = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('fr');
  const words = normalize(filter).trim().split(/\s+/);
  const documents = directory.documents.filter(row => {
    const student = studentsById.get(String(row.student_id));
    if (!student) return false;
    const text = normalize([row.filename, student.name, student.matricule, typeNames.get(String(row.document_type_id))].join(' '));
    return words.every(word => text.includes(word));
  });
  const label = action?.kind === 'upload' ? action.previous ? 'Enregistrer la nouvelle version' : 'Déposer la pièce' : 'Confirmer la vérification';
  async function save() {
    if (!directory || !action || busy) return; setBusy(true); setError('');
    try {
      if (action.kind === 'upload') { if (!file) throw new Error('Choisissez un fichier.'); await uploadStudentDocument({ revision: directory.revision, studentId: selectedStudentId, enrollmentId: selectedEnrollmentId, documentTypeId: selectedTypeId, supersedesId: action.previous?.id || null }, file, portal.activeRole); }
      else { const effectiveReviewReason = reason.trim() || (action.status === 'CONFORME' ? 'Pièce vérifiée et déclarée conforme' : 'Pièce déclarée non conforme'); await reviewStudentDocument({ revision: directory.revision, id: action.row.id, status: action.status, reason: effectiveReviewReason }, portal.activeRole); }
      setAction(null); setSuccess('La pièce et son suivi ont été enregistrés.'); await portal.refreshCampus(); setReload(value => value + 1);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Enregistrement impossible.'); } finally { setBusy(false); }
  }
  async function download(id: string) {
    try {
      setLoadError('');
      const url = await studentDocumentUrl(id, portal.activeRole);
      const link = document.createElement('a');
      link.href = url;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.click();
    } catch (cause) {
      setLoadError(cause instanceof Error ? cause.message : 'Téléchargement impossible.');
    }
  }
  return <div className="domain-workspace workspace-stack student-document-workspace">
    {studentMatricule ? (
      <section className="card card-full">
        <div className="card-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.25rem', flexWrap: 'wrap', gap: '10px' }}>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
              <h2 style={{ fontSize: '1.2rem', fontWeight: 600, margin: 0 }}>Pièces justificatives</h2>
              <span className="pill pill-default">{documents.length} pièce(s)</span>
            </div>
            <p className="cell-sub" style={{ margin: '3px 0 0' }}>Pièces administratives et justificatifs déposés pour ce dossier.</p>
          </div>
          <div className="btn-group">
            {certificateStudent && (
              <button type="button" className="btn btn-sm btn-outline" onClick={printSchoolCertificate}>
                Imprimer le certificat de scolarité (A4)
              </button>
            )}
            <button className="btn btn-sm btn-outline" onClick={() => setReload(value => value + 1)}>Actualiser</button>
            {directory.canUpload && (
              <button className="btn btn-sm btn-primary" disabled={!directory.yearId || !students.length} onClick={() => open({ kind: 'upload' })}>
                + Ajouter une pièce
              </button>
            )}
          </div>
        </div>

        {!directory.yearId && <p className="info-box">Toutes les années : consultation uniquement.</p>}
        {success && <p className="info-box" role="status">{success}</p>}
        {loadError && <p className="restricted-box" role="alert">{loadError}</p>}

        {!documents.length ? (
          <p className="cell-sub" style={{ padding: '1rem 0' }}>Aucune pièce déposée pour ce dossier.</p>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
            {documents.map(row => (
              <div key={row.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px', padding: '14px 16px', borderRadius: '8px', border: '1px solid var(--border, #e2e8f0)', backgroundColor: 'var(--surface-sunken, #f8fafc)' }}>
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                    <strong style={{ fontSize: '14px' }}>{String(row.filename)}</strong>
                    <span className={`pill ${row.status === 'CONFORME' ? 'pill-success' : row.status === 'NON_CONFORME' ? 'pill-danger' : 'pill-default'}`}>
                      {superseded.has(row.id) ? 'Ancienne version' : labels[String(row.status)]}
                    </span>
                    {Number(row.version) > 1 && <span className="pill pill-default">v{String(row.version)}</span>}
                  </div>
                  <p className="cell-sub" style={{ margin: '4px 0 0' }}>
                    {String(directory.types.find(type => type.id === row.document_type_id)?.name || 'Pièce justificative')}
                  </p>
                </div>
                <div className="btn-group">
                  <button className="btn btn-sm btn-outline" onClick={() => { void download(row.id); }}>Télécharger</button>
                  {directory.yearId && !superseded.has(row.id) && (
                    <>
                      {directory.canUpload && <button className="btn btn-sm btn-outline" onClick={() => open({ kind: 'upload', previous: row })}>Remplacer</button>}
                      {directory.canReview && (
                        <>
                          {row.status !== 'CONFORME' && <button className="btn btn-sm btn-primary" onClick={() => open({ kind: 'review', row, status: 'CONFORME' })}>Déclarer conforme</button>}
                          {row.status !== 'NON_CONFORME' && <button className="btn btn-sm btn-outline" onClick={() => open({ kind: 'review', row, status: 'NON_CONFORME' })}>Déclarer non conforme</button>}
                        </>
                      )}
                    </>
                  )}
                </div>
                {directory.reviews.some(review => review.document_id === row.id) && (
                  <div style={{ width: '100%', marginTop: '6px' }}>
                    <SecondaryDetails title="Historique de vérification">
                      {directory.reviews.filter(review => review.document_id === row.id).map(review => (
                        <p key={review.id} style={{ margin: '2px 0' }}>{labels[String(review.status)]} · {String(review.reason)}</p>
                      ))}
                    </SecondaryDetails>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </section>
    ) : (
      <>
        <PageHeader
          eyebrow="DOSSIERS & ÉTUDIANTS"
          title="Pièces administratives étudiantes"
          description="Vérifiez la conformité des pièces déposées, contrôlez la validité légale et suivez les versions officielles."
        >
          <button className="btn btn-outline" onClick={() => setReload(value => value + 1)}>Actualiser</button>
          {directory.canUpload && <button className="btn btn-primary" disabled={!directory.yearId || !students.length} onClick={() => open({ kind: 'upload' })}>+ Ajouter une pièce</button>}
        </PageHeader>
        {issuedDocuments.length > 0 && <button className="btn btn-outline" onClick={() => setIssued(true)}>Consulter les documents établis</button>}
        {!directory.yearId && <p className="info-box">Toutes les années : consultation uniquement.</p>}
        {success && <p className="info-box" role="status">{success}</p>}
        {loadError && <p className="restricted-box" role="alert">{loadError}</p>}
        {(() => {
          const visibleDocs = statusFilter ? documents.filter(row => !superseded.has(row.id) && String(row.status) === statusFilter) : documents;
          return (
            <DataPanel
              title="Pièces déposées"
              meta={<span className="data-panel-title-count">{visibleDocs.length} / {directory.documents.length} pièce(s)</span>}
              toolbar={
                <ListFilters count={directory.documents.length} active={Boolean(filter || statusFilter)}>
                  <div className="panel-filter-grid">
                    <label className="form-group">
                      Rechercher une pièce
                      <input className="input" type="search" placeholder="Fichier, type de pièce, nom ou matricule…" value={filter} onChange={event => setFilter(event.target.value)} />
                    </label>
                    <label className="form-group">
                      Conformité
                      <select className="select-input" value={statusFilter} onChange={event => setStatusFilter(event.target.value)}>
                        <option value="">Tous les statuts</option>
                        {Object.entries(labels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                      </select>
                    </label>
                    {(filter || statusFilter) && (
                      <div className="btn-group">
                        <button type="button" className="btn btn-sm btn-outline" onClick={() => { setFilter(''); setStatusFilter(''); }}>Réinitialiser</button>
                      </div>
                    )}
                  </div>
                </ListFilters>
              }
            >
              {!visibleDocs.length && <p role="status" className="cell-sub">{filter.trim() || statusFilter ? 'Aucune pièce ne correspond à ces filtres.' : 'Aucune pièce déposée pour les dossiers consultés.'}</p>}
              <div className="workspace-stack" style={{ gap: '10px' }}>
                {visibleDocs.map(row => (
                  <article className="ledger-item" key={row.id}>
                    <div className="catalog-item">
                      <div>
                        <strong>{String(row.filename)}</strong>
                        <div className="cell-sub">
                          {studentName(row.student_id)} · {String(directory.types.find(type => type.id === row.document_type_id)?.name || 'Pièce')}
                          {Number(row.version) > 1 && ` · Version ${String(row.version)}`}
                        </div>
                      </div>
                      <span className={`pill ${superseded.has(row.id) ? 'pill-default' : row.status === 'CONFORME' ? 'pill-success' : row.status === 'NON_CONFORME' ? 'pill-danger' : 'pill-warning'}`}>
                        {superseded.has(row.id) ? 'Ancienne version' : labels[String(row.status)]}
                      </span>
                    </div>
                    <div className="btn-group">
                      <button type="button" className="btn btn-sm btn-outline" onClick={() => { void download(row.id); }}>Télécharger</button>
                      {directory.yearId && !superseded.has(row.id) && (
                        <>
                          {directory.canUpload && <button type="button" className="btn btn-sm btn-outline" onClick={() => open({ kind: 'upload', previous: row })}>Remplacer la pièce</button>}
                          {directory.canReview && (
                            <>
                              {row.status !== 'CONFORME' && <button type="button" className="btn btn-sm btn-primary" onClick={() => open({ kind: 'review', row, status: 'CONFORME' })}>Déclarer conforme</button>}
                              {row.status !== 'NON_CONFORME' && <button type="button" className="btn btn-sm btn-outline" onClick={() => open({ kind: 'review', row, status: 'NON_CONFORME' })}>Déclarer non conforme</button>}
                            </>
                          )}
                        </>
                      )}
                    </div>
                    {directory.reviews.some(review => review.document_id === row.id) && (
                      <SecondaryDetails title="Historique de vérification">
                        {directory.reviews.filter(review => review.document_id === row.id).map(review => (
                          <p key={review.id}>{labels[String(review.status)]} · {String(review.reason)}</p>
                        ))}
                      </SecondaryDetails>
                    )}
                  </article>
                ))}
              </div>
            </DataPanel>
          );
        })()}
      </>
    )}
    {studentMatricule && issuedDocuments.length > 0 && <section className="card"><div className="card-header"><h2>Documents établis & Relevés officiels</h2><span className="pill pill-default">{issuedDocuments.length} document(s)</span></div><div className="workspace-stack" style={{ gap: '0.75rem', marginTop: '0.75rem' }}>{issuedDocuments.map(document => <div key={document.id} className="dossier-doc-card"><div className="dossier-doc-main"><div><strong>{document.kind === 'RELEVE' ? 'Relevé de notes officiel REESAO' : String(document.reference || 'Document établi')}</strong><div className="cell-sub">Réf. {String(document.reference || '—')} · Émis le {connectedRecordValue('generated_documents', 'issued_at', document.issued_at, portal.relationalSnapshot)}</div></div></div><div className="btn-group">{document.kind === 'RELEVE' && <TranscriptPrintAction document={document} />}</div></div>)}</div></section>}
    {previewDoc && (
      <DocumentPreview
        filename={String(previewDoc.filename)}
        mimeType={String(previewDoc.mime_type || (String(previewDoc.filename).toLowerCase().endsWith('.pdf') ? 'application/pdf' : 'image/jpeg'))}
        load={async (signal) => {
          const url = await studentDocumentUrl(previewDoc.id, portal.activeRole);
          const res = await fetch(url, { signal });
          if (!res.ok) throw new Error('Impossible de charger le document.');
          return res.blob();
        }}
        download={() => download(previewDoc.id)}
        onClose={() => setPreviewDoc(null)}
      />
    )}
    {action && <WorkPage title={label} busy={busy} onClose={() => setAction(null)}><ReviewedForm busy={busy} error={error} confirmLabel={label} onConfirm={() => { void save(); }} fields={action.kind === 'upload' ? [{ label: 'Étudiant', value: studentName(selectedStudentId) }, { label: 'Inscription', value: selectedEnrollmentId }, { label: 'Type de pièce', value: String(selectedType?.name || '') }, { label: 'Fichier', value: file ? `${file.name} · ${file.size.toLocaleString('fr-FR')} octets` : '' }, ...(action.previous ? [{ label: 'Version remplacée', value: String(action.previous.version) }] : [])] : [{ label: 'Fichier', value: String(action.row.filename) }, { label: 'Conformité', previous: labels[String(action.row.status)], value: labels[action.status] }]}
      consequence={action.kind === 'upload' ? 'Le fichier sera conservé dans un stockage privé et soumis à vérification. Les versions précédentes seront conservées.' : 'Le statut sera enregistré dans l’historique de cette pièce.'}
      validate={() => action.kind === 'upload' ? !selectedStudentId || !selectedEnrollmentId || !selectedTypeId || !file ? 'Choisissez le dossier, l’inscription, le type et le fichier.' : file.size > Math.min(5242880, Number(selectedType?.max_byte_size || 5242880)) ? 'Le fichier dépasse la taille autorisée.' : null : null}>
      {action.kind === 'upload' ? <>{!studentMatricule && <div className="form-group"><label className="form-label" htmlFor="student-doc-student-select">Étudiant</label><SearchableSelect id="student-doc-student-select" label="Étudiant" required disabled={!!action.previous} placeholder="Choisir un dossier" searchPlaceholder="Rechercher par nom ou matricule…" value={selectedStudentId} options={students.map(row => ({ value: row.id, label: String(row.name), meta: String(row.matricule) }))} onChange={next => { setStudentId(next); setEnrollmentId(''); }} /></div>}{(!studentMatricule || enrollments.length !== 1) && <label className="form-group">Inscription annuelle<select className="select-input" required disabled={!!action.previous} value={selectedEnrollmentId} onChange={event => setEnrollmentId(event.target.value)}><option value="">Choisir</option>{enrollments.map(row => <option key={row.id} value={row.id}>{String(row.label || 'Inscription annuelle')} · {String(row.status)}</option>)}</select></label>}<label className="form-group">Type de pièce<select className="select-input" required disabled={!!action.previous} value={selectedTypeId} onChange={event => setTypeId(event.target.value)}><option value="">Choisir</option>{directory.types.map(row => <option key={row.id} value={row.id}>{String(row.name)}</option>)}</select></label><label className="form-group">Fichier PDF, JPEG ou PNG (5 Mo maximum)<input className="input" type="file" required accept="application/pdf,image/jpeg,image/png" onChange={event => setFile(event.target.files?.[0] || null)} /></label></> : <p>Vérifiez la conformité de la pièce <strong>{String(action.row.filename)}</strong> ({labels[action.status]}).</p>}
      <DrawerActions><button type="submit" className="btn btn-primary">Vérifier les informations</button></DrawerActions></ReviewedForm>{error && <button className="btn btn-outline" disabled={busy} onClick={() => setReload(value => value + 1)}>Actualiser les données avant de réessayer</button>}</WorkPage>}
  </div>;
}
