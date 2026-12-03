# naya-create-web

[English version](README.md)

Outil libre, dans le navigateur, pour lire, sauvegarder et modifier la configuration des claviers **Naya Create** (clavier split, moitiés Left et Right).

L'éditeur, Naya B.V., a fait faillite, et son outil officiel, NayaFlow, n'existe que sous Windows et macOS. Ce projet permet de garder la main sur son clavier depuis n'importe quel système, Linux compris, avec une page web statique : pas d'installation, pas de serveur applicatif, pas de compte. Il dialogue avec le clavier par **Web Serial**.

> [!WARNING]
> - **Projet indépendant, non affilié à Naya.** Expérimental : à utiliser à vos risques.
> - **Une seule version de firmware a été vérifiée : 0.3.41.0.** C'est la seule observée dans les captures qui ont servi à documenter le protocole. Avec tout autre firmware, la page reste en **lecture seule**.

## Prérequis

- Un **navigateur de bureau basé sur Chromium** avec Web Serial : Chrome, Edge, Opera ou Chromium. Firefox et Safari ne prennent pas en charge Web Serial, et les navigateurs mobiles ne sont pas pris en charge (aucun navigateur sur iPhone ou iPad ne le fournit). Certains autres navigateurs basés sur Chromium, comme Brave, peuvent désactiver Web Serial. Le mode démo n'en a pas besoin (testé sous Chromium seulement).
- **NayaFlow fermé**, ainsi que tout autre programme qui utilise le clavier : le port série est exclusif.
- Web Serial ne fonctionne que dans un contexte sécurisé : la page doit être servie en **https** ou depuis **localhost**. Elle ne fonctionne pas ouverte comme URL `file://`.
- Sous Linux :
  - votre utilisateur doit pouvoir ouvrir le port série du clavier (`/dev/ttyACM*`), en général en appartenant au groupe `dialout` : `sudo usermod -aG dialout $USER`, puis fermez la session et rouvrez-la ;
  - non vérifié : Chromium installé en **snap** peut ne pas avoir accès aux ports série tant qu'une interface adéquate n'est pas connectée (`snap connections chromium`, puis par exemple `sudo snap connect chromium:raw-usb`). Un Chrome ou Chromium installé hors snap évite la question.

## Lancement local

La page est statique (HTML, CSS et modules ES natifs, sans dépendance ni étape de construction). Servez le dossier du dépôt avec n'importe quel serveur statique, par exemple :

```sh
python3 -m http.server 8000
```

puis ouvrez http://localhost:8000 dans Chrome, Edge, Opera ou Chromium. Les mêmes fichiers peuvent être publiés tels quels sur n'importe quel hébergement statique en https.

## Utilisation pas à pas

**L'écran.** Une barre du haut (connexion, état du clavier, bouton « Modifications (n) »), un rail à gauche pour passer d'une vue à l'autre (**Keymap**, **Modules**, **LED**, **Sauvegarde** ; les flèches haut et bas du clavier passent de l'une à l'autre), la zone principale, et un pied de page avec le lien vers ce document, l'interrupteur **Mode debug**, les boutons-icônes du **thème** (« Thème du système », « Clair », « Sombre ») et celui de la **langue** (EN, FR).

- Le **mode normal** (par défaut) ne montre que ce qui sert à modifier le clavier, avec des libellés lisibles (« Couche 1 », « Maj ») et des icônes dessinées.
- Le **mode debug** affiche le détail technique : index `0x..`, octets et trames, panneau « Appareil » détaillé, emplacements de modules, données brutes, « Éditeur détaillé », case de simulation et journal des trames.
- Le mode debug, le thème et la langue sont mémorisés dans le navigateur. Sans choix mémorisé, le thème suit le système et la langue suit les langues préférées du navigateur (anglais si aucune n'est prise en charge).

1. **Essayer sans clavier** : « Mode démo » (barre du haut) charge un profil d'exemple (`demo/demo-profile.json`) dans un faux clavier en mémoire. Toute l'interface fonctionne, écriture comprise ; un bandeau « DÉMO — aucun clavier » le rappelle.
2. **Connecter** : branchez la moitié Left en USB, cliquez sur « Connecter le Create Left » et choisissez le port. Seule la moitié gauche (USB `37D1:0064`) est proposée ; la moitié Right n'est jamais ouverte.
3. **Lecture seule d'abord** : la page détecte le clavier et lit tout le profil sans rien écrire. En mode normal, la barre du haut affiche un badge d'état (« prêt », « lecture seule » ou « problème », avec les raisons dans son info-bulle). La version du firmware et le panneau « Appareil » (problèmes de lecture, raisons qui bloquent l'écriture) n'apparaissent qu'en mode debug.
4. **Exporter une sauvegarde** : dans la vue **Sauvegarde**, « Exporter la sauvegarde JSON » télécharge `naya-create-backup-AAAAMMJJ-HHMMSS.json`. Gardez-la : elle permet de revenir en arrière. « Exporter la version modifiée » enregistre les modifications en attente ; « Importer une sauvegarde… » charge une sauvegarde comme version à écrire (les différences sont toujours calculées par rapport à la lecture du clavier).
5. **Modifier les touches** (seulement si l'écriture est autorisée, ou en démo) : dans **Keymap**, choisissez une couche, cliquez sur une touche, puis sur une tuile de la **bibliothèque d'actions** (à droite, ou sous le plateau sur un écran étroit). La bibliothèque a les onglets **Basique**, **Étendu**, **Couches** et **Raccourcis**, des groupes repliables et une recherche par nom ou mot-clé (« copier », « volume »). Vous pouvez aussi faire glisser une tuile sur une touche du plateau : elle remplit l'action principale (appui court) de cette touche sur la couche affichée, comme un clic (une touche qui ne peut pas la recevoir ne se met pas en surbrillance). La tuile remplit l'emplacement actif du panneau de la touche :
   - **Appui**, avec des pastilles Ctrl, Maj, Alt et Win pour en faire une combinaison ;
   - **Appui long**, qui accepte une couche (maintien = couche, appui court = la touche ; délai de 200 ms par défaut, voir « Délai » plus bas) ou un modificateur (mod-tap, voir plus bas) ; aussi une touche ou un raccourci (voir plus bas) ;
   - **Double appui** : une touche, un raccourci ou une action de couche pour deux appuis rapides (voir plus bas) ;
   - **Appui puis maintien** : un appui, puis un second appui maintenu ; la couche (MO) ou le modificateur choisi est actif pendant le maintien ; aussi une touche ou un raccourci (voir plus bas) ;
   - les boutons « Transparente » (pas sur la couche 0), « Aucune action » et « Rétablir la valeur lue ».

   Dans l'onglet **Couches**, en plus de « Couche active pendant le maintien » (MO) : les groupes « Couche pour une touche » (la suivante seulement), « Aller à la couche » et « Basculer la couche ». Sur l'emplacement **Appui**, des pastilles de modificateurs droits (Ctrl d., Maj d., AltGr, Win d.) côtoient les gauches, sur les touches seulement (ni sur les gestes de module, ni avec un appui long).

   **Modificateur en appui long (mod-tap).** L'emplacement **Appui long** accepte aussi l'une des huit tuiles de modificateur (Basique › Modificateurs : Ctrl, Maj, Alt, Win, gauche ou droite) : appui court = la touche, appui long = le modificateur (par exemple appui court A, appui long Maj gauche). Mêmes règles que pour une couche : appui court = une touche sans modificateur, hold-preferred, même délai. L'encodage (hold-tap TYPE 0x03 avec un maintien key_press `[E0..E7] 00 07 00`) est celui que NayaCore utilise pour un modificateur côté maintien ; il a été vérifié sur le clavier (voir plus bas). Le mode debug montre les octets. Pour revenir en arrière, videz l'appui long (✕) ou utilisez « Rétablir la valeur lue », puis écrivez de nouveau, ou importez votre sauvegarde.

   **Appui puis maintien.** L'emplacement **Appui puis maintien** accepte les mêmes tuiles qu'**Appui long** (une couche active pendant le maintien, ou un modificateur). Il demande un **Double appui** qui soit une touche sans modificateur : sans lui, les tuiles sont refusées avec la raison (« Définissez d'abord un double appui… »), car un appui puis maintien seul s'écrirait exactement comme un double appui. Les deux partagent un même enregistrement : un second appui bref envoie le double appui, un second appui maintenu active l'appui puis maintien ; aussi, tant que **Appui puis maintien** est sélectionné sans double appui convenable, un avis sous les emplacements en donne la raison, avec un bouton « Choisir le double appui », et l'emplacement lui-même affiche une icône d'avertissement ambre à côté de son nom (« Nécessite un double appui » et pourquoi, au survol, au focus ou au toucher). L'enregistrement du second jeu 0x52 + k de la touche contient alors un hold-tap dans son enveloppe 0x10 : côté maintien = l'appui puis maintien, côté tap = le double appui, flavour 0, le délai de la touche (par exemple appui « ` », double appui B, appui puis maintien Maj gauche : `10 18 c8 00 03 01 01 00 c8 00 e1 00 07 00 00 00 00 00 05 00 07 00 00 00 00 00`). Ce format vient du code NayaCore décompilé ; il a été vérifié sur le clavier (voir plus bas). Le mode debug affiche les octets. Le ✕ de **Appui puis maintien** le retire et garde le double appui ; le ✕ de **Double appui** retire les deux (l'info-bulle le dit). Pour annuler, videz-le ou utilisez « Rétablir la valeur lue », puis écrivez de nouveau, ou importez votre sauvegarde.

   **Touche ou raccourci en appui long.** Les emplacements **Appui long** et **Appui puis maintien** acceptent aussi toute autre tuile de touche (lettre, chiffre, touche F, navigation, touche média…) ou une tuile de raccourci, et, dès qu'ils contiennent une touche, leurs propres pastilles Ctrl, Maj, Alt et Win (gauche et droite). Exemple : appui court K, appui long Ctrl+Alt+K : `03 15 01 01 00 c8 00 0e 00 07 05 00 00 00 00 0e 00 07 00 00 00 00 00` (côté maintien = un key_press de n'importe quelle touche de la page clavier avec n'importe quel masque de modificateurs, ou une touche média sans modificateur ; p2 = 0 ; mêmes règles d'appui court, de flavour et de délai). Cette forme est écrite par naya-create-web et a été vérifiée sur le clavier (voir plus bas) ; le mode debug détaille les octets. Tant que la touche est maintenue, la touche d'appui long reste enfoncée et se répète automatiquement (une lettre se répète) ; un raccourci est envoyé avec ses modificateurs maintenus. Une touche modificatrice seule (par exemple Maj gauche) est le mod-tap ; lui ajouter une pastille en fait un maintien touche, retirer la pastille la ramène au mod-tap. Pour annuler, videz l'appui long (✕), utilisez « Rétablir la valeur lue » puis écrivez de nouveau, ou importez votre sauvegarde.

   **Délai.** Quand la touche a un **Appui long** et/ou un **Double appui**, le panneau affiche un champ « Délai (ms) » (100 à 1000 ms, pas de 10) avec les valeurs rapides 150, 200, 250 et 300 ms et la valeur lue sur le clavier (quand c'est une autre valeur de la plage). Une touche lue avec un délai hors de 100 à 1000 ms ne peut être modifiée qu'après avoir choisi un délai dans cette plage. Pour un appui long, c'est la durée pendant laquelle la touche doit rester enfoncée pour compter comme un appui long ; pour un double appui, le temps d'attente d'un second appui (un appui simple est envoyé après ce délai). La valeur est écrite dans tous les champs de délai de la touche (le hold-tap, l'enveloppe double appui de la touche et son enregistrement du second jeu), en une seule modification annulable (« délai 200 → 250 ms »). NayaFlow écrit toujours un seul délai pour tout le clavier (200 ms) ; le firmware respecte bien une valeur par touche (vérifié sur le clavier, voir plus bas). Si une touche lue sur le clavier a des délais différents dans ses enregistrements, le mode debug les affiche et le champ montre celui de la touche ; le modifier les aligne tous. Pour revenir en arrière, réglez 200 et écrivez de nouveau, utilisez « Rétablir la valeur lue » avant d'écrire, ou importez votre sauvegarde.

   Les raccourcis sont décrits en Ctrl, comme sous Windows et Linux, sur les positions QWERTY. Tout se fait aussi au clavier (Tab entre dans le plateau, les flèches passent d'une touche ou d'une tuile à la voisine). Sur les couches au-dessus de 0, « ⌂ » rappelle la touche de la couche 0 à la même position. **« Trouver une touche »** surligne sur la couche 0 la touche sur laquelle vous appuyez sur le Naya : la détection passe par le navigateur, **rien n'est envoyé au clavier** ; Échap quitte le mode.
6. **Modifier les modules et les LED** : voir « Modules » et « LED » ci-dessous.
7. **Revoir les modifications** : « Modifications (n) » (n = nombre de différences avec la lecture) ouvre la fenêtre « Modifications à écrire » (une boîte de dialogue : la page derrière est assombrie et ne bouge pas), qui montre un résumé lisible des modifications ; les commandes et leurs trames hexadécimales n'apparaissent qu'en mode debug. Elle se ferme par ×, par Échap ou par un clic hors de la fenêtre. Après une écriture en échec, le bouton passe en rouge (« — échec de l'écriture ») et la fenêtre se rouvre. En mode debug seulement, une case « Simulation (n'envoie rien) », décochée par défaut, transforme le bouton en « Simuler l'écriture » ; elle se décoche en quittant le mode debug. Les flèches Annuler et Refaire, à côté de « Modifications (n) » (Ctrl+Z, Ctrl+Y ou Ctrl+Maj+Z, Cmd sur macOS, hors des champs de saisie), reviennent en arrière ou en avant dans les 100 dernières modifications, import d'une sauvegarde compris ; cet historique est vidé à chaque relecture du clavier, après une écriture et à la déconnexion.
8. **Écrire** : cliquez sur « Écrire sur le clavier… ». Dans la confirmation, le bloc replié « Options » propose de **télécharger une sauvegarde du clavier avant d'écrire** (la lecture actuelle ; une copie datée est aussi gardée dans le stockage local du navigateur, 5 au plus). L'option est décochée par défaut et mémorisée ; le bloc « Options » s'ouvre de lui-même quand elle est active. Après les écritures, le profil est entièrement relu et comparé octet pour octet ; s'il est identique, la page envoie SET ACTIVITY TIMEOUTS avec les 12 octets lus au départ (comme NayaFlow), puis les relit. La relecture devient alors la nouvelle référence. L'écriture **n'est pas atomique** : les commandes déjà acquittées restent appliquées. Après une erreur ou un écart à la relecture, l'état du clavier est inconnu et l'écriture reste verrouillée jusqu'à la reconnexion ; pour revenir en arrière, reconnectez-vous puis importez votre sauvegarde.
9. **Journal des trames** (mode debug) : le tiroir « Journal des trames », en bas, montre toutes les trames échangées dans les deux sens ; « Copier le journal » sert à signaler un problème.

   **Sonde des macros** (mode debug, vue Sauvegarde, Left connecté uniquement, pas en mode démo) : NayaFlow n'envoie jamais de macros au clavier, et le firmware 0.3.41.0 n'implémente pas non plus les commandes de macros : il répond 0x11 Invalid Command à READ MACRO LIST (vérifié le 01/12/2026). La sonde reste disponible pour vérifier un firmware ultérieur. Une fois le profil lu, « Sonder les macros (lecture seule) » demande au Left sa liste de macros (READ MACRO LIST 0x1005) puis, seulement si elle renvoie des données, la macro 0 (READ MACRO DATA 0x1007). Rien n'est écrit et le profil n'est pas modifié. Le résultat (une ligne par commande : statut, paquets, charge utile) s'affiche sous le bouton ; « Copier » le copie avec les trames brutes, prêt à coller dans un ticket. Une réponse tardive aux commandes de la sonde est mise de côté ; toute autre trame inattendue bloque l'écriture jusqu'à la reconnexion, comme pour tout incident de transmission, et la page le signale.
10. **Déconnecter** avant de débrancher le clavier ou de fermer la page. La page vous prévient si une opération est en cours ou si des modifications ne sont pas écrites.

### Modules

La vue **Modules** reprend l'écran de NayaFlow : la liste des configs (Touch, Track, Tune) à gauche, l'éditeur au centre avec les onglets « Gestes » et « Réglages ». Le type de chaque config vient de la liste des configs lue sur le clavier, jamais de son numéro.

| Module | Réglage | Bornes (interface NayaFlow) | Défaut NayaFlow |
|---|---|---|---|
| Touch, Track, Tune | Vitesse de défilement | 1–100 | Touch 50, Track et Tune 10 |
| Touch, Track, Tune | Vitesse du pointeur | 1–100 | 10 |
| Touch, Track, Tune | Accélération du pointeur | 1–100 | 50 |
| Touch, Track, Tune | Accélération du pointeur activée | activé / désactivé | activé |
| Tune | Crans par tour | 5–170 | 72 |
| Tune | Force des crans | 0–100 | 75 |
| Tune | Crans activés | activé / désactivé | activé |

- Les bornes sont celles de l'interface NayaFlow ; celles du firmware sont inconnues. Une valeur hors bornes ou non entière est refusée.
- Les crans sont stockés comme un **angle** (`Math.trunc(360 / crans)`) : l'octet stocké fait foi, et un nombre de crans qui ne change pas l'angle n'écrit rien. NayaFlow peut afficher un autre nombre, gardé dans sa propre base.
- « Reset » remet la valeur **lue sur le clavier** ; le défaut NayaFlow est indiqué dans l'info-bulle.
- **Gestes** : sous-onglets par nombre de doigts (Touch), axes et boutons (Track), molette et doigts (Tune), une ligne par emplacement du firmware. Seuls les gestes visibles et non verrouillés dans NayaFlow sont modifiables, avec une touche, un raccourci (modificateurs gauches) ou un bouton de souris M1 à M4. Sur un axe combinable, le sélecteur « Action des deux sens » (« Valeur combinée » en mode debug) propose le catalogue de NayaFlow (défilement, déplacement du pointeur, volume, luminosité de l'écran, flèches, luminosité et vitesse des LED) et écrit les deux moitiés ensemble. Un déplacement, un défilement ou une action LED ne s'écrit qu'en valeur combinée complète. **Inverser le sens (expérimental)** : quand un axe combinable porte une valeur combinée, son panneau affiche un interrupteur « Inverser le sens » qui écrit la même valeur avec les deux sens échangés (par exemple la rotation du Track en défilement vertical : le sens horaire fait défiler vers le bas au lieu du haut), en une seule étape qu'Annuler défait ; le désactiver réécrit le sens de NayaFlow. Il produit la paire que NayaFlow écrit avec son option `invert`, jamais capturée ni vérifiée au clavier : un badge « exp. » marque l'interrupteur tant qu'il est activé, et la liste des modifications indique « (expérimental) ». Une valeur combinée lue dans le sens inversé affiche l'interrupteur activé. L'interrupteur n'existe que pour les valeurs combinées, pas pour des touches choisies sens par sens, ni sur les axes sans valeur combinée (l'horizontal 2 doigts du Tune, par exemple). **Molette du Tune (expérimental)** : la molette propose le même catalogue et le même interrupteur, mais aucune valeur combinée n'y a jamais été observée, donc ce que naya-create-web y écrit n'est pas vérifié : toute valeur combinée sur la molette porte le badge « exp. » et « (expérimental) » dans la liste des modifications. La première action va au sens antihoraire, la seconde au sens horaire (Défilement vertical : le sens horaire fait défiler vers le bas), par convention ; les touches choisies sens par sens (par exemple Tab / Maj+Tab) fonctionnent comme avant. Les gestes masqués ou verrouillés dans NayaFlow restent en lecture seule. Les gestes utilisent le même sélecteur que la Keymap. Au-dessus du tableau, une illustration dessinée pour le projet montre le module du sous-onglet (pavé du Touch avec ses doigts, bille et boutons du Track, molette et surface tactile du Tune) : cliquez une flèche, les doigts, le pincement ou un bouton pour choisir ce geste ; le survol et la sélection sont liés aux lignes du tableau, et l'illustration est un seul arrêt de tabulation (les flèches passent d'un geste à l'autre, Entrée choisit). Les boutons du Track sont dessinés en quatre segments d'anneau à droite et en bas de la bille, d'après une photo du module ; leur numérotation (1 en haut à droite, puis dans le sens horaire jusqu'à 4 en bas à gauche) a été confirmée sur le vrai module. Sur un sous-onglet de bouton du Track, un clic sur un autre bouton passe à son sous-onglet. Autour du dessin, une étiquette par zone montre son action : icônes des modificateurs et de la touche (Maj+Tab = [⇧] + [⇥]), ou l'icône du raccourci, de la souris ou du média, puis un texte court ; le tableau, la valeur lue et le panneau utilisent le même rendu (texte complet en mode debug). Un geste est toujours sélectionné, et son panneau a la même disposition que celui d'une touche de la Keymap (carte « Action » avec ✕ et les pastilles Ctrl, Maj, Alt, Win, puis « Aucune action » et « Rétablir la valeur lue »). Vous pouvez aussi cliquer n'importe où sur une ligne du tableau pour la sélectionner (au clavier : Tab, puis flèches haut et bas), puis une tuile de la bibliothèque d'actions à droite (en dessous sur un écran étroit). La tuile s'applique tout de suite (Annuler revient en arrière). La bibliothèque propose ce qu'un geste accepte : touches, raccourcis, un onglet **Souris** (boutons M1 à M4) et un onglet **Deux sens** (le catalogue ci-dessus, qui remplit les deux sens d'un coup, seulement sur un geste à deux sens) ; ni couche, ni appui long, ni transparente. Sous les gestes, comme le panneau d'une touche sous le plateau de la Keymap, le panneau du geste montre le module, le geste, le sens et le nombre de doigts, l'action en clair avec son icône, le raccourci reconnu, la valeur « deux sens », la valeur lue sur le clavier et un badge « modifié », puis l'emplacement de l'action, les pastilles Ctrl, Maj, Alt et Win, et les boutons « Effacer » (aucune action) et « Rétablir la valeur lue ». En mode debug, l'ancien formulaire et le sélecteur de valeur combinée restent dans « Éditeur détaillé ».
- Un emplacement que vous ne modifiez pas garde ses octets lus ; réappliquer la même action n'écrit rien. Les encodages sont dans [`docs/PROTOCOL.fr.md`](docs/PROTOCOL.fr.md) (§9.5).
- Défauts de NayaFlow vus en capture, non reproduits ici : « maintien du bouton 1 → F15 » sur le Track a été écrit à la place de l'**appui** (le maintien n'a pas d'emplacement propre, il n'est donc pas proposé) ; le pincement seul du Tune n'a jamais été écrit (NayaFlow ne l'écrit qu'en valeur combinée).

### LED

- Une carte LED par couche : le plateau colore chaque touche de la couleur de sa LED. Cliquez une touche (ou choisissez une LED par numéro), puis une couleur. Chacune des deux **barres lumineuses** (LED 0x58–0x6F et 0x70–0x87) prend une seule couleur pour toute la barre, comme dans NayaFlow. « Tout le clavier » donne une couleur à toutes les LED de la couche, ou de toutes les couches.
- **Effet de la couche** : quatre boutons dessinés choisissent l'effet LED de la couche (Solid, Breathe, Spectrum, Swirl). La vitesse et la luminosité se règlent depuis le clavier, par les actions LED.
- Chaque LED porte une teinte (0–359) et une saturation (0–100), **tronquées** depuis `#RRGGBB` comme en HSV. **La luminosité n'est pas transmise** : le clavier l'ignore, les couleurs sont donc affichées à pleine luminosité. Noir, gris et blanc s'écrivent tous `00 00 00`, ce qui allume la LED en blanc. Pour éteindre une touche, utilisez **Éteindre** (aussi sur les barres lumineuses et dans « Tout le clavier ») : il écrit `00 00 96`, l'état « LED OFF » officiel de NayaFlow 1.25, vérifié sur le clavier. Les touches éteintes sont dessinées hachurées, avec une ampoule barrée.
- Seules les LED modifiées sont écrites ; une grosse modification (une barre, une couche entière) est découpée en plusieurs commandes successives.

## Sécurité

- **Liste blanche des commandes** : chaque trame passe par une liste blanche avant d'être envoyée. Seules peuvent partir les lectures, quelques requêtes système, les écritures de données de couche, de config de module et de carte LED, l'effet LED d'une couche existante, et SET ACTIVITY TIMEOUTS avec les octets lus (pendant une écriture seulement). Rien d'autre (mise à jour de firmware, effacement complet, Bluetooth, écriture de macros…) ne peut être envoyé ; la sonde des macros ne peut envoyer que READ MACRO LIST et READ MACRO DATA pour l'index 0. La liste blanche vérifie aussi le contenu des écritures LED et modules (numéros de LED, bornes de teinte et de saturation, type de config, gestes en lecture seule ou masqués, formes d'actions admises, bornes des valeurs).
- **Écriture refusée** si la lecture n'est pas propre (trame inattendue, octets perdus, paquet manquant, structure anormale), si le firmware n'est pas 0.3.41.0, si le VID/PID USB ou l'écho de détection ne correspondent pas, ou si une écriture série est restée bloquée plus de 3 s.
- **Écriture différentielle** : seuls les enregistrements modifiés sont envoyés, au format exact observé chez NayaFlow. Seules des formes d'actions déjà vues en capture sont acceptées.
- **Arrêt à la première réponse inattendue** : toute réponse non conforme arrête l'écriture. L'écriture n'est pas atomique : les commandes déjà acquittées restent appliquées. Après une erreur ou un écart à la relecture, l'écriture reste verrouillée jusqu'à la reconnexion ; pour revenir en arrière, reconnectez-vous puis importez votre sauvegarde.
- **Relecture** : après l'écriture, le profil est entièrement relu et comparé octet pour octet à la cible.
- **Sauvegarde** : exportez une sauvegarde à tout moment ; une sauvegarde automatique avant chaque écriture est disponible en option.

## Limites et inconnues

- Pas de mise à jour de firmware, pas d'effacement complet (CLEAR ALL), pas de macros, pas de modification des listes de couches ou de configs autre que l'effet LED d'une couche (ni ajout, ni suppression, ni renommage de couche).
- **Importer une sauvegarde** permet aussi, avec les mêmes règles que l'éditeur : les réglages et gestes des modules, les couleurs et effets LED, et sur les touches les actions déjà vues en capture (souris : boutons seulement ; hold-tap : maintien = MO, appui court sans modificateur, délai de 100 à 1000 ms (200 par défaut), hold-preferred), ainsi que le mod-tap (maintien = une touche modificatrice, mêmes appui court, délai et flavour) et l'appui long sur une touche (maintien = une touche ou un raccourci, voir plus haut). Pour une touche avec un double appui, tous les délais de la touche doivent être égaux.
- Chaque écriture de touches ou de module doit tenir en **un seul paquet de 242 octets au plus** : si une couche ou une config porte trop de modifications, le plan est refusé ; **écrivez en plusieurs fois**. Les couleurs LED sont découpées automatiquement.
- **Disposition** : la position, la taille et le contour (simplifié en polygone) des touches ont été relevés à l'écran dans NayaFlow 1.25.1, puis arrondis (`src/ui/layout.js`). Restent approchés : la position des emplacements de modules au centre, l'attribution de 0x50 et 0x51 à la rangée « Float » grisée (supposés inutilisés) et la forme des coins. « Trouver une touche » aide à vérifier une position sur son propre clavier.
- Le sens de certains octets (délais d'activité) est une **hypothèse**, signalée comme telle dans l'interface. Pour la saturation des LED, un écart d'une unité reste possible sur quelques couleurs à la limite d'un entier.
- Les LED 0x4A–0x57, hors touches, sont listées par numéro ; leur position physique n'est pas vérifiée.
- « Trouver une touche » ne peut pas trouver les touches de couche (MO), qui n'envoient aucun événement à l'ordinateur, ni Échap, qui quitte le mode ; certains raccourcis du système ou du navigateur ne peuvent pas être bloqués.
- La moitié **Right** n'est jamais adressée ; tout passe par le Left.
- Si le Left semble **désynchronisé** (pas de réponse, réponses incohérentes) : déconnectez, **éteignez-le puis rallumez-le**, et reconnectez.

**Vérifié sur un vrai clavier** (un Create Left, firmware 0.3.41.0) ; chaque écriture a été acquittée et relue identique à la cible :

- une lecture complète, identique octet pour octet à l'état relevé dans les captures NayaFlow, et une déconnexion puis reconnexion sans désynchronisation ;
- l'écriture d'une touche puis son retour (une touche de la couche 2 passée à Mute, puis remise à l'origine), avec les délais d'activité réécrits à l'identique ; les trames sont celles qu'aurait envoyées NayaFlow et sont figées dans `test/real-flash.test.js` ;
- un réglage de module (vitesse du pointeur du Touch modifiée puis rétablie), figé dans `test/modules.test.js` ;
- des gestes et des valeurs combinées de modules, et des couleurs LED sur une touche et sur une barre lumineuse, figés dans `test/combined-values.test.js` ;
- l'extinction de LED (« Éteindre », `00 00 96` : deux touches de la couche 2, vues éteintes au clavier, relues `00 00 96`), figée dans `test/led-off.test.js` ;
- l'action « basculer la couche » (TYPE 0x0D, 30/11/2026 : touche 0x49 de la couche 0 → bascule de la couche 1 ; un appui active la couche, le suivant la désactive). Lors de cette écriture, le clavier a ajouté à la couche le second jeu d'emplacements (0x52–0x9B, tous à « aucune action ») ; la vérification après écriture accepte exactement cet ajout (docs/PROTOCOL.fr.md §9.2), et l'import d'une ancienne sauvegarde (ou un profil visé conservé lors d'une relecture) traite ces enregistrements comme inchangés ; figée dans `test/second-slots.test.js` ;
- les actions « couche pour une touche » (TYPE 0x0B : seule la touche suivante vient de la couche cible) et « aller à la couche » (TYPE 0x0C : le clavier reste sur la couche cible), et les modificateurs droits sur une touche (bits 0x10 Ctrl d., 0x20 Maj d., 0x40 AltGr, 0x80 Win d., vus par l'ordinateur comme les touches de droite), chacune écrite sur une touche libre (30/11/2026). Leurs encodages viennent de l'analyse du binaire NayaFlow et de la disposition HID standard. Seules ces formes peuvent être écrites (LEN 4, couche cible existante ; modificateurs droits seulement sur une touche simple de la page clavier d'une couche et côté maintien d'un hold-tap, jamais dans un geste de module ni dans l'appui d'un hold-tap) : le contrôle des actions de touche (`writableKeyActionProblems` dans `src/protocol/records.js`) les impose à la construction du plan d'écriture ; la liste blanche des trames ne vérifie que la forme des trames ; figées dans `test/layer-actions.test.js` ;
- une couche entière d'une seule couleur, envoyée en plusieurs commandes LED successives (journal non conservé ; le découpage est testé dans `test/led-colors.test.js`) ;
- les effets LED des couches (Breathe, Swirl, Solid, sur plusieurs couches ; journal non conservé ; les trames de NayaFlow sont reproduites dans `test/layer-effects.test.js`) ;
- le mod-tap, un hold-tap dont le maintien est une touche modificatrice (TYPE 0x03 avec un maintien key_press `[E0..E7] 00 07 00`, 30/11/2026, par exemple appui court A, appui long Maj gauche : `03 15 01 01 00 c8 00 e1 00 07 00 00 00 00 00 04 00 07 00 00 00 00 00`). L'appui court donne la touche, l'appui long le modificateur, avec les modificateurs gauches et droits. L'encodage vient de l'analyse de NayaCore (docs/PROTOCOL.fr.md §9.3). Seule cette forme est vérifiée (maintien = une touche modificatrice, appui court = une touche sans modificateur, hold-preferred, 200 ms) ; une autre touche ou un raccourci en appui long a été vérifié aussi (maintien touche, voir plus bas) ; figé dans `test/mod-tap.test.js` ;
- le double appui (TYPE 0x10, 30/11/2026, une touche de la couche 0 : appui = accent grave, double appui = B). Un appui donne l'appui simple après environ 200 ms, deux appuis rapides donnent le double appui, et maintenir la touche répète l'appui simple. L'encodage vient de l'analyse de NayaCore (docs/PROTOCOL.fr.md §9.2 et §9.3) ; figé dans `test/double-tap.test.js` :
  - La touche et son enregistrement du second jeu 0x52 + k sont tous deux enveloppés dans un TYPE 0x10, avec un délai de 200 ms.
  - L'emplacement **Double appui** n'est utilisable que sur une couche où le clavier contient déjà le second jeu d'emplacements. Sur le clavier de test (firmware 0.3.41.0), ce sont les couches 0, 1 et 2 : le clavier a ajouté ce jeu aux couches 0 et 1 après des écritures antérieures (pas seulement une écriture de « basculer la couche »), mais on ne sait pas si toute écriture de couche le fait ajouter (voir l'action « basculer la couche » plus haut). Ailleurs, il est désactivé, avec la raison.
  - Il accepte les mêmes tuiles qu'un appui simple : une touche ou une combinaison, une touche média, un raccourci ou une action de couche.
  - Vérifié aussi sur la couche 1 (01/12/2026) avec un appui simple transparent (l'enveloppe de la touche contient une action transparente) et un chiffre en double appui : des doubles appuis répétés tapent le chiffre.
  - Un appui puis maintien lu sous une autre forme que celle ci-dessous (autre maintien, autre flavour, double appui avec modificateurs…) est affiché en lecture seule et jamais écrit.
  - La vérification après écriture reste octet pour octet.
  - Pour retirer un double appui, videz-le (✕ sur l'emplacement) ou utilisez « Rétablir la valeur lue », puis écrivez de nouveau ; ou importez votre sauvegarde.
- l'appui puis maintien (01/12/2026, côté maintien du double appui, emplacement **Appui puis maintien**) : une touche avec un double appui et un appui puis maintien, dont l'enregistrement du second jeu 0x52 + k est une enveloppe 0x10 autour d'un hold-tap (côté maintien = l'appui puis maintien, côté tap = le double appui). Un appui, puis un second appui maintenu, active l'action de l'appui puis maintien ; constaté : l'action se déclenche au relâchement. L'encodage vient de l'analyse de NayaCore (docs/PROTOCOL.fr.md §9.2) ; seule cette forme est vérifiée (maintien = MO d'une couche existante ou une touche modificatrice, tap = une touche du clavier sans modificateur, flavour 0, le délai de la touche) ; une lettre en appui puis maintien a été vérifiée aussi (maintien touche, voir plus bas) ; figé dans `test/tap-hold.test.js` ;
- le maintien touche (01/12/2026, une touche ou un raccourci en **Appui long** ou en **Appui puis maintien** : côté maintien = key_press de n'importe quelle touche autre qu'une touche modificatrice seule, docs/PROTOCOL.fr.md §9.3) : une lettre et un raccourci avec modificateurs en **Appui long**, et une lettre en **Appui puis maintien**, écrits par naya-create-web. La touche du maintien se répète automatiquement pendant le maintien. Avec un double appui et sans appui puis maintien, maintenir le second appui répète la touche du double appui ; maintenir un appui simple répète l'action de l'appui long. Une touche média côté maintien n'a pas été essayée ; figé dans `test/key-hold.test.js` ;
- le délai par touche (01/12/2026, une touche à double appui réglée à 1000 ms ; NayaFlow lui-même n'écrit qu'un seul délai, 200 ms, pour tout le clavier). L'appui simple est sorti après une attente nettement perceptible d'environ 1 s (à peine perceptible à 200 ms) ; dans une trace xev, les appuis simples n'ont jamais été à moins d'environ 930 ms d'écart, même en tapant plus vite, et chacun avait un appui→relâchement court (environ 50 à 130 ms) produit par le clavier. Vérifié à l'usage, pas mesuré précisément ; un délai d'appui long autre que 200 ms n'a pas été essayé seul (docs/PROTOCOL.fr.md §9.3) ; figé dans `test/delay.test.js`.

Vérifiés seulement contre des rejeus de captures et le faux clavier : le hold-tap, les actions de couche (MO) et la restauration d'une sauvegarde.

## Développement

Prérequis : Node (version fixée par `mise.toml`). Aucune dépendance à installer.

```sh
mise install
npm test
```

**Structure du code**

- `src/protocol/`, `src/model/`, `src/device/` : noyau protocole (cadrage, liste blanche, enregistrements, profil, session, faux clavier, transport Web Serial). Le JSDoc en tête de chaque module décrit son API.
- `src/model/module-settings.js` : la table unique des réglages et gestes des modules (index, bornes, encodage, emplacements modifiables, valeurs combinées), partagée par le modèle, la liste blanche et l'interface.
- `src/ui/` : interface (modules ES natifs, sans framework). La logique sans DOM (modèles, `format.js`, `layout.js`, `keycodes.js`…) est testée sous Node ; les icônes dessinées sont dans `action-icons.js`, `button-icons.js` et `icons.js`.
- `src/i18n/` : dictionnaires `en.js` et `fr.js` (mêmes clés, vérifiées par les tests).
- `test/` : `node --test test/*.test.js` (les fichiers de `test/helpers/` ne sont pas des tests), dont des rejeus de trames réelles anonymisées (`test/fixtures/*.json`).

**Fixtures.** Les fixtures sont extraites de captures `strace` de NayaFlow (`strace -f -tt -xx -s 65536`). Les captures brutes ne sont jamais versionnées : seuls les fichiers JSON anonymisés le sont (UUID remplacés, BLE et autres catégories écartés). Pour les régénérer :

```sh
node tools/extract-fixtures.mjs /chemin/vers/les/captures [lecture ecriture retour modules gestes gestes2 led couleurs effets]
```

Sans nom, toutes les captures sont traitées. Les noms sont en français et servent à la fois d'arguments et de noms de fichiers : `<nom>` lit `strace-<nom>.txt` et écrit `test/fixtures/<nom>.json`.

| Nom | Contenu gardé |
|---|---|
| `lecture` | lecture complète du profil, trames REMAP et SYSTEM |
| `ecriture` | sessions d'écriture de touches, trames REMAP et SYSTEM |
| `retour` | relecture de l'état modifié, puis écriture de retour à l'origine |
| `modules` | écritures de réglages de modules : trames des configs de modules seulement |
| `gestes` | écritures de gestes de modules : trames des configs de modules seulement |
| `gestes2` | valeurs combinées choisies dans NayaFlow : trames des configs de modules seulement |
| `led` | valeurs combinées LED sur des gestes : trames des configs de modules seulement |
| `couleurs` | écritures de couleurs LED : trames des configs de modules et des cartes LED |
| `effets` | effets LED des couches : trames de la liste des couches seulement |

**Profil de démonstration.** Régénérez `demo/demo-profile.json` à partir de la fixture `lecture` avec `node tools/make-demo-profile.mjs`.

Voir aussi [`CONTRIBUTING.md`](CONTRIBUTING.md) (en anglais).

## Documentation du protocole

Le protocole série (« ProtocolCDC »), tel qu'observé entre NayaFlow et le clavier, est documenté dans [`docs/PROTOCOL.fr.md`](docs/PROTOCOL.fr.md) : cadrage, commandes, formats de données, séquence d'écriture, et ce qui est confirmé ou reste une hypothèse.

## Licence

GPL-3.0-or-later. Voir [`LICENSE`](LICENSE).

## Marques et interopérabilité

« Naya » et « Naya Create » sont des marques de leurs détenteurs respectifs ; elles sont citées ici uniquement pour désigner le matériel pris en charge. Ce projet vise l'interopérabilité avec du matériel dont l'éditeur a disparu. Le protocole a été documenté par observation des échanges entre NayaFlow et le clavier ; ce dépôt ne contient **aucun code ni binaire de Naya**.

La disposition du plateau de touches reproduit celle de NayaFlow à partir de positions et de tailles relevées à l'écran ; les contours sont redessinés ici. L'écran des réglages des modules reprend la mise en page de NayaFlow. Les icônes des réglages des modules sont des Material Icons (licence Apache 2.0), voir [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md) (en anglais). Toutes les autres icônes, dont celles des modules Touch, Track et Tune, sont dessinées pour le projet.
