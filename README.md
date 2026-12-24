# Services Professionnels

Site de services d’aide à la personne avec espaces Professionnel, Entreprise et Administrateur.

**Site en ligne de sercives professionnels a particuliers 
https://services-professionnelsaparticuliers.bolt.host/

https://services-professionnels.bolt.host/connexion

## Démarrage local

1. Copier `.env.example` vers `.env.local` (PowerShell : `Copy-Item .env.example .env.local`).
2. Installer les dépendances : `npm install`.
3. Appliquer les migrations SQL dans l’ordre (`supabase/migrations/202611060001_initial_schema.sql`, puis `202611060002_harden_policies.sql`, puis `202611060003_clients_agenda_admin.sql`) depuis Supabase SQL Editor.
4. Lancer `npm run dev`. Vérifier une compilation de production avec `npm run build`.

`.env.local` est ignoré par Git. La clé `sb_publishable` est publique ; ne jamais utiliser une clé `service_role` dans le navigateur, une variable `VITE_*` ou un commit. Configurer `VITE_SUPABASE_URL` et `VITE_SUPABASE_ANON_KEY` dans l’environnement de déploiement, puis reconstruire l’application.

## Mise à jour de la base Supabase

Les migrations SQL ne sont pas exécutées par `npm run build` ni par le redéploiement du site. Dans le bon projet Supabase (production), ouvrir **SQL Editor**, coller et exécuter chaque fichier séparément, dans cet ordre, en vérifiant le succès avant de continuer :

1. `supabase/migrations/202611060001_initial_schema.sql`
2. `supabase/migrations/202611060002_harden_policies.sql`
3. `supabase/migrations/202611060003_clients_agenda_admin.sql`

Ne déployer le frontend qu’après le succès des trois migrations. Conserver les sorties SQL Editor pour confirmer l’application; ne pas relancer une migration ayant échoué sans examiner d’abord l’erreur et l’état du schéma.

## Fonctionnalités présentes

- Inscription/connexion par courriel et mot de passe via Supabase Auth. Les comptes publics peuvent choisir le rôle `client` ou `professional`; `company` et `admin` restent attribués dans un contexte de confiance.
- La route `/connexion` ouvre directement le formulaire de connexion; « Mot de passe oublié ? » mène à `/reinitialiser-mot-de-passe`, envoie un lien Supabase Auth puis permet de valider le nouveau mot de passe. Le flux s’applique aux comptes existants, quel que soit leur rôle.
- Profil chargé depuis la base; le rôle demandé par le navigateur est limité côté base à Client ou Professionnel.
- Espace professionnel : création/publication/archivage d’offres, consultation et réponse aux demandes.
- Espace entreprise : consultation des offres publiées et envoi/suivi de demandes.
- Espace client : formulaire de prestation et suivi des demandes.
- Agenda : créneaux de disponibilité, calendrier et planification/modification d’interventions; la base refuse les horaires hors disponibilité et les chevauchements.
- Espace administrateur : statistiques, clients, professionnels, prestations, demandes, affectation, activité récente, recettes saisies pour les interventions réalisées et commissions calculées selon le taux configuré par l’administrateur.
- Les données Entreprise existantes restent dans `service_requests`; le nouveau flux Client est ajouté dans `client_service_requests`.
- Les rôles `company` et `admin` doivent être attribués dans un contexte de confiance. La protection des données repose sur RLS, pas seulement sur les écrans du navigateur.

Le taux de commission n’est pas prérempli. L’administrateur le définit dans son espace; tant qu’il est absent, aucun montant de commission n’est annoncé. Les recettes proviennent des montants saisis sur les interventions marquées comme réalisées; aucun paiement n’est traité par cette application.

## Tests avant lancement

1. `npm install` puis `npm run build`.
2. Créer un compte professionnel, vérifier le courriel si la confirmation est activée et tester la publication d’une offre.
3. Créer un compte Client et un compte Professionnel, puis tester une demande, son acceptation/affectation et son suivi avec plusieurs sessions.
4. Ajouter des disponibilités professionnelles, planifier une intervention et vérifier les refus de chevauchement/créneau invalide.
5. Configurer le taux de commission, marquer une intervention réalisée avec son montant réel et vérifier les totaux.
6. Promouvoir un compte de test en `company` depuis Supabase SQL Editor, puis vérifier que le flux Entreprise existant fonctionne toujours.
7. Dans Supabase **Authentication → URL Configuration**, autoriser l’URL exacte `https://services-professionnelsaparticuliers.bolt.host/reinitialiser-mot-de-passe` (ainsi que l’URL locale de développement si nécessaire). Tester la demande, le lien reçu, l’enregistrement du nouveau mot de passe et le retour à la connexion avec des comptes existants des rôles concernés; tester les restrictions RLS et l’affichage mobile.

Le dépôt ne contenait pas le code source du site Bolt original : le site en ligne doit être redéployé depuis le dépôt pour refléter ces modifications.
