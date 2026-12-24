import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { HeartHandshake } from 'lucide-react';
import { supabase } from './lib/supabase';

const recoveryPath = '/reinitialiser-mot-de-passe';

function isRecoveryPage() {
  return window.location.pathname.replace(/\/+$/, '') === recoveryPath;
}

function hasRecoveryHash() {
  return new URLSearchParams(window.location.hash.slice(1)).get('type') === 'recovery';
}

function hasRecoveryCode() {
  return new URLSearchParams(window.location.search).has('code');
}

function hasRecoveryError() {
  const hashParams = new URLSearchParams(window.location.hash.slice(1));
  const searchParams = new URLSearchParams(window.location.search);
  return hashParams.has('error_code') || hashParams.has('error')
    || searchParams.has('error_code') || searchParams.has('error');
}

function translateAuthError(message: string) {
  const normalized = message.toLowerCase();
  if (normalized.includes('expired') || normalized.includes('invalid') || normalized.includes('otp')) {
    return 'Ce lien de réinitialisation est invalide ou expiré. Demandez un nouveau lien.';
  }
  if (normalized.includes('password') && (normalized.includes('weak') || normalized.includes('short') || normalized.includes('characters'))) {
    return 'Le nouveau mot de passe ne respecte pas les exigences de sécurité.';
  }
  if (normalized.includes('rate limit') || normalized.includes('too many')) {
    return 'Trop de tentatives ont été effectuées. Veuillez patienter avant de réessayer.';
  }
  if (normalized.includes('fetch') || normalized.includes('network')) {
    return 'Le service est momentanément inaccessible. Vérifiez votre connexion puis réessayez.';
  }
  return 'Une erreur est survenue. Veuillez réessayer.';
}

export function PasswordRecovery() {
  const [isPage, setIsPage] = useState(() => isRecoveryPage() || hasRecoveryHash() || hasRecoveryCode() || hasRecoveryError());
  const [recovery, setRecovery] = useState(() => hasRecoveryHash() || hasRecoveryCode());
  const [checkingSession, setCheckingSession] = useState(() => hasRecoveryHash() || hasRecoveryCode());
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [passwordUpdated, setPasswordUpdated] = useState(false);

  useEffect(() => {
    let active = true;
    const recoveryInUrl = hasRecoveryHash() || hasRecoveryCode();
    const hashParams = new URLSearchParams(window.location.hash.slice(1));
    const searchParams = new URLSearchParams(window.location.search);
    const urlError = hashParams.get('error_description') ?? hashParams.get('error_code') ?? hashParams.get('error')
      ?? searchParams.get('error_description') ?? searchParams.get('error_code') ?? searchParams.get('error');

    if (recoveryInUrl && !isRecoveryPage()) {
      window.history.replaceState({}, document.title, `${recoveryPath}${window.location.search}${window.location.hash}`);
      setIsPage(true);
    }

    if (urlError) {
      setIsPage(true);
      setError(translateAuthError(urlError));
      window.history.replaceState({}, document.title, recoveryPath);
      setCheckingSession(false);
      setRecovery(false);
    }

    const onPopState = () => setIsPage(isRecoveryPage() || hasRecoveryHash() || hasRecoveryCode() || hasRecoveryError());
    window.addEventListener('popstate', onPopState);

    if (!supabase) {
      setCheckingSession(false);
      return () => {
        active = false;
        window.removeEventListener('popstate', onPopState);
      };
    }

    const { data: listener } = supabase.auth.onAuthStateChange((event, session) => {
      if (!active) return;
      if (event === 'PASSWORD_RECOVERY') {
        setRecovery(true);
        setIsPage(true);
        setCheckingSession(false);
      }
      if (recoveryInUrl && session) {
        setRecovery(true);
        setCheckingSession(false);
        window.history.replaceState({}, document.title, recoveryPath);
      }
    });

    void supabase.auth.getSession().then(({ data, error: sessionError }) => {
      if (!active) return;
      if (sessionError) {
        setError(translateAuthError(sessionError.message));
        setRecovery(false);
      } else if (recoveryInUrl && data.session) {
        setRecovery(true);
        window.history.replaceState({}, document.title, recoveryPath);
      } else if (recoveryInUrl) {
        setRecovery(false);
        setError('Ce lien de réinitialisation est invalide ou expiré. Demandez un nouveau lien.');
        window.history.replaceState({}, document.title, recoveryPath);
      }
      setCheckingSession(false);
    }).catch(() => {
      if (!active) return;
      setCheckingSession(false);
      setRecovery(false);
      setError('Impossible de vérifier ce lien. Demandez-en un nouveau puis réessayez.');
      if (recoveryInUrl) window.history.replaceState({}, document.title, recoveryPath);
    });

    return () => {
      active = false;
      listener.subscription.unsubscribe();
      window.removeEventListener('popstate', onPopState);
    };
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    setNotice('');
    if (!supabase) {
      setError('Le service de récupération est indisponible. Réessayez plus tard.');
      return;
    }

    if (recovery) {
      if (password.length < 8) {
        setError('Choisissez un mot de passe d’au moins 8 caractères.');
        return;
      }
      if (password !== confirmation) {
        setError('Les deux mots de passe ne correspondent pas.');
        return;
      }
    }

    setBusy(true);
    try {
      if (recovery) {
        const { error: updateError } = await supabase.auth.updateUser({ password });
        if (updateError) {
          setError(translateAuthError(updateError.message));
          return;
        }
        setPassword('');
        setConfirmation('');
        setRecovery(false);
        setPasswordUpdated(true);
        setNotice('Votre mot de passe a été modifié. Vous pouvez maintenant vous connecter.');
        window.history.replaceState({}, document.title, recoveryPath);
      } else {
        const { error: resetError } = await supabase.auth.resetPasswordForEmail(email, {
          redirectTo: `${window.location.origin}${recoveryPath}`,
        });
        if (resetError) {
          setError(translateAuthError(resetError.message));
          return;
        }
        setNotice('Si un compte correspond à cette adresse, un courriel de réinitialisation a été envoyé.');
      }
    } catch {
      setError('Une erreur est survenue. Veuillez réessayer.');
    } finally {
      setBusy(false);
    }
  }

  if (!isPage) return null;

  return <main className="app-shell password-recovery-page">
    <header className="topbar"><a className="brand" href="/"><span className="brand-mark"><HeartHandshake /></span>Services professionnels</a></header>
    <section className="password-recovery-card" aria-labelledby="password-title">
      <span className="eyebrow">ACCÈS À VOTRE COMPTE</span>
      <h1 id="password-title">{passwordUpdated ? 'Mot de passe réinitialisé' : recovery ? 'Choisir un nouveau mot de passe' : 'Réinitialiser mon mot de passe'}</h1>
      <p>{passwordUpdated ? 'Votre compte est prêt. Connectez-vous avec votre nouveau mot de passe.' : recovery ? 'Saisissez et confirmez votre nouveau mot de passe.' : 'Nous vous enverrons un lien sécurisé par courriel pour réinitialiser votre mot de passe.'}</p>
      {!supabase ? <p className="form-error" role="alert">La connexion au service est indisponible. Veuillez réessayer plus tard.</p> : checkingSession ? <p role="status">Vérification du lien sécurisé…</p> : !passwordUpdated && <form onSubmit={submit}>
        {recovery ? <>
          <label>Nouveau mot de passe<input required type="password" autoComplete="new-password" minLength={8} value={password} onChange={(event) => setPassword(event.target.value)} /></label>
          <label>Confirmer le nouveau mot de passe<input required type="password" autoComplete="new-password" minLength={8} value={confirmation} onChange={(event) => setConfirmation(event.target.value)} /></label>
        </> : <label>Adresse e-mail<input required type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} /></label>}
        {error && <p className="form-error" role="alert">{error}</p>}
        {notice && <p className="form-notice" role="status">{notice}</p>}
        <button className="button button-dark auth-submit" type="submit" disabled={busy}>{busy ? 'Veuillez patienter…' : recovery ? 'Enregistrer mon nouveau mot de passe' : 'Envoyer le lien de réinitialisation'}</button>
      </form>}
      {error && checkingSession && <p className="form-error" role="alert">{error}</p>}
      {notice && passwordUpdated && <p className="form-notice" role="status">{notice}</p>}
      <a className="button button-outline password-recovery-back" href="/connexion">Retour à la connexion</a>
    </section>
  </main>;
}
