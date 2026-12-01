import { z } from 'zod';
import { academicYearRequestHeaders } from './academicYearSelection';
import { getSupabaseBrowserClient } from '@/lib/supabase/client';
import type { RoleName } from '@/types/permissions';
import type { RelationalSnapshot, PersistentChange } from '@/types/persistence';

export class RemoteRequestError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export const roleHeaderValue = (role: RoleName) => role.normalize('NFD').replace(/[\u0300-\u036f]/g, '');

async function headers(role?: RoleName, useResolvedYear = true) {
  const session = await getSupabaseBrowserClient().auth.getSession();
  if (!session.data.session) throw new RemoteRequestError(401, 'Connexion requise.');
  return { ...academicYearRequestHeaders(useResolvedYear), Authorization: `Bearer ${session.data.session.access_token}`, ...(role ? { 'x-escen-role': roleHeaderValue(role) } : {}) };
}
async function readResponse(response: Response) {
  let data;
  try { data = await response.json(); } catch { throw new RemoteRequestError(response.ok ? 502 : response.status, 'Le service a renvoyé une réponse illisible. Réessayez.'); }
  if (!response.ok) throw new RemoteRequestError(response.status, data.error || 'Service temporairement indisponible.');
  return data;
}
export async function admissionsOperation(role: RoleName, body?: Record<string, unknown> | FormData, signal?: AbortSignal): Promise<unknown> {
  const multipart = body instanceof FormData;
  return readResponse(await fetch('/api/admissions', { method: body ? 'POST' : 'GET', headers: { ...await headers(role), ...(body && !multipart ? { 'Content-Type': 'application/json' } : {}) },
    ...(body ? { body: multipart ? body : JSON.stringify(body) } : {}), signal, cache: 'no-store' }));
}
export async function admissionNotices(role: RoleName, signal?: AbortSignal): Promise<{ notices: import('@/types/admissions').ApplicationNotice[] }> {
  return readResponse(await fetch('/api/admissions?view=notifications', { headers: await headers(role), cache: 'no-store', signal }));
}
export async function downloadAdmissionLetter(id: string, reference: string, role: RoleName) {
  const response = await fetch(`/api/admissions?letter=${encodeURIComponent(id)}`, { headers: await headers(role), cache: 'no-store' });
  if (!response.ok) { await readResponse(response); return; }
  const url = URL.createObjectURL(await response.blob()); const anchor = document.createElement('a');
  anchor.href = url; anchor.download = `${reference}.html`; anchor.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}
const snapshotSchema = z.object({
  revision: z.number().int().nonnegative(),
  tables: z.record(z.string(), z.array(z.object({ id: z.string().min(1) }).passthrough())),
  academicContext: z.object({currentYearId:z.string().nullable(),currentYearConfigured:z.boolean().optional(),selectedYearId:z.string().nullable(),selection:z.string(),years:z.array(z.object({id:z.string(),name:z.string(),status:z.enum(['BROUILLON','OUVERTE','EN_CLOTURE','CLOTUREE']),starts_on:z.string(),ends_on:z.string()}))}).optional(),
});
export async function loadRelationalCampus(role?: RoleName, signal?: AbortSignal): Promise<RelationalSnapshot> {
  const response = await readResponse(await fetch('/api/campus', { headers: await headers(role, false), cache: 'no-store', signal }));
  const result = snapshotSchema.safeParse(response);
  if (!result.success) throw new Error('Les dossiers reçus sont incomplets. Réessayez le chargement.');
  return result.data;
}

export async function loadWebsiteProspects(role: RoleName, cursor?: { createdAt: string; id: string }, signal?: AbortSignal): Promise<import('@/types/website').WebsiteProspectsPage> {
  const query = new URLSearchParams(cursor ? { beforeCreatedAt: cursor.createdAt, beforeId: cursor.id } : {});
  return readResponse(await fetch(`/api/website-prospects?${query}`, { headers: await headers(role), cache: 'no-store', signal }));
}

export async function saveRelationalChanges(revision: number, changes: PersistentChange[], role?: RoleName): Promise<number> {
  const data = await readResponse(await fetch('/api/campus',{ method:'POST',headers:{ ...await headers(role),'Content-Type':'application/json' },body:JSON.stringify({ revision,changes }) }));
  return data.revision;
}
export async function loadAccountSession(role?: RoleName, accessToken?: string) {
  const requestHeaders = accessToken
    ? { ...academicYearRequestHeaders(true), Authorization: `Bearer ${accessToken}`, ...(role ? { 'x-escen-role': roleHeaderValue(role) } : {}) }
    : await headers(role);
  return readResponse(await fetch('/api/session',{ headers:requestHeaders,cache:'no-store', signal: AbortSignal.timeout(15000) }));
}
export async function updatePersistentAccount(id: string, values: { action: 'activate' | 'deactivate' | 'archive' | 'role'; reason: string; role?: RoleName; previousRole?: RoleName | null }, role: RoleName): Promise<void> {
  await readResponse(await fetch(`/api/accounts/${encodeURIComponent(id)}`, { method: 'PATCH', headers: { ...await headers(role), 'Content-Type': 'application/json' }, body: JSON.stringify(values) }));
}
export async function saveStudentProfile(matricule: string, values: Record<string, string>, role: RoleName, revision:number): Promise<void> {
  await readResponse(await fetch(`/api/students/${encodeURIComponent(matricule)}`, { method: 'PATCH', headers: { ...await headers(role), 'Content-Type': 'application/json' }, body: JSON.stringify({...values,revision}) }));
}

export async function loadPersonnel(role: RoleName, signal?: AbortSignal): Promise<{ records: import('@/types/staff').PersonnelRecord[]; revision: number }> {
  const data = await readResponse(await fetch('/api/staff', { headers: await headers(role), cache: 'no-store', signal }));
  return data;
}
export async function createPersonnel(values: import('@/types/staff').PersonnelForm, role: RoleName): Promise<{ digitalAccess?: import('@/types/teacherDigitalAccess').TeacherDigitalAccessResult }> {
  return readResponse(await fetch('/api/staff', { method: 'POST', headers: { ...await headers(role), 'Content-Type': 'application/json' }, body: JSON.stringify(values) }));
}

export async function loadCatalog(collection: string, role: RoleName, signal?: AbortSignal, yearId?: string): Promise<import('@/types/persistence').CatalogSnapshot> {
  return readResponse(await fetch(`/api/catalog/${encodeURIComponent(collection)}`, { headers: { ...await headers(role), ...(yearId ? { 'x-escen-year': yearId } : {}) }, cache: 'no-store', signal }));
}
export async function mutateCatalog(collection: string, values: { revision: number; values?: Record<string,unknown>; reason: string; sourceRowId?:string }, role: RoleName, id?: string, archive = false, yearId?: string): Promise<{ id?: string; revision: number }> {
  return readResponse(await fetch(`/api/catalog/${encodeURIComponent(collection)}${id ? `/${encodeURIComponent(id)}` : ''}`, { method: archive ? 'DELETE' : id ? 'PATCH' : 'POST', headers: { ...await headers(role), ...(yearId ? { 'x-escen-year': yearId } : {}), 'Content-Type':'application/json' }, body: JSON.stringify(values) }));
}

export async function updatePersonnel(personId: string, values: import('@/types/staff').PersonnelForm & {revision:number;reason:string}, role:RoleName):Promise<void> {
  const {firstname,lastname,email,phone,employeeNumber,position,contractType,revision,reason}=values;
  const body={firstname,lastname,email,phone,employeeNumber,position:position || '',contractType:contractType || 'PERMANENT',revision,reason};
  await readResponse(await fetch(`/api/staff/${encodeURIComponent(personId)}`,{method:'PATCH',headers:{...await headers(role),'Content-Type':'application/json'},body:JSON.stringify(body)}));
}
export async function archivePersonnel(personId:string, revision:number, reason:string, role:RoleName):Promise<void> {
  await readResponse(await fetch(`/api/staff/${encodeURIComponent(personId)}`,{method:'DELETE',headers:{...await headers(role),'Content-Type':'application/json'},body:JSON.stringify({revision,reason})}));
}
export async function createStudentRecord(matricule:string | undefined, person:Record<string,string>,role:RoleName):Promise<{matricule:string}> {
  return readResponse(await fetch('/api/students',{method:'POST',headers:{...await headers(role),'Content-Type':'application/json'},body:JSON.stringify({...(matricule ? {matricule} : {}),person})}));
}
export async function archiveStudentRecord(matricule:string, reason:string, role:RoleName):Promise<void> {
  await readResponse(await fetch(`/api/students/${encodeURIComponent(matricule)}`,{method:'DELETE',headers:{...await headers(role),'Content-Type':'application/json'},body:JSON.stringify({reason})}));
}

export async function loadPreparedSubjects(role:RoleName,signal?:AbortSignal):Promise<import('@/types/subject').SubjectDirectory> {
  return readResponse(await fetch('/api/subjects',{headers:await headers(role),cache:'no-store',signal}));
}
export async function savePreparedSubject(subject:import('@/types/subject').SubjectInput,revision:number,reason:string,role:RoleName,previousId?:string):Promise<{id:string}> {
  return readResponse(await fetch('/api/subjects',{method:'POST',headers:{...await headers(role),'Content-Type':'application/json'},body:JSON.stringify({subject,revision,reason,...(previousId?{previousId}:{})})}));
}

export async function loadWebsiteData<T>(kind: 'articles' | 'galleries' | 'admissions' | 'brochure-programs', role: RoleName, signal?: AbortSignal): Promise<T> {
  return readResponse(await fetch(`/api/website-management?kind=${kind}`, { headers: await headers(role), cache: 'no-store', signal }));
}
export async function saveWebsiteData(values: Record<string, unknown>, role: RoleName): Promise<void> {
  await readResponse(await fetch('/api/website-management', { method: 'POST', headers: { ...await headers(role), 'Content-Type': 'application/json' }, body: JSON.stringify(values) }));
}
export async function downloadApplicationDocument(id: string, role: RoleName): Promise<string> {
  const result = await readResponse(await fetch(`/api/website-management?kind=document&id=${encodeURIComponent(id)}`, { headers: await headers(role), cache: 'no-store' }));
  return result.url;
}

export async function changeAcademicYear(values: { action: 'current' | 'transition'; yearId: string | null; status?: string; revision: number; reason: string }, role: RoleName): Promise<{ revision: number }> {
  return await readResponse(await fetch('/api/academic-years', {method:'POST',headers:{...await headers(role),'Content-Type':'application/json'},body:JSON.stringify(values)}));
}
export async function loadAcademicYearChangeReview(role: RoleName): Promise<import('@/types/academicYearContext').AcademicYearChangeReview> {
  return readResponse(await fetch('/api/academic-years?view=change', { headers: await headers(role), cache: 'no-store' }));
}

export async function loadYearClosureReview(yearId: string, role: RoleName, signal?: AbortSignal): Promise<import('@/services/academicYearClosureService').YearClosureReview> {
  return readResponse(await fetch(`/api/academic-years?yearId=${encodeURIComponent(yearId)}`, { headers: await headers(role), cache: 'no-store', signal }));
}

export async function loadReenrollmentCandidates(role: RoleName, signal?: AbortSignal): Promise<import('@/services/reenrollmentService').ReenrollmentDirectory> {
  return readResponse(await fetch('/api/reenrollments',{headers:await headers(role),cache:'no-store',signal}));
}

export async function loadStudentRecord(matricule: string, role: RoleName, signal?: AbortSignal): Promise<{student: import('@/types/student').Student}> {
  return readResponse(await fetch(`/api/students/${encodeURIComponent(matricule)}`,{headers:await headers(role),cache:'no-store',signal}));
}
export async function studentOperations(matricule:string,role:RoleName,body?:Record<string,unknown>,signal?:AbortSignal) {
  return readResponse(await fetch(`/api/students/${encodeURIComponent(matricule)}/operations`,{method:body?'POST':'GET',headers:{...await headers(role),...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{}),cache:'no-store',signal}));
}
export async function loadStudentReceipt(matricule:string,receiptId:string,role:RoleName):Promise<{receipt:import('@/types/paymentReceipt').PaymentReceiptDocument}> {
  return readResponse(await fetch(`/api/students/${encodeURIComponent(matricule)}/operations?receiptId=${encodeURIComponent(receiptId)}`,{headers:await headers(role),cache:'no-store'}));
}
export async function loadYearPreparation(yearId:string,role:RoleName,signal?:AbortSignal):Promise<{checks:import('@/services/yearPreparationService').YearPreparationCheck[];ready:boolean;previousYear?:{id:string;name:string}|null;previousSummary?:import('@/services/yearPreparationService').ReconductConfigSummary|null}>{
 return readResponse(await fetch('/api/year-preparation',{headers:{...await headers(role),'x-escen-year':yearId},cache:'no-store',signal}));
}
export async function reconductYearPreparation(values:{targetYearId:string;previousYearId:string;revision:number;reason:string;step?:string},role:RoleName):Promise<{revision:number;count:number}>{
 return readResponse(await fetch('/api/year-preparation',{method:'POST',headers:{...await headers(role),'Content-Type':'application/json'},body:JSON.stringify({action:'reconduct_previous_year',...values})}));
}
export async function enrollmentOperation(role:RoleName,body?:Record<string,unknown>,signal?:AbortSignal){
 return readResponse(await fetch('/api/enrollments',{method:body?'POST':'GET',headers:{...await headers(role),...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{}),signal,cache:'no-store'}));
}


export async function loadWebsiteBrochures(role: RoleName, signal?: AbortSignal): Promise<import('@/types/website').WebsiteBrochure[]> {
  return readResponse(await fetch('/api/website-brochures', { headers: await headers(role), cache: 'no-store', signal }));
}
export async function saveWebsiteBrochure(metadata: Record<string, unknown>, file: File | null, role: RoleName): Promise<void> {
  const body = new FormData();
  body.set('metadata', JSON.stringify(metadata));
  if (file) body.set('file', file);
  await readResponse(await fetch('/api/website-brochures', { method: 'POST', headers: await headers(role), body }));
}

export async function manageEvaluation(role: RoleName, body: Record<string, unknown>): Promise<{ id?: string; revision: number }> {
  return readResponse(await fetch('/api/evaluations', { method: 'POST', headers: { ...await headers(role), 'Content-Type': 'application/json' }, body: JSON.stringify(body) }));
}

export async function manageComplaint(role: RoleName, body: Record<string, unknown>): Promise<{ id?: string; revision: number }> {
  return readResponse(await fetch('/api/complaints', { method: 'POST', headers: { ...await headers(role), 'Content-Type': 'application/json' }, body: JSON.stringify(body) }));
}

export async function loadTeachers(role: RoleName, signal?: AbortSignal): Promise<import('@/types/teachers').TeacherDirectory> {
  return readResponse(await fetch('/api/teachers', { headers: await headers(role), cache: 'no-store', signal }));
}

export async function loadAttendances(role: RoleName, signal?: AbortSignal): Promise<import('@/types/attendanceManagement').AttendanceDirectory> {
  return readResponse(await fetch('/api/attendances', { headers: await headers(role), cache: 'no-store', signal }));
}

export async function manageAttendance(role: RoleName, command: import('@/types/attendanceManagement').AttendanceCommand): Promise<{ revision: number }> {
  return readResponse(await fetch('/api/attendances', { method: 'POST', headers: { ...await headers(role), 'Content-Type': 'application/json' }, body: JSON.stringify(command) }));
}

export async function loadAttendanceJustification(role: RoleName, id: string): Promise<{ url: string }> {
  return readResponse(await fetch(`/api/attendances?justificationId=${encodeURIComponent(id)}`, { headers: await headers(role), cache: 'no-store' }));
}

export async function manageTeacher(role: RoleName, command: import('@/types/teachers').TeacherCommand): Promise<{ id: string; revision: number; digitalAccess?: import('@/types/teacherDigitalAccess').TeacherDigitalAccessResult }> {
  return readResponse(await fetch('/api/teachers', { method: 'POST', headers: { ...await headers(role), 'Content-Type': 'application/json' }, body: JSON.stringify(command) }));
}

export async function updateScheduledTeacherContact(role: RoleName, body: {
  teacherId: string; personalEmail: string; revision: number; reason: string; assignmentId?: string; sessionId?: string; groupIds?: string[];
}): Promise<{ revision: number; digitalAccess?: import('@/types/teacherDigitalAccess').TeacherDigitalAccessResult }> {
  return readResponse(await fetch('/api/schedule/teacher-contact', { method: 'POST', headers: { ...await headers(role), 'Content-Type': 'application/json' }, body: JSON.stringify(body) }));
}

export async function loadSchedule(role: RoleName, signal?: AbortSignal): Promise<import('@/types/scheduleManagement').ScheduleDirectory> {
  return readResponse(await fetch('/api/schedule', { headers: await headers(role), cache: 'no-store', signal }));
}

export async function manageSchedule(role: RoleName, command: import('@/types/scheduleManagement').ScheduleCommand): Promise<{ id: string; revision: number }> {
  return readResponse(await fetch('/api/schedule', { method: 'POST', headers: { ...await headers(role), 'Content-Type': 'application/json' }, body: JSON.stringify(command) }));
}

export async function courseRecordingAvailability(role: RoleName, sessionId: string, signal: AbortSignal): Promise<{ available: boolean }> {
  return readResponse(await fetch(`/api/course-resources?playbackSessionId=${encodeURIComponent(sessionId)}&availability=1`, { headers: await headers(role), cache: 'no-store', signal }));
}

export async function loadCourseRecordingPlayback(
  role: RoleName,
  params: { sessionId?: string | null; resourceId?: string | null }
): Promise<{ url: string; inline?: boolean }> {
  const query = params.sessionId
    ? `playbackSessionId=${encodeURIComponent(params.sessionId)}`
    : `downloadId=${encodeURIComponent(params.resourceId || '')}`;
  return readResponse(await fetch(`/api/course-resources?${query}`, { headers: await headers(role), cache: 'no-store' }));
}


export async function loadTranscriptDocument(id: string, role: RoleName): Promise<import('@/services/transcriptDocumentService').TranscriptDocument> {
  const { issuedTranscriptSchema } = await import('@/services/transcriptDocumentService');
  const result = await readResponse(await fetch(`/api/transcripts/${encodeURIComponent(id)}`, { headers: await headers(role), cache: 'no-store' }));
  return issuedTranscriptSchema.parse(result);
}

export async function loadSupport(role: RoleName, signal?: AbortSignal, corrections = false): Promise<import('@/types/supportWorkspace').SupportDirectory> {
  return readResponse(await fetch(corrections ? '/api/support?kind=school' : '/api/support', { headers: await headers(role), cache: 'no-store', signal }));
}
export async function manageSupport(command: import('./persistentSupportService').SupportCommand, role: RoleName): Promise<{ id: string; revision: number }> {
  return readResponse(await fetch('/api/support', { method: 'POST', headers: { ...await headers(role), 'Content-Type': 'application/json' }, body: JSON.stringify(command) }));
}

export async function loadCommunications(role: RoleName, signal?: AbortSignal): Promise<import('@/types/communicationWorkspace').CommunicationDirectory> {
  return readResponse(await fetch('/api/communications', { headers: await headers(role), cache: 'no-store', signal }));
}
export async function manageCommunication(command: import('./persistentCommunicationService').CommunicationCommand, role: RoleName): Promise<{ id: string; revision: number }> {
  return readResponse(await fetch('/api/communications', { method: 'POST', headers: { ...await headers(role), 'Content-Type': 'application/json' }, body: JSON.stringify(command) }));
}

export async function loadPurchases(role: RoleName, signal?: AbortSignal): Promise<import('@/types/purchaseWorkspace').PurchaseDirectory> {
  return readResponse(await fetch('/api/purchases', { headers: await headers(role), cache: 'no-store', signal }));
}
export async function managePurchase(command: import('./persistentPurchaseService').PurchaseCommand, role: RoleName): Promise<{ id: string; revision: number }> {
  return readResponse(await fetch('/api/purchases', { method: 'POST', headers: { ...await headers(role), 'Content-Type': 'application/json' }, body: JSON.stringify(command) }));
}

export async function loadStudentDocuments(role: RoleName, signal?: AbortSignal): Promise<import('@/types/studentDocumentWorkspace').StudentDocumentDirectory> {
  return readResponse(await fetch('/api/student-documents', { headers: await headers(role), cache: 'no-store', signal }));
}
export async function uploadStudentDocument(metadata: import('zod').infer<typeof import('./studentDocumentPolicy').studentDocumentUploadSchema>, file: File, role: RoleName) {
  const body = new FormData(); body.append('metadata', JSON.stringify(metadata)); body.append('file', file);
  return readResponse(await fetch('/api/student-documents', { method: 'POST', headers: await headers(role), body }));
}
export async function reviewStudentDocument(input: import('zod').infer<typeof import('./studentDocumentPolicy').studentDocumentReviewSchema>, role: RoleName) {
  return readResponse(await fetch('/api/student-documents', { method: 'PATCH', headers: { ...await headers(role), 'Content-Type': 'application/json' }, body: JSON.stringify(input) }));
}
export async function studentDocumentUrl(id: string, role: RoleName): Promise<string> {
  return (await readResponse(await fetch(`/api/student-documents?file=${encodeURIComponent(id)}`, { headers: await headers(role), cache: 'no-store' }))).url;
}

export async function admissionDocumentBlob(id: string, role: RoleName, signal?: AbortSignal): Promise<Blob> {
  const result = await readResponse(await fetch(`/api/admissions?document=${encodeURIComponent(id)}`, { headers: await headers(role), cache: 'no-store', signal }));
  if (typeof result.url !== 'string' || !result.url) throw new Error('Le lien de téléchargement est indisponible. Réessayez.');
  const response = await fetch(result.url, { cache: 'no-store', signal });
  if (!response.ok) throw new Error('La pièce est indisponible ou le lien a expiré. Réessayez le téléchargement.');
  return response.blob();
}

export async function downloadAdmissionDocument(id: string, role: RoleName, filename = 'document'): Promise<void> {
  const url = URL.createObjectURL(await admissionDocumentBlob(id, role));
  const anchor = document.createElement('a');
  anchor.href = url; anchor.download = filename;
  document.body.appendChild(anchor); anchor.click(); anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export interface OwnProfileData {
  personId: string;
  firstname: string;
  lastname: string;
  loginEmail: string;
  personalEmail: string;
  phone: string;
  birthDate: string;
  gender: string;
  nationality: string;
  nif?: string;
  address: string;
  city: string;
  country: string;
  matricule: string | null;
  institutionalEmail: string | null;
  isStudent: boolean;
  isTeacher?: boolean;
}

export async function loadOwnProfile(role: RoleName, signal?: AbortSignal): Promise<OwnProfileData> {
  const response = await readResponse(await fetch('/api/session/profile', {
    headers: await headers(role),
    cache: 'no-store',
    signal,
  }));
  return response.profile;
}

export interface OwnProfileUpdateInput {
  phone: string;
  personalEmail: string;
  birthDate: string;
  gender: string;
  nationality: string;
  nif?: string;
  address: string;
  city: string;
  country: string;
}

export async function saveOwnProfile(values: OwnProfileUpdateInput, role: RoleName): Promise<{ updated: boolean; revision: number }> {
  return readResponse(await fetch('/api/session/profile', {
    method: 'POST',
    headers: { ...await headers(role), 'Content-Type': 'application/json' },
    body: JSON.stringify(values),
  }));
}

export async function loadAccountConnections(role: RoleName, signal: AbortSignal): Promise<Record<string, string | null>> {
  return readResponse(await fetch('/api/accounts/connections', { headers: await headers(role), cache: 'no-store', signal }));
}
