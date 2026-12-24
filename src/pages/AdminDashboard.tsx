import { useEffect, useState } from 'react';
import { RoleGate } from '../components/RoleGate';
import { supabase } from '../lib/supabase';
import { Agenda } from './Agenda';

type Profile = { id: string; display_name: string | null; role: string };
type ClientRequest = {
  id: string;
  client_id: string;
  title: string;
  details: string;
  city: string;
  preferred_date: string | null;
  professional_id: string | null;
  status: string;
  created_at: string;
};
type Appointment = { id: string; status: string; amount: number | null };
type Activity = { id: number; actor_id: string | null; event_type: string; created_at: string };

function statusLabel(status: string) {
  return ({
    pending: 'En attente',
    accepted: 'Acceptée',
    declined: 'Refusée',
    assigned: 'Professionnel attribué',
    scheduled: 'Planifiée',
    completed: 'Terminée',
    cancelled: 'Annulée',
  } as Record<string, string>)[status] ?? status;
}

function AdminContent() {
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [listings, setListings] = useState<{ id: string; title: string; category: string; city: string; status: string }[]>([]);
  const [requests, setRequests] = useState<ClientRequest[]>([]);
  const [companyRequestCount, setCompanyRequestCount] = useState(0);
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [activities, setActivities] = useState<Activity[]>([]);
  const [commissionRate, setCommissionRate] = useState('');
  const [rateInput, setRateInput] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busyId, setBusyId] = useState('');
  const [assignment, setAssignment] = useState<Record<string, string>>({});

  async function load() {
    if (!supabase) return;
    const [profileResult, listingResult, requestResult, companyRequestResult, appointmentResult, activityResult, settingResult] = await Promise.all([
      supabase.from('user_profiles').select('id,display_name,role').order('created_at', { ascending: false }),
      supabase.from('service_listings').select('id,title,category,city,status').order('created_at', { ascending: false }),
      supabase.from('client_service_requests').select('id,client_id,title,details,city,preferred_date,professional_id,status,created_at').order('created_at', { ascending: false }),
      supabase.from('service_requests').select('id', { count: 'exact', head: true }),
      supabase.from('appointments').select('id,status,amount'),
      supabase.from('admin_activity').select('id,actor_id,event_type,created_at').order('created_at', { ascending: false }).limit(12),
      supabase.from('platform_settings').select('setting_value').eq('setting_key', 'commission_rate').maybeSingle(),
    ]);
    const firstError = profileResult.error ?? listingResult.error ?? requestResult.error ?? companyRequestResult.error ?? appointmentResult.error ?? activityResult.error ?? settingResult.error;
    if (firstError) setError(`Certaines données n’ont pas pu être chargées : ${firstError.message}`);
    else setError('');
    setProfiles((profileResult.data ?? []) as Profile[]);
    setListings((listingResult.data ?? []) as typeof listings);
    setRequests((requestResult.data ?? []) as ClientRequest[]);
    setCompanyRequestCount(companyRequestResult.count ?? 0);
    setAppointments((appointmentResult.data ?? []) as Appointment[]);
    setActivities((activityResult.data ?? []) as Activity[]);
    const rate = settingResult.data?.setting_value;
    setCommissionRate(rate == null ? '' : String(rate));
    setRateInput(rate == null ? '' : String(rate));
  }

  useEffect(() => { void load(); }, []);

  const clients = profiles.filter((profile) => profile.role === 'client');
  const professionals = profiles.filter((profile) => profile.role === 'professional');
  const completed = appointments.filter((appointment) => appointment.status === 'completed');
  const completedWithAmount = completed.filter((appointment) => appointment.amount !== null);
  const revenue = completedWithAmount.reduce((sum, appointment) => sum + Number(appointment.amount), 0);
  const commission = commissionRate === '' ? null : revenue * Number(commissionRate) / 100;
  const profileName = (id: string | null) => id ? profiles.find((profile) => profile.id === id)?.display_name || 'Compte sans nom' : 'Non attribué';

  async function updateRequest(id: string, values: { status?: 'accepted' | 'declined'; professional_id?: string; }) {
    if (!supabase) return;
    setBusyId(id);
    setError('');
    setNotice('');
    const { error: updateError } = await supabase.from('client_service_requests').update(values).eq('id', id);
    setBusyId('');
    if (updateError) {
      setError(`Mise à jour impossible : ${updateError.message}`);
      return;
    }
    setNotice('La demande a été mise à jour.');
    await load();
  }

  async function assignProfessional(request: ClientRequest) {
    const professionalId = assignment[request.id];
    if (!professionalId) {
      setError('Choisissez un professionnel avant de confirmer l’affectation.');
      return;
    }
    setBusyId(request.id);
    setError('');
    setNotice('');
    const { error: updateError } = await supabase!.from('client_service_requests').update({
      professional_id: professionalId,
      status: 'assigned',
    }).eq('id', request.id);
    setBusyId('');
    if (updateError) {
      setError(`Affectation impossible : ${updateError.message}`);
      return;
    }
    setNotice('Le professionnel a été affecté à la demande.');
    await load();
  }

  async function saveCommission(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!supabase) return;
    const normalized = rateInput.trim();
    const rate = normalized === '' ? null : Number(normalized);
    if (rate !== null && (!Number.isFinite(rate) || rate < 0 || rate > 100)) {
      setError('Le taux doit être compris entre 0 et 100 %, ou laissé vide.');
      return;
    }
    setError('');
    setNotice('');
    const { error: updateError } = await supabase.from('platform_settings')
      .update({ setting_value: rate }).eq('setting_key', 'commission_rate');
    if (updateError) {
      setError(`Taux non enregistré : ${updateError.message}`);
      return;
    }
    setNotice('Le taux de commission a été enregistré.');
    await load();
  }

  const activityLabel = (type: string) => ({
    'client_request.created': 'Demande client créée',
    'client_request.accepted': 'Demande acceptée',
    'client_request.declined': 'Demande refusée',
    'client_request.assigned': 'Demande affectée',
    'client_request.scheduled': 'Demande planifiée',
    'client_request.completed': 'Demande terminée',
    'client_request.cancelled': 'Demande annulée',
    'appointment.scheduled': 'Intervention planifiée',
    'appointment.completed': 'Intervention terminée',
    'appointment.cancelled': 'Intervention annulée',
    'appointment.updated': 'Intervention modifiée',
  } as Record<string, string>)[type] ?? type;

  return <section className="services-section admin-dashboard">
    <span className="eyebrow">ADMINISTRATEUR</span>
    <h1>Tableau de bord de supervision</h1>
    <p>Les indicateurs et listes sont calculés à partir des données présentes dans Supabase.</p>
    {error && <p role="alert" className="form-error">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    <div className="service-grid admin-stats">
      <article className="service-card"><h2>Clients</h2><p>{clients.length}</p></article>
      <article className="service-card"><h2>Professionnels</h2><p>{professionals.length}</p></article>
      <article className="service-card"><h2>Prestations publiées</h2><p>{listings.filter((listing) => listing.status === 'published').length}</p></article>
      <article className="service-card"><h2>Demandes à traiter</h2><p>{requests.filter((request) => request.status === 'pending').length}</p></article>
      <article className="service-card"><h2>Demandes Entreprise existantes</h2><p>{companyRequestCount}</p></article>
      <article className="service-card"><h2>Recettes enregistrées</h2><p>{revenue.toLocaleString('fr-FR', { style: 'currency', currency: 'EUR' })}</p></article>
      <article className="service-card"><h2>Commissions calculées</h2><p>{commission === null ? 'Taux à configurer' : commission.toLocaleString('fr-FR', { style: 'currency', currency: 'EUR' })}</p></article>
    </div>
    <div className="service-grid admin-lists">
      <article className="service-card"><h2>Demandes clients ({requests.length})</h2>
        {requests.length ? requests.map((request) => <div className="dashboard-item" key={request.id}>
          <strong>{request.title}</strong>
          <p>{request.details}</p>
          <small>{profileName(request.client_id)} · {request.city}{request.preferred_date ? ` · Souhaitée le ${new Date(`${request.preferred_date}T12:00:00`).toLocaleDateString('fr-FR')}` : ''}</small>
          <p className="status-label">Statut : {statusLabel(request.status)} · Professionnel : {profileName(request.professional_id)}</p>
          {request.status === 'pending' && <div className="admin-actions"><button className="button button-dark" disabled={busyId === request.id} onClick={() => void updateRequest(request.id, { status: 'accepted' })}>Accepter</button><button className="button button-quiet" disabled={busyId === request.id} onClick={() => void updateRequest(request.id, { status: 'declined' })}>Refuser</button></div>}
          {['accepted', 'assigned'].includes(request.status) && <div className="admin-actions"><select aria-label={`Professionnel pour ${request.title}`} value={assignment[request.id] ?? request.professional_id ?? ''} onChange={(event) => setAssignment((current) => ({ ...current, [request.id]: event.target.value }))}><option value="">Choisir un professionnel</option>{professionals.map((person) => <option key={person.id} value={person.id}>{person.display_name || person.id}</option>)}</select><button className="button button-dark" disabled={busyId === request.id} onClick={() => void assignProfessional(request)}>Affecter</button></div>}
        </div>) : <p>Aucune demande client enregistrée.</p>}
      </article>
      <article className="service-card"><h2>Prestations ({listings.length})</h2>
        {listings.length ? listings.map((listing) => <div className="dashboard-item" key={listing.id}><strong>{listing.title}</strong><p>{listing.category} · {listing.city}</p><small>Statut : {listing.status}</small></div>) : <p>Aucune prestation publiée.</p>}
      </article>
      <article className="service-card"><h2>Clients ({clients.length})</h2>
        {clients.length ? clients.map((client) => <div className="dashboard-item" key={client.id}><strong>{client.display_name || 'Client'}</strong><small>{requests.filter((request) => request.client_id === client.id).length} demande(s)</small></div>) : <p>Aucun compte client.</p>}
      </article>
      <article className="service-card"><h2>Professionnels ({professionals.length})</h2>
        {professionals.length ? professionals.map((professional) => <div className="dashboard-item" key={professional.id}><strong>{professional.display_name || 'Professionnel'}</strong><small>{requests.filter((request) => request.professional_id === professional.id).length} demande(s) affectée(s)</small></div>) : <p>Aucun compte professionnel.</p>}
      </article>
      <article className="service-card"><h2>Commissions</h2><p>Le calcul utilise les recettes des interventions marquées comme réalisées.</p>
        <form className="dashboard-form" onSubmit={saveCommission}>
          <label>Taux de commission (%)<input type="number" min="0" max="100" step="0.01" value={rateInput} onChange={(event) => setRateInput(event.target.value)} placeholder="À définir" /></label>
          <button className="button button-dark">Enregistrer le taux</button>
        </form>
        <small>Base actuelle : {completedWithAmount.length} intervention(s) réalisée(s) avec un montant enregistré, soit {revenue.toLocaleString('fr-FR', { style: 'currency', currency: 'EUR' })}.</small>
      </article>
      <article className="service-card"><h2>Activité récente</h2>
        {activities.length ? activities.map((activity) => <div className="dashboard-item activity-item" key={activity.id}><strong>{activityLabel(activity.event_type)}</strong><small>{profileName(activity.actor_id)} · {new Date(activity.created_at).toLocaleString('fr-FR')}</small></div>) : <p>Aucune activité enregistrée.</p>}
      </article>
    </div>
    <Agenda role="admin" />
  </section>;
}

export function AdminDashboard() {
  return <RoleGate allowed={['admin']} fallback={<section className="services-section"><h1>Accès refusé</h1><p>Espace réservé à l’administrateur.</p></section>}><AdminContent /></RoleGate>;
}
