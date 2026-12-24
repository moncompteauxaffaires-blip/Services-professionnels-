-- Add client requests, professional availability, appointments and admin metrics.
-- Existing profiles, listings and company requests are kept intact.

alter table public.user_profiles drop constraint if exists user_profiles_role_check;
alter table public.user_profiles
  add constraint user_profiles_role_check check (role in ('admin','company','professional','client'));

create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  requested_role text;
begin
  requested_role := case
    when new.raw_user_meta_data ->> 'app_role' = 'client' then 'client'
    else 'professional'
  end;
  insert into public.user_profiles (id, display_name, role)
  values (new.id, nullif(new.raw_user_meta_data ->> 'display_name',''), requested_role);
  return new;
end;
$$;

create table if not exists public.client_service_requests (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.user_profiles(id) on delete cascade,
  title text not null check (length(trim(title)) > 0),
  details text not null check (length(trim(details)) > 0),
  city text not null check (length(trim(city)) > 0),
  preferred_date date,
  professional_id uuid references public.user_profiles(id) on delete set null,
  status text not null default 'pending'
    check (status in ('pending','accepted','declined','assigned','scheduled','completed','cancelled')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.professional_availability (
  id uuid primary key default gen_random_uuid(),
  professional_id uuid not null references public.user_profiles(id) on delete cascade,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  created_at timestamptz not null default now(),
  check (ends_at > starts_at)
);

create table if not exists public.appointments (
  id uuid primary key default gen_random_uuid(),
  client_request_id uuid references public.client_service_requests(id) on delete cascade,
  company_request_id uuid references public.service_requests(id) on delete cascade,
  professional_id uuid not null references public.user_profiles(id) on delete cascade,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  status text not null default 'scheduled' check (status in ('scheduled','completed','cancelled')),
  amount numeric(10,2) check (amount is null or amount >= 0),
  scheduled_by uuid not null references public.user_profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((client_request_id is not null) <> (company_request_id is not null)),
  check (ends_at > starts_at)
);

create table if not exists public.platform_settings (
  setting_key text primary key check (setting_key = 'commission_rate'),
  setting_value numeric(5,2) check (setting_value is null or (setting_value >= 0 and setting_value <= 100)),
  updated_at timestamptz not null default now()
);
insert into public.platform_settings (setting_key, setting_value)
values ('commission_rate', null)
on conflict (setting_key) do nothing;

create table if not exists public.admin_activity (
  id bigint generated always as identity primary key,
  actor_id uuid references public.user_profiles(id) on delete set null,
  event_type text not null,
  entity_id uuid,
  created_at timestamptz not null default now()
);

create index if not exists client_service_requests_client_created_idx
  on public.client_service_requests (client_id, created_at desc);
create index if not exists client_service_requests_status_idx
  on public.client_service_requests (status, created_at desc);
create index if not exists appointments_professional_start_idx
  on public.appointments (professional_id, starts_at);
create index if not exists appointments_status_idx
  on public.appointments (status, starts_at);
create unique index if not exists appointments_one_active_client_request_idx
  on public.appointments (client_request_id) where client_request_id is not null and status <> 'cancelled';
create unique index if not exists appointments_one_active_company_request_idx
  on public.appointments (company_request_id) where company_request_id is not null and status <> 'cancelled';
create index if not exists professional_availability_professional_start_idx
  on public.professional_availability (professional_id, starts_at);
create index if not exists admin_activity_created_idx
  on public.admin_activity (created_at desc);

create or replace function public.set_updated_at()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create or replace function public.validate_appointment()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(hashtext(new.professional_id::text));
  if new.ends_at <= new.starts_at then
    raise exception 'La fin de l’intervention doit être postérieure à son début.';
  end if;
  if not exists (
    select 1
    from public.professional_availability a
    where a.professional_id = new.professional_id
      and a.starts_at <= new.starts_at
      and a.ends_at >= new.ends_at
  ) then
    raise exception 'L’intervention doit être comprise dans une disponibilité du professionnel.';
  end if;
  if exists (
    select 1
    from public.appointments a
    where a.professional_id = new.professional_id
      and a.id is distinct from new.id
      and a.status <> 'cancelled'
      and a.starts_at < new.ends_at
      and a.ends_at > new.starts_at
  ) then
    raise exception 'Ce créneau chevauche une autre intervention du professionnel.';
  end if;
  if new.client_request_id is not null and not exists (
    select 1
    from public.client_service_requests r
    where r.id = new.client_request_id
      and r.professional_id = new.professional_id
      and r.status in ('assigned','scheduled','completed')
  ) then
    raise exception 'La demande client doit être affectée au professionnel choisi avant sa planification.';
  end if;
  if new.company_request_id is not null and not exists (
    select 1
    from public.service_requests r
    where r.id = new.company_request_id
      and r.professional_id = new.professional_id
      and r.status = 'accepted'
  ) then
    raise exception 'La demande Entreprise doit être acceptée par le professionnel avant sa planification.';
  end if;
  return new;
end;
$$;

create or replace function public.sync_client_request_from_appointment()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update public.client_service_requests
  set status = case new.status
    when 'completed' then 'completed'
    when 'cancelled' then 'assigned'
    else 'scheduled'
  end
  where id = new.client_request_id;
  return new;
end;
$$;

create or replace function public.log_client_request_activity()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  action text;
begin
  if tg_op = 'INSERT' then
    action := 'client_request.created';
  elsif old.status is distinct from new.status then
    action := 'client_request.' || new.status;
  elsif old.professional_id is distinct from new.professional_id then
    action := 'client_request.professional_assigned';
  else
    return new;
  end if;
  insert into public.admin_activity (actor_id, event_type, entity_id)
  values (auth.uid(), action, new.id);
  return new;
end;
$$;

create or replace function public.log_appointment_activity()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  action text;
begin
  if tg_op = 'INSERT' then
    action := 'appointment.scheduled';
  elsif old.status is distinct from new.status then
    action := 'appointment.' || new.status;
  else
    action := 'appointment.updated';
  end if;
  insert into public.admin_activity (actor_id, event_type, entity_id)
  values (auth.uid(), action, new.id);
  return new;
end;
$$;

drop trigger if exists client_service_requests_set_updated_at on public.client_service_requests;
create trigger client_service_requests_set_updated_at before update on public.client_service_requests
for each row execute function public.set_updated_at();
drop trigger if exists appointments_set_updated_at on public.appointments;
create trigger appointments_set_updated_at before update on public.appointments
for each row execute function public.set_updated_at();
drop trigger if exists appointments_validate on public.appointments;
create trigger appointments_validate before insert or update on public.appointments
for each row execute function public.validate_appointment();
drop trigger if exists appointments_sync_request on public.appointments;
create trigger appointments_sync_request after insert or update of status on public.appointments
for each row execute function public.sync_client_request_from_appointment();
drop trigger if exists client_service_requests_log_activity on public.client_service_requests;
create trigger client_service_requests_log_activity after insert or update on public.client_service_requests
for each row execute function public.log_client_request_activity();
drop trigger if exists appointments_log_activity on public.appointments;
create trigger appointments_log_activity after insert or update on public.appointments
for each row execute function public.log_appointment_activity();

alter table public.client_service_requests enable row level security;
alter table public.professional_availability enable row level security;
alter table public.appointments enable row level security;
alter table public.platform_settings enable row level security;
alter table public.admin_activity enable row level security;

revoke all on public.client_service_requests, public.professional_availability, public.appointments,
  public.platform_settings, public.admin_activity from anon, authenticated;
grant select, update (professional_id, status) on public.client_service_requests to authenticated;
grant insert (client_id, title, details, city, preferred_date) on public.client_service_requests to authenticated;
grant select, insert, update, delete on public.professional_availability to authenticated;
grant select, update (starts_at, ends_at, status, amount) on public.appointments to authenticated;
grant insert (client_request_id, professional_id, starts_at, ends_at, amount, scheduled_by) on public.appointments to authenticated;
grant select, update (setting_value) on public.platform_settings to authenticated;
grant select on public.admin_activity to authenticated;

drop policy if exists "Clients and participants read client requests" on public.client_service_requests;
drop policy if exists "Clients create own requests" on public.client_service_requests;
drop policy if exists "Admins manage client requests" on public.client_service_requests;
create policy "Clients and participants read client requests" on public.client_service_requests for select to authenticated
using (
  client_id = (select auth.uid())
  or (select public.current_app_role()) = 'admin'
  or (professional_id = (select auth.uid()) and (select public.current_app_role()) = 'professional')
);
create policy "Clients create own requests" on public.client_service_requests for insert to authenticated
with check (client_id = (select auth.uid()) and (select public.current_app_role()) = 'client' and professional_id is null and status = 'pending');
create policy "Admins manage client requests" on public.client_service_requests for update to authenticated
using ((select public.current_app_role()) = 'admin')
with check (
  (select public.current_app_role()) = 'admin'
  and (professional_id is null or exists (
    select 1 from public.user_profiles p where p.id = professional_id and p.role = 'professional'
  ))
);

drop policy if exists "Professionals and admins read availability" on public.professional_availability;
drop policy if exists "Professionals manage own availability" on public.professional_availability;
create policy "Professionals and admins read availability" on public.professional_availability for select to authenticated
using (professional_id = (select auth.uid()) or (select public.current_app_role()) = 'admin');
create policy "Professionals manage own availability" on public.professional_availability for all to authenticated
using (
  (professional_id = (select auth.uid()) and (select public.current_app_role()) = 'professional')
  or (select public.current_app_role()) = 'admin'
)
with check (
  ((professional_id = (select auth.uid()) and (select public.current_app_role()) = 'professional')
  or (select public.current_app_role()) = 'admin')
  and exists (select 1 from public.user_profiles p where p.id = professional_id and p.role = 'professional')
);

drop policy if exists "Participants read appointments" on public.appointments;
drop policy if exists "Admins and assigned professionals create appointments" on public.appointments;
drop policy if exists "Admins and assigned professionals update appointments" on public.appointments;
create policy "Participants read appointments" on public.appointments for select to authenticated
using (
  (select public.current_app_role()) = 'admin'
  or professional_id = (select auth.uid())
  or exists (
    select 1 from public.client_service_requests r
    where r.id = client_request_id and r.client_id = (select auth.uid())
  )
  or exists (
    select 1 from public.service_requests r
    where r.id = company_request_id and r.company_id = (select auth.uid())
  )
);
create policy "Admins and assigned professionals create appointments" on public.appointments for insert to authenticated
with check (
  scheduled_by = (select auth.uid())
  and status = 'scheduled'
  and (
    (select public.current_app_role()) = 'admin'
    or (professional_id = (select auth.uid()) and (select public.current_app_role()) = 'professional')
  )
);
create policy "Admins and assigned professionals update appointments" on public.appointments for update to authenticated
using (
  (select public.current_app_role()) = 'admin'
  or (professional_id = (select auth.uid()) and (select public.current_app_role()) = 'professional')
)
with check (
  (select public.current_app_role()) = 'admin'
  or (professional_id = (select auth.uid()) and (select public.current_app_role()) = 'professional')
);

drop policy if exists "Admins manage platform settings" on public.platform_settings;
create policy "Admins manage platform settings" on public.platform_settings for all to authenticated
using ((select public.current_app_role()) = 'admin')
with check ((select public.current_app_role()) = 'admin');
drop policy if exists "Admins read activity" on public.admin_activity;
create policy "Admins read activity" on public.admin_activity for select to authenticated
using ((select public.current_app_role()) = 'admin');

revoke all on function public.set_updated_at() from public, anon, authenticated;
revoke all on function public.validate_appointment() from public, anon, authenticated;
revoke all on function public.sync_client_request_from_appointment() from public, anon, authenticated;
revoke all on function public.log_client_request_activity() from public, anon, authenticated;
revoke all on function public.log_appointment_activity() from public, anon, authenticated;
