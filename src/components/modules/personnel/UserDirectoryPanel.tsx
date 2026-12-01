import ListFilters from '@/components/ui/ListFilters';
import SecondaryDetails from '@/components/ui/SecondaryDetails';
import DrawerActions from '@/components/ui/DrawerActions';
import IconButton from '@/components/ui/IconButton';
import { useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import ReviewedForm from '@/components/ui/ReviewedForm';
import type { RoleName } from '@/types';
import type { DemoUser } from '@/types/user';
import { ROLES } from '@/types/permissions';
import { ROLE_ACCESS } from '@/permissions/rolePermissions';
import { queryDemoUsers, assignableUserRoles, canAdministerUser } from '@/services/userService';
import { loadAccountConnections, updatePersistentAccount } from '@/services/remoteCampusService';
import { usePortal } from '@/hooks/usePortal';
import WorkPage from '@/components/ui/WorkPage';
import ResponsiveTable from '@/components/ui/ResponsiveTable';
import PageHeader from '@/components/ui/PageHeader';
import DataPanel from '@/components/ui/DataPanel';
import RolePermissionDetails from './RolePermissionDetails';
import { getRolePermissionSummary } from '@/services/permissionCatalogService';
interface Props { users: DemoUser[]; actor: RoleName; addUser?: (name: string, email: string, role: RoleName) => void; toggleUser?: (id: string, reason: string) => void; changeUserRole?: (id: string, role: RoleName, reason: string) => void; category?: 'staff' | 'student'; }
const rolesFor = (user: DemoUser) => user.roles ?? (user.role ? [user.role] : []);
const permissionsFor = (user: DemoUser) => new Set(rolesFor(user).flatMap(role => ROLE_ACCESS[role].permissions)).size;
export default function UserDirectoryPanel({ users, actor, category = 'staff' }: Props) {
  const portal = usePortal(); const router = useRouter();
  const [filters, setFilters] = useState({ search: '', role: '', status: '' });
  const [kind, setKind] = useState<'staff' | 'student' | 'unclassified'>(category);
  const params = useSearchParams();
  const requestedRole = category === 'staff' && params.get('role') === 'ENS' ? ROLES.ENS : '';
  const unclassified = params.get('categorie') === 'unclassified';
  useEffect(() => {
    setKind(unclassified ? 'unclassified' : category);
    setFilters({ search: '', status: '', role: requestedRole });
    setConnectionFilter('');
  }, [category, unclassified, requestedRole]);
  const [selected, setSelected] = useState<DemoUser | null>(null);
  const [action, setAction] = useState<'details' | 'role' | 'activate' | 'deactivate' | 'archive'>('details');
  const [target, setTarget] = useState<RoleName>(ROLES.STG);
  const [reason, setReason] = useState(''); const [error, setError] = useState(''); const [saving, setSaving] = useState(false);
  const showConnections = Boolean(portal.session && actor === ROLES.IT && portal.globalAccess && portal.perms.permissions.includes('user.manage'));
  const [connections, setConnections] = useState<Record<string, string | null> | null>(null);
  const [connectionError, setConnectionError] = useState(false);
  const [connectionFilter, setConnectionFilter] = useState('');
  const [refresh, setRefresh] = useState(0);
  const accountId = portal.session?.accountId;
  useEffect(() => {
    setConnections(null);
    setConnectionError(false);
    if (!showConnections) return;
    const controller = new AbortController();
    void loadAccountConnections(actor, controller.signal).then(result => {
      if (!controller.signal.aborted) setConnections(result);
    }).catch(() => { if (!controller.signal.aborted) setConnectionError(true); });
    return () => controller.abort();
  }, [actor, accountId, showConnections, refresh]);
  const lastConnection = (id: string) => {
    if (!connections) return connectionError ? 'Indisponible' : 'Chargement…';
    const value = connections[id];
    if (value === undefined) return 'Identité de connexion introuvable';
    if (value === null) return 'Jamais connecté';
    return new Date(value).toLocaleString('fr-FR', { timeZone: 'Africa/Lome', dateStyle: 'short', timeStyle: 'short' });
  };
  const categorized = users.filter(user => (user.kind ?? 'unclassified') === kind);
  const filtered = queryDemoUsers(categorized, actor, filters).filter(user => {
    if (!showConnections || !connections || !connectionFilter) return true;
    return connectionFilter === 'signed' ? Boolean(connections[user.id]) : connections[user.id] === null;
  });
  const label = kind === 'student' ? 'Comptes étudiants' : kind === 'staff' ? 'Comptes du personnel' : 'Comptes à classer';
  const open = (user: DemoUser, operation: typeof action) => { setSelected(user); setAction(operation); setTarget(user.role ?? ROLES.STG); setReason(''); setError(''); };
  return <div className="directory-workspace workspace-stack">
    <PageHeader
      eyebrow="ANNUAIRE & UTILISATEURS"
      title={label}
      description="Consultez les comptes utilisateurs, gérez les attributions de rôles et contrôlez l’état des accès."
    />
    <div className="directory-switch" aria-label="Catégorie de comptes">{(['staff', 'student', 'unclassified'] as const).map(value => <button className={kind === value ? 'selected' : ''} key={value} aria-pressed={kind === value} onClick={() => { setKind(value); router.push(value === 'student' ? '/etudiants/comptes' : '/personnel/utilisateurs' + (value === 'unclassified' ? '?categorie=unclassified' : '')); setFilters({ search: '', role: '', status: '' }); setSelected(null); }}><span>{value === 'staff' ? 'Personnel' : value === 'student' ? 'Étudiants' : 'À classer'}</span><strong>{users.filter(user => (user.kind ?? 'unclassified') === value).length}</strong></button>)}</div>
    <DataPanel title={`Annuaire (${filtered.length} / ${categorized.length})`} meta={<span className="data-panel-title-count">{categorized.filter(user => user.active).length} accès actif(s)</span>} toolbar={<ListFilters count={categorized.length} active={Boolean(filters.search || filters.role || filters.status || (showConnections && connectionFilter))}><div className="panel-filter-grid"><label className="form-group">Rechercher<input className="input" type="search" placeholder="Nom, email ou rôle" value={filters.search} onChange={event => setFilters({ ...filters, search: event.target.value })} /></label><label className="form-group">Rôle<select className="select-input" value={filters.role} onChange={event => setFilters({ ...filters, role: event.target.value })}><option value="">Tous les rôles</option>{Object.values(ROLES).map(role => <option key={role}>{role}</option>)}</select></label><label className="form-group">Accès<select className="select-input" value={filters.status} onChange={event => setFilters({ ...filters, status: event.target.value })}><option value="">Tous les accès</option><option value="ACTIF">Actifs</option><option value="INACTIF">Désactivés</option></select></label>{showConnections && <label className="form-group">Connexion au portail<select className="select-input" disabled={!connections} value={connectionFilter} onChange={event => setConnectionFilter(event.target.value)}><option value="">Tous les comptes</option><option value="signed">Déjà connectés</option><option value="never">Jamais connectés</option></select></label>}</div></ListFilters>}>
      {showConnections && <div className="btn-group"><button className="btn btn-outline" type="button" onClick={() => setRefresh(value => value + 1)}>Actualiser les connexions</button>{connectionError && <span role="alert">Lecture des connexions impossible.</span>}</div>}
      <ResponsiveTable className="data-table"><thead><tr><th>Identité</th><th>Rôles et accès</th><th>Statut</th>{showConnections && <th>Dernière connexion au portail (Lomé)</th>}<th>Actions</th></tr></thead><tbody>{filtered.map(user => <tr key={user.id} className="ledger-item"><td><strong>{user.name}</strong><div className="cell-sub">{user.email || 'Email non renseigné'}</div></td><td><div className="account-roles">{rolesFor(user).map(role => <span className="account-role" key={role}>{role}</span>)}</div>{!rolesFor(user).length && <span>Aucun rôle attribué</span>}<div className="cell-sub">{permissionsFor(user)} permission(s)</div></td><td><span className={`pill ${user.active ? 'pill-success' : 'pill-default'}`}>{user.active ? 'Actif' : 'Désactivé'}</span></td>{showConnections && <td>{lastConnection(user.id)}</td>}<td><div className="btn-group"><IconButton className="btn btn-sm btn-outline" onClick={() => open(user, 'details')} label="Ouvrir" /></div></td></tr>)}{!filtered.length && <tr><td colSpan={showConnections ? 5 : 4}>Aucun compte dans cette catégorie pour les filtres choisis.</td></tr>}</tbody></ResponsiveTable>
    </DataPanel>
    {selected && <WorkPage busy={saving} title={selected.name} onClose={() => setSelected(null)}><p>{selected.email}</p><div className="btn-group mt-2">{portal.globalAccess && portal.perms.permissions.includes('user.manage') && canAdministerUser(selected, actor) && selected.id !== portal.session?.accountId && <><button className="btn btn-outline" onClick={() => setAction('role')}>Changer le rôle</button><button className="btn btn-outline" onClick={() => setAction(selected.active ? 'deactivate' : 'activate')}>{selected.active ? 'Désactiver' : 'Activer'}</button><button className="btn btn-outline" onClick={() => setAction('archive')}>Retirer le compte</button></>}</div>
      {action !== 'details' && <ReviewedForm key={action} className="account-action-form" busy={saving} error={error} danger={action==='archive' || action==='deactivate'} confirmLabel={action==='role'?'Confirmer le rôle':action==='activate'?'Confirmer l’activation':action==='deactivate'?'Confirmer la désactivation':'Confirmer le retrait'} fields={[{label:'Compte',value:selected.name+' · '+selected.email},{label:'Action',value:action==='role'?'Changer le rôle principal':action==='activate'?'Activer':action==='deactivate'?'Désactiver':'Retirer de l’annuaire'},...(action==='role'?[{label:'Rôle principal',previous:selected.role || 'Aucun rôle',value:target},{label:'Permissions du rôle choisi',value:getRolePermissionSummary(target,actor).count+' permission(s)'}]:[])]} consequence={action==='role'?'Les droits du rôle principal seront remplacés par ceux du rôle choisi. Les autres rôles attribués restent conservés. Cette opération sera auditée.':action==='activate'?'Le compte sera activé. Une identité Auth et une attribution de rôle valides restent nécessaires pour accéder à la plateforme.':'L’accès de ce compte sera révoqué. Les dossiers, anciennes opérations et traces d’audit resteront conservés.'} onConfirm={event => { event.preventDefault(); setSaving(true); setError(''); void updatePersistentAccount(selected.id, { action, reason: reason.trim() || 'Mise à jour du compte utilisateur', ...(action === 'role' ? { role: target, previousRole: selected.role } : {}) }, actor).then(() => { portal.reportActionOutcome({title:'Compte mis à jour',detail:selected.name+' : '+(action==='role'?'rôle principal modifié. Vérifiez les droits attribués dans la fiche du compte.':action==='activate'?'accès activé. Vérifiez son rôle et sa liaison de connexion.':action==='deactivate'?'accès désactivé. Les opérations historiques restent conservées.':'compte retiré de l’annuaire. Les anciennes opérations restent conservées.')}); setSelected(null); portal.refreshCampus(); }).catch(cause => setError(cause instanceof Error ? cause.message : 'Modification impossible.')).finally(() => setSaving(false)); }}>
        <h3>{action === 'archive' ? 'Retirer définitivement ce compte des annuaires' : action === 'role' ? 'Modifier le rôle principal' : action === 'activate' ? 'Réactiver l’accès' : 'Désactiver l’accès'}</h3>
        {action === 'archive' && <p>L’accès sera révoqué. Les anciennes opérations et les traces d’audit seront conservées.</p>}
        {action === 'role' && <label>Rôle principal<select className="select-input" value={target} onChange={event => setTarget(event.target.value as RoleName)}>{assignableUserRoles(actor).map(role => <option key={role}>{role}</option>)}</select></label>}
        <DrawerActions><button className="btn btn-primary" disabled={saving}>Vérifier les changements</button></DrawerActions>{error && <p role="alert">{error}</p>}
      </ReviewedForm>}
      {rolesFor(selected).map(role => <SecondaryDetails className="mt-2" key={role} title={role}><RolePermissionDetails summary={getRolePermissionSummary(role, actor)} /></SecondaryDetails>)}
    </WorkPage>}
  </div>;
}
