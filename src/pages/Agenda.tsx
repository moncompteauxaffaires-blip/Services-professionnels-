import { useEffect, useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { supabase } from '../lib/supabase';

type AgendaProps = { role: 'admin' | 'professional' };
type Availability = { id: string; professional_id: string; starts_at: string; ends_at: string };
type Professional = { id: string; display_name: string | null };
type ScheduleRequest = {
  id: string;
  source: 'client' | 'company';
  title: string;
  city: string;
  professional_id: string;
};
type Appointment = {
  id: string;
  client_request_id: string;
  professional_id: string;
  starts_at: string;
  ends_at: string;
  status: 'scheduled' | 'completed' | 'cancelled';
  amount: number | null;
  client_service_requests: { title: string; city: string } | { title: string; city: string }[] | null;
  service_requests: { message: string } | { message: string }[] | null;
};

function toLocalInput(date: string) {
  const value = new Date(date);
  const local = new Date(value.getTime() - value.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 16);
}

function dateKey(value: string) {
  const date = new Date(value);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function AgendaContent({ role }: AgendaProps) {
  const [availability, setAvailability] = useState<Availability[]>([]);
  const [professionals, setProfessionals] = useState<Professional[]>([]);
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [requests, setRequests] = useState<ScheduleRequest[]>([]);
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [requestId, setRequestId] = useState('');
  const [amount, setAmount] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [month, setMonth] = useState(() => new Date(new Date().getFullYear(), new Date().getMonth(), 1));
  const [selectedDay, setSelectedDay] = useState(() => dateKey(new Date().toISOString()));
  const [editing, setEditing] = useState<Appointment | null>(null);

  async function load() {
    if (!supabase) return;
    const [availabilityResult, appointmentResult, clientRequestResult, companyRequestResult, professionalResult] = await Promise.all([
      supabase.from('professional_availability').select('id,professional_id,starts_at,ends_at').order('starts_at'),
      supabase.from('appointments').select('id,client_request_id,professional_id,starts_at,ends_at,status,amount,client_service_requests(title,city),service_requests(message)').order('starts_at'),
      supabase.from('client_service_requests').select('id,title,city,professional_id').eq('status', 'assigned').not('professional_id', 'is', null),
      supabase.from('service_requests').select('id,message,professional_id').eq('status', 'accepted'),
      supabase.from('user_profiles').select('id,display_name').eq('role', 'professional'),
    ]);
    const firstError = availabilityResult.error ?? appointmentResult.error ?? clientRequestResult.error ?? companyRequestResult.error ?? professionalResult.error;
    if (firstError) setError(`Chargement incomplet : ${firstError.message}`);
    else setError('');
    setAvailability((availabilityResult.data ?? []) as Availability[]);
    setProfessionals((professionalResult.data ?? []) as Professional[]);
    setAppointments((appointmentResult.data ?? []) as Appointment[]);
    setRequests([
      ...((clientRequestResult.data ?? []) as { id: string; title: string; city: string; professional_id: string }[]).map((request) => ({ ...request, source: 'client' as const })),
      ...((companyRequestResult.data ?? []) as { id: string; message: string; professional_id: string }[]).map((request) => ({ id: request.id, source: 'company' as const, title: request.message || 'Demande Entreprise', city: '', professional_id: request.professional_id })),
    ]);
  }

  useEffect(() => { void load(); }, []);

  const monthDays = useMemo(() => {
    const firstDayOffset = (month.getDay() + 6) % 7;
    const daysInMonth = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
    return [...Array(firstDayOffset).fill(null), ...Array.from({ length: daysInMonth }, (_, i) => i + 1)];
  }, [month]);
  const visibleAppointments = appointments.filter((item) => dateKey(item.starts_at).startsWith(`${month.getFullYear()}-${String(month.getMonth() + 1).padStart(2, '0')}`));
  const selectedAppointments = appointments.filter((item) => dateKey(item.starts_at) === selectedDay);

  async function addAvailability(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!supabase) return;
    setBusy(true);
    setError('');
    const { data: { user }, error: userError } = await supabase.auth.getUser();
    if (userError || !user) {
      setError(userError?.message ?? 'Reconnectez-vous pour enregistrer vos disponibilités.');
      setBusy(false);
      return;
    }
    const { error: saveError } = await supabase.from('professional_availability').insert({
      professional_id: user.id,
      starts_at: new Date(start).toISOString(),
      ends_at: new Date(end).toISOString(),
    });
    setBusy(false);
    if (saveError) {
      setError(saveError.message);
      return;
    }
    setStart('');
    setEnd('');
    await load();
  }

  async function scheduleAppointment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!supabase) return;
    const [source, id] = requestId.split(':', 2);
    const request = requests.find((item) => item.id === id && item.source === source);
    if (!request) {
      setError('Choisissez une demande affectée avant de planifier.');
      return;
    }
    setBusy(true);
    setError('');
    const { data: { user }, error: userError } = await supabase.auth.getUser();
    if (userError || !user) {
      setError(userError?.message ?? 'Reconnectez-vous pour planifier l’intervention.');
      setBusy(false);
      return;
    }
    const { error: saveError } = await supabase.from('appointments').insert({
      client_request_id: request.source === 'client' ? request.id : null,
      company_request_id: request.source === 'company' ? request.id : null,
      professional_id: request.professional_id,
      starts_at: new Date(start).toISOString(),
      ends_at: new Date(end).toISOString(),
      amount: amount ? Number(amount) : null,
      status: 'scheduled',
      scheduled_by: user.id,
    });
    setBusy(false);
    if (saveError) {
      setError(saveError.message);
      return;
    }
    setStart('');
    setEnd('');
    setAmount('');
    setRequestId('');
    await load();
  }

  async function saveAppointment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!supabase || !editing) return;
    setBusy(true);
    setError('');
    const form = new FormData(event.currentTarget);
    const newStart = String(form.get('starts_at'));
    const newEnd = String(form.get('ends_at'));
    const newAmount = String(form.get('amount'));
    const status = String(form.get('status')) as Appointment['status'];
    const { error: saveError } = await supabase.from('appointments').update({
      starts_at: new Date(newStart).toISOString(),
      ends_at: new Date(newEnd).toISOString(),
      amount: newAmount ? Number(newAmount) : null,
      status,
    }).eq('id', editing.id);
    setBusy(false);
    if (saveError) {
      setError(saveError.message);
      return;
    }
    setEditing(null);
    await load();
  }

  async function deleteAvailability(id: string) {
    if (!supabase) return;
    const { error: deleteError } = await supabase.from('professional_availability').delete().eq('id', id);
    if (deleteError) setError(deleteError.message);
    else await load();
  }

  return <section className="agenda-section">
    <div className="section-heading agenda-heading"><div><span className="eyebrow">AGENDA</span><h2>Interventions et disponibilités</h2></div></div>
    {error && <p role="alert" className="form-error">{error}</p>}
    <div className="agenda-layout">
      <article className="service-card calendar-card">
        <div className="calendar-month"><button className="button button-quiet" aria-label="Mois précédent" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))}><ChevronLeft size={18}/></button><h3>{month.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' })}</h3><button className="button button-quiet" aria-label="Mois suivant" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))}><ChevronRight size={18}/></button></div>
        <div className="calendar-grid calendar-weekdays">{['Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam', 'Dim'].map((day) => <span key={day}>{day}</span>)}</div>
        <div className="calendar-grid">{monthDays.map((day, index) => {
          if (!day) return <span className="calendar-empty" key={`empty-${index}`} />;
          const key = `${month.getFullYear()}-${String(month.getMonth() + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
          const hasAppointment = visibleAppointments.some((item) => dateKey(item.starts_at) === key);
          return <button className={`calendar-day${selectedDay === key ? ' is-selected' : ''}${hasAppointment ? ' has-appointment' : ''}`} key={key} onClick={() => setSelectedDay(key)}>{day}{hasAppointment && <i aria-label="Intervention planifiée"/>}</button>;
        })}</div>
        <h3 className="agenda-list-title">{new Date(`${selectedDay}T12:00:00`).toLocaleDateString('fr-FR', { dateStyle: 'full' })}</h3>
        {selectedAppointments.length ? selectedAppointments.map((item) => <div className="dashboard-item" key={item.id}>
          <strong>{(Array.isArray(item.client_service_requests) ? item.client_service_requests[0]?.title : item.client_service_requests?.title) ?? (Array.isArray(item.service_requests) ? item.service_requests[0]?.message : item.service_requests?.message) ?? 'Intervention'}</strong>
          <p>{(Array.isArray(item.client_service_requests) ? item.client_service_requests[0]?.city : item.client_service_requests?.city) ?? ''} · {new Date(item.starts_at).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}–{new Date(item.ends_at).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}</p>
          <small>{item.status}{item.amount != null ? ` · ${item.amount} € enregistrés` : ''}{role === 'admin' ? ` · ${professionals.find((person) => person.id === item.professional_id)?.display_name || 'Professionnel'}` : ''}</small>
          <button className="button button-quiet" onClick={() => setEditing(item)}>Modifier</button>
        </div>) : <p>Aucune intervention planifiée ce jour.</p>}
      </article>
      <div className="agenda-side">
        {role === 'professional' && <article className="service-card">
          <h3>Ajouter une disponibilité</h3>
          <form className="dashboard-form" onSubmit={addAvailability}>
            <label>Début<input type="datetime-local" required value={start} onChange={(event) => setStart(event.target.value)} /></label>
            <label>Fin<input type="datetime-local" required value={end} onChange={(event) => setEnd(event.target.value)} /></label>
            <button className="button button-dark" disabled={busy}>{busy ? 'Enregistrement…' : 'Enregistrer la disponibilité'}</button>
          </form>
          <h3 className="agenda-list-title">Mes créneaux</h3>
          {availability.length ? availability.map((slot) => <div className="availability-row" key={slot.id}><span>{new Date(slot.starts_at).toLocaleString('fr-FR')} – {new Date(slot.ends_at).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}</span><button className="button button-quiet" onClick={() => void deleteAvailability(slot.id)}>Retirer</button></div>) : <p>Aucune disponibilité enregistrée.</p>}
        </article>}
        {role === 'admin' && <article className="service-card">
          <h3>Disponibilités des professionnels</h3>
          {availability.length ? availability.map((slot) => <div className="availability-row" key={slot.id}><span>{professionals.find((person) => person.id === slot.professional_id)?.display_name || 'Professionnel'} · {new Date(slot.starts_at).toLocaleString('fr-FR')} – {new Date(slot.ends_at).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}</span></div>) : <p>Aucune disponibilité enregistrée.</p>}
        </article>}
        <article className="service-card">
          <h3>Planifier une demande affectée</h3>
          <form className="dashboard-form" onSubmit={scheduleAppointment}>
            <label>Demande<select required value={requestId} onChange={(event) => setRequestId(event.target.value)}><option value="">Choisir une demande</option>{requests.map((request) => <option key={`${request.source}:${request.id}`} value={`${request.source}:${request.id}`}>{request.source === 'client' ? 'Client' : 'Entreprise'} · {request.title}{request.city ? ` · ${request.city}` : ''}</option>)}</select></label>
            <label>Début<input type="datetime-local" required value={start} onChange={(event) => setStart(event.target.value)} /></label>
            <label>Fin<input type="datetime-local" required value={end} onChange={(event) => setEnd(event.target.value)} /></label>
            <label>Recette enregistrée (€), facultative<input type="number" min="0" step="0.01" value={amount} onChange={(event) => setAmount(event.target.value)} /></label>
            <button className="button button-dark" disabled={busy || !requests.length}>{busy ? 'Planification…' : 'Planifier l’intervention'}</button>
          </form>
          {!requests.length && <p>Aucune demande affectée à planifier.</p>}
        </article>
      </div>
    </div>
    {editing && <div className="modal-backdrop" onClick={() => setEditing(null)}><section className="auth-modal" role="dialog" aria-modal="true" aria-labelledby="edit-appointment-title" onClick={(event) => event.stopPropagation()}>
      <button className="modal-close" onClick={() => setEditing(null)} aria-label="Fermer">×</button>
      <h2 id="edit-appointment-title">Modifier l’intervention</h2>
      <form className="dashboard-form" onSubmit={saveAppointment}>
        <label>Début<input name="starts_at" type="datetime-local" required defaultValue={toLocalInput(editing.starts_at)} /></label>
        <label>Fin<input name="ends_at" type="datetime-local" required defaultValue={toLocalInput(editing.ends_at)} /></label>
        <label>Recette enregistrée (€)<input name="amount" type="number" min="0" step="0.01" defaultValue={editing.amount ?? ''} /></label>
        <label>Statut<select name="status" defaultValue={editing.status}><option value="scheduled">Planifiée</option><option value="completed">Réalisée</option><option value="cancelled">Annulée</option></select></label>
        <button className="button button-dark" disabled={busy}>{busy ? 'Enregistrement…' : 'Enregistrer les modifications'}</button>
      </form>
    </section></div>}
  </section>;
}

export function Agenda(props: AgendaProps) {
  return <AgendaContent {...props} />;
}
