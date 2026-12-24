import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { RoleGate } from '../components/RoleGate';
import { supabase } from '../lib/supabase';

type ClientRequest = {
  id: string;
  title: string;
  details: string;
  city: string;
  preferred_date: string | null;
  status: string;
  created_at: string;
  appointments: { starts_at: string; ends_at: string; status: string }[];
};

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

function ClientContent() {
  const [requests, setRequests] = useState<ClientRequest[]>([]);
  const [title, setTitle] = useState('');
  const [details, setDetails] = useState('');
  const [city, setCity] = useState('');
  const [preferredDate, setPreferredDate] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  async function loadRequests() {
    if (!supabase) return;
    const { data, error } = await supabase
      .from('client_service_requests')
      .select('id,title,details,city,preferred_date,status,created_at,appointments(starts_at,ends_at,status)')
      .order('created_at', { ascending: false });
    if (error) {
      setMessage(`Impossible de charger vos demandes : ${error.message}`);
      return;
    }
    setRequests((data ?? []) as ClientRequest[]);
  }

  useEffect(() => { void loadRequests(); }, []);

  async function submitRequest(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!supabase) return;
    setBusy(true);
    setMessage('');
    const { data: { user }, error: userError } = await supabase.auth.getUser();
    if (userError || !user) {
      setMessage(userError?.message ?? 'Reconnectez-vous pour envoyer une demande.');
      setBusy(false);
      return;
    }
    const { error } = await supabase.from('client_service_requests').insert({
      client_id: user.id,
      title: title.trim(),
      details: details.trim(),
      city: city.trim(),
      preferred_date: preferredDate || null,
    });
    setBusy(false);
    if (error) {
      setMessage(`Envoi impossible : ${error.message}`);
      return;
    }
    setTitle('');
    setDetails('');
    setCity('');
    setPreferredDate('');
    setMessage('Votre demande a été transmise à l’équipe.');
    await loadRequests();
  }

  return <section className="services-section">
    <span className="eyebrow">CLIENT</span>
    <h1>Votre espace client</h1>
    <p>Décrivez le service souhaité. Vous pourrez suivre ici son traitement et sa planification.</p>
    {message && <p role="status">{message}</p>}
    <div className="service-grid client-dashboard-grid">
      <article className="service-card">
        <h2>Demander une prestation</h2>
        <form className="dashboard-form" onSubmit={submitRequest}>
          <label>Service souhaité<input required maxLength={120} value={title} onChange={(event) => setTitle(event.target.value)} /></label>
          <label>Ville<input required maxLength={120} value={city} onChange={(event) => setCity(event.target.value)} /></label>
          <label>Date souhaitée (facultative)<input type="date" value={preferredDate} onChange={(event) => setPreferredDate(event.target.value)} /></label>
          <label>Précisions<textarea required maxLength={3000} value={details} onChange={(event) => setDetails(event.target.value)} /></label>
          <button className="button button-dark" disabled={busy}>{busy ? 'Envoi…' : 'Envoyer ma demande'}</button>
        </form>
      </article>
      <article className="service-card client-requests-card">
        <h2>Mes demandes ({requests.length})</h2>
        {requests.length ? requests.map((request) => <div className="dashboard-item" key={request.id}>
          <strong>{request.title}</strong>
          <p>{request.details}</p>
          <small>{request.city}{request.preferred_date ? ` · Souhaitée le ${new Date(`${request.preferred_date}T12:00:00`).toLocaleDateString('fr-FR')}` : ''}</small>
          <p className="status-label">Statut : {statusLabel(request.status)}</p>
          {request.appointments?.filter((appointment) => appointment.status !== 'cancelled').map((appointment) => <small key={`${appointment.starts_at}-${appointment.status}`}>Intervention : {new Date(appointment.starts_at).toLocaleString('fr-FR')} – {new Date(appointment.ends_at).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}</small>)}
        </div>) : <p>Aucune demande pour le moment.</p>}
      </article>
    </div>
  </section>;
}

export function ClientDashboard() {
  return <RoleGate allowed={['client']} fallback={<section className="services-section"><h1>Accès refusé</h1><p>Espace réservé aux clients.</p></section>}><ClientContent /></RoleGate>;
}
