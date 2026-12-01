'use client';
import ListFilters from '@/components/ui/ListFilters';
import Link from 'next/link';
import { studentPath } from '@/constants/portalRoutes';
import { useEffect, useState } from 'react';
import { usePortal } from '@/hooks/usePortal';
import { loadSupport, manageSupport } from '@/services/remoteCampusService';
import type { SupportCommand } from '@/services/persistentSupportService';
import { SUPPORT_STATUS_LABELS, type SupportDirectory } from '@/types/supportWorkspace';
import LoadingState from '@/components/ui/LoadingState';
import ErrorState from '@/components/ui/ErrorState';
import WorkPage from '@/components/ui/WorkPage';
import ReviewedForm from '@/components/ui/ReviewedForm';
import DrawerActions from '@/components/ui/DrawerActions';
import ResponsiveTable from '@/components/ui/ResponsiveTable';
import PageHeader from '@/components/ui/PageHeader';
import DataPanel from '@/components/ui/DataPanel';
import WorkspaceSummary from '@/components/ui/WorkspaceSummary';
import StudentProgramCorrectionDialog from './StudentProgramCorrectionDialog';
import { Inbox, Clock, CheckCircle2 } from 'lucide-react';

type Action = { kind: 'create' } | { kind: 'reply'; ticketId: string } | { kind: 'transition'; ticketId: string; target: 'IN_PROGRESS' | 'RESOLVED' };
const priorities: Record<string, string> = { LOW: 'Faible', MEDIUM: 'Normale', HIGH: 'Haute', CRITICAL: 'Critique' };
const statusPillClass = (value: string) => value === 'RESOLVED' || value === 'CLOSED' ? 'pill-success' : value === 'IN_PROGRESS' ? 'pill-info' : 'pill-warning';
const priorityPillClass = (value: string) => value === 'CRITICAL' ? 'pill-danger' : value === 'HIGH' ? 'pill-warning' : 'pill-default';
const formatTicketDate = (value: unknown) => value ? new Intl.DateTimeFormat('fr-FR', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Lome' }).format(new Date(String(value))) : '—';
function searchText(value: string) {
  return value.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('fr').trim();
}

function correctionOrder(status: unknown) {
  if (status === 'OPEN') return 0;
  if (status === 'IN_PROGRESS') return 1;
  return 2;
}

export default function SupportWorkspace({ corrections = false }: { corrections?: boolean }) {
  const portal = usePortal();
  const [directory, setDirectory] = useState<SupportDirectory | null>(null);
  const [loadError, setLoadError] = useState('');
  const [reload, setReload] = useState(0);
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [action, setAction] = useState<Action | null>(null);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [priority, setPriority] = useState<'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL'>('MEDIUM');
  const [body, setBody] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [success, setSuccess] = useState('');
  const [correctionId, setCorrectionId] = useState<string | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    setLoadError('');
    void loadSupport(portal.activeRole, controller.signal, corrections).then(data => { if (!controller.signal.aborted) setDirectory(data); }).catch(cause => { if (!controller.signal.aborted) setLoadError(cause instanceof Error ? cause.message : 'Chargement impossible.'); });
    return () => controller.abort();
  }, [portal.activeRole, portal.academicYearSelection, reload, corrections]);
  function open(next: Action) { setAction(next); setError(''); setTitle(''); setDescription(''); setCategoryId(''); setPriority('MEDIUM'); setBody(''); }
  if (!directory) return loadError ? <ErrorState title="Support indisponible" message={loadError} onRetry={() => setReload(value => value + 1)} /> : <LoadingState label="Chargement des demandes…" variant="table" />;
  const studentsByTicket = new Map(directory.students?.map(student => [student.ticketId, student]));
  const terms = searchText(query).split(/\s+/);
  const tickets = directory.tickets.filter(ticket => {
    if (status && ticket.status !== status) return false;
    const student = studentsByTicket.get(ticket.id);
    const content = searchText([ticket.reference, ticket.title, ticket.description, student?.name, student?.matricule].join(' '));
    return terms.every(term => content.includes(term));
  }).sort((a, b) => {
    const order = corrections ? correctionOrder(a.status) - correctionOrder(b.status) : 0;
    return order || String(b.created_at).localeCompare(String(a.created_at));
  });
  const selected = directory.tickets.find(ticket => ticket.id === selectedId);
  const selectedCorrection = Boolean(selected && directory.correctionTicketIds?.includes(selected.id));
  const selectedStudent = directory.students?.find(student => student.ticketId === selectedId);
  const canManageSelected = selectedCorrection ? directory.canManageCorrections : directory.canManage;
  const canCorrectSelected = selectedCorrection && directory.canManageCorrections && directory.yearId && directory.programCorrection?.enrollments.some(row => row.ticketId === selectedId);
  const current = action && action.kind !== 'create' ? directory.tickets.find(ticket => ticket.id === action.ticketId) : null;
  const actionLabel = action?.kind === 'create' ? 'Ouvrir une demande' : action?.kind === 'reply' ? 'Envoyer la réponse' : action?.kind === 'transition' && action.target === 'IN_PROGRESS' ? 'Prendre en charge' : 'Résoudre la demande';
  async function save() {
    if (!action || !directory || busy) return;
    setBusy(true); setError('');
    try {
      const command: SupportCommand = action.kind === 'create' ? { action: 'create', revision: directory.revision, title: title.trim(), description: description.trim(), categoryId: categoryId || null, priority }
        : action.kind === 'reply' ? { action: 'reply', revision: directory.revision, ticketId: action.ticketId, body: body.trim() }
          : { action: 'transition', revision: directory.revision, ticketId: action.ticketId, fromStatus: current?.status as 'OPEN' | 'IN_PROGRESS', toStatus: action.target, reason: body.trim() };
      await manageSupport(command, portal.activeRole);
      setAction(null); if (action.kind === 'create') setSelectedId(null); setSuccess('La demande a été enregistrée.');
      await portal.refreshCampus();
      setReload(value => value + 1);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Enregistrement impossible.'); }
    finally { setBusy(false); }
  }
  return <div className="domain-workspace workspace-stack support-workspace">
    <PageHeader
      eyebrow={corrections ? 'SCOLARITÉ' : 'ASSISTANCE & SUPPORT'}
      title={corrections ? 'Corrections scolaires' : directory.canManage ? 'Centre de support' : 'Mes demandes de support'}
      description={corrections ? 'Prenez en charge les erreurs de filière ou de niveau signalées par les étudiants et échangez avec eux.' : 'Suivez vos demandes d’assistance et de correction scolaire, échangez avec les responsables et consultez les réponses.'}
    >
      <button className="btn btn-outline" onClick={() => setReload(value => value + 1)}>Actualiser</button>
      {!corrections && <button className="btn btn-primary" disabled={!directory.yearId} onClick={() => open({ kind: 'create' })}>+ Ouvrir une demande</button>}
    </PageHeader>
    {!directory.yearId && <p className="info-box">Toutes les années : consultation uniquement. Choisissez une année précise pour écrire.</p>}
    {success && <p role="status" className="info-box">{success}</p>}
    {loadError && <p role="alert" className="restricted-box">{loadError}<button className="btn btn-outline" onClick={() => setReload(value => value + 1)}>Réessayer</button></p>}
    <WorkspaceSummary
      label={corrections ? 'Vue d’ensemble des corrections scolaires' : 'Vue d’ensemble des demandes de support'}
      items={[
        {
          label: 'En attente',
          value: directory.tickets.filter(t => t.status === 'OPEN').length.toLocaleString('fr-FR'),
          description: 'Demandes ouvertes à prendre en charge',
          icon: <Inbox size={20} />,
          tone: directory.tickets.some(t => t.status === 'OPEN') ? 'warning' : undefined,
        },
        {
          label: 'En cours',
          value: directory.tickets.filter(t => t.status === 'IN_PROGRESS').length.toLocaleString('fr-FR'),
          description: 'Demandes en cours de traitement',
          icon: <Clock size={20} />,
          tone: 'primary',
        },
        {
          label: 'Résolues',
          value: directory.tickets.filter(t => ['RESOLVED', 'CLOSED'].includes(String(t.status))).length.toLocaleString('fr-FR'),
          description: 'Demandes clôturées sur cette année',
          icon: <CheckCircle2 size={20} />,
        },
      ]}
    />
    <DataPanel
      title={corrections ? 'Demandes de correction' : 'Suivi des demandes'}
      meta={<span className="data-panel-title-count">{tickets.length} / {directory.tickets.length} demande(s)</span>}
      toolbar={
        <ListFilters count={directory.tickets.length} active={Boolean(query || status)}>
          <div className="panel-filter-grid">
            <label className="form-group">Rechercher
              <input type="search" className="input" value={query} onChange={event => setQuery(event.target.value)} placeholder="Référence, étudiant, titre…" />
            </label>
            <label className="form-group">État
              <select className="select-input" value={status} onChange={event => setStatus(event.target.value)}>
                <option value="">Tous les états</option>
                {Object.entries(SUPPORT_STATUS_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </label>
            {(query || status) && (
              <div className="btn-group">
                <button type="button" className="btn btn-sm btn-outline" onClick={() => { setQuery(''); setStatus(''); }}>Réinitialiser</button>
              </div>
            )}
          </div>
        </ListFilters>
      }
    >
      <div className="table-wrap">
        <ResponsiveTable className="data-table">
          <thead>
            <tr>
              <th>{corrections ? 'Étudiant et demande' : 'Demande'}</th>
              <th>Date</th>
              <th>Priorité</th>
              <th>État</th>
              <th style={{ textAlign: 'right' }}>Action</th>
            </tr>
          </thead>
          <tbody>
            {tickets.map(ticket => (
              <tr key={ticket.id}>
                <td>
                  <strong>{corrections && studentsByTicket.get(ticket.id)?.name || String(ticket.title)}</strong>
                  <div className="cell-sub">
                    {corrections && studentsByTicket.get(ticket.id)?.matricule && <>{studentsByTicket.get(ticket.id)?.matricule} · </>}{String(ticket.reference)}
                    {!corrections && studentsByTicket.has(ticket.id) && ` · ${studentsByTicket.get(ticket.id)?.name} (${studentsByTicket.get(ticket.id)?.matricule})`}
                  </div>
                  {corrections && Boolean(ticket.description) && <div className="cell-sub">{String(ticket.description).length > 140 ? String(ticket.description).slice(0, 137) + "…" : String(ticket.description)}</div>}
                </td>
                <td className="cell-sub">{formatTicketDate(ticket.created_at)}</td>
                <td><span className={`pill ${priorityPillClass(String(ticket.priority))}`}>{priorities[String(ticket.priority)] || 'Normale'}</span></td>
                <td><span className={`pill ${statusPillClass(String(ticket.status))}`}>{SUPPORT_STATUS_LABELS[String(ticket.status)] || String(ticket.status)}</span></td>
                <td style={{ textAlign: 'right' }}>
                  <button type="button" className="btn btn-sm btn-outline" onClick={() => setSelectedId(ticket.id)}>Ouvrir le suivi</button>
                </td>
              </tr>
            ))}
            {!tickets.length && (
              <tr>
                <td colSpan={5} style={{ textAlign: 'center', padding: '32px' }}>
                  {query || status ? 'Aucune demande pour ces filtres.' : 'Aucune demande enregistrée.'}
                </td>
              </tr>
            )}
          </tbody>
        </ResponsiveTable>
      </div>
    </DataPanel>
    {selected && (
      <WorkPage title={String(selected.title)} onClose={() => setSelectedId(null)}>
        <div className="workspace-stack support-thread">
          <div className="session-detail-hero">
            <div className="session-detail-hero-main">
              <div className="session-detail-badges">
                <span className={`pill ${statusPillClass(String(selected.status))}`}>{SUPPORT_STATUS_LABELS[String(selected.status)] || String(selected.status)}</span>
                <span className={`pill ${priorityPillClass(String(selected.priority))}`}>{priorities[String(selected.priority)] || 'Normale'}</span>
                <span className="pill pill-default">{String(selected.reference)}</span>
              </div>
              {selectedStudent && (
                <p className="session-detail-day" style={{ textTransform: 'none' }}>
                  {selectedStudent.name} · <code>{selectedStudent.matricule}</code>
                </p>
              )}
              <p className="session-detail-time">Créée le {formatTicketDate(selected.created_at)}</p>
            </div>
            {selectedStudent && corrections && (
              <div className="session-detail-cta">
                <Link className="btn btn-sm btn-outline" href={studentPath(selectedStudent.matricule)}>
                  Consulter le dossier étudiant
                </Link>
              </div>
            )}
          </div>
          <section className="card">
            <p style={{ margin: 0, whiteSpace: 'pre-wrap', lineHeight: 1.6 }}>{String(selected.description || 'Aucune description.')}</p>
          </section>
          {selectedCorrection && !['RESOLVED', 'CLOSED'].includes(String(selected.status)) && (
            <p className="info-box">
              Cette demande concerne une correction de filière ou de niveau. La prise en charge et les échanges ne modifient pas l’inscription. La demande reste ouverte tant que la correction effective n’est pas enregistrée.
            </p>
          )}
          <h3>Échanges et suivi</h3>
          {directory.messages.filter(message => message.ticket_id === selected.id).sort((a, b) => String(a.created_at).localeCompare(String(b.created_at))).map(message => (
            <section className="card" key={message.id}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: '8px', marginBottom: '6px', flexWrap: 'wrap' }}>
                <strong>{message.author_id === selected.author_id ? 'Auteur de la demande' : selectedCorrection ? 'Scolarité' : 'Support technique'}</strong>
                <span className="cell-sub">{formatTicketDate(message.created_at)}</span>
              </div>
              <p style={{ margin: 0, whiteSpace: 'pre-wrap' }}>{String(message.body)}</p>
            </section>
          ))}
          {!directory.messages.some(message => message.ticket_id === selected.id) && <p className="cell-sub">Aucun échange pour le moment.</p>}
          <DrawerActions>
            {canCorrectSelected && ['OPEN', 'IN_PROGRESS'].includes(String(selected.status)) && (
              <button className="btn btn-primary" onClick={() => setCorrectionId(selected.id)}>Corriger la formation</button>
            )}
            {directory.yearId && !['RESOLVED', 'CLOSED'].includes(String(selected.status)) && (
              <button
                className={`btn ${canCorrectSelected && ['OPEN', 'IN_PROGRESS'].includes(String(selected.status)) ? 'btn-outline' : 'btn-primary'}`}
                onClick={() => open({ kind: 'reply', ticketId: selected.id })}
              >
                Répondre
              </button>
            )}
            {directory.yearId && canManageSelected && (selected.status === 'OPEN' || !selectedCorrection && selected.status === 'IN_PROGRESS') && (
              <button className="btn btn-outline" onClick={() => open({ kind: 'transition', ticketId: selected.id, target: selected.status === 'OPEN' ? 'IN_PROGRESS' : 'RESOLVED' })}>
                {selected.status === 'OPEN' ? 'Prendre en charge' : 'Résoudre la demande'}
              </button>
            )}
          </DrawerActions>
        </div>
      </WorkPage>
    )}
    {correctionId && directory.programCorrection && <StudentProgramCorrectionDialog ticketId={correctionId} revision={directory.revision} directory={directory.programCorrection} onClose={() => setCorrectionId(null)} onSaved={result => { setCorrectionId(null); setSelectedId(null); setSuccess(result === 'verified' ? 'La formation est déjà correcte. La vérification est enregistrée et la demande est résolue.' : 'La formation et le groupe ont été corrigés. La demande est résolue.'); setReload(value => value + 1); }} />}
    {action && <WorkPage title={actionLabel} busy={busy} onClose={() => setAction(null)}><ReviewedForm busy={busy} error={error} onConfirm={() => { void save(); }} confirmLabel={actionLabel}
      fields={action.kind === 'create' ? [{ label: 'Titre', value: title.trim() }, { label: 'Description', value: description.trim() }, { label: 'Priorité', value: priorities[priority] }, { label: 'Catégorie', value: String(directory.categories.find(category => category.id === categoryId)?.name || 'Non précisée') }] : [{ label: 'Demande', value: String(current?.title || '') }, ...(action.kind === 'transition' ? [{ label: 'État', previous: SUPPORT_STATUS_LABELS[String(current?.status)], value: SUPPORT_STATUS_LABELS[action.target] }] : []), { label: action.kind === 'reply' ? 'Réponse' : 'Compte rendu', value: body.trim() }]}
      consequence={action.kind === 'create' ? 'La demande sera enregistrée pour cette année et visible par le support technique.' : action.kind === 'reply' ? selectedCorrection ? 'Ce message sera conservé dans le suivi, visible par l’étudiant et la scolarité.' : 'Ce message sera conservé dans le suivi, visible par l’auteur et le support technique.' : 'L’état et le compte rendu seront enregistrés ensemble dans le suivi de la demande.'}
      validate={() => action.kind === 'create' ? !title.trim() || description.trim().length < 3 ? 'Saisissez un titre et une description d’au moins trois caractères.' : null : body.trim().length < 3 ? 'Le message doit contenir au moins trois caractères.' : null}>
      {action.kind === 'create' ? <><label className="form-group">Titre<input className="input" required maxLength={160} value={title} onChange={event => setTitle(event.target.value)} /></label><label className="form-group">Description<textarea className="input" required minLength={3} maxLength={5000} value={description} onChange={event => setDescription(event.target.value)} /></label><label className="form-group">Catégorie<select className="select-input" value={categoryId} onChange={event => setCategoryId(event.target.value)}><option value="">Non précisée</option>{directory.categories.map(category => <option key={category.id} value={category.id}>{String(category.name)}</option>)}</select></label><label className="form-group">Priorité<select className="select-input" value={priority} onChange={event => setPriority(event.target.value as typeof priority)}>{Object.entries(priorities).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label></> : <label className="form-group">{action.kind === 'reply' ? 'Réponse' : 'Compte rendu'}<textarea className="input" required minLength={3} maxLength={action.kind === 'reply' ? 5000 : 1000} value={body} onChange={event => setBody(event.target.value)} /></label>}
      <DrawerActions><button type="submit" className="btn btn-primary">Vérifier les informations</button></DrawerActions>
    </ReviewedForm>{error && <button className="btn btn-outline" disabled={busy} onClick={() => setReload(value => value + 1)}>Actualiser les données avant de réessayer</button>}</WorkPage>}
  </div>;
}
