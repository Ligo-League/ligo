# Règlement LFR — Saison 4 (brouillon)

Ce document rassemble les règles décidées en concevant Ligo, la plateforme qui gère la ligue.
Il sert de base au règlement de la Saison 4 : des règles courtes, applicables, et **appliquées par
l'outil** plutôt que laissées à la bonne volonté de chacun.

Chaque règle indique :

- **Statut** : _Décidée_ (par le mainteneur), _Règlement S3_ (reprise telle quelle), ou
  _Provisoire_ (en attendant la réponse du propriétaire de la ligue, avec la question à trancher).
- **Appliquée par** : ce que Ligo fait pour la faire respecter. Une règle sans cette ligne n'est
  pas encore appliquée par l'outil.

Tous les nombres de ce document sont des **réglages** : le staff peut les changer d'une saison à
l'autre sans modifier l'outil. Les valeurs données sont celles de la Saison 4.

Les questions encore ouvertes sont listées dans `docs/open-questions.md` (O-xx : propriétaire,
M-xx : mainteneur).

Les inscriptions de la Saison 4 ouvrent avec un **règlement de base** (`docs/rulebook-s4-base.md`) :
les seules règles de ce document qui ne dépendent pas du questionnaire envoyé aux équipes. Il
est publié sur Ligo comme la version que les équipes acceptent en s'inscrivant.

**Évolution du règlement** : une nouvelle version ne demande pas d'être acceptée à nouveau. Le
staff l'annonce sur Discord avec ses principaux changements ; une équipe qui ne la conteste pas
est réputée l'accepter (mainteneur, 13 décembre 2026). **Appliquée par** : la page du règlement
de la ligue garde chaque version ; l'inscription enregistre celle acceptée.

**Inscriptions** : elles ouvrent après la finale de la Coupe de France (20 décembre 2026) et
ferment une semaine avant le début de la saison, prévu dans la seconde quinzaine de janvier
2027 (mainteneur, 13 décembre 2026 ; O-19). **Appliquée par** : le réglage « Fin des
inscriptions » de la page des règles (`registration.close_days`, 7 pour la LFR) ferme le
formulaire ce nombre de jours avant le premier jour de la saison ; la page d'inscription dit
jusqu'à quand elle est ouverte. La date d'ouverture est celle où le règlement publié entre en
vigueur.

---

## 1. Structure

### 1.1 Divisions

- La ligue compte des divisions classées par niveau : Ligue 1 (niveau 1), Ligue 2 (niveau 2).
  Une division a autant d'équipes qu'elle a de places, **12 au maximum** : avec un match par
  semaine, la saison régulière doit tenir dans une saison R6 et laisser la place à la Coupe de
  France.
- La saison régulière est un championnat aller simple : chaque équipe affronte chaque autre une
  fois, **un match par semaine**.
- Une équipe nouvellement inscrite commence en général en **Ligue 2**. S'il reste une
  place libre en Ligue 1 après les montées et les descentes, le staff peut y placer directement une
  nouvelle équipe, **seulement si son classement RCS et ses résultats passés montrent qu'elle a le
  niveau**. C'est toujours une décision du staff. La classe RCS se lit ainsi (mainteneur,
  15 décembre 2026) : **E ou mieux** appuie une place en Ligue 1, si au moins 3 des joueurs qui
  l'ont obtenue sont encore dans l'effectif ; **F** ne compte qu'avec des résultats passés ;
  **G, H, I ou aucune classe** ne joue pas contre l'équipe, dont le staff regarde alors les
  résultats. Si aucune nouvelle équipe n'a le niveau, la place
  revient à l'**équipe suivante de la Ligue 2**. Une équipe qui ne se réinscrit pas perd sa place :
  si elle revient, elle s'inscrit comme une nouvelle équipe. **Aucune équipe n'est retirée de la
  Ligue 1 pour faire place à une équipe plus forte** : sa place, elle l'a gagnée (mainteneur,
  11 décembre 2026).
- **Statut** : Décidée.
- **Appliquée par** : le staff choisit la division en validant l'inscription ; une inscription qui
  ferait dépasser 12 équipes dans une division est refusée (phase 3), et le calendrier n'est
  généré que pour une division dans la limite (phase 4).

### 1.1 bis Staff de division

- Une division peut avoir **son propre staff** : les membres d'un rôle du serveur Discord de la
  ligue, choisi par le staff de la ligue. Ils gèrent les matchs de cette division (résultats,
  contestations, forfaits, horaires), ses sanctions et les demandes de ses équipes.
- Les réglages de la compétition, les saisons, les inscriptions et les fenêtres de mercato restent
  au staff de la ligue, qui peut aussi tout faire dans chaque division.
- Sans rôle choisi, le staff de la ligue gère la division.
- **Statut** : Décidée (M-05, mainteneur, 20 novembre 2026).
- **Appliquée par** : le rôle se choisit sur la page de la division dans l'administration (ni
  @everyone, ni le rôle du staff de la ligue, ni celui d'une équipe) ; chaque action est vérifiée
  sur le serveur, rôle relu sur Discord (phase 4). Le staff de division voit sur `/staff` les
  résultats, contestations et demandes de ses divisions, et sur `/staff/sanctions` leurs équipes ;
  il a le panneau du staff sur la page de leurs matchs, et les boutons du bot pour eux. La coupe,
  qui mêle les divisions, reste au staff de la ligue.

### 1.2 Format des matchs

- Ligue 1 et Ligue 2 : **BO1**, une carte jouée après le veto.
- Une carte se gagne en **7 manches sur 12**. À 6–6, une prolongation au meilleur des 3 manches :
  le score final est 8–6 ou 8–7. Il n'y a jamais de match nul.
- **Statut** : Décidée.
- **Appliquée par** : un score impossible (par exemple 7–6, 9–3 ou une égalité) est refusé à la
  saisie, par les équipes comme par le staff.

### 1.3 Pool de cartes

- Le pool officiel compétitif de la saison Ubisoft en cours. Saison 4 au départ : Bank, Chalet,
  Clubhouse, Nighthaven Labs, Lair, Villa, Kafe Dostoyevsky, Border, Fortress.
- Le staff met le pool à jour quand Ubisoft le modifie.
- **Statut** : Décidée.
- **Appliquée par** : le veto ne propose que les cartes du pool.

### 1.4 Calendrier

- Ligo tire le calendrier au sort pour chaque division : chaque équipe rencontre chaque autre une
  fois (aller simple), **un tour par semaine**. Avec un nombre impair d'équipes, une équipe est
  exempte à chaque tour.
- Le staff peut retirer des **semaines sans match** (vacances) : les semaines de jeu les sautent
  et sont numérotées à la suite (semaine 1, 2…). La dernière semaine en découle ; si elle dépasse
  la fin prévue de la saison, Ligo prévient le staff, qui décale les dates ou fait jouer deux
  tours une semaine. Avec 12 équipes, la saison régulière compte 11 semaines.
- Une fois publié, le calendrier n'est plus tiré à nouveau : un changement est une modification
  du match, enregistrée dans l'historique. Seule exception : l'arrivée d'une équipe en cours de
  saison (section 1.5).
- Le nombre de tours par semaine et le format aller simple ou aller-retour sont des réglages.
- **Statut** : Décidée (M-45, mainteneur, 20 novembre 2026).
- **Appliquée par** : la page du calendrier de la saison dans l'administration : brouillon par
  division, nouveau tirage, semaines sans match, avertissement, puis publication (phase 4).

### 1.5 Équipe arrivée en cours de saison

- Le staff peut faire entrer une équipe dans une division **après la publication du calendrier**,
  au plus tard pour la semaine de la mi-saison : la moitié des semaines de la saison régulière,
  arrondie au supérieur (semaine 6 sur 11). En aller-retour, au plus tard pendant la semaine de
  pause entre l'aller et le retour.
- L'équipe rencontre chaque adversaire une fois. Ses matchs des semaines déjà jouées sont des
  **matchs de rattrapage**, placés dans les semaines restantes : **2 matchs par semaine au plus**
  pour elle, et **un match de plus par semaine au plus** pour chaque adversaire. L'équipe exempte
  d'une semaine (nombre impair d'équipes) affronte la nouvelle équipe cette semaine-là en
  priorité.
- Si les matchs ne tiennent pas, le staff peut **ajouter une semaine** à la saison, et **tirer à
  nouveau les matchs des semaines non commencées** (aucun salon ouvert, aucun horaire convenu,
  aucun veto commencé, aucun résultat), pour que la nouvelle équipe ne joue pas tous ses matchs à
  la fin. Une semaine commencée ne change jamais. Chaque match déplacé est enregistré dans
  l'historique.
- **Reprise d'une place** : une équipe peut reprendre la place d'une équipe retirée ou exclue
  (une équipe exclue à son troisième forfait compte comme retirée), si ce départ a eu lieu avant
  la mi-saison. Tous les résultats de l'équipe partie sont annulés, ses forfaits et ceux de la
  règle des 50 % (section 7.3) compris, et la nouvelle équipe joue **tous** les matchs de la
  saison : ceux à venir tels qu'ils sont prévus, ceux des semaines passées en rattrapage. Ainsi,
  chaque équipe de la division affronte la même équipe à cette place. L'exclusion de l'équipe
  partie reste dans ses sanctions.
- **Refus d'un match de rattrapage** : l'adversaire ne peut refuser un match de rattrapage que
  pour une raison grave, choisie dans la liste du staff : moins de cinq joueurs éligibles à toutes
  les dates restantes, cas de force majeure (maladie, deuil, événement personnel grave), panne
  durable du jeu ou de ses serveurs, ou « autre », avec une explication. Le staff accepte ou
  refuse. Accepté, le match est **reporté** si l'adversaire accepte une autre date ; sinon il est
  **annulé** : aucun point pour aucune des deux équipes, et il ne compte ni pour la règle des
  50 % ni pour l'exclusion.
- Le nombre de matchs par semaine, le nombre de semaines ajoutées (une au plus) et la liste des
  raisons sont des réglages.
- **Statut** : Décidée (M-68, mainteneur, 12 décembre 2026).

## 2. Équipes

### 2.1 Clubs et équipes

- Un **club** (la structure : Not Scam, W Mates, Greed) peut inscrire **plusieurs équipes**, par
  exemple une équipe principale et une académie. C'est l'équipe qui joue : elle a sa place dans
  une division, ses matchs et sa ligne au classement, sous son propre nom.
- Plusieurs équipes d'un même club peuvent jouer dans la même division (Greed et GREED Academy en
  Ligue 1). La limite par division est un réglage, sans limite en Saison 4.
- Sans mercato (section 2.5), passer d'une équipe du club à une autre est un changement d'équipe
  ordinaire, compté dans la limite de 2 équipes par saison (à confirmer, O-41). Avec un
  mercato, c'est un mouvement ordinaire (réglage : il peut aussi être libre ou interdit). Le prêt
  d'un joueur de l'académie pour quelques matchs de l'équipe principale viendra plus tard.
- **Statut** : Décidée (M-22, mainteneur, 19 novembre 2026).
- **Appliquée par** : les clubs arrivent avec l'inscription sur le site (phase 3).

### 2.1 bis Titulaire d'une place

- Une place dans une division a un **titulaire** : une personne ou un club (son propriétaire
  décide). Chaque ligue choisit par un réglage si ses places sont tenues par des clubs, par des
  personnes, ou par les deux ; en LFR, par les deux. Le titulaire n'est pas forcément le
  propriétaire de l'équipe qui joue : en Saison 3, la place de RCK est à Nivalem, pas à Ricky,
  propriétaire de RCK.
- **Entre deux saisons**, le titulaire peut mettre une autre équipe à sa place pour la saison
  suivante, à l'inscription de celle-ci ; le staff approuve, comme toute inscription.
- **En cours de saison**, selon un réglage de la ligue : jamais, après la saison régulière
  (pendant la coupe ; LFR) ou à tout moment. Le staff donne alors la place à l'autre équipe, avec
  une raison : les matchs déjà joués, signalés ou annulés gardent l'équipe qui les a joués, et le
  classement garde l'équipe du dernier match compté ; les matchs à venir, coupe comprise, sont ceux
  de la nouvelle équipe (Saison 3 : la place de RCK Esport passe à AR3SS ESPORT).
- **Statut** : En partie décidée (M-41, mainteneur, 19 novembre 2026 ; changement en cours de
  saison, 2 décembre 2026). Restent à trancher : qui
  est titulaire au départ, si le titulaire peut céder la place à quelqu'un d'autre, et ce que
  devient la place d'un titulaire qui quitte la ligue.
- **Appliquée par** : la page des places de la saison dans l'administration (réglage
  `ruleset.slot_team_change`), pour le staff. Ligo ne connaît pas encore les titulaires ; leur
  inscription viendra avec celle de la saison suivante et `closeSeason()` (phase 6).

### 2.2 Responsables

- Deux niveaux : les responsables du **club** (le propriétaire et ses managers) agissent pour
  toutes ses équipes ; ceux d'une **équipe** (managers, coach) pour cette équipe seulement.
- Un club a **au plus 3 managers** en plus de son propriétaire ; chaque équipe a **au plus 3
  managers** et **au plus 1 coach**. Avec le **capitaine**, ce sont
  eux qui agissent pour l'équipe dans ses matchs : proposer et accepter un horaire, faire le veto,
  signaler et confirmer un résultat. C'est d'abord le rôle du capitaine, mais un responsable peut
  toujours le faire.
- Dans un match entre deux équipes d'un même club, les responsables du club n'agissent pour
  aucun des deux côtés : chaque équipe agit par ses propres responsables et son capitaine.
- Le propriétaire répond de l'équipe devant la ligue. Il ne peut pas la quitter sans l'avoir
  confiée à quelqu'un d'autre.
- Une même personne peut être responsable de plusieurs équipes.
- **Statut** : Décidée (remplace « un manager et 3 membres de staff » du formulaire S3).
- **Appliquée par** : chaque page et chaque bouton du bot vérifie, au moment du clic, que la personne est responsable
  de l'équipe concernée, à son niveau ou à celui de son club. Les rôles Discord ne suffisent pas.
  Les limites sont des réglages. Le capitaine de l'effectif validé pour la saison agit dans les
  matchs de cette saison, et il est mentionné avec les responsables quand un horaire est proposé,
  un résultat signalé ou un veto lancé. Il ne demande aucun changement de responsables : la page
  de gestion de l'équipe (`/teams/:slug/manage`) reste réservée aux responsables. Le capitaine de remplacement pour un match est nommé sur la
  page du match par les responsables ou le capitaine habituel ; il agit dans ce match seulement
  et y est mentionné, mais ne nomme personne.

### 2.3 Effectifs

- 5 joueurs et jusqu'à 2 remplaçants, dont **un capitaine**, qui est forcément un titulaire.
  Quand le capitaine ne peut pas jouer un match, les responsables ou le capitaine nomment un
  autre titulaire ou un remplaçant capitaine pour ce match, jusqu'au signalement du résultat. Le
  capitaine habituel continue d'agir aussi.
- **Un joueur, une équipe par compétition** : un joueur peut figurer dans plusieurs équipes
  seulement si elles ne jouent pas la même compétition. Ligue 1 et Ligue 2 comptent comme une
  seule compétition, puisque montées et descentes les relient. Une inscription qui ne respecte pas
  cette règle est refusée.
- **Âge** : 16 ans minimum au premier jour de la saison. Chaque joueur indique sa date de
  naissance sur sa page ; personne d'autre ne la voit, le staff voit seulement s'il a l'âge
  requis.
- **Serveur Discord** : un joueur doit être membre du serveur Discord de la LFR pour rejoindre
  une équipe.
- **Changements d'effectif** : libres jusqu'au début de la saison, puis selon la section 2.5
  (pas de mercato : délai de 24 heures et 2 équipes par saison au plus).
- La publication des statistiques des joueurs fait partie de la **politique de confidentialité
  et des conditions d'utilisation de Ligo**, que chaque joueur accepte en créant son compte. Sans
  compte, et donc sans cet accord, un joueur ne peut pas figurer dans un effectif. La feuille
  de match (les statistiques de chaque joueur dans un match, sur la page du match et ses images)
  fait partie du résultat : elle est publique pour tous les joueurs du match. L'accord couvre la
  page du joueur, ses totaux et les classements de joueurs ; un joueur qui s'oppose à la
  publication de son nom sur les feuilles de match s'adresse au staff, qui l'anonymise.
- **Clubs avant toute compétition** : chacun peut créer sur le site un club et sa première équipe,
  sans compétition, et en est propriétaire ; les responsables du club y ajoutent des équipes. Les
  noms et les tags sont réservés dès la création. Tant qu'une équipe ne joue dans aucune
  compétition, ses responsables la changent eux-mêmes, sans validation. Ses joueurs la rejoignent
  par son lien d'invitation, avec leur propre compte, une fois leur compte R6 et leur nationalité
  renseignés ; 10 joueurs au plus (réglage du groupe). Ils la quittent quand ils veulent ; les
  responsables (hors coach) peuvent en retirer. Cette liste reste ouverte toute l'année : elle
  prépare une inscription. Pendant une saison en cours, elle est l'effectif qui joue ses matchs
  (section 2.5).
- **Nom, tag, logo et présentation** : le propriétaire et les managers de l'équipe (pas le
  coach) changent eux-mêmes, à tout moment, son nom, son tag, ses couleurs, son logo, quelques
  lignes de présentation et la chaîne où elle diffuse ses matchs, sans validation, même pendant
  une compétition. Le staff de la ligue est prévenu dans son salon de suivi quand une équipe
  change de nom. La ligue peut espacer les changements de nom et de tag (réglage « délai entre
  deux changements de nom », en jours ; 0, sans limite, pour la LFR) ; les couleurs et le logo
  ne sont jamais limités. Après un changement de nom, l'ancienne adresse de la page de l'équipe
  mène à la nouvelle pendant 30 jours, ou jusqu'à ce qu'une autre équipe prenne ce nom. Les
  responsables d'un club changent de même ses informations (nom, ville, statut, liens, Discord,
  couleurs et logo par défaut) ; ses équipes gardent leur nom.
- **Inscription sur le site** : un responsable qui gère les joueurs de l'équipe l'inscrit et
  accepte le règlement en vigueur, dont la version est enregistrée. Il choisit ensuite, parmi les
  joueurs de l'équipe, les titulaires, les remplaçants et le capitaine. Personne ne renseigne les
  données d'un autre : chaque joueur indique lui-même, sur sa page, son nom Ubisoft, son
  profileID s'il l'a, son rang (qu'il tient à jour), sa nationalité, sa date de naissance et son
  accord sur les statistiques. Le staff voit l'inscription dès son dépôt et la valide une fois
  l'équipe au complet, chaque joueur sur le serveur Discord de la ligue et les responsables dans
  les limites de la ligue.
- **Statut** : Règlement S3 ; capitaine (article 2.2), accord sur les statistiques, inscription,
  capitaine titulaire, une équipe par compétition, âge, serveur Discord et verrouillage des
  effectifs décidés (mainteneur, 14 et 15 novembre 2026).
- **Statut (nom, tag, logo)** : Décidée (M-54, mainteneur, 3 décembre 2026).
- **Appliquée par** : `/clubs/new`, la page de l'équipe et `/me` ; les paramètres de l'équipe
  (`/teams/<équipe>/manage`, bouton « Paramètres » de sa page) et du club
  (`/clubs/<club>/manage`) ; les joueurs rejoignent
  l'équipe par son lien d'invitation ; `/mlb-group/lfr/register` inscrit l'équipe ; tout responsable
  qui peut inscrire l'équipe (propriétaire, managers du club, managers de l'équipe, pas le
  coach) compose l'effectif sur la page de l'inscription ou retire l'inscription ; le staff valide sur `/staff`, en choisissant
  la division (12 équipes au plus), ou refuse avec une raison. La validation donne à l'équipe sa
  place et l'effectif de la saison. La section 2.5 s'applique ensuite.

### 2.4 Demandes des équipes

- Les équipes gèrent elles-mêmes leurs responsables, par **demande** au staff de la ligue :
  - le propriétaire et les managers demandent d'**ajouter** un manager ou un coach ; seuls le
    propriétaire et les managers du club demandent un **manager du club** ;
  - seul le propriétaire peut **confier le club** à un nouveau propriétaire, qui quitte alors
    le club ;
  - seul le propriétaire peut **retirer** un responsable : c'est immédiat, sans validation ;
  - chacun peut **quitter** l'équipe, immédiatement, sauf le propriétaire.
- Le staff répond **sous 24 heures** : il approuve, ou refuse en donnant une **raison**, que
  l'équipe reçoit. Une demande peut être retirée tant qu'elle attend.
- Le staff peut aussi modifier une équipe directement, sans demande.
- À partir de la phase 3, l'inscription, les mouvements de mercato et les transferts de place
  passent aussi par des demandes.
- **Statut** : Décidée.
- **Appliquée par** : la page de gestion de l'équipe sur le site (`/teams/:slug/manage`) dépose
  la demande ; le bot la poste dans la file du staff avec les boutons Approuver et Refuser ; le refus exige une raison. Le bot rappelle la demande au staff 6 heures
  avant l'échéance. L'équipe reçoit la réponse en message privé. Toutes les demandes sont
  conservées, quelle que soit leur issue.

### 2.5 Arrivées et départs de joueurs (pas de mercato)

- La LFR n'a **pas de mercato** à partir de la saison 4 (mainteneur, 12 décembre 2026) : à ce
  niveau amateur, une équipe ne peut pas garantir que ses joueurs restent toute la saison. Les
  fenêtres et les limites de mouvements ne feraient que la gêner.
- Pendant la saison, la liste des joueurs de l'équipe est son effectif. Un joueur qui rejoint
  l'équipe par son lien d'invitation entre dans l'effectif comme remplaçant, s'il remplit les
  conditions de la ligue ; un joueur qui quitte l'équipe, ou qu'un responsable retire, en sort.
  Personne n'est enrôlé contre son gré.
- Un joueur qui arrive en cours de saison ne peut **jouer que 24 heures après son arrivée** :
  personne ne rejoint une équipe le jour d'un match pour la renforcer.
- Un joueur joue pour **2 équipes au plus** de la compétition par saison : il peut donc changer
  d'équipe une fois. Le compte repart de zéro pour la Coupe de France, et à la mi-saison
  seulement si chaque équipe en rencontre deux fois chaque autre (O-37).
- Passer de titulaire à remplaçant, ou changer de capitaine, est possible à tout moment ; le
  capitaine ne part qu'une fois un autre nommé. Les responsables choisissent titulaires,
  remplaçants et capitaine sur l'onglet Joueurs de la page de gestion.
- Le staff peut accorder une exception, avec une raison.
- Ce sont des réglages de la compétition : une autre ligue peut garder un mercato, ouvert toute la
  saison ou par fenêtres, avec un nombre de mouvements limité.
- **Statut** : Décidée en partie (O-41, mainteneur, 12 décembre 2026), en attendant les réponses
  des autres équipes au questionnaire de la saison 4. Le délai de 24 heures sans mercato et la
  limite de 2 équipes ne sont pas encore appliqués.
- **Appliquée par** : le réglage « pas de mercato » existe déjà (coupe de la saison 3) ; le délai
  et la limite de 2 équipes seront vérifiés quand un joueur rejoint une équipe.

### 2.6 Rôle Discord de l'équipe

- Chaque équipe a **son rôle** sur le serveur Discord de la ligue. Le bot le donne aux joueurs de
  l'effectif de la saison et aux responsables de l'équipe, et le retire à ceux qui partent.
- Le rôle ouvre le salon de chaque match de l'équipe.
- Tant que les effectifs ne sont pas tous inscrits sur le site, la ligue peut demander au bot de
  donner les rôles sans jamais les retirer (réglage « Retirer le rôle d’équipe à ceux que Ligo ne
  compte pas », décoché) : personne ne perd son rôle, et donc l'accès aux salons de ses matchs
  (mainteneur, 2 décembre 2026).
- Une équipe invitée à la coupe sans place dans une division a aussi son rôle, jusqu'à la clôture
  de la saison, pour voir les salons de ses matchs de coupe. N'ayant pas d'effectif de saison,
  ce sont les joueurs de son effectif actuel qui le reçoivent, avec ses responsables (mainteneur,
  2 décembre 2026).
- Le bot crée le rôle d'une équipe qui n'en a pas, à son nom et à ses couleurs. Le staff peut à
  la place relier un rôle déjà existant à l'équipe. Le bot ne supprime jamais un rôle ou un salon
  qu'il n'a pas créé.
- Le nom du rôle suit le modèle de la ligue (par exemple `🔥 {tag} • {name}`). Quand une équipe
  change de nom ou de tag, le bot renomme son rôle, même un rôle relié par le staff : il en
  reprend alors le nom, et seulement le nom, pour la suite ; la couleur reste celle du staff
  (mainteneur, 3 décembre 2026).
- En plus des rôles d'équipe, le bot crée et gère des **rôles de ligue**, dont le staff choisit
  le nom et la couleur, pour pouvoir mentionner facilement chaque groupe (mainteneur, 12 décembre 2026) : un rôle par **division** (joueurs de l'effectif et responsables de ses équipes), un rôle
  de la **coupe** (toutes ses équipes, invitées comprises, jusqu'à la fin de la coupe ; une équipe
  éliminée le garde), un rôle des **capitaines** (le capitaine habituel de chaque équipe), un rôle
  des **propriétaires** des clubs et un rôle du **staff des équipes** (tous leurs responsables).
  Ces rôles suivent la saison en cours ; une fois celle-ci close, ils suivent les équipes de la
  saison suivante.
- Chaque équipe de la saison, coupe comprise, a aussi **son salon** sur le serveur, visible par
  elle et par le staff seulement, pour se parler et joindre le staff plus directement. Il remplace
  les salons `moss-<équipe>` : les fichiers MOSS se déposent sur le site. Une équipe retirée ou
  exclue perd son rôle, et donc l'accès à son salon, que seul le staff lit encore. Le salon est
  conservé d'une saison à l'autre tant que l'équipe a une place ; sinon, il est sauvegardé puis
  supprimé quand l'équipe ne joue plus aucune saison en cours.
- **Statut** : Décidée (M-46, mainteneur, 20 novembre 2026 ; changement de nom : M-54,
  3 décembre 2026 ; rôles de ligue et salons d'équipe : M-69, 12 et 13 décembre 2026).
- **Appliquée par** : le bot, qui compare le serveur avec Ligo au démarrage, dans la minute qui
  suit chaque changement, toutes les 10 minutes et sur demande du staff, et corrige les écarts
  (phase 4). Le rôle va aux équipes d'une saison pas encore close, tant qu'elles jouent : une
  équipe retirée ou exclue le perd, et toutes le perdent à la clôture de la saison. Les
  responsables du club ont le rôle de chacune de ses équipes. Le staff relie un rôle existant sur
  la page de synchronisation du serveur (`/admin/<organisation>/<ligue>/discord/sync`). Les rôles
  de ligue et les salons d'équipe se règlent sur la page des réglages de la compétition (« Rôles de
  la ligue », « Salons des équipes ») : chacun peut y être désactivé. Le bot ne change pas l'ordre
  des rôles : c'est au staff de les placer dans la liste du serveur.

## 3. Programmation des matchs

### 3.1 Semaine de jeu

- Chaque match a sa semaine, du lundi 00:00 au dimanche 23:59, à l'heure de Paris.
- Les deux équipes conviennent d'un jour et d'une heure dans la semaine du match ou dans sa
  prolongation.
- **Statut** : Décidée.
- **Appliquée par** : la page du match sur le site ; le bot poste la proposition et l'équipe
  adverse accepte ou refuse avec un bouton, sur Discord ou sur le site.
  Un horaire passé ou hors de la semaine et de sa prolongation est refusé. Une nouvelle
  proposition d'une équipe remplace la précédente.

### 3.2 Prolongation et horaire automatique

- Sans horaire convenu à la fin de la semaine, le match reçoit **une semaine de prolongation**,
  et il est aussitôt fixé au **dimanche 21:00** de cette semaine de prolongation.
- Les équipes peuvent encore convenir d'un autre horaire pendant la prolongation ; il remplace
  l'horaire automatique.
- **Statut** : Décidée.
- **Appliquée par** : l'horloge du bot accorde la prolongation, fixe l'horaire et prévient les
  deux équipes dans le salon de planning, sans intervention du staff. Le message rappelle que les
  équipes peuvent encore convenir d'un autre horaire.

### 3.3 Exceptions

- Un match peut se jouer hors de sa semaine et de sa prolongation si **les deux équipes sont
  d'accord**, mais seul le staff peut fixer cet horaire. Les équipes ne peuvent pas le proposer
  elles-mêmes.
- **Statut** : Décidée.
- **Appliquée par** : le panneau du staff sur la page du match (phase 3f), enregistré dans
  l'historique.

### 3.4 Salon du match

- Une fois les salons de match créés par le bot, les propositions d'horaire, le veto et les
  résultats du match sont annoncés **dans le salon du match**. Le bot y épingle un message qui
  explique les étapes, avec un lien vers chaque page du site où elles se font.
- Le salon du match ouvre **2 jours avant le début de la semaine** de jeu et ferme **48 heures
  après que le résultat compte** (validé, forfait ou annulé) : un délai accordé par le staff, la
  prolongation ou une contestation le laissent ouvert. Une fois fermé, les équipes le lisent
  encore mais n'y écrivent plus ; il est supprimé à la clôture de la saison, après sauvegarde
  de ses messages (le texte et le nom des pièces jointes, pas les fichiers eux-mêmes), que le
  staff peut consulter en cas de litige. Les deux durées sont des réglages, tout comme le nom du salon (`w{week}-{tagA}-{tagB}`
  par défaut, par exemple `w3-grd-rck`).
- Le staff peut ouvrir les salons d'une semaine plus tôt (`/league week`, ou la page du
  calendrier).
- En coupe, le salon d'un match ouvre **dès que ses deux équipes sont connues** (le tirage pour
  le premier tour, le résultat du match précédent ensuite), sans attendre le début du tour : les
  équipes n'ont que quelques jours pour convenir d'un horaire. Il est rangé dans la catégorie de
  son tour (`Coupe · {round}`, par exemple `Coupe · Huitièmes`) et nommé `{round}-{tagA}-{tagB}`
  (par exemple `huitièmes-grd-rck`), deux réglages ; il ferme comme un salon de ligue. La coupe
  n'ayant pas de division, seul le staff de la ligue y a accès avec les deux équipes.
- Les **commentateurs** (ou tout autre rôle choisi par la ligue) ont accès à chaque salon de
  match, de ligue comme de coupe : ils y écrivent comme les équipes, puis le lisent seulement une
  fois le salon fermé.
- **Statut** : Décidée (M-44, mainteneur, 19 novembre 2026 ; coupe, mainteneur, 2 décembre
  2026 ; commentateurs, M-60, mainteneur, 7 décembre 2026).
- **Appliquée par** : le bot, quand la ligue lui confie son serveur Discord (phase 4). Seuls les
  deux équipes, le staff de la ligue, celui de la division, les rôles choisis par la ligue sur
  la page de son serveur Discord (par exemple les commentateurs) et le bot voient le salon. Un match
  dont le résultat comptait déjà avant que le bot gère le serveur n'a pas de salon.

### 3.5 Diffusion et commentaires

- La LFR est **prioritaire** pour diffuser tous les matchs qu'elle est en mesure de couvrir. Les
  équipes concernées partagent alors le lien du stream officiel.
- Les équipes peuvent proposer **un ou deux de leurs casters** pour commenter le match avec la
  LFR sur sa chaîne (co-cast).
- Lorsqu'aucun cast LFR n'est possible, les équipes restent libres de diffuser elles-mêmes leur
  match sur leur propre chaîne. Elles peuvent utiliser les overlays officiels de la LFR, sans
  obligation.
- L'objectif est de réunir autant que possible l'audience sur la chaîne officielle, sans imposer
  des contraintes que la LFR ne pourrait pas toujours respecter, notamment avec des casters
  bénévoles.
- **Statut** : Décidée (mainteneur, 14 décembre 2026).
- **Appliquée par** : rien n'impose ces règles. Ligo aide : les commentateurs accrédités par le
  staff ont accès aux salons de match (3.4) et aux overlays officiels, et la page d'une équipe
  qui peut diffuser montre sa chaîne. Le lien du stream officiel et les propositions de co-cast
  passent par Discord. Les équipes n'ont pas encore accès aux overlays officiels sur Ligo.

## 4. Côtés, hôte et veto

### 4.1 Qui choisit quoi

- L'équipe **la moins bien classée** au moment du veto choisit le côté de départ et commence le
  veto. L'autre équipe choisit le côté en prolongation. L'équipe **la mieux classée héberge**.
- À égalité de classement (par exemple en semaine 1), **pile ou face**, comme sur le circuit
  BLAST. En BO1, le gagnant choisit soit **le choix du côté**, soit **qui bannit en premier** ;
  le perdant prend l'autre décision. En BO3 et BO5, le gagnant choisit qui bannit en premier.
  Après un pile ou face, **les équipes conviennent de l'hôte** entre elles.
- **Statut** : Décidée.
- **Appliquée par** : le bot calcule le classement en direct et fige ces rôles au lancement du
  veto. Le pile ou face est tiré par le bot, annoncé dans le message et gardé dans l'historique ;
  les décisions qui suivent se prennent avec des boutons, et le message laisse l'hôte aux équipes.

### 4.2 Veto

- Le veto suit celui du circuit BLAST ([règlement BLAST R6 2025](https://staticctf.ubisoft.com/J3yJr34U2pZ2Ieem48Dwy9uqj5PNUQTn/53GxmEddEWemHwz8BBbJpZ/96a6decc0ca03defc9c1ae9e06bd0809/BLASTR6_GLOBALRULEBOOK_SEASON_2025.pdf),
  article 5.1.3.2). L'équipe A est celle qui bannit en premier.
- BO1 : bans alternés, l'équipe A commence, jusqu'à ce qu'il reste une carte. L'équipe qui a le
  choix du côté choisit son côté de départ, l'autre son côté en prolongation.
- BO3 : A ban, B ban, A ban, B ban, A pick, B pick, A ban, B ban ; la carte restante est la
  décisive. Pour une carte choisie, l'adversaire de celui qui l'a choisie prend le côté de
  départ, celui qui l'a choisie le côté en prolongation ; pour la décisive, un nouveau pile ou
  face désigne l'équipe qui choisit le côté.
- BO5 : A ban, B ban, A pick, B pick, A ban, B ban, A pick, B pick ; la carte restante est la
  décisive. Côtés comme en BO3.
- **4 minutes par étape.** Sans choix à temps, le bot choisit au hasard et le note.
- **Minuteur à l'approche du match seulement.** Le veto peut être lancé plusieurs jours avant le
  match : les équipes font alors leurs choix quand elles veulent pendant la semaine. Chaque étape
  n'est minutée qu'à partir de **60 minutes avant le match**, et jamais tant que le match n'a pas
  d'horaire. Si un horaire est convenu tard, l'étape en cours a ses 4 minutes entières à partir
  de ce moment ; si le match est repoussé, le minuteur s'arrête jusqu'à 60 minutes avant le
  nouvel horaire. Le site demande confirmation avant de lancer le veto.
- **Statut** : Décidée (minuteur : 6 décembre 2026, à la demande de deux équipes).
- **Appliquée par** : la page du veto sur le site (`/matches/:id/veto`, pour les deux équipes
  et le staff), que le bot annonce avec son lien, puis son résultat ; seule l'équipe dont c'est le tour, ou le staff, peut choisir. La carte et les
  bans sont enregistrés avec le match, et la page du match montre le veto dans son ordre. Le
  minuteur est un réglage de la compétition (`timer_minutes_before`, page des règles) ; la page
  du veto et le message du bot disent quand il démarre.
- **Qui fait le veto.** Les responsables et le capitaine, et aussi **tout joueur de l'effectif de
  la saison**, titulaire ou remplaçant, pour le cas où aucun d'eux n'est disponible. Les joueurs
  peuvent le lancer et faire les choix de leur équipe ; ils n'agissent pas dans les autres actions
  du match (article 2.2). Le staff de la ligue ou de la division peut aussi choisir à la place de
  l'équipe dont c'est le tour, sauf s'il joue ce match ou agit pour l'une des deux équipes : il ne
  choisit alors que pour la sienne.
- **Statut** : Décidée (14 décembre 2026).
- **Appliquée par** : la page du veto, qui vérifie à chaque choix l'effectif et le rôle. Le droit
  des joueurs est un réglage de la compétition (`players_can_act`, page des règles). Un choix fait
  par le staff à la place d'une équipe est gardé dans l'historique du staff.
- **Réinitialisation par le staff.** Tant que le match n'est pas joué (aucun résultat signalé,
  aucun fichier envoyé), le staff de la ligue ou de la division peut réinitialiser un veto, fini
  ou non, par exemple lancé trop tôt, en donnant une raison. Le veto, ses cartes et les côtés
  sont effacés ; au nouveau lancement, qui mène le veto, choisit le côté et héberge est recalculé
  d'après le classement de ce jour-là (et un nouveau pile ou face en cas d'égalité).
- **Statut** : Décidée (2 décembre 2026).
- **Appliquée par** : le bouton « Réinitialiser le veto » de la page du veto, réservé au staff.
  L'ancien veto est gardé dans l'historique du staff ; le bot barre l'ancien message et prévient
  les deux équipes, avec la raison, dans le salon du match.

### 4.3 Re-host

- Le score d'avant l'incident est conservé. Chaque équipe peut demander **un re-host par
  carte**. Le staff peut en accorder d'autres, à sa discrétion, pour un vrai problème (bug du
  jeu, incident grave chez un joueur), et tranche en cas de désaccord.
- En envoyant ses replays, une équipe peut indiquer quelle équipe a demandé chaque re-host
  (facultatif). Une carte avec plus de re-hosts que permis (au total, ou pour une équipe selon
  ce qui a été indiqué) peut être envoyée, mais ses replays attendent l'accord du staff sur le
  site, même si le staff l'a déjà accepté sur Discord ou à l'oral.
- **Statut** : Décidée (O-14 ; maintainer, 24 novembre 2026). Le nombre de re-hosts par
  équipe est un réglage de la ligue (`replays.rehosts_per_team`, 1 en LFR).
- **Appliquée par** : l'assemblage des replays : Ligo reconnaît chaque lobby d'une même carte
  et compte les re-hosts. Sur la page de vérification des replays du match, le staff indique qui
  a demandé un re-host, écarte un lobby, ou valide les manches d'une carte que les vérifications
  lui ont laissée.

## 5. Résultats

### 5.1 Signalement

- Après le match, un responsable d'une des deux équipes signale le score avec une
  **capture d'écran du tableau des scores**. Sans capture, pas de signalement.
- En BO3 et BO5, le score est signalé carte par carte, avec **une capture par carte jouée**.
  Quand le veto n'a pas eu lieu sur Ligo, l'équipe qui signale indique aussi **la carte jouée**
  à chaque fois, parmi les cartes de la saison ; l'équipe adverse la vérifie en confirmant.
- **Statut** : Règlement S3 ; une capture et une carte par carte en série : décidé (7 décembre
  2026).
- **Appliquée par** : `/match report` (BO1 seulement), ou la page du match sur le site (capture
  envoyée depuis l'ordinateur ; les séries uniquement sur le site), exige chaque capture et
  chaque carte, et refuse un score impossible. Les deux équipes et le staff voient les captures
  sur le site ; personne d'autre. Le staff les retrouve toutes sur la page du match, même une
  fois le résultat validé. Les cartes indiquées rangent les replays de chaque carte.

### 5.2 Confirmation ou contestation

- L'équipe adverse confirme ou conteste. Une contestation indique une raison : score incorrect,
  capture manquante ou illisible, joueur non inscrit ou non éligible, match non joué, problème
  technique ou re-host, ou « autre » avec une explication obligatoire (1 000 caractères au plus).
- La raison n'est montrée qu'au staff : elle peut mettre en cause un joueur.
- **Statut** : Décidée (la liste des raisons est un réglage).
- **Appliquée par** : boutons sous le signalement, ou la page du match sur le site ; seule
  l'équipe adverse peut répondre.

### 5.3 Validation

- **Un résultat confirmé par l'équipe adverse compte aussitôt** : les deux équipes sont d'accord,
  le staff n'a pas à le valider (mainteneur, 14 novembre 2026). Un résultat contesté attend la
  décision du staff, qui peut aussi valider un résultat signalé sans attendre la confirmation.
- Le staff peut rejeter un signalement (le match revient « à jouer »), saisir ou corriger un
  résultat, ou annuler un match. Un résultat n'est jamais effacé : une annulation le marque comme
  nul et non avenu.
- C'est un réglage de la compétition (`result_validation`) : une autre ligue peut exiger la
  validation du staff pour chaque résultat.
- Chaque résultat qui compte est annoncé dans le salon des résultats, y compris les forfaits et
  les corrections.
- **Statut** : Décidée (mainteneur, 14 novembre 2026), à la place du règlement S3.
- **Appliquée par** : file de validation du staff ; chaque action est enregistrée dans
  l'historique, avec son auteur et sa date.

## 6. Classement

### 6.1 Points

- **3 points par victoire**, 0 par défaite. Un forfait compte comme un match joué : 3 points à
  l'adversaire, 0 à l'équipe forfait.
- Score d'un forfait en manches : l'équipe qui reçoit le forfait gagne **7–3** (+4 de
  différence de manches, la différence moyenne d'un match joué de la Saison 3) et l'équipe
  forfait perd **0–7** (−7), pour qu'un forfait ne soit jamais plus avantageux qu'une défaite.
  Quand aucune des deux équipes ne se présente, chacune perd 0–7.
- C'est un réglage de la saison, fixé avant la saison et figé dès qu'un résultat compte : chaque
  côté du forfait a ses propres manches gagnées et perdues.
- Un forfait créé par la règle des 50 % (voir 7.3) a son propre réglage ; en attendant O-27, il
  compte comme une absence : 7–3 et 0–7.
- **Prolongation** (réglage, pas encore utilisé par la LFR) : une ligue peut donner d'autres
  points à une victoire et à une défaite en prolongation, par exemple 1 point à l'équipe qui perd
  6–8. Un match en une carte compte comme une prolongation quand sa carte y est allée (8–6, 8–7) ;
  une série, quand toutes ses cartes ont été jouées (2–1 en BO3, 3–2 en BO5). Un forfait jamais.
  Laissés vides, ces réglages donnent les points habituels. Ils sont figés comme les autres dès
  qu'un résultat compte (6.5).
- **Statut** : Décidée (O-36, 19 novembre 2026), sauf le score d'un forfait créé par la règle
  des 50 % (O-27). La Saison 3 comptait 7–0 ; Ligo, pas encore officiel, lui applique déjà la
  règle de la Saison 4 pour la montrer.

### 6.2 Colonnes

- MJ (matchs joués), W (victoires), L (défaites), RW (manches gagnées), RL (manches perdues),
  Diff (RW − RL), PTS (points). Les lettres anglaises sont gardées : elles sont plus parlantes que
  leurs traductions.
- L'image du classement montre aussi l'évolution de chaque équipe depuis la semaine précédente
  et la forme (5 derniers résultats).

### 6.3 Départage

- Classement aux points, puis à la différence de manches. Les équipes encore à égalité partagent
  le même rang.
- **Statut** : Décidée (le départage suivant est un réglage : rang partagé, match d'appui en BO1
  ou décision du staff).

### 6.4 Sanctions au classement

- Le staff peut retirer ou rendre des points, avec un motif. Une sanction ne s'efface pas : une
  erreur se corrige par la sanction inverse.
- **Appliquée par** : la page des sanctions du staff sur le site (phase 3f).

### 6.5 Réglages du classement en cours de saison

- Les points par victoire, le départage, les scores de forfait et les seuils de forfaits
  (avertissement, exclusion) ne changent plus pour une saison dès qu'un résultat y compte (match
  validé ou forfait) : le classement étant recalculé, un changement réécrirait les semaines déjà
  jouées. Seul le propriétaire de l'organisation (MLB Group) peut encore les changer, avec un
  motif.
- Les autres réglages de la ligue peuvent changer à tout moment.
- **Statut** : Décidée (19 novembre 2026).
- **Appliquée par** : le panneau d'administration du site (phase 3h) refuse le changement, sauf au
  propriétaire de l'organisation, qui donne un motif ; chaque changement est inscrit au journal
  d'audit.

**Appliquée par (tout l'article 6)** : le classement est **calculé** à partir des résultats
validés, des forfaits et des sanctions, à chaque consultation. Personne ne le modifie à la main.

## 7. Forfaits et exclusion

### 7.1 Forfaits

- Seul le staff enregistre un forfait. Une équipe ne peut pas se déclarer vainqueur par forfait.
- **2e forfait** : avertissement automatique.
- **3e forfait** : **exclusion automatique** de la saison (voir 7.2).
- **Aucune des deux équipes ne se présente** : chacune reçoit une défaite par forfait, comme si
  elle seule avait déclaré forfait (0 point, score de forfait perdu, match joué), et le forfait
  compte pour chacune (avertissement, exclusion). Personne ne gagne le match.
- **Forfait qui ne compte pas** : le staff peut enregistrer un forfait, avec une raison écrite,
  comme ne comptant pas pour l'avertissement ni l'exclusion, par exemple pour un match non joué
  à la fin de la saison régulière (Saison 3). Il reste une défaite par forfait au classement.
- **Statut** : Décidée (forfait qui ne compte pas : mainteneur, 2 décembre 2026).
- **Appliquée par** : le panneau du staff sur la page du match (phase 3f : la première, la
  seconde ou les deux équipes) ; le bot compte les forfaits de chaque équipe concernée dans la saison à chaque fois,
  ajoute l'avertissement puis prononce l'exclusion dans la même opération.
- Les seuils d'avertissement et d'exclusion et le score d'un forfait sont figés en cours de
  saison (voir 6.5).

### 7.2 Exclusion

- L'exclusion est **automatique** au seuil de forfaits. Les responsables de l'équipe
  reçoivent un message privé avec la raison et la manière de faire appel ; le salon des résultats
  l'annonce, sans la raison.
- **Appel** : le staff peut annuler une exclusion. L'équipe est alors réintégrée et tous ses
  matchs comptent de nouveau tels qu'ils étaient.
- **Dérogation** : le staff peut désactiver l'exclusion automatique pour une équipe, **toujours
  avec une raison**, et la réactiver. Seul le staff peut le faire. Le staff peut toujours exclure
  une équipe à la main, pour ses forfaits ou toute autre faute grave du règlement.
- **Statut** : Décidée.
- **Appliquée par** : la page des sanctions du staff sur le site (phase 3f), chaque décision enregistrée
  dans l'historique.

### 7.3 Règle des 50 %

- Seuls les matchs **réellement joués** (résultat validé, avec un score) comptent comme joués.
  Les forfaits ne comptent pas, quelle que soit l'équipe qui a déclaré forfait.
- La moitié se calcule sur **tous les matchs de l'équipe dans la saison régulière** (hors matchs
  annulés).
- **Au moins la moitié jouée** : ses résultats validés restent ; chacun de ses autres matchs
  devient une victoire par forfait pour l'adversaire.
- **Moins de la moitié jouée** : **tous** ses matchs deviennent des victoires par forfait pour
  ses adversaires, pour que chaque adversaire obtienne le même résultat contre elle. Exception :
  un match où l'adversaire avait lui-même déclaré forfait reste une défaite pour cet adversaire
  (ne pas se présenter ne rapporte pas de victoire).
- Un match entre deux équipes exclues ne compte pour aucune des deux.
- L'équipe exclue apparaît en dernier au classement, marquée « Exclue », et ne joue plus.
- Une équipe qui **quitte la ligue en cours de saison** suit la même règle, marquée « Retirée ».
- **Pourquoi les forfaits ne comptent pas** : une équipe est exclue parce qu'elle déclare
  forfait. Si ses forfaits comptaient comme joués, plus elle déclarerait forfait, plus vite elle
  passerait la barre des 50 % et garderait ses résultats : l'inverse du but de la règle.
- **Statut** : Décidée.
- **Appliquée par** : le classement applique la règle au calcul ; aucun résultat n'est réécrit.
  Plus aucun signalement, horaire ou veto n'est accepté sur les matchs d'une équipe exclue.

## 8. Montées, descentes et barrages

- Les **2 dernières** équipes d'une division descendent dans la division inférieure à la fin de
  la saison régulière, **seulement si une division inférieure existe**. La Ligue 2 n'a pas de
  relégation tant qu'aucune ligue n'existe en dessous.
- Les **2 premières** équipes de la division inférieure montent.
- L'équipe **juste au-dessus des relégués** joue un **barrage** contre la **3e** de la division
  inférieure. Le vainqueur prend la place dans la division supérieure.
- La 1re de la Ligue 1 est championne (étoile Ligue 1).
- Les places se comptent depuis le haut et le bas du classement : elles suivent la taille de la
  division.
- Les barrages se jouent **avant la Coupe de France**, en **BO1**.
- Une équipe exclue ou retirée en cours de saison compte parmi les reléguées : classée sous
  toutes les équipes allées au bout, elle prend les dernières places, place de barrage comprise.
  Un barrage dont une équipe est partie ne se joue pas : l'autre équipe l'emporte (mainteneur,
  12 décembre 2026, O-43). L'équipe partie n'a pas de place la saison suivante.
- Le staff peut décider qu'une saison se passe de barrages, avec une raison (saison 3 : pas de
  barrage). L'équipe de la division supérieure garde alors sa place, et celle de la division
  inférieure reste où elle est (mainteneur, 12 décembre 2026).
- Les places restées libres sont attribuées par le staff (1.1, O-38).
- **Statut** : Décidée.
- **Appliquée par** : l'image du classement colore ces places (champion, montée, barrage,
  relégation). La page « Saison suivante » de chaque saison, pour le staff, calcule les montées,
  descentes et barrages d'après le classement final, enregistre une saison sans barrage avec sa
  raison, puis crée la saison suivante avec les mêmes divisions : chaque équipe y garde sa place.
  Une équipe qui revient s'inscrit toujours (règlement, joueurs) ; le staff valide son inscription
  dans la place gardée, et les places gardées comptent dans la taille de chaque division. Le staff
  donne, déplace ou libère une place, avec une raison. Tant que des matchs de la saison régulière
  ne sont pas joués, il confirme que le classement compte tel qu'il est.

## 9. Coupe de France

- Élimination directe. Le format de chaque tour est un réglage (Saison 3 : BO1 au tour
  préliminaire, BO3 en 8es et quarts, BO5 en demies et finale). Le vainqueur est Champion de
  France.
- **Toutes les équipes inscrites en LFR**, Ligue 1 et Ligue 2, participent. Le staff peut
  **inviter** une équipe sans place dans les divisions, à la place qu'il choisit (Saison 3 :
  AR3SS ESPORT prend la tête de série de RCK Esport).
- **Têtes de série** : la Ligue 1 d'abord, puis la Ligue 2, chacune selon son classement
  officiel, sans les équipes exclues. Le tableau suit l'ordre classique (1 contre la dernière,
  la 1 et la 2 ne peuvent se retrouver qu'en finale). Quand le nombre d'équipes n'est pas une
  puissance de deux, les **exemptions vont aux mieux classées** : seules les dernières têtes de
  série jouent le tour préliminaire. Aucune équipe n'est qualifiée parce que son adversaire est
  parti.
- **Tirage au sort** (réglage à la création de la coupe ; mainteneur, 1er décembre 2026, à la
  demande des joueurs) : au lieu du classement, les équipes retenues sont placées dans un ordre
  tiré au hasard, qui décide des affiches et des exemptions. Le tirage se fait au moment de
  créer la coupe, il est définitif et noté dans le journal. Les côtés et l'hôte suivent toujours
  le classement, pas l'ordre tiré (mainteneur, 2 décembre 2026).
- **Horaires** : chaque tour a ses jours. Les deux équipes ont **3 jours** (réglage) à partir du
  premier jour du tour pour convenir de l'horaire de leur match ; ensuite, **le staff fixe
  l'horaire**. Pas de prolongation. La **grande finale a une date fixe** (Saison 3 : dimanche à
  20:00).
- Une équipe absente est **disqualifiée** ; si les deux sont absentes, les deux le sont et
  l'adversaire du tour suivant passe. Un forfait en coupe ne compte pas pour l'avertissement ni
  l'exclusion de la ligue.
- **Côtés** : la tête de série **la moins bien placée** commence le veto et choisit le côté de
  départ ; l'autre choisit le côté en prolongation ; la **mieux placée héberge**.
- Replays et MOSS obligatoires, comme en ligue ; en Saison 3, 5 fichiers MOSS par équipe, tous
  différents, sans dire de quel joueur (réglage de saison `moss_files`, mainteneur,
  2 décembre 2026).
- **Statut** : Décidée (O-17, O-25 ; mainteneur, 1er et 2 décembre 2026).
- **Appliquée par** : la page de la coupe dans l'administration de la saison (têtes de série,
  équipes invitées, jours et format de chaque tour) et le tableau public
  (`/:org/:competition/:season/bracket`). Le vainqueur de chaque match remplit le match suivant
  dès que le résultat compte. Sur la page du match, les équipes ne peuvent proposer ou accepter
  un horaire que pendant leurs jours pour convenir ; le staff le fixe ensuite. Les séries BO3 et
  BO5 sont signalées carte par carte sur le site, avec une capture par carte jouée (5.1).

## 10. Divers

- **MOSS** obligatoire pour chaque match : chaque joueur qui a joué envoie son fichier MOSS **sur
  le site** (lui-même, ou un responsable de l'équipe pour lui), jamais sur Discord. Les fichiers
  MOSS ne sont jamais publics : seul le staff les voit.
- **Qui envoie un MOSS** : les joueurs que les replays du match montrent dans chaque équipe,
  reconnus par leur identifiant Ubisoft (en général 5 par équipe, plus un remplaçant entré en
  jeu). Eux seuls peuvent en envoyer un : personne d'autre de l'équipe ne peut déposer un
  fichier à leur place. Tant que les replays d'une équipe ne montrent pas ses joueurs, ses MOSS
  ne peuvent pas être vérifiés et le résultat attend. Un joueur que les replays montrent mais
  que Ligo ne connaît pas (pas de compte) ne peut pas en envoyer : le staff décide.
- Le fichier MOSS est le fichier **.zip** que MOSS crée ; Ligo refuse tout autre fichier.
- Ligo (pour une ligue qui n'impose pas les replays, et par défaut) : les joueurs annoncés pour
  le match envoient leur MOSS, c'est-à-dire les titulaires de l'équipe, sauf si ses
  responsables ou son capitaine en désignent d'autres de l'effectif sur la page du match (un
  remplaçant qui joue ce match), jusqu'au signalement du résultat.
- Ligo (réglage de saison `moss_files`) : une saison peut demander à la place **5 fichiers MOSS
  par équipe**, rattachés à aucun joueur, tous différents, envoyés par un responsable ou le
  capitaine de l'équipe (ou le staff). C'est le cas de la Saison 3 et de sa coupe, dont les
  joueurs ne sont pas tous inscrits sur Ligo (mainteneur, 2 décembre 2026). La Saison 4 garde un
  fichier par joueur.
- Si l'adversaire confirme le score alors qu'il manque des MOSS, le match reste confirmé et Ligo
  le valide tout seul à l'arrivée du dernier fichier.
- Ligo (M-66, mainteneur, 12 décembre 2026) : quand des fichiers MOSS manquent après le
  signalement du résultat, le bot le rappelle **dans le salon du match**, jamais en message
  privé, en mentionnant les joueurs concernés (ou le capitaine et les responsables de l'équipe
  quand ses replays manquent) : dès le signalement, puis toutes les 12 heures, 3 fois au plus
  (réglages de la ligue). Après le dernier rappel, si des fichiers manquent encore, le staff en
  est prévenu dans son salon. Chaque joueur voit aussi le fichier qu'il doit sur sa page Mon
  compte.
- **Un match ne peut pas être validé tant qu'il manque un fichier MOSS.** Les équipes ne peuvent
  pas passer outre ; le staff de la ligue peut valider malgré tout, avec un motif écrit (par
  exemple un fichier perdu après un plantage), et peut sanctionner l'équipe à part. Un forfait
  n'en demande pas.
- Les fichiers MOSS ne servent qu'en cas de soupçon de triche : ils sont supprimés à la clôture
  de la saison, ou plus tôt, un nombre de jours après leur envoi, si la ligue le règle. Le staff
  peut garder ceux d'un match pendant une enquête (avec un motif) ; ils ne sont supprimés qu'une
  fois l'enquête close.
- Un membre du staff de la ligue ne joue pas dans le championnat.
- Un joueur banni pour triche l'est sur toutes les ligues du groupe (LFR, LFV, LFRL).
- **Replays obligatoires** : chaque équipe envoie sur le site son propre enregistrement de
  chaque carte jouée, dans les **24 heures** après le match (réglage). **Un match ne peut pas être
  validé tant qu'il manque un replay** : les équipes ne peuvent pas passer outre ; le staff de la
  ligue peut valider malgré tout, avec un motif écrit, ce qui dispense aussi d'un replay qui ne
  peut pas exister (plantage du jeu, fichiers perdus). Un forfait n'en demande pas. Comme pour les
  MOSS, un résultat confirmé qui attend des replays est validé par Ligo à l'arrivée du dernier.
- Deux enregistrements d'une même manche doivent donner le même vainqueur ; le reste (ordre et
  moment des kills) peut différer à cause de la latence et n'est pas comparé (M-51). Ligo prévient
  le staff d'un fichier modifié, d'un joueur hors des effectifs, ou d'un joueur de l'autre équipe.
- **Statistiques des replays** : une carte dont les replays donnent le score déclaré reçoit les
  statistiques de chaque joueur, qui remplacent la saisie manuelle. Le KOST ne compte pas encore
  les poses et désamorçages, que le lecteur de replays ne voit pas.
- Les fichiers `.rec` sont conservés jusqu'à la clôture de la saison suivante (réglage de la
  ligue), pour les relire après une correction du lecteur, un litige ou une enquête ; les
  statistiques restent.
- **Statistiques saisies à la main**, tant qu'une carte n'a pas ses replays : les responsables
  ou le capitaine d'une équipe saisissent celles de leurs joueurs, qui comptent tout de suite.
  Une équipe peut saisir celles de l'adversaire, qui doit alors les confirmer. Le staff peut
  saisir ou corriger n'importe quelle équipe. Les valeurs impossibles sont refusées (par
  exemple plus de 5 kills par manche) ; un écart entre les kills d'une équipe et les morts de
  l'autre est signalé au staff. Les replays remplacent toujours la saisie manuelle.
- **Statut** : Règlement S3 ; replays obligatoires décidés ; saisie manuelle des statistiques
  décidée (M-39, mainteneur, 19 novembre 2026) ; MOSS sur le site, avant la validation, et leur
  conservation décidés (M-47, mainteneur, 20 novembre 2026 ; qui les envoie, d'après les replays,
  24 novembre 2026) ; replays de chaque équipe, avant
  la validation, décidés (M-49, mainteneur, 23 novembre 2026) ; comparaison de deux
  enregistrements par le vainqueur seul (M-51, mainteneur, 30 novembre 2026). MOSS et replays sur
  le site en phase 5 (réglages `moss.required` et `replays.required`, activés pour la LFR),
  statistiques manuelles en phase 3.

---

## À trancher avant la Saison 4

| Question | Sujet                                          | En attendant                                              |
| -------- | ---------------------------------------------- | --------------------------------------------------------- |
| O-22     | Qui peut se déclarer disponible (recrutement)  | Joueurs sans équipe, mercato ouvert                       |
| O-27     | Score d'un forfait créé par la règle des 50 %  | 7–3 / 0–7, comme une absence                              |
| O-37     | Aller-retour ou BO3 en saison régulière        | Aller simple, en BO1                                      |
| O-38     | Niveau et sérieux des équipes qui s'inscrivent | Le staff choisit la division (1.1)                        |
| O-39     | Tirage de la Coupe de France                   | Selon le classement ou au hasard, au choix du staff (9)   |
| O-40     | Égalité sur une place qui compte               | Rang partagé (6.3)                                        |
| O-41     | Pas de mercato : réponses des autres équipes   | Pas de mercato, délai de 24 h, 2 équipes par saison (2.5) |
