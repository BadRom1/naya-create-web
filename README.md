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
- **Gestes des modules** : format établi par les captures `strace-gestes.txt` (7 écritures relues à l'identique), `strace-gestes2.txt` (valeurs combinées, 8 écritures) et `strace-led.txt` (valeurs combinées LED, 3 écritures), trames reproduites octet pour octet (`test/gestures.test.js`, `test/combined-values.test.js`) ; des gestes ont été écrits sur un vrai clavier par cet outil (26/11/2026, 14:14 et 15:07, relecture identique).
- **Couleurs des LED** : encodage établi par l'analyse du binaire NayaCore et la capture `strace-couleurs.txt` (26/11/2026, 18:19 : 3 LED de la carte 2 changées dans NayaFlow) ; la trame WRITE LED MAP DATA de NayaFlow est reproduite à l'octet près, depuis le plan comme depuis l'onglet LED (`test/led-colors.test.js`) ; des couleurs ont été écrites sur un vrai clavier par cet outil (26/11/2026, 19:51 : LED 0x45 et barre lumineuse 1 de la couche 2, relecture identique à la cible, trames reproduites dans `test/combined-values.test.js`).
- Le reste (hold-tap, MO, restauration d'une sauvegarde) n'est vérifié que contre des rejeus de captures et un faux clavier.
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

Par défaut, la page ne montre que ce qui sert à modifier le clavier, avec des libellés lisibles (« Couche 1 », « Maj »). L'interrupteur **« Mode debug »**, en bas à droite (mémorisé dans le navigateur), affiche tout le détail technique décrit ci-dessous : index `0x..`, octets, trames, panneau « Appareil », emplacements de modules, données brutes et journal des trames. À côté, les trois boutons **« Thème »** (écran : système, soleil : clair, lune : sombre ; mémorisé aussi) choisissent l'apparence ; par défaut, la page suit le réglage clair ou sombre du système.

1. **Essayer sans clavier** : le bouton « Mode démo », dans la barre du haut, charge un profil d'exemple (`demo/demo-profile.json`) dans un faux clavier en mémoire. Toute l'interface fonctionne, écriture comprise ; un bandeau « DÉMO — aucun clavier » le rappelle.
2. **Connecter** : branchez le Left en USB, cliquez sur « Connecter le Create Left » (barre du haut) et choisissez le port. Tant qu'aucun profil n'est lu, la zone principale affiche un écran d'accueil avec l'aide à la connexion. Seule la moitié gauche (USB `37D1:0064`) est proposée ; le Right n'est jamais ouvert.
3. **Lecture seule d'abord** : la page détecte le clavier puis lit tout le profil, sans rien écrire. La barre du haut résume le mode, le firmware, l'état de la lecture (« lecture propre ») et dit si l'écriture est autorisée ; un clic sur ce résumé (« Appareil ») ouvre le détail : USB, délais d'activité, transmission, liste des problèmes de lecture et raisons qui bloquent l'écriture.
4. **Exporter une sauvegarde** : dans la vue **Sauvegarde** (dernière icône du rail de gauche), « Exporter la sauvegarde JSON » télécharge `naya-create-backup-AAAAMMJJ-HHMMSS.json`. Gardez-la : elle permet de revenir en arrière.
5. **Consulter** : le rail de gauche passe d'une vue à l'autre (flèches haut et bas au clavier) : Keymap (3 couches), Modules (voir « Réglages des modules »), LED et Sauvegarde. Survolez une touche pour voir son action et ses octets, cliquez pour les détails. Le plateau dessine les touches à leur place physique, comme NayaFlow (disposition relevée dans l'application, voir « Limites »), avec au centre les emplacements de modules ; Tab entre dans le plateau sur la touche sélectionnée (ou la première) et en ressort d'un seul pas, les flèches passent à la touche voisine ; sur les couches autres que 0, « ⌂ » rappelle la touche de la couche 0 à la même position. Le bouton **« Trouver une touche »** surligne sur la couche 0 la ou les positions de la touche sur laquelle vous appuyez : la détection passe par le navigateur (le clavier envoie la touche à l'ordinateur comme d'habitude), **rien n'est envoyé au clavier** ; les touches de couche (MO) ne produisent aucun événement. Pendant ce mode les touches sont captées (sauf dans un champ de saisie ou un dialogue) ; on en sort par **Échap**, en re-cliquant sur le bouton, quand la fenêtre perd le focus, en changeant d'onglet ou à l'ouverture d'un dialogue. Échap ne peut donc pas être cherchée : sa position se lit dans la grille. Certains raccourcis du système ou du navigateur ne peuvent pas être bloqués.
6. **Éditer** (seulement si l'écriture est autorisée, ou en démo) : cliquez sur une touche du plateau, puis sur une tuile de la **bibliothèque d'actions** (à droite, ou sous le plateau sur un écran étroit) : onglets Basique, Étendu, Couches et Raccourcis, groupes repliables et recherche par nom ou mot-clé (« copier », « volume », « pavé 7 »). La tuile remplit l'emplacement actif du panneau de la touche : « Appui » (avec des pastilles Ctrl, Maj, Alt, Win pour en faire une combinaison) ou « Appui long », qui n'accepte qu'une couche (maintien = couche, appui court = la touche ; 200 ms, fixe) ; les boutons « Transparente » (pas sur la couche 0), « Aucune action » et « Rétablir la valeur lue » complètent. Les raccourcis sont décrits en Ctrl, au format Windows et Linux, sur les positions QWERTY ; tout se fait aussi au clavier (flèches entre les tuiles), et l'ancien formulaire reste en mode debug (« Éditeur détaillé »). Les touches modifiées sont signalées. Les couleurs se changent dans l'onglet **LED** (voir « Couleurs des LED »). « Annuler les modifications » revient à la lecture. Vous pouvez aussi **importer** une sauvegarde : elle devient la version à écrire, et les différences sont toujours calculées par rapport à la lecture du clavier.
7. **Revoir les modifications** : le bouton « Modifications (n) » de la barre du haut (n = nombre de différences avec la lecture) ouvre à droite le panneau « Modifications à écrire » ; il se ferme par le même bouton, par × ou par Échap (où que soit le focus, sauf pendant le dialogue de confirmation ou le mode « Trouver une touche », où Échap sert d'abord à en sortir). Après une écriture en échec, le bouton passe en rouge (« échec de l'écriture ») et le panneau se rouvre s'il avait été fermé. Il liste chaque commande avec sa trame en hexadécimal. En **mode debug** seulement, une case « Simulation (n'envoie rien) », décochée par défaut, transforme le bouton en « Simuler l'écriture » ; elle se décoche en quittant le mode debug, et en mode normal le bouton est toujours « Écrire sur le clavier… ».
8. **Flasher** : cliquez sur « Écrire sur le clavier… ». Dans la confirmation, le bloc replié « Options » propose de **télécharger une sauvegarde du clavier avant d'écrire** (la lecture actuelle ; une copie datée est aussi gardée dans le stockage local du navigateur). L'option est décochée par défaut et mémorisée dans le navigateur, comme le mode debug. Après les écritures, le profil est entièrement relu ; si la relecture est identique, la page envoie **SET ACTIVITY TIMEOUTS avec les mêmes 12 octets que ceux lus** au départ (comme NayaFlow), puis les relit. La simulation et la confirmation montrent cette dernière trame. Le rapport affiche chaque écriture et son accusé, puis la vérification. Après un succès, la relecture devient la nouvelle référence. Si la relecture échoue, l'état du clavier est inconnu : l'écriture reste verrouillée et il faut se reconnecter.
9. **Journal** : le tiroir « Journal des trames », replié en bas de l'écran, montre toutes les trames échangées (hôte → clavier et clavier → hôte) ; un bouton les copie, utile pour signaler un problème.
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
- **Lecture seule** : l'index 0x04 (MODE), non réglable dans NayaFlow, est affiché mais jamais écrit. Pour les gestes, voir ci-dessous.

## Gestes des modules

L'onglet « Gestes » reprend celui de NayaFlow : sous-onglets par nombre de doigts (Touch 1 à 4 doigts ; Track : axes puis boutons 1 à 4 ; Tune : molette puis 1 à 3 doigts), une ligne par emplacement du firmware. Le sélecteur d'action est le formulaire de l'ancien éditeur de touches (menu « Type d'action », liste et cases) : la bibliothèque graphique de la vue Keymap n'y est pas reprise, car un geste a ses propres actions (boutons de souris, valeurs combinées) et se valide par « Appliquer ».

- **Confirmé par capture** (`strace-gestes.txt` du 26/11/2026, 7 écritures relues à l'identique, le geste Tune 0x08 de `strace-modules.txt`, `strace-gestes2.txt` : 3 flashs, 8 écritures, et `strace-led.txt` : 1 flash, 3 écritures) : un geste s'écrit comme une touche, `[index][TYPE][LEN][données]`, dans WRITE MODULE CONFIG DATA (seuls les enregistrements modifiés, réglages et gestes ensemble, par index croissant). **Effacer** un geste écrit « aucune action » (`07 00`). Toutes les trames des captures sont reproduites à l'octet près (`test/gestures.test.js`, `test/combined-values.test.js`), à une exception : le flash 3 de `strace-gestes2.txt` n'est rejoué qu'en partie. Son écriture de Tune 0x18 (action LED simple, envoyée en touche nulle `01 04 00 00 00 00`) est refusée par cet outil ; le reste de ce flash (configs 1 et 2, et 0x14/0x15 de la config 3) est reproduit à l'octet près.
- **Modifiables** (gestes visibles et non verrouillés dans NayaFlow) :
  - Touch : 2 doigts vertical (0x0d/0x0e), horizontal (0x0f/0x10), pincer (0x11), écarter (0x12) ; 3 doigts appui (0x13), vertical (0x15/0x16), horizontal (0x17/0x18) ; 4 doigts appui (0x19), vertical (0x1b/0x1c), horizontal (0x1d/0x1e) ;
  - Track : vertical (0x05/0x06), horizontal (0x07/0x08), rotation (0x09/0x0a), appui des boutons 1 à 4 (0x0b–0x0e) ;
  - Tune : rotation de la molette (0x22/0x23) ; 1 doigt appui (0x08), vertical (0x0a/0x0b), horizontal (0x0c/0x0d) ; 2 doigts appui (0x0e), vertical (0x10/0x11), horizontal (0x12/0x13), pincer (0x14, **seulement par la valeur combinée**), écarter (0x15) ; 3 doigts appui (0x16), vers le haut (0x18), horizontal (0x1a/0x1b).
- **Actions admises dans une moitié** (formes vues en capture) : aucune action, touche HID (page clavier ou consumer, modificateurs gauches, comme sur une touche), bouton de souris M1 à M4. Les codes consumer C_FAST_FORWARD (0xB3) et C_REWIND (0xB4), vus dans la config Tune, rejoignent la sélection consumer : ils sont aussi proposés pour les touches. Tout le reste (hold-tap, MO, LED simple, bluetooth, transparente…) est refusé.
- **Valeurs combinées** : sur chaque axe combinable, un sélecteur « Valeur combinée » propose tout le catalogue de NayaFlow (frontendType « value ») ; choisir une valeur l'écrit aussitôt sur les deux moitiés et l'aperçu du plan se met à jour. La valeur en place est présélectionnée si les deux moitiés en forment une, sinon « — moitiés séparées — » ; « Aucune action » écrit `07 00` sur les deux moitiés. Les moitiés restent modifiables séparément (sauf Tune 0x14).

  | Valeur (NayaFlow) | 1re action | 2e action |
  |---|---|---|
  | Défilement vertical (V_SCROLL_VERTICAL) | SCROLL_UP `0f 08 04…/+1` | SCROLL_DOWN `0f 08 04…/−1` |
  | Défilement horizontal (V_SCROLL_HORIZONTAL) | SCROLL_LEFT `0f 08 06…/−1` | SCROLL_RIGHT `0f 08 06…/+1` |
  | Déplacement vertical du pointeur (V_MOUSE_VERTICAL) | MOUSE_DOWN `0f 08 01…/+1` | MOUSE_UP `0f 08 01…/−1` |
  | Déplacement horizontal du pointeur (V_MOUSE_HORIZONTAL) | MOUSE_LEFT `0f 08 00…/−1` | MOUSE_RIGHT `0f 08 00…/+1` |
  | Volume (V_VOLUME) | C_VOL_DOWN `01 04 ea 00 0c 00` | C_VOL_UP `01 04 e9 00 0c 00` |
  | Luminosité de l'écran (V_BRIGHTNESS) | C_BRIGHTNESS_DEC `01 04 70 00 0c 00` | C_BRIGHTNESS_INC `01 04 6f 00 0c 00` |
  | Flèches haut/bas (V_VERTICAL) | DOWN `01 04 51 00 07 00` | UP `01 04 52 00 07 00` |
  | Flèches gauche/droite (V_HORIZONTAL) | LEFT `01 04 50 00 07 00` | RIGHT `01 04 4f 00 07 00` |
  | Luminosité des LED (V_LED_BRIGHTNESS) | LED_BRIGHTNESS_DOWN `09 08 08 00 00 00 00 00 00 00` | LED_BRIGHTNESS_UP `09 08 07 …` |
  | Vitesse d'animation des LED (V_LED_SPEED) | LED_SPEED_UP `09 08 09 …` | LED_SPEED_DOWN `09 08 0a …` |

  Axes combinables : Touch 2 doigts vertical, horizontal, pincer/écarter (0x11 = 1re action, 0x12 = 2e) ; Track vertical, horizontal, rotation ; Tune 1 doigt vertical et horizontal, 2 doigts vertical, pincer/écarter (0x14 = 1re, 0x15 = 2e). La 1re action va à l'emplacement de l'octet bas du code NayaCore (Touch 2 doigts vertical : 0x0e reçoit SCROLL_UP). Ne sont pas combinables : la molette du Tune, Tune 2 et 3 doigts horizontal (jamais vus combinés) et les axes Touch 3 et 4 doigts (« lockedToSplit » dans NayaFlow).
  Un déplacement, un défilement ou une LED ne s'écrit qu'en paire complète formant une valeur du catalogue, dans le sens de NayaFlow ; ses deux moitiés partent toujours ensemble, même si l'une est inchangée ; une moitié isolée, une paire inversée ou un mélange de deux valeurs sont refusés par le plan et par la liste blanche. Le **pincer du Tune (0x14)** n'est écrit par NayaFlow qu'avec l'écarter (0x15), en valeur combinée (capture `strace-gestes2.txt`) : il n'est modifiable que par le sélecteur, et le plan comme la liste blanche refusent 0x14 sans 0x15 dans la même commande (paire du catalogue ou deux « aucune action ») ; 0x15 seul reste admis. Une paire inversée lue sur le clavier est affichée, et n'est réécrite que si vous la modifiez : l'« inverser » de NayaFlow n'a jamais été vu écrit, il n'est donc pas proposé.
- **LED** : une valeur combinée LED s'écrit en rgb_ug (`09 08 [opération] 00 00 00 00 00 00 00`, capture `strace-led.txt`). Une action LED **simple** dans une moitié (par exemple LED_BRIGHTNESS_UP sur Tune 3 doigts vers le haut) part au clavier comme une touche nulle `01 04 00 00 00 00` (confirmé deux fois en capture) : elle n'a pas d'effet connu, n'est jamais proposée et le plan la refuse.
- **Lecture seule, avec ce qu'affiche NayaFlow** :
  - Touch 1 doigt (vertical, horizontal, appui) et appui à 2 doigts : verrouillés dans NayaFlow et gérés par le firmware (le clavier contient `07 00` alors que NayaFlow affiche le pointeur, M1, M2) ;
  - Tune pincer (0x14) : seulement par le sélecteur de valeur combinée (voir ci-dessus) ;
  - Tune 3 doigts vers le bas (0x19) : action LED dans NayaFlow, que le clavier reçoit comme une touche nulle (`01 04 00 00 00 00`), jamais vue écrite avec une autre action ; laissée telle quelle. Le vers le haut (0x18), lui, a reçu une touche (C_VOLUME_UP) dans NayaFlow : il est modifiable ;
  - maintien des boutons du Track : non représentable (voir ci-dessous).
- **Masqués**, comme dans NayaFlow : doubles appuis, relâchements, pincer à 3 et 4 doigts du Touch, Tune 4 doigts, Track 0x0f–0x13, emplacements vides `00 00` ; ils restent visibles dans les données brutes.
- **Jamais réencodé** : un emplacement que vous ne modifiez pas garde ses octets lus ; ouvrir l'éditeur ou réappliquer la même action n'écrit rien (l'éditeur l'indique : « aucun changement »). Sur une action qu'il ne sait pas représenter (moitié de valeur combinée), l'éditeur s'ouvre sans type sélectionné. « Reset » remet les octets lus.
- **Bugs de NayaFlow observés** : « maintien du bouton 1 → F15 » sur le Track a été écrit à la place de l'**appui** (0x0b, M1 écrasé) : le maintien n'a pas d'emplacement propre, cet outil ne le propose donc pas ; le **pincement** seul du Tune (F16) n'a été écrit nulle part (NayaFlow n'écrit 0x14 qu'en valeur combinée avec 0x15). NayaFlow réécrit aussi parfois des valeurs de sa base sans qu'on les ait touchées (vitesse de défilement du Track remise à 10).
- **Icônes** : les icônes des modules, des réglages (Material Icons) et du bouton Reset sont reprises de NayaFlow avec l'accord du mainteneur ; c'est la seule reprise graphique (voir « Interopérabilité »). Les icônes des actions (raccourcis, médias, navigation, couches, boutons du panneau de la touche, montrées dans la bibliothèque et sur les plateaux Keymap et LED) sont dessinées pour le projet, sous la même licence (`src/ui/action-icons.js`).

## Couleurs des LED

L'onglet **LED** montre une carte LED par couche (boutons « Couche 0/1/2 ») : le plateau colore chaque touche de la couleur de sa LED. Cliquez une touche (ou choisissez une LED par numéro dans la liste) puis choisissez sa couleur ; les deux **barres lumineuses** (LED 0x58-0x6F et 0x70-0x87, 24 LED chacune) prennent une seule couleur pour toute la barre, comme dans NayaFlow. « Rétablir la valeur lue » remet les octets lus sur le clavier. La ligne **« Tout le clavier »** donne une couleur à toutes les LED de la couche affichée (touches, LED hors touches et barres) ou de toutes les couches, et « Tout rétablir (couche) » remet toute la carte à la valeur lue ; les LED déjà de la couleur choisie ne sont pas réécrites. Attention : noir, gris et blanc s'écrivent tous `00 00 00`, c'est-à-dire blanc. L'envoi de plusieurs commandes 0x100E à la suite (« Tout le clavier », plus de 60 LED) a été vérifié sur le clavier réel le 28/11/2026 : une couche entière en orange, en 3 trames, sans erreur ; le journal de cet essai n'a pas été conservé. Le flash passe par le chemin habituel : aperçu des trames, écriture, relecture de contrôle.

Le sélecteur **« Effet de la couche »** choisit l'effet LED de la couche affichée (Solid, Breathe, Spectrum ou Swirl ; la vitesse et la luminosité se règlent depuis le clavier, par les actions LED) : seul l'octet d'effet de la liste des couches change, écrit en premier dans le flash par WRITE LAYER LIST (0x1002) avec les seules couches modifiées, comme NayaFlow lors de l'essai du 30/11/2026 (capture `strace-effets.txt`, 4 écritures reproduites dans `test/layer-effects.test.js` : en-tête, index, order_id, effet, len et nom, l'UUID étant anonymisé et le CHK recalculé dans la fixture ; l'accusé est comparé aux octets réels). Vérifié depuis la page sur le clavier réel le 30/11/2026 (Breathe, Swirl, Solid, sur plusieurs couches ; journal non conservé). Il n'existe pas de couleur « éteinte » : `#000000` s'écrit `00 00 00` et la LED reste allumée en blanc (constaté).

- **Format** : chaque LED porte 3 octets `[teinte lo][teinte hi][saturation]` : teinte en degrés 0-359 (u16 little-endian) et saturation 0-100, **tronquées** (pas arrondies), calculées comme en HSV depuis `#RRGGBB`. Exemples de la capture : #8000FF → `0e 01 64`, #FF8080 → `00 00 31`, #FF0000 → `00 00 64`.
- **La luminosité n'est pas transmise** : le clavier l'ignore. #800000 donne la même valeur que #FF0000, et noir, blanc et gris donnent tous `00 00 00` (blanc). Les couleurs sont donc affichées à pleine luminosité.
- **N° de LED** = position de la touche (même index que dans la couche) pour les touches ; les LED 0x4A-0x57 (hors touches) sont listées par numéro, leur correspondance physique n'est pas vérifiée.
- **Jamais réécrite** : une LED que vous ne changez pas garde ses octets ; réappliquer la couleur affichée n'écrit rien, et une LED remise à sa couleur lue sort du plan.
- Une commande WRITE LED MAP DATA porte au plus 60 LED (paquet de 242 octets) : une grosse modification (une barre, une couche entière) part en **plusieurs trames successives** pour la même couche, dans l'ordre des LED. Le clavier n'écrit que les LED listées, donc ce découpage ne change rien au résultat.

## Sécurité

- **Liste blanche des commandes** : chaque trame passe par une liste blanche avant d'être envoyée. Seules les lectures, quelques requêtes système, les écritures de couche, de config de module et de carte LED, l'effet LED d'une couche dans la liste des couches (couche lue, même nom et même order_id, effet 0 à 3), et SET ACTIVITY TIMEOUTS avec les octets lus (pendant un flash seulement) sont possibles. Rien d'autre (mise à jour de firmware, effacement complet, Bluetooth…) ne peut partir.
- **Écriture refusée** si la lecture n'est pas propre (trame inattendue, octets perdus, paquet manquant, structure anormale), si le firmware n'est pas 0.3.41.0 (seule version observée en capture), si le VID/PID USB ou l'écho de détection ne correspondent pas, ou si une écriture série est restée bloquée plus de 3 s.
- **Écriture différentielle** : seuls les enregistrements modifiés sont envoyés, au format exact observé chez NayaFlow. Seules des formes d'actions déjà vues en capture sont acceptées.
- **LED** : la liste blanche vérifie le contenu de chaque WRITE LED MAP DATA (enregistrements de 4 octets, n° de LED ≤ 0x87 strictement croissants, teinte ≤ 359, saturation ≤ 100).
- **Modules** : la liste blanche vérifie aussi le contenu de chaque WRITE MODULE CONFIG DATA d'après le type de la config lu dans la liste (config 0, MODE, gestes verrouillés ou masqués, formes d'actions non admises, valeurs hors bornes refusés).
- **Sauvegarde avant flash**, en option (bloc « Options » de la confirmation), décochée par défaut et mémorisée.
- **Arrêt à la première réponse inattendue** : toute réponse non conforme arrête le flash. L'écriture reste ensuite verrouillée jusqu'à la reconnexion.
- **Relecture et comparaison** : après l'écriture, le profil est entièrement relu et comparé octet pour octet au profil visé.

## Limites

- Pas de mise à jour de firmware, pas d'effacement complet (CLEAR ALL), pas de macros, pas de modification des listes de couches ou de configs, sauf l'effet LED d'une couche existante (ni ajout, ni suppression, ni renommage de couche).
- L'éditeur modifie les touches, les réglages et les gestes des modules (voir « Réglages des modules » et « Gestes des modules ») et les couleurs et l'effet LED des couches (voir « Couleurs des LED »). **Importer une sauvegarde** permet en plus, et seulement :
  - les mêmes réglages et gestes de modules, avec les mêmes règles ; les gestes en lecture seule ou masqués et l'index MODE sont refusés ;
  - des couleurs LED dans le domaine de l'encodage (teinte 0-359, saturation 0-100), comme l'onglet LED ;
  - l'effet LED d'une couche (0 à 3), comme l'onglet LED ;
  - sur les touches, les mêmes actions que l'éditeur, plus celles déjà vues en capture (souris : boutons seulement ; hold-tap : maintien MO, tap sans modificateur, 200 ms, hold-preferred).
- Chaque commande d'écriture tient en **un seul paquet de 242 octets au plus**. Les couleurs LED sont découpées automatiquement en plusieurs commandes ; pour les touches et les modules, si une couche ou une config porte trop de modifications, le plan est refusé : **flashez en plusieurs fois**.
- **Disposition relevée dans NayaFlow** : la position, la taille et le contour (simplifié en polygone) de chaque touche, ainsi que le placement des pouces, ont été relevés à l'écran sur l'interface de NayaFlow 1.25.1 (onglet Key Mapping) puis retranscrits en valeurs arrondies dans `src/ui/layout.js` ; pour le plateau, aucun fichier, code, icône ni tracé de NayaFlow n'est repris (les seules icônes reprises sont celles de l'onglet Modules, voir « Réglages des modules »). Pouces, de gauche à droite : 0x25 0x35 0x43 | 0x44 0x36 0x26 ; l'ordre des pouces droits a été vérifié sur un vrai clavier (il est fixé à un seul endroit, `THUMB_ORDER`). Restent approchés : la position des emplacements de modules au centre (relevée sur une capture), l'attribution de 0x50 et 0x51 à la rangée « Float » grisée (hypothèse : ils sont inutilisés), et les coins des contours, recalculés. Le mode « Trouver une touche » aide à vérifier une position sur son propre clavier.
- Le sens de certains octets (délais d'activité) est une **hypothèse**, signalée comme telle dans l'interface. Pour les couleurs LED, l'ordre des opérations flottantes de la saturation (`(max − min) / max × 100`, puis troncature) suit l'analyse du binaire ; un écart d'une unité reste possible sur quelques couleurs à la limite d'un entier (par exemple #644747 → 28 et non 29).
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
- Régénérer les fixtures à partir des captures strace : `node tools/extract-fixtures.mjs "/chemin/vers/le/dossier/des/captures" [lecture ecriture retour modules gestes gestes2 led couleurs effets]` (sans nom : toutes). `modules`, `gestes`, `gestes2` et `led` ne gardent que les trames des configs de modules de `strace-modules.txt`, `strace-gestes.txt`, `strace-gestes2.txt` et `strace-led.txt` ; `couleurs` garde celles des configs de modules et des cartes LED (lectures 0x100D, écritures 0x100E) de `strace-couleurs.txt` ; `effets` garde READ et WRITE LAYER LIST (0x1001, 0x1002) de `strace-effets.txt`.
- La table des réglages et des gestes des modules (index, bornes, encodage, emplacements modifiables, valeurs combinées, noms) est centralisée dans `src/model/module-settings.js`, utilisée par le modèle, la liste blanche et l'interface.
- Régénérer le profil de démonstration à partir de la fixture de lecture : `node tools/make-demo-profile.mjs`.
- La spécification du protocole est dans [`docs/PROTOCOL.md`](docs/PROTOCOL.md).

## Licence

GPL-3.0-or-later. Voir [`LICENSE`](LICENSE).

## Interopérabilité

Ce projet vise l'interopérabilité avec du matériel dont l'éditeur a disparu. Le protocole a été documenté par observation des échanges entre NayaFlow et le clavier ; ce dépôt ne contient **aucun code ni binaire de Naya**. « Naya » et « Naya Create » sont cités uniquement pour désigner le matériel pris en charge. La disposition du plateau de touches reproduit celle de NayaFlow à partir de positions et de tailles relevées à l'écran dans l'application ; les contours sont redessinés ici. L'écran des réglages des modules reprend la mise en page de NayaFlow ; seuls les tracés de quelques icônes (modules, réglages, Reset, dans `src/ui/icons.js`) en sont repris, avec l'accord du mainteneur.
