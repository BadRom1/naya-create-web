# naya-create-web

Outil libre, dans le navigateur, pour lire, sauvegarder et modifier la configuration des claviers **Naya Create** (clavier split Left + Right).

L'éditeur, Naya B.V., a fait faillite. Son outil officiel, NayaFlow, n'existe que sous Windows et macOS. Ce projet permet de garder la main sur son clavier depuis n'importe quel système, Linux compris, avec une page web statique : pas d'installation, pas de serveur applicatif, pas de compte.

## Statut

- **Version 1**, expérimentale. Projet indépendant, **non affilié à Naya**.
- Firmware **0.3.41.0** : c'est la seule version observée dans les captures qui ont servi à documenter le protocole. Avec un autre firmware, la page reste en **lecture seule**.
- **Essais sur matériel** (un Create Left, firmware 0.3.41.0, le 25/11/2026) :
  - lecture complète, identique octet pour octet à l'état relevé dans les captures NayaFlow ; déconnexion puis reconnexion sans désynchronisation ;
  - un aller-retour en écriture : une touche de la couche 2 passée de « aucune action » à Mute, puis remise à l'état d'origine. Chaque fois : accusé exact (environ 130 ms), relecture identique à la cible, SET/GET ACTIVITY TIMEOUTS. Les trames émises sont celles qu'aurait envoyées NayaFlow ; elles servent de test de non-régression (`test/real-flash.test.js`).
- **Réglages des modules** (Touch, Track, Tune) : le format a été établi par une capture NayaFlow du 26/11/2026 (`strace-modules.txt`, 6 flashs, 8 écritures relues à l'identique). Les trames produites par cet outil sont comparées octet pour octet à celles de NayaFlow (`test/modules.test.js`), et un premier essai réel a réussi le 26/11/2026 (vitesse du pointeur Touch 1 → 2 → 1 : trames identiques au format NayaFlow, accusés STATUS 00, relectures conformes ; figées dans `test/modules.test.js`).
- Le reste (hold-tap, MO, restauration d'une sauvegarde, couleurs) n'est vérifié que contre des rejeus de captures et un faux clavier.
- La lecture et la sauvegarde sont sûres (aucune commande d'écriture n'est envoyée). L'écriture est volontairement limitée : voir « Sécurité » et « Limites ».

## Navigateurs pris en charge

La page utilise **Web Serial**, disponible seulement dans **Chrome, Edge et Chromium** (bureau). Firefox et Safari ne le prennent pas en charge. Le mode démo n'a pas besoin de Web Serial (testé sous Chromium seulement).

Web Serial n'est disponible que dans un contexte sécurisé : la page doit être servie en **https** ou depuis **localhost**. Elle ne fonctionne pas ouverte directement en `file://`.

## Servir la page

Depuis le dossier du dépôt :

```sh
python3 -m http.server 8000
```

puis ouvrir http://localhost:8000 dans Chrome, Edge ou Chromium.

La page étant statique (HTML, CSS et modules ES natifs, sans dépendance ni étape de construction), elle peut aussi être publiée telle quelle sur **GitHub Pages** (https).

### Linux

- Votre utilisateur doit pouvoir ouvrir le port série du clavier (`/dev/ttyACM*`), en général en appartenant au groupe `dialout` : `sudo usermod -aG dialout $USER`, puis fermez la session et rouvrez-la.
- **Fermez NayaFlow** (ou tout autre programme qui utilise le clavier) : le port série est exclusif.
- Piste à vérifier : Chromium installé en **snap** peut ne pas avoir accès aux ports série tant qu'une interface adéquate (`raw-usb`, ou une interface série) n'est pas connectée (`snap connections chromium`, puis `sudo snap connect chromium:raw-usb` par exemple). Un Chrome ou Chromium installé hors snap évite la question.

## Utilisation pas à pas

1. **Essayer sans clavier** : le bouton « Mode démo » charge un profil d'exemple (`demo/demo-profile.json`) dans un faux clavier en mémoire. Toute l'interface fonctionne, écriture comprise ; un bandeau « DÉMO — aucun clavier » le rappelle.
2. **Connecter** : branchez le Left en USB, cliquez sur « Connecter le Create Left » et choisissez le port. Seule la moitié gauche (USB `37D1:0064`) est proposée ; le Right n'est jamais ouvert.
3. **Lecture seule d'abord** : la page détecte le clavier puis lit tout le profil, sans rien écrire. Elle affiche le firmware, l'état de la lecture (« lecture propre » ou la liste des problèmes) et dit si l'écriture est autorisée, avec les raisons dans le cas contraire.
4. **Exporter une sauvegarde** : « Exporter la sauvegarde JSON » télécharge `naya-create-backup-AAAAMMJJ-HHMMSS.json`. Gardez-la : elle permet de revenir en arrière.
5. **Consulter** : onglets Keymap (3 couches), Modules (voir « Réglages des modules ») et LED. Survolez une touche pour voir son action et ses octets, cliquez pour les détails. Le plateau dessine les touches à leur place physique, comme NayaFlow (disposition relevée dans l'application, voir « Limites »), avec au centre les emplacements de modules ; Tab entre dans le plateau sur la touche sélectionnée (ou la première) et en ressort d'un seul pas, les flèches passent à la touche voisine ; sur les couches autres que 0, « ⌂ » rappelle la touche de la couche 0 à la même position. Le bouton **« Trouver une touche »** surligne sur la couche 0 la ou les positions de la touche sur laquelle vous appuyez : la détection passe par le navigateur (le clavier envoie la touche à l'ordinateur comme d'habitude), **rien n'est envoyé au clavier** ; les touches de couche (MO) ne produisent aucun événement. Pendant ce mode les touches sont captées (sauf dans un champ de saisie ou un dialogue) ; on en sort par **Échap**, en re-cliquant sur le bouton, quand la fenêtre perd le focus, en changeant d'onglet ou à l'ouverture d'un dialogue. Échap ne peut donc pas être cherchée : sa position se lit dans la grille. Certains raccourcis du système ou du navigateur ne peuvent pas être bloqués.
6. **Éditer** (seulement si l'écriture est autorisée, ou en démo) : cliquez sur une touche et choisissez une touche simple, une combinaison (avec LCTRL, LSHIFT, LALT, LGUI), une couche MO, un hold-tap (maintien = MO, tap = touche sans modificateur ; 200 ms, fixe), transparente (pas sur la couche 0) ou aucune action. Les touches modifiées sont signalées. « Annuler les modifications » revient à la lecture. Vous pouvez aussi **importer** une sauvegarde : elle devient la version à écrire, et les différences sont toujours calculées par rapport à la lecture du clavier.
7. **Simuler** : le panneau « Modifications à écrire » liste chaque commande avec sa trame en hexadécimal. La case « Simulation (n'envoie rien) » est cochée par défaut.
8. **Flasher** : décochez « Simulation », cliquez sur « Écrire sur le clavier… ». La confirmation propose (coché par défaut) de **télécharger d'abord une sauvegarde** de la lecture actuelle ; une copie datée est aussi gardée dans le stockage local du navigateur. Après les écritures, le profil est entièrement relu ; si la relecture est identique, la page envoie **SET ACTIVITY TIMEOUTS avec les mêmes 12 octets que ceux lus** au départ (comme NayaFlow), puis les relit. La simulation et la confirmation montrent cette dernière trame. Le rapport affiche chaque écriture et son accusé, puis la vérification. Après un succès, la relecture devient la nouvelle référence. Si la relecture échoue, l'état du clavier est inconnu : l'écriture reste verrouillée et il faut se reconnecter.
9. **Journal** : le panneau « Journal des trames » montre toutes les trames échangées (hôte → clavier et clavier → hôte) ; un bouton les copie, utile pour signaler un problème.
10. **Déconnecter** avant de débrancher le clavier ou de fermer la page. La page vous retient si une opération est en cours ou si des modifications ne sont pas écrites.

## Réglages des modules

L'onglet **Modules** reprend l'écran de NayaFlow : la liste des configurations à gauche (Touch, Track, Tune), l'éditeur au centre avec les onglets « Gestes » et « Réglages ». Le type de chaque configuration vient de son entrée dans la liste des configs lue sur le clavier, jamais de son numéro.

| Module | Index | Réglage | Contrôle | Bornes (interface NayaFlow) | Défaut NayaFlow |
|---|---|---|---|---|---|
| Touch, Track, Tune | 0x01 | Vitesse de défilement | curseur | 1–100 | Touch 50, Track et Tune 10 |
| Touch, Track, Tune | 0x00 | Vitesse du pointeur | curseur | 1–100 | 10 |
| Touch, Track, Tune | 0x02 | Accélération du pointeur | curseur | 1–100 | 50 |
| Touch, Track, Tune | 0x03 | Accélération du pointeur activée | interrupteur (1/0) | — | activé |
| Tune | 0x05 | Crans par tour | curseur | 5–170 crans | 72 |
| Tune | 0x06 | Force des crans | curseur | 0–100 | 75 |
| Tune | 0x07 | Crans activés | interrupteur (1/0) | — | activé |

- **Confirmé par capture** : chaque réglage s'écrit `[index] 01 01 [valeur]` par WRITE MODULE CONFIG DATA (0x100C), avec seulement les enregistrements modifiés, par index croissant, en un seul paquet ; une commande par config, configs dans l'ordre croissant. Les toggles valent 1 (activé) ou 0. Les crans sont stockés comme un **angle** : `Math.trunc(360 / crans)` (100 → 3°, 25 → 14°, 36 → 10°). L'octet stocké fait foi : relu, l'angle s'affiche comme `Math.floor(360 / angle)` crans, et choisir un nombre de crans qui ne change pas l'angle n'écrit rien. NayaFlow peut afficher un autre nombre de crans : il garde le sien dans sa base.
- **Bornes** : ce sont celles de l'interface NayaFlow, pas celles du firmware (inconnues). Toute valeur hors bornes ou non entière est refusée, à l'édition, au calcul du plan et par la liste blanche.
- **Reset** remet la valeur **lue sur le clavier** (le défaut NayaFlow est indiqué dans l'info-bulle). Les réglages modifiés sont signalés et passent par « Modifications à écrire » (aperçu, écriture, relecture complète vérifiée), comme les touches.
- **Lecture seule** : l'index 0x04 (MODE), non réglable dans NayaFlow, est affiché mais jamais écrit ; les **gestes** (emplacements au-delà des réglages : Touch 0x05–0x1e, Track 0x05–0x13, Tune 0x08–0x23) sont affichés nommés, avec l'action décodée, mais ne sont pas modifiables. Un emplacement `[index] 00 00` est vide.
- **Écart avec NayaFlow** : dans la capture, NayaFlow réécrit aussi le geste Tune 0x08 (TAP_1) lors de deux flashs. Cet outil refuse tout plan qui touche à un geste ; ses trames de réglages sont identiques à celles de NayaFlow, geste en moins.
- **Suite possible** : l'édition des gestes. La capture montre une telle écriture (`08 01 04 68 00 07 00`, Tune TAP_1 → F13, puis retour à `08 01 04 2c 00 07 01`), mais le format des autres gestes (sous-emplacements des boutons Track, actions LED) n'est pas établi.
- **Icônes** : les icônes des modules, des réglages (Material Icons) et du bouton Reset sont reprises de NayaFlow avec l'accord du mainteneur ; c'est la seule reprise graphique (voir « Interopérabilité »).

## Sécurité

- **Liste blanche des commandes** : chaque trame passe par une liste blanche avant d'être envoyée. Seules les lectures, quelques requêtes système, les écritures de couche, de config de module et de carte LED, et SET ACTIVITY TIMEOUTS avec les octets lus (pendant un flash seulement) sont possibles. Rien d'autre (mise à jour de firmware, effacement complet, Bluetooth…) ne peut partir.
- **Écriture refusée** si la lecture n'est pas propre (trame inattendue, octets perdus, paquet manquant, structure anormale), si le firmware n'est pas 0.3.41.0 (seule version observée en capture), si le VID/PID USB ou l'écho de détection ne correspondent pas, ou si une écriture série est restée bloquée plus de 3 s.
- **Écriture différentielle** : seuls les enregistrements modifiés sont envoyés, au format exact observé chez NayaFlow. Seules des formes d'actions déjà vues en capture sont acceptées.
- **Réglages des modules** : la liste blanche vérifie aussi le contenu de chaque WRITE MODULE CONFIG DATA d'après le type de la config lu dans la liste (config 0, MODE, gestes, valeurs hors bornes refusés).
- **Sauvegarde avant flash**, proposée et cochée par défaut.
- **Arrêt à la première réponse inattendue** : toute réponse non conforme arrête le flash. L'écriture reste ensuite verrouillée jusqu'à la reconnexion.
- **Relecture et comparaison** : après l'écriture, le profil est entièrement relu et comparé octet pour octet au profil visé.

## Limites

- Pas de mise à jour de firmware, pas d'effacement complet (CLEAR ALL), pas de macros, pas de modification des listes de couches ou de configs.
- L'éditeur modifie les touches et les réglages des modules (voir « Réglages des modules ») ; les gestes des modules restent en lecture seule. **Importer une sauvegarde** permet en plus, et seulement :
  - les mêmes réglages de modules, avec les mêmes bornes ; tout geste de module et l'index MODE sont refusés ;
  - des **couleurs LED déjà présentes** dans les cartes LED lues sur ce clavier (n'importe quelle couche) : on ne fait que rejouer des octets observés, une couleur nouvelle est refusée ;
  - sur les touches, les mêmes actions que l'éditeur, plus celles déjà vues en capture (souris : boutons seulement ; hold-tap : maintien MO, tap sans modificateur, 200 ms, hold-preferred).
- Chaque commande d'écriture tient en **un seul paquet de 242 octets au plus**. Si une couche porte trop de modifications, le plan est refusé : **flashez en plusieurs fois**.
- **Disposition relevée dans NayaFlow** : la position, la taille et le contour (simplifié en polygone) de chaque touche, ainsi que le placement des pouces, ont été relevés à l'écran sur l'interface de NayaFlow 1.25.1 (onglet Key Mapping) puis retranscrits en valeurs arrondies dans `src/ui/layout.js` ; pour le plateau, aucun fichier, code, icône ni tracé de NayaFlow n'est repris (les seules icônes reprises sont celles de l'onglet Modules, voir « Réglages des modules »). Pouces, de gauche à droite : 0x25 0x35 0x43 | 0x44 0x36 0x26 ; l'ordre des pouces droits a été vérifié sur un vrai clavier (il est fixé à un seul endroit, `THUMB_ORDER`). Restent approchés : la position des emplacements de modules au centre (relevée sur une capture), l'attribution de 0x50 et 0x51 à la rangée « Float » grisée (hypothèse : ils sont inutilisés), et les coins des contours, recalculés. Le mode « Trouver une touche » aide à vérifier une position sur son propre clavier.
- Le sens de certains octets (couleurs LED, délais d'activité) est une **hypothèse**, signalée comme telle dans l'interface.
- La moitié **Right n'est jamais adressée** ; tout passe par le Left.
- Si le Left semble **désynchronisé** (pas de réponse, réponses incohérentes) : déconnectez, **éteignez-le puis rallumez-le**, et reconnectez.

## Développement

Prérequis : Node (version fixée par `mise.toml`).

```sh
mise install
npm test
```

- `src/protocol/`, `src/model/`, `src/device/` : noyau protocole (cadrage, liste blanche, enregistrements, profil, session, faux clavier, transport Web Serial). Le JSDoc en tête de chaque module décrit son API.
- `src/ui/` : interface (modules ES natifs, sans framework). La logique sans DOM (`format.js`, `editor-model.js`, `layout.js`, `keycodes.js`) est testée sous Node.
- `test/` : tests `node --test test/*.test.js` (les fichiers de `test/helpers/` ne sont pas des tests), dont des rejeus de trames réelles anonymisées (`test/fixtures/*.json`).
- Régénérer les fixtures à partir des captures strace : `node tools/extract-fixtures.mjs "/chemin/vers/le/dossier/des/captures" [lecture ecriture retour modules]` (sans nom : toutes). `modules` ne garde que les trames des configs de modules de `strace-modules.txt`.
- La table des réglages des modules (index, bornes, encodage, noms des gestes) est centralisée dans `src/model/module-settings.js`, utilisée par le modèle, la liste blanche et l'interface.
- Régénérer le profil de démonstration à partir de la fixture de lecture : `node tools/make-demo-profile.mjs`.
- La spécification du protocole est dans [`docs/PROTOCOL.md`](docs/PROTOCOL.md).

## Licence

GPL-3.0-or-later. Voir [`LICENSE`](LICENSE).

## Interopérabilité

Ce projet vise l'interopérabilité avec du matériel dont l'éditeur a disparu. Le protocole a été documenté par observation des échanges entre NayaFlow et le clavier ; ce dépôt ne contient **aucun code ni binaire de Naya**. « Naya » et « Naya Create » sont cités uniquement pour désigner le matériel pris en charge. La disposition du plateau de touches reproduit celle de NayaFlow à partir de positions et de tailles relevées à l'écran dans l'application ; les contours sont redessinés ici. L'écran des réglages des modules reprend la mise en page de NayaFlow ; seuls les tracés de quelques icônes (modules, réglages, Reset, dans `src/ui/icons.js`) en sont repris, avec l'accord du mainteneur.
