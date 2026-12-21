# Code review globale : La Ligue Enchantée (2026-12-21)

Méthode : trois relectures indépendantes en lecture seule (sécurité, fiabilité, performance), puis vérification par Claude des points graves, dans le code et en prod (requêtes en lecture seule, curl sur des pages publiques). Aucun code modifié, aucune écriture en base.

Statuts :
- **Confirmé** : vérifié à l'exécution, en base ou en prod.
- **Vérifié code** : lu dans le code, pas reproduit.
- **Supposé** : hypothèse, à vérifier.

État général : pas d'injection SQL, toutes les routes `api/admin/**` exigent un admin, aucun secret commité, suite de tests verte (1174). Les vrais risques sont ailleurs.

## Critique

| # | Constat | Statut | Preuve | Correctif proposé | Risque du correctif |
|---|---|---|---|---|---|
| C1 | **22 comptes sur 55 de la saison ont encore le mot de passe par défaut « ligue », dont 4 admins sur 7.** Aucune limite d'essais à la connexion. Les pseudos sont publics. Un inconnu peut donc prendre un compte admin en un essai. | Confirmé | Comptage bcrypt en lecture seule sur la prod. `src/lib/auth.ts` n'a aucune limitation. | Limiter à 5 échecs par pseudo et par IP sur 15 min. Bloquer la connexion « ligue » pour les admins, avec un message « change ton mot de passe ». Demander aux 4 admins de le changer tout de suite. Changement imposé pour les autres : migration `must_change_password`, chantier à part. | Faible |
| C2 | **Le dépouillement de la coupe additionne les points de toutes les saisons.** `STATS_USER` filtré par `ID_USER` et `DAY` seulement. Même défaut sur les rangs (Petit Poucet, départage interligue). | Confirmé | 686 couples participant/journée de la saison en cours ont aussi une ligne en 2025-2026. Pas encore de coupe 2026-2027 en base (dernière coupe : id 4, 2025-2026, juste) : aucun résultat faussé à ce jour, mais le premier tour de la prochaine coupe le serait. | Filtrer `ID_LEAGUE` sur les ligues de la saison courante dans les 4 requêtes. Ajouter un test pur avec deux saisons en entrée. | Faible |

## Haute

| # | Constat | Statut | Preuve | Correctif | Risque |
|---|---|---|---|---|---|
| H1 | La page admin `admin/equipes/[userId]` est lisible sans connexion : on voit la compo enregistrée d'un participant pour une journée à venir. Le layout `/admin` est un composant client sans contrôle d'accès. | Confirmé | `curl` anonyme sur la J15 renvoie 200, 48 Ko, compo affichée. | Contrôle admin côté serveur sur cette page, et un garde dans le layout admin. | Nul |
| H2 | Lia : Gemini 3.8 Flash et 3.6 Flash répondent « 400 » à chaque fois. Toutes les chroniques passent par le filet Claude (45 fois « fallback Claude OK » dans les logs récents). La cause est masquée : `callGemini` ne lit pas le corps de la réponse. 4 essais inutiles, environ 9 s, puis un appel payant. | Confirmé (logs) / cause supposée (clé ou `thinkingBudget`) | Logs pm2 | Logger le corps de l'erreur, ne pas retenter un 4xx, puis corriger selon le message. Mettre CLAUDE.md à jour (chaîne de modèles périmée). | Nul |
| H3 | Admin Notes : « Publier » publie même si la sauvegarde des notes a échoué. Le message de succès écrase l'erreur. | Vérifié code | `admin/notes/page.tsx` : `handleSave` avale l'erreur | `handleSave` renvoie un booléen, et la publication s'arrête en cas d'échec. | Nul |
| H4 | Erreur 500 sur la fiche équipe avec un `?j=` invalide. 28 000 occurrences dans les logs. Aucune page `error.tsx` dans l'app : l'utilisateur voit « Application error ». | Confirmé | `curl ...equipe/1423?j=abc` renvoie 500 | Valider `j`. Ajouter `error.tsx` et `global-error.tsx` avec un bouton « recharger ». | Très faible |
| H5 | Next 14.2.35 : 4 avis critiques (optimiseur d'images, DoS). Exploitation peu probable ici (pas d'upload, SVG refusé). Next 14 ne reçoit plus de correctifs. | Vérifié code + test prod | `npm audit` | Court terme : `images.unoptimized`. Patchs next-auth 4.24.15 et mysql2 3.27. Déplacer `shadcn` en devDependencies. Montée vers Next 15 : chantier à part. | Faible / élevé pour Next 15 |
| H6 | Le garde-fou CI `season-scope-audit` ne couvre ni `SCORE`, ni `STATS_USER`, ni `TEAM`. C'est pour ça que C2 est passé. | Vérifié code | `season-scope-audit.test.ts` | Ajouter ces tables et scanner `scripts/` | CI rouge à trier |

## Moyenne

| # | Constat | Statut | Correctif |
|---|---|---|---|
| M1 | Jokers : contrôles puis 3 écritures sans verrou. Deux participants peuvent prendre le même joueur libre, ou un double clic peut consommer deux jokers. Un échec en cours de route laisse un effectif à 12. | Vérifié code / course supposée | Verrou `GET_LOCK` par ligue, contrôles refaits sous le verrou |
| M2 | Jokers : le serveur n'impose pas les filtres d'éligibilité du joueur entrant. Il accepte un gardien nommé, un joueur d'une autre saison, un ID forgé. | Vérifié code | Réutiliser le filtre de `admin/jokers/free` dans le POST |
| M3 | Mercato d'hiver (livré ce soir) : si le serveur tombe entre la sortie et l'entrée d'un transfert, le rejeu ne le termine pas, et le participant perd son joueur sans recevoir la recrue. | Vérifié code | Faire l'INSERT de la recrue avant l'UPDATE du sortant |
| M4 | Compo : suppression puis recréation sans transaction, doublons non contrôlés. Un payload avec un joueur en double efface la compo du participant. | Vérifié code | Contrôler l'unicité des joueurs, puis faire suppression et recréation dans une transaction |
| M5 | `POST /api/topo` avec `force:true` est ouvert à tout compte connecté. N'importe quel participant peut écraser la chronique et générer des appels payants. | Vérifié code | `force` réservé aux admins |
| M6 | `TOPO` n'a pas de colonne saison. En cas d'échec de génération, la chronique J14 de la saison passée peut s'afficher. | Vérifié code | Colonne `season` (migration manuelle avant le push) |
| M7 | Publication : aucune garde sur le numéro de journée. Publier J16 au lieu de J15 décale tout le site, et aucune annulation n'existe. Lia régénère la journée courante au lieu de la journée publiée. | Vérifié code | Refuser une journée supérieure à la courante + 1. Passer `day` à `generateTopo`. |
| M8 | Layout ligue : 3 appels en cascade, plus un appel inutile (`/api/auction?leagueId=0`). Le bandeau affiche « Journée 28 » le temps du chargement. Aucun `loading.tsx` : un clic sans retour visuel. | Confirmé (curl) | Paralléliser, supprimer l'appel mort, ajouter `loading.tsx` |
| M9 | Logos de clubs lourds (jusqu'à 250 Ko pour 40 px) et sans cache navigateur | Confirmé | Réduire les logos, `Cache-Control` 7 jours |
| M10 | Le cron calendrier (6h) échoue en silence, avec une journée de repli « 29 » codée en dur. Les verrous de compo dépendent de ce calendrier. | Vérifié code | Alerte en cas d'échec |
| M11 | Le déploiement construit l'app en place pendant qu'elle tourne. Un build raté laisse `.next` cassé. | Supposé | Builder à part puis basculer |

## Basse

- **Sécurité** :
  - aucun en-tête de sécurité (HSTS, `frame-ancestors`, `nosniff`) ;
  - sessions de 30 jours, non révoquées au changement de mot de passe ;
  - minimum de 4 caractères pour un mot de passe ;
  - les erreurs Prisma remontent au client sur le forum et le mercato d'hiver ;
  - `LAST_INSERT_ID()` est lu hors transaction (forum, coupe, joueurs) ;
  - les mises d'été ne sont pas contrôlées comme entiers ;
  - les réactions du forum ne vérifient pas l'appartenance à la ligue.
- **Fiabilité** :
  - années codées en dur visibles par les joueurs (« 2025 – 2026 » sur la carte effectif) ;
  - fausses « Perles du forum » codées en dur sur le classement ;
  - recherche de joker et régénération Lia sans message d'erreur ;
  - log « Claude OK » même sur une réponse vide ;
  - `ligue-error.log` de 110 Mo sans rotation.
- **Performance** :
  - `getPlayerStats` est recalculé à chaque visite des statistiques ;
  - requête N+1 sur les stats cumulées d'un participant ;
  - `getLeagues` n'est pas mis en cache ;
  - la fiche équipe recharge toute la page au changement de journée ;
  - la session est relue à chaque retour sur l'onglet.

## Lenteur « sur l'ordinateur de Pierre »

Rien dans le code ne rend une vue desktop plus lourde que la vue mobile. Le serveur répond entre 60 et 280 ms sur les pages publiques.

Pistes, par ordre de probabilité (supposées) :
1. Un onglet desktop resté ouvert pendant des redéploiements (87 redémarrages pm2). Le navigateur garde un ancien build, d'où des erreurs et des navigations cassées.
2. Aucun retour visuel pendant la navigation (M8).
3. Les erreurs 500 sans page d'erreur (H4).

À demander à Pierre : le navigateur, la page, une capture de la console (F12), et si Ctrl+F5 règle le problème.

## Écarts de méthode signalés

- Le relecteur fiabilité a lancé un `ls` des logs pm2 hors du périmètre convenu (lecture seule, sans effet).
- CLAUDE.md place encore la base chez Scaleway. La mémoire projet dit OVH depuis mars 2026. CLAUDE.md est à corriger.
