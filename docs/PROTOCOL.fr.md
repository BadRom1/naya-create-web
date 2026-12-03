> English version: [PROTOCOL.md](PROTOCOL.md)
# Protocole série « ProtocolCDC » des claviers Naya Create

> Copie publiée de la spécification. Les chemins `analysis/…` et `scripts/…` renvoient au dossier d'étude d'origine, non publié. La traçabilité des affirmations (G) vers le décompilé (fonctions sources, empreinte du binaire analysé) n'est pas publiée.

Ce document décrit le protocole USB CDC-ACM qu'utilise l'outil de configuration NayaFlow, à travers son service NayaCore (v6.11.0), pour parler aux claviers Naya Create : moitiés Left et Right et modules Track, Touch et Tune. L'éditeur, Naya B.V., a fait faillite. Le but est l'interopérabilité : permettre une réimplémentation libre.

Firmware du clavier observé : 0.3.41.0, sur les deux moitiés.

## Sources et conventions

Chaque affirmation porte une marque de source :

| Marque | Source |
|---|---|
| **(C)** | Vu dans une capture strace (`strace -f -tt -xx -s 65536`, datée d'après les journaux). Cinq captures, toutes valides (checksum et EOT) avec `scripts/decode-capture.py`. Trois datent du 25/11/2026 : `analysis/strace-lecture.txt` (12:56:04 à 12:58:47, lecture seule, 228 trames) ; `analysis/strace-ecriture.txt` (session de 14:10:50, 4 flashs, 1 750 trames) ; `analysis/strace-retour.txt` (session de 14:19:17, relecture de l'état modifié puis flash de restauration ; capture arrêtée ; le fichier, figé, fait 72 368 721 octets, contient 354 trames et sa dernière trame date de 14:20:36.758). Ces deux dernières ne tracent que flow-bg-server et NayaCore (`--seccomp-bpf`). Les deux dernières datent du 26/11/2026 : `analysis/strace-modules.txt` (session de 11:10:27, de 11:10 à 11:20, 6 flashs de réglages et d'un geste de modules, 1 354 trames ; capture arrêtée ; le fichier, figé, fait 171 433 574 octets et sa dernière trame date de 11:20:27.388) ; `analysis/strace-gestes.txt` (session de 12:28:44, de 12:28 à 12:36, 4 flashs de gestes de modules, 636 trames ; capture arrêtée ; le fichier, figé, fait 96 159 821 octets et sa dernière trame date de 12:36:39.159). Seul le Left était branché pendant ces deux sessions. S'y ajoute, le 30/11/2026, `analysis/strace-effets.txt` (session de 09:27:14, de 09:27 à 09:32, 5 flashs, 850 trames, Left seul) : effets LED d'une couche, première écriture de liste et première écriture en plusieurs paquets (§10.1). |
| **(J)** | Vu dans les journaux NayaCore (`…/NayaFlow/logs/core/*.log`), notamment celui de la session de lecture (12:57:30), celui de 12:19:54 qui contient les flashs de 12:30 et 12:33, celui de 12:10:45 qui contient un repli texte de détection, ceux de 14:10:50 et 14:19:17 qui accompagnent les captures d'écriture, et ceux du 26/11 à 11:10:27 et 12:28:44 qui accompagnent les captures des modules et des gestes. S'y ajoute le journal de flow-bg-server pendant la capture d'écriture (`logs/run15-strace.log`), qui trace les sauvegardes de la base et les demandes de flash ; ses horodatages internes sont en UTC (heure locale moins 1 h). Avant chaque flash, NayaCore journalise le profil qu'il va écrire, avec pour chaque touche son nom d'action et ses octets (champ « wire »). |
| **(B)** | Vu dans la base NayaFlow `user-data.db` (toujours ouverte en lecture seule), qui sert à donner un sens aux octets de la capture. Pour l'écriture : état d'origine `import/NayaFlow-Beta/user-data-beta.db`, état modifié `import/apres-tests-ecriture-*/user-data.db` ; leur différence est la vérité terrain des flashs de 14:10 à 14:18. Une marque « C+B » signifie : octets vus en capture, sens établi par la base. |
| **(G)** | Déduit du décompilé Ghidra de `NayaCore.exe` v6.11.0 (`analysis/decomp/`). Seules 613 fonctions ont été exportées, ce qui laisse plusieurs trous. La correspondance entre chaque affirmation (G) et ses fonctions sources n'est pas publiée. |
| **(U)** | Définitions des réglages de modules de l'interface NayaFlow 1.25.1 : JSON embarqué dans le serveur `flow-bg-server.exe`. Elles donnent, pour chaque identifiant `MS-n`, le libellé, le type de contrôle, les bornes et la valeur par défaut **côté interface**. Ce n'est ni la base ni le firmware. Par extension, (U) marque aussi les autres éléments lus dans l'interface (valeurs de `animation_id` du front `app.asar`, définitions des réglages de profil du serveur) et ce que l'utilisateur constate au clavier, à l'œil. |
| **(H)** | Hypothèse, non vérifiée. |

Le document décrit des formats, des valeurs et des séquences. Il ne reproduit pas de code décompilé.

Les adresses BLE et les identifiants d'appareils (numéros de série USB, noms) sont remplacés par des valeurs fictives : `aa bb cc dd ee 01` pour le Left, `aa bb cc dd ee 02` pour le Right. Les UUID de couches et de configs de modules sont eux aussi fictifs, de la forme `00000000-0000-4000-8000-00000000000N` : N = 1, 2 et 3 pour les couches 0, 1 et 2, N = 4 pour la config 1 (module Touch).

### Ce qui est confirmé et ce qui ne l'est pas

État établi sur les cinq captures (trois du 25/11, deux du 26/11) et leurs journaux, complété par celle du 30/11 (`strace-effets.txt`) pour les effets LED, l'écriture de liste et l'écriture en plusieurs paquets.

| Sujet | État |
|---|---|
| Cadrage des trames : SOF, adresses, ID, type, longueur, commande, status, EOT | **Confirmé (C+G)** |
| Checksum : XOR des octets de CMD_HI à la fin de DATA | **Confirmé (C)** sur 4 322 trames (228 + 1 750 + 354 + 1 354 + 636), y compris les trames écrites par l'hôte. La fonction de calcul est absente du décompilé (G : le parseur ne fait que lire l'octet) |
| Adresses hôte 0x00, Left 0x50, Right 0x51 | **Confirmé (C+G)** |
| Noms et codes de toutes les catégories et commandes | **Confirmé (G)**. 22 couples (catégorie, commande) observés en capture (C), dont 3 écritures REMAP et SET ACTIVITY TIMEOUTS |
| Octet ID = nombre de paquets restants d'une réponse multi-paquet | **Confirmé (C+G)** |
| Status : 0 = final/OK, 1 = continuer ; codes d'erreur 0x11 à 0x19 | Codes de **(G)**. 0 et 1 confirmés **(C)** |
| Détection : MEDIA ID, puis FW VERSION, repli texte `fwvchk` / `keyboard_mode_release_toggle` | Trames binaires **(C+G)**. Repli texte **(G+J)** : exécuté et journalisé (session de 12:10:45), jamais capturé |
| Lecture du keymap : liste des couches, données de couche, enregistrements de touche | **Confirmé (C+B+G)** : les 222 TYPE (3 couches × 74 touches) concordent avec la base |
| Codes d'action (types de « behaviour » ZMK, usages HID, modificateurs) | Largement **confirmé (C+G)**. Combo = touche HID + masque de modificateurs **(C+B+J)**. Sous-codes LED : table complète **(G)**, recoupée en partie **(C+B)** ; dans la sélection d'effet, SWIRL et SPEC sont inversés par rapport au firmware (G+C+U, §9.3). Sous-codes bluetooth, out et naya : **(C)** seulement |
| Lecture des configurations de modules et de la carte LED | Format **(C)**. Couleur d'une LED = teinte (u16 LE, degrés tronqués) + saturation (0 à 100, tronquée) : **(G)**, confirmé en écriture **(C)** le 26/11. LED éteinte `00 00 96` (« LED OFF ») : **(G)**, confirmée au clavier **(C)** le 30/11/2026. La luminosité (V) n'est jamais transmise : **(G)** seulement (§9.6) |
| Réglages des modules Touch, Track et Tune | **Confirmé (C+J)** pour les 15 réglages : index, nom et valeur écrite (§9.5). Lien avec les identifiants `MS-n` de la base par **(G+U)**, recoupé par la base (B) sauf pour Track 0x00 et 0x01. Conversion des crans par tour en angle, avec troncature **(C+J+G)** ; interrupteurs écrits 1/0 **(C+J)**. Index 0x04 (MODE) : jamais écrit |
| Gestes (liaisons) des modules | Format en écriture identique à celui d'une touche **(C+J)** ; 9 index de gestes confirmés en écriture ; effacer un geste écrit none (`07 00`) ; gestes à deux sens répartis sur deux index selon la règle de NayaCore **(C+G)**. Anomalies **(C+J+B)** : le maintien d'un bouton Track écrase l'appui ; le pincer à 2 doigts du Tune n'est écrit nulle part ; une action LED simple part en touche nulle ; un modificateur entre crochets est perdu. Causes établies par **(G)** (§9.5) |
| **Écriture (flash) des données de couche, de config de module et de carte LED** | **Confirmé (C+J+B)** : 23 écritures capturées (15 flashs : 5 le 25/11, 10 le 26/11). Une commande par élément modifié, **différentielle** (seulement les enregistrements changés), un seul paquet `ID=00 STATUS=00`, accusé de même CMD avec `STATUS=00`, DATA = `[index]`. Format des enregistrements **identique** à la lecture. Puis relecture complète et SET ACTIVITY TIMEOUTS |
| Écriture en plusieurs paquets (> 242 octets) | **Confirmé (C+J)** le 30/11 : trois cartes LED entières, chacune en **une** commande 0x100E de 3 paquets (ID 02, 01, 00). STATUS hôte `00` dans chaque paquet ; accusés intermédiaires `STATUS=01`, DATA `[carte]` ; accusé final `STATUS=00`. Le flux est coupé au milieu d'un enregistrement (§10.7) |
| Écriture de la liste des couches (WRITE LAYER LIST) | **Confirmé (C+J+G)** le 30/11 : une seule entrée, celle de la couche modifiée, accusé DATA `00` (§9.1, §10.7) |
| Hold-tap avec un maintien key_press (mod-tap : maintien = une touche modificatrice) | **Confirmé (C+G)** le 30/11, écrit par naya-create-web (NayaCore FUN_140372350 : le côté maintien accepte toute liaison) : l'appui court donne la touche, l'appui long le modificateur, modificateurs gauches et droits, relu identique (§9.3). Écrit seulement sous la forme du §9.3 |
| Hold-tap avec un autre maintien key_press (une touche ou un raccourci : page clavier avec n'importe quel masque de modificateurs, page consumer avec masque 0) | **Confirmé (C+G)** le 01/12/2026, écrit par naya-create-web (firmware 0.3.41.0), même sérialisation que le mod-tap (le côté maintien de NayaCore accepte toute liaison, G) : une lettre et un raccourci avec modificateurs côté maintien, ainsi qu'une lettre en tap_hold, fonctionnent ; la touche du maintien se répète automatiquement pendant le maintien (§9.2, §9.3). Une touche média (consumer) côté maintien n'a pas été essayée |
| Double tap : enveloppe TYPE 0x10 sur la touche k et sur son enregistrement du second jeu 0x52 + k | **Confirmé (C+G)** le 30/11, écrit par naya-create-web sur la couche 0 : tap après le délai, double tap sur deux appuis rapides, relu identique (§9.2, §9.3). Aussi sur la couche 1 le 01/12/2026 (C), avec une enveloppe 0x10 autour d'un tap transparent (trans `0e` interne) : des doubles appuis répétés ont tapé le chiffre. Le côté tap_hold du second jeu (un hold_tap dans l'enveloppe de 0x52 + k) **confirmé (C+G)** le 01/12/2026, écrit par naya-create-web : un appui, puis un second appui maintenu, active l'action du tap_hold ; constaté : l'action se déclenche au relâchement |
| Tapping term par touche autre que 200 ms (délai du hold_tap, délais des enveloppes 0x10) | **Confirmé (C)** le 01/12/2026, écrit par naya-create-web (firmware 0.3.41.0) : une touche à double appui réglée à 1000 ms a donné une attente nettement perceptible d'environ 1 s avant la sortie de l'appui simple (à peine perceptible à 200 ms) ; dans une trace xev, les appuis simples émis n'ont jamais été à moins d'environ 930 ms d'écart, même en tapant plus vite, et chaque appui émis avait un appui→relâchement court et fixe (environ 50 à 130 ms) produit par le clavier. Vérifié à l'usage, pas mesuré précisément. NayaCore lui-même n'écrit qu'une seule valeur globale (table de réglages, 200 ms par défaut) dans tous les champs de délai : NayaFlow n'a donc jamais écrit de valeur par touche. naya-create-web écrit 100 à 1000 ms par touche, la même valeur dans tous les champs de délai de cette touche (§9.3). Observé par les délais des enveloppes 0x10 d'une touche à double appui ; un délai de hold_tap autre que 200 n'a pas été essayé seul |
| Effet LED d'une couche (3e octet de l'entrée de liste) | **Confirmé (C+G+U)** : 0 Solid, 1 Breathe, 2 Spectrum, 3 Swirl ; relu identique ; effet vu au clavier (§9.1) |
| Écriture de la liste des configs, CLEAR ALL DATA, réponses d'erreur à une écriture | **Non capturé.** Connu par (G) seulement |
| Commandes LED 0xED, dont SET SCANMODE PWM, SET LED MAX BRIGHTNESS et SET LED LAYER OVERRIDE | Jamais émises par le flash de NayaCore 6.11.0 **(G)** ; aucune trame 0xED dans les captures **(C)** (§6.5) |
| Délais, nombre de tentatives, association réponse/requête | **(G)**, partiellement. Plusieurs fonctions clés manquent |
| Sens des réponses BLE STATUS, TEST FLASH, batterie, modules | Partiellement **(C)** et **(H)** |
| SET ACTIVITY TIMEOUTS : même format que GET (3 × u32 LE), réponse vide | **Confirmé (C)**, envoyé à la fin de chaque flash |

## 1. Transport

- Chaque moitié se présente comme un port USB CDC-ACM, par exemple `COM33` pour le Left et `COM34` pour le Right sous Wine (J). Le débit n'a sans doute pas d'importance (H) : NayaCore ne règle ni le débit ni la parité, il active seulement DTR (G).
- Une moitié peut exposer d'autres ports : « SystemCDC » en texte, MCUBoot pour la mise à jour. Ces ports relèvent d'un autre protocole (G) et ne sont pas décrits ici.
- Les trames arrivent souvent coupées en plusieurs `read()`, en 2 à 5 morceaux (C). Il faut donc réassembler le flux octet par octet.
- **Une seule requête en vol par port** (G, C). NayaCore attend 15 ms avant chaque écriture, envoie la requête, puis attend la réponse avant la suivante (G).

## 2. Cadrage d'une trame

```
offset : 0    1    2    3    4     5    6       7       8       9 … LEN+5   LEN+6  LEN+7
champ  : AA   SRC  DST  ID   TYPE  LEN  CMD_HI  CMD_LO  STATUS  DATA…       CHK    04
```

| Champ | Taille | Description | Source |
|---|---|---|---|
| SOF | 1 | Toujours `0xAA` | C, G |
| SRC | 1 | Adresse de l'émetteur (§3) | C, G |
| DST | 1 | Adresse du destinataire | C, G |
| ID | 1 | Les requêtes simples portent `0x00`. Dans une suite de paquets, l'ID donne le **nombre de paquets restants après celui-ci** : N-1, N-2, …, 0, en lecture (§6.1) comme en écriture (C, 30/11 : 02, 01, 00 ; §10.7). NayaCore le nomme « ID ». | C, G |
| TYPE | 1 | Catégorie de commande (§4) | C, G |
| LEN | 1 | Nombre d'octets entre CMD_HI et la fin de DATA, soit **3 + len(DATA)**. Minimum 3. Maximum observé et imposé par NayaCore : 0xF5 (DATA ≤ 242) | C, G |
| CMD | 2 | Code de commande, **big-endian** (`10 02` = 0x1002) | C, G |
| STATUS | 1 | Statut, ou drapeau de continuation (§5) | C, G |
| DATA | LEN-3 | Charge utile | C |
| CHK | 1 | **XOR** des LEN octets de CMD_HI à la fin de DATA. La fonction de calcul est absente du décompilé : la plage n'est établie que par la capture | C (4 322/4 322 trames sur les cinq captures) |
| EOT | 1 | Toujours `0x04` | C, G |

Une trame fait donc **LEN + 8** octets, et au moins 11 (G : le parseur exige plus de 10 octets).

Exemples (C) :

- `aa 00 51 00 fe 03 10 01 00 11 04` : l'hôte demande MEDIA ID REQUEST au Right. LEN = 3, CHK = 10⊕01⊕00 = 0x11.
- `aa 51 00 00 fe 07 10 02 00 00 03 29 00 38 04` : réponse du Right à GET FW VERSION. STATUS 0, DATA `00 03 29 00`, soit la version 0.3.41.0.

### Réception et resynchronisation (G)

1. Tant que le tampon contient moins de 11 octets, ou moins de LEN + 8, la trame est incomplète : on attend la suite.
2. Le parseur vérifie ensuite l'EOT, puis passe un validateur champ par champ (absent du décompilé). Ses messages d'erreur nomment, dans l'ordre : header, sender, destination, ID, type, length, command, status, data, checksum, EOT. Les règles exactes de validation ne sont pas connues (H : SRC et DST doivent valoir 00/50/51, TYPE être une catégorie connue).
3. Si la trame est valide, on consomme LEN + 8 octets.
4. En cas d'erreur (« Invalid … received. Trimming packet. »), on retire le premier octet, on jette tout jusqu'au prochain `0xAA`, puis on relance l'analyse. S'il n'y a plus de `0xAA`, le tampon est vidé.

## 3. Adresses

| Valeur | Appareil | Source |
|---|---|---|
| `0x00` | Hôte (NayaCore). Le constructeur de trame écrit toujours SRC = 00. | C, G |
| `0x50` | Naya Create **Left** | C, G |
| `0x51` | Naya Create **Right** | C, G |

- Une réponse inverse SRC et DST : `aa 50 00 …` (C).
- `_getDestination` (G) ne connaît que ces deux adresses. Pour un type d'appareil inconnu, il se rabat sur 0x50.
- Aucune adresse de module, de dongle ou de diffusion n'apparaît comme destination (C, G). Les modules sont joints *à travers* la moitié qui les porte, par la catégorie MODULES.
- Les octets `0x40` (module du Left) et `0x11` (module du Right) qui apparaissent dans les réponses MODULES sont sans doute des identifiants de module (H, §6.4).
- Avec un fd par port (C) : pendant la détection, fd 78 = Left et fd 81 = Right. Ces ports sont fermés à 12:57:35.6, puis rouverts en fd 92 = Left et fd 97 = Right. L'attribution est vérifiée par les adresses des trames. Les numéros changent d'une session à l'autre : 77/81 puis 95 (Left) / 99 (Right) dans la capture d'écriture, 78/82 puis 95 (Left) / 100 (Right) dans la capture de retour, 74 puis 81 dans la capture des modules, 75 puis 81 dans celle des gestes (Left seul).

## 4. Catégories (octet TYPE)

| TYPE | Nom NayaCore | Rôle | Source |
|---|---|---|---|
| `0x30` | REMAP | Keymap, configs de modules, carte LED | C, G |
| `0xBE` | BLE | Bluetooth : adresses, appairage, nom, profils | C, G |
| `0xCA` | IC CHARGER | Aucune commande nommée | G |
| `0xDE` | MODULES | Modules Track, Touch et Tune | C, G |
| `0xED` | LED | Éclairage immédiat | G |
| `0xEE` | POWER | Redémarrages | G |
| `0xF1` | FIRMWARE | Aucune commande nommée | G |
| `0xFA` | SPIFLASH | Diagnostic et formatage de la flash SPI | C, G |
| `0xFE` | SYSTEM | Version, batterie, délais d'inactivité, etc. | C, G |
| `0xFF` | (interne) | Pseudo-commandes de NayaCore, jamais émises : WAIT 0x1000, VERIFY FLASH 0x1001, ENQUEUE READ LAYERS 0x1002, GET MODULE INFO IF PRESENT 0x1003 | G |

Les noms des catégories et des commandes viennent des tables de NayaCore (G).

## 5. Octet STATUS

- **Requête de lecture** : 0x00 (C). Pour les lectures REMAP multi-paquets, l'hôte envoie 0x00 au premier paquet, puis **0x01 pour demander le paquet suivant** (C).
- **Paquet d'écriture** : 0x00 pour une écriture en un seul paquet (C, 23 écritures REMAP sur 23, plus SET ACTIVITY TIMEOUTS). 0x00 aussi dans **chaque** paquet d'une écriture en plusieurs paquets, y compris les non finaux (C, 30/11, §10.7). Contrairement à la lecture, l'hôte n'envoie jamais 0x01.
- **Réponse** (G) :

| Valeur | REMAP (0x30) | Autres catégories |
|---|---|---|
| `0x00` | Final Packet/Success | OK |
| `0x01` | Multi Packet/Continue : d'autres paquets suivent | Continue |
| `0x11` | Invalid Command | (inconnu) |
| `0x12` | Busy : l'hôte réessaie | |
| `0x13` | Memory Full | |
| `0x14` | Invalid Format | |
| `0x15` | Save Failed | |
| `0x16` | Load Failed | |
| `0x17` | NVS | |
| `0x18` | No Data | |
| `0x19` | Invalid ID | |

En capture, seuls 0x00 et 0x01 apparaissent (C). Dans les accusés d'écriture : 0x00 pour un paquet unique ou le dernier paquet, 0x01 pour chaque paquet non final (C, 30/11).

## 6. Table des commandes

Légende du sens : H→K = de l'hôte vers le clavier. Sauf KEYSCAN EVENT (message spontané du clavier), les commandes sont des requêtes H→K suivies d'une réponse K→H de même TYPE et de même CMD. « ✔ » dans la colonne Capt. signifie que la commande a été observée en capture. Tous les noms viennent de (G).

Les formats de requête et de réponse ne concernent que DATA, c'est-à-dire ce qui suit STATUS.

### 6.1 REMAP (0x30)

| CMD | Nom | Capt. | Requête DATA | Réponse DATA |
|---|---|---|---|---|
| 0x1001 | READ LAYER LIST | ✔ | `00` | `00` + entrées de liste (§9.1) |
| 0x1002 | WRITE LAYER LIST | ✔ | `00` + entrées modifiées (C+G, §9.1, §10.7) | `00` (C) |
| 0x1003 | READ LAYER DATA | ✔ | `[couche]` | `[couche]` + morceau du flux de touches (§9.2) |
| 0x1004 | WRITE LAYER DATA | ✔ | `[couche]` + enregistrements modifiés (§10.4) | `[couche]` (C) |
| 0x1005 | READ MACRO LIST | | `00` (H, sonde ci-dessous) | ? |
| 0x1006 | WRITE MACRO LIST | | ? | ? |
| 0x1007 | READ MACRO DATA | | `[macro]` (H, sonde ci-dessous : `00` seulement) | ? |
| 0x1008 | WRITE MACRO DATA | | ? | ? |
| 0x1009 | READ MODULE CONFIG LIST | ✔ | `00` | `00` + entrées de liste (§9.4) |
| 0x100A | WRITE MODULE CONFIG LIST | | `00` + entrées (G) | |
| 0x100B | READ MODULE CONFIG DATA | ✔ | `[config]` | `[config]` + flux d'enregistrements (§9.5) |
| 0x100C | WRITE MODULE CONFIG DATA | ✔ | `[config]` + enregistrements modifiés (§10.4) | `[config]` (C) |
| 0x100D | READ LED MAP DATA | ✔ | `[couche]` | `[couche]` + flux LED (§9.6) |
| 0x100E | WRITE LED MAP DATA | ✔ | `[couche]` + enregistrements LED modifiés (§10.4), en plusieurs paquets au-delà de 242 octets (§10.7) | `[couche]` (C) |
| 0x10CA | CLEAR ALL DATA | | `00` (G) | délai d'attente 11,5 s (G) |

**Lectures multi-paquets** (C) :

1. L'hôte envoie `STATUS=00, DATA=[index]`.
2. Le clavier répond avec au plus 242 octets de DATA. Tant qu'il reste des paquets, il met `STATUS=01` et `ID` = nombre de paquets restants.
3. L'hôte renvoie la même requête avec `STATUS=01` jusqu'à recevoir `STATUS=00` (ID=00).

Chaque paquet de réponse recommence par l'octet d'index. Le reste est un **flux continu** : un enregistrement peut être coupé entre deux paquets. Il faut retirer l'index de chaque paquet et concaténer le reste.

Exemple, couche 0 (C) :

| Requête STATUS | Réponse ID | Réponse STATUS | LEN |
|---|---|---|---|
| 00 | 02 | 01 | 245 |
| 01 | 01 | 01 | 245 |
| 01 | 00 | 00 | 98 |

**Macros (0x1005 à 0x1008)** (G, B, H). NayaCore v6.11.0 **n'implémente pas les macros** : les quatre commandes n'existent que par leur nom. Son séquenceur d'écriture REMAP (`_remapStartStep`, FUN_1402f98c0) tombe dans son cas par défaut pour elles, son traitement des réponses (`_handleRemapReadResponse`, FUN_140308790) n'a aucun décodeur de liste ni de données de macro, et une action de touche de TYPE 0x02 (macro) est sérialisée en `07` (aucune, §9.3). NayaFlow modélise pourtant les macros de son côté (B, U) : une table `macros`, des tables d'étapes par sorte (touche standard, souris, texte, boucle, attente), et une touche liée à une macro porte une action nommée `TRIGGER_MACRO_<uuid>`. Rien de tout cela n'atteint le clavier. On ne sait pas si le firmware 0.3.41.0 répond aux lectures de macros.

naya-create-web propose une **sonde en lecture seule** (mode débogage, vue Sauvegarde, « Sonder les macros (lecture seule) »). Elle envoie READ MACRO LIST sous la forme de la requête READ LAYER LIST, `aa 00 50 00 30 04 10 05 00 00 15 04` (suite : STATUS 01, `aa 00 50 00 30 04 10 05 01 00 14 04`, 16 paquets au plus). Seulement si cette liste se termine par STATUS 00 avec une charge utile non vide, elle envoie READ MACRO DATA pour la macro 0, `aa 00 50 00 30 04 10 07 00 00 17 04` (suite `… 10 07 01 00 16 04`). Chaque requête a un délai de 1,5 s. Un délai dépassé, un STATUS d'erreur, une trame inattendue ou une réponse mal formée arrête la sonde ; les octets reçus sont alors écartés pendant 500 ms, pour qu'une réponse tardive ne soit pas prise pour celle d'une requête suivante. La liste blanche autorise exactement ces quatre trames. WRITE MACRO LIST et WRITE MACRO DATA restent refusées. Résultat (C, 01/12/2026, firmware 0.3.41.0) : le clavier répond à READ MACRO LIST par **STATUS 0x11 (Invalid Command)**, en un paquet sans charge utile : `aa 50 00 00 30 04 10 05 11 00 04 04`. READ MACRO DATA n'a donc pas été envoyée. **Ce firmware n'implémente pas les commandes de macros** ; des macros stockées dans le clavier sont impossibles avec lui.

### 6.2 SYSTEM (0xFE)

| CMD | Nom | Capt. | Réponse DATA (capture) |
|---|---|---|---|
| 0x1001 | MEDIA ID REQUEST | ✔ | vide. Sert à la détection (§7). |
| 0x1002 | GET FW VERSION | ✔ | 4 octets `a b c d`, soit la version a.b.c.d (`00 03 29 00` = 0.3.41.0) |
| 0x1003 | MODULE BATTERY RECOVERY | | |
| 0x1004 | GET HW ID NUMBER | | |
| 0x1005 | SET HOST OS | | |
| 0x1006 | GET KB BATTERY LEVEL | ✔ | 2 octets, par ex. `10 06`, `0f fd`, `10 17`. (H) tension en mV, big-endian (4102, 4093, 4119 mV) |
| 0x1007 | SET RELEASE MODE | | |
| 0x1008 | TOGGLE KEYSCAN MODE | | |
| 0x1009 | KEYSCAN EVENT | | Message spontané du clavier, routé à part (G) |
| 0x100A | SET ACTIVITY TIMEOUTS | ✔ | Réponse vide, STATUS 0. Requête : 12 octets, même format que la réponse de 0x100B (C : `90 5f 01 00 e0 93 04 00 30 75 00 00`). Envoyée à la fin de chaque flash (§10.2) |
| 0x100B | GET ACTIVITY TIMEOUTS | ✔ | 12 octets = 3 × u32 LE : 90 000, 300 000 et 30 000. (H) millisecondes |

### 6.3 BLE (0xBE)

| CMD | Nom | Capt. | Réponse DATA (capture) |
|---|---|---|---|
| 0x1001 | SET PAIR ADDRESS | | |
| 0x1002 | GET PAIR ADDRESS | ✔ | 6 octets : adresse BLE de l'autre moitié |
| 0x1003 | UNPAIR PAIR ADDRESS | | |
| 0x1004 | UNPAIR ALL PAIRS | | |
| 0x1005 | GET ALL PAIRS | | |
| 0x1006 | GET BLE NAME | ✔ | `[longueur][texte ASCII]`, par ex. `0b` + « DefaultName » |
| 0x1007 | SET BLE NAME | | (H) même format |
| 0x1008 | GET BLE ADDRESS | ✔ | 6 octets |
| 0x1009 | SELECT BLE PROFILE | | |
| 0x100A | CLEAR BLE PROFILE | | |
| 0x100B | SELECT BLE OUT | | |
| 0x100C | GET BLE STATUS | ✔ | 239 octets structurés : compteur croissant, adresse propre, adresse du pair, blocs par profil (H). Interrogée toutes les 5 à 6 s sur le Left. |
| 0x100D | GET DONGLE ADDR | | |
| 0x100E | GET SLOTX ADDR | | |
| 0x100F | GET BLE FW VERSION | ✔ | 1 octet (`02`) |
| 0x1010 | CLEAR ALL SPLIT LINKS | | |

Recoupement (C) : l'adresse BLE du Left (anonymisée ici en `aa bb cc dd ee 01`) est égale à la PAIR ADDRESS du Right. L'inverse est vrai aussi : l'adresse BLE du Right (anonymisée en `aa bb cc dd ee 02`) est égale à la PAIR ADDRESS du Left. Autrement dit, la PAIR ADDRESS d'une moitié est l'adresse BLE de l'autre.

### 6.4 MODULES (0xDE)

| CMD | Nom | Capt. | Réponse DATA (capture) |
|---|---|---|---|
| 0x1001 | SEND HANDSHAKE | ✔ | 2 octets : `01 40` (Left) ou `01 11` (Right). (H) module présent + identifiant du module. Réponse en environ 100 ms. |
| 0x1002 | MODULE DETECT | | |
| 0x1003 | CHECK HANDSHAKE | | Non implémentée côté NayaCore (G) |
| 0x1005 | MODULE FWUP | | |
| 0x1006 | RESET MODULE | | |
| 0x1007 | GET ADDRESS | | |
| 0x1008 | GET MODULE FW VERSION | ✔ | 6 octets : `40 00 00 02 03 03` (Left) ou `11 00 00 02 03 03` (Right). (H) identifiant du module, 2 octets inconnus, puis la version 2.3.3. |
| 0x1009 | GET BATTERY | | |
| 0x100A | MODULE FILE FW VERSION | | |
| 0x100B | GET PRECISE BATTERY LEVEL | ✔ | 3 octets, par ex. `10 36 00` ou `10 9f 00`. (H) mV big-endian + 1 octet. Le Left a aussi renvoyé `10 0f 00` et `10 1c 00`. |

### 6.5 SPIFLASH (0xFA), POWER (0xEE), LED (0xED)

| TYPE | CMD | Nom | Capt. |
|---|---|---|---|
| FA | 0x1001 | TEST FLASH | ✔ |
| FA | 0x1002 | FORMAT PARTITION | |
| FA | 0x1006 | ERASE CHIP | |
| EE | 0x10AE | MCU BOOT RESET | |
| EE | 0x10BE | DFU RESET | |
| EE | 0x10CE | NORMAL RESET | |
| ED | 0x1003 à 0x1014 | LEDs ON, LEDs OFF, TOGGLE LEDs, LEDs INCREMENT, LEDs DECREMENT, LED ADJUST BRIGHTNESS, LEDs RED, LEDs GREEN, LEDs BLUE, LEDs WHITE, LEDs EFFECT CYCLE, LEDs HUE SATURATION, LEDs HALT, LEDs RESUME, SELECT LEDs EFFECT, SET SCANMODE PWM, SET LED MAX BRIGHTNESS, SET LED LAYER OVERRIDE (dans l'ordre des codes) | |
| ED | 0x1050 | LEDs RGB BRIGHTNESS | |
| ED | 0x10D1 | FORCE LEDs ON | |
| ED | 0x10D2 | FORCE LEDs OFF | |

**Réponse à TEST FLASH** (C, recoupée avec le journal) :

- Les deux premiers octets concernent la partition Slot1 : `[statut][?]`.
- Viennent ensuite des blocs de 6 octets par partition, dans l'ordre Layout (NVS), Log, Reserve, Setting, M_Firmware.
- Un bloc contient `[statut][RC open][RC mount][RC file open][RC file read][RC file write]`.
- Statuts : 0 = Not Detected, 1 = Detected, 3 = Mounted.
- Le Left renvoie 5 blocs (32 octets) ; le Right en renvoie 3 (20 octets), avec Layout au statut 0.

Délais d'attente : 20 s pour SPIFLASH, 11,5 s pour POWER (G).

**Commandes LED (0xED).** Aucune n'apparaît dans les captures (C). Leur DATA commence par un octet « cible », puis viennent les arguments (G) : un pas ou une luminosité ≤ 100 pour 0x1006 à 0x1008 ; `[H hi][H lo][S]` pour HUE SATURATION, H big-endian ≤ 360 et S ≤ 100 ; un effet pour SELECT LEDs EFFECT. NayaCore ne construit jamais SELECT LEDs EFFECT de lui-même (G) ; l'effet d'une couche passe par la liste des couches (§9.1), pas par 0xED.

- **SET SCANMODE PWM (0x1012), SET LED MAX BRIGHTNESS (0x1013), SET LED LAYER OVERRIDE (0x1014) ne sont jamais envoyées par NayaCore 6.11.0** (G). Le flash les prévoit en fin de séquence (§10.2), mais seulement si une table de versions minimales les déclare prises en charge. Cette table ne connaît, pour 0xED, que 0x1003 à 0x1011, 0x1050, 0x10D1 et 0x10D2. Les trois commandes sont donc toujours écartées.
- Leurs valeurs viennent des réglages du profil, table `settings` de la base (G) : PWM scanmode, luminosité maximale, led_layer_override. La table est vide dans la base actuelle (B). Arguments prévus : `FF` puis la valeur (G) ; ce format de DATA reste (H).
- Deux défauts de NayaCore, sans effet tant que ces commandes ne partent pas (G) : la luminosité maximale est convertie en texte décimal puis relue en hexadécimal (100 donnerait `01 00`, 50 donnerait 0x50 = 80) ; led_layer_override n'est vrai que si la base contient « on », alors que l'interface n'écrit que « until_keyboard_restart » ou « until_layer_change » (G+U).

## 7. Séquence d'initialisation

### 7.1 Détection (« broker »), un port à la fois

Sources : (C) pour la capture de 12:57:33 à 12:57:35, (G) pour la logique de détection, (J) pour le repli texte observé dans le journal de 12:10:45.

1. « Pre-checking buffer state » (J) : NayaCore lit ce qui traîne sur le port.
2. **MEDIA ID REQUEST.** NayaCore envoie la trame figée `aa 00 5X 00 fe 03 10 01 00 11 04`. X vaut 0 ou 1 selon le type de moitié, que NayaCore connaît déjà, sans doute par l'énumération USB (H).
3. La moitié est reconnue si le tampon contient exactement l'écho `aa 5X 00 00 fe 03 10 01 00 11 04`. Le côté se lit dans l'octet SRC. Le journal affiche alors « ProtocolCDC Left detected on port COM33 » (J).
4. **GET FW VERSION.** NayaCore envoie `aa 00 5X 00 fe 03 10 02 00 12 04`. La réponse attendue commence par `aa 5X 00 00 fe 07 10` et fait 15 octets. Les octets 9 à 12 donnent la version. Aucune version minimale n'est vérifiée à cet endroit (G).
5. Attentes : jusqu'à 3 réémissions des trames binaires (G). Le journal de 12:10:45 (J) montre un minuteur de détection d'environ 4 s (« Starting detection timer » à 12:10:46,9, « No protocol response received » à 12:10:50,9) avant le passage au repli texte.
6. **Repli texte, si aucune réponse binaire** (G+J). Le port est alors interrogé comme une console « SystemCDC », en ASCII. Ce repli a été réellement exécuté et journalisé le 25/11 à 12:10:45 (J), mais jamais capturé avec strace. Délais observés dans le journal :
   - 0,5 s après la fin du minuteur : envoi de `\r\n` (« Sending newline to empty Create buffer ») ;
   - 0,5 s plus tard : envoi de `fwvchk\r\n` ;
   - environ 2,5 s plus tard : envoi de **`keyboard_mode_release_toggle\r\n`**. Le journal la nomme « keyboard mode toggle » ; le texte exact vient de (G). C'est une commande texte et non une trame ;
   - environ 2,5 s plus tard : nouvel envoi de `fwvchk\r\n` ;
   - environ 2,5 s plus tard, faute de réponse : « Detection failed or completed with errors », puis « Broker failed to detect port type ».

   Contexte de cette session : le journal précédent (12:03:01) se termine à 12:10:30 sur des délais dépassés, sans arrêt propre (J). D'après l'opérateur (ni capture ni journal), NayaCore avait été arrêté brutalement et avait laissé le clavier dans un état incohérent, rétabli ensuite en éteignant puis rallumant le Left.
   
   (G) Une réponse texte contenant « Protocol » signale un ProtocolCDC périmé : NayaCore ferme le port (« Outdated ProtocolCDC detected »). Une réponse binaire `aa 5X 00 00 fe … 04` mal formée donne le diagnostic « DEFECTIVE ». Les expressions régulières qui reconnaissent les variantes SystemCDC n'ont pas été retrouvées.
7. Une fois la détection réussie, le port est fermé puis rouvert par le worker ProtocolCDC définitif (C : fd 78/81 → 92/97).

### 7.2 Session, une fois les ports rouverts (C)

Observée de 12:57:38 à 12:57:50 :

1. Left : TEST FLASH.
2. Left : BLE GET BLE ADDRESS, GET PAIR ADDRESS, GET BLE NAME, GET BLE FW VERSION, GET BLE STATUS.
3. Left : **lecture du profil** (§8) : READ LAYER LIST, READ LAYER DATA ×3, READ MODULE CONFIG LIST, READ MODULE CONFIG DATA ×4, READ LED MAP DATA ×3, puis SYSTEM GET ACTIVITY TIMEOUTS.
4. Left : MODULES SEND HANDSHAKE, GET MODULE FW VERSION, GET PRECISE BATTERY LEVEL. SYSTEM GET KB BATTERY LEVEL.
5. Right : TEST FLASH, GET BLE ADDRESS, GET PAIR ADDRESS, GET BLE FW VERSION, puis les mêmes commandes MODULES et batterie.
6. **Interrogations périodiques**, environ 5 à 10 s, sur les deux moitiés :
   - BLE GET BLE STATUS, sur le Left seulement ;
   - MODULES SEND HANDSHAKE, GET MODULE FW VERSION, GET PRECISE BATTERY LEVEL ;
   - SYSTEM GET KB BATTERY LEVEL.

**Le profil (keymap) n'est lu et écrit que sur le Left** (C pour la lecture et pour l'écriture ; J : « FlashKeymapToBoard for 1 devices », appareil Left). Le Right n'en reçoit aucune commande REMAP, ni SET ACTIVITY TIMEOUTS ; pendant un flash, il continue de recevoir les interrogations périodiques sur son propre port.

## 8. Lecture du profil

L'ordre est confirmé par la capture (C) et le journal de 12:57:30 (J) :

1. **READ LAYER LIST**, journal « Read layer list data for 3 layers ».
2. **READ LAYER DATA** pour chaque couche, journal « Read (74) keys for layer: n ».
3. **READ MODULE CONFIG LIST**, journal « … for 4 modules ».
4. **READ MODULE CONFIG DATA** pour chaque config.
5. **READ LED MAP DATA** pour chaque couche. Le journal affiche une seconde fois « Reading data for 3 layer indices ».

La commande `python3 -I scripts/decode-capture.py --keymap <capture>` réassemble et découpe ces flux.

## 9. Formats des données REMAP

### 9.1 Liste des couches (C, G)

DATA = `00`, suivi d'entrées `[index][b1][b2][lenNom][nom × lenNom]`.

- En capture, chaque entrée est `[i] [i] [effet] 10 [UUID de 16 octets]` (C) ; l'effet vaut 00 sauf pendant les essais du 30/11. Le « nom » est l'UUID de la couche dans NayaFlow, en octets bruts : par exemple `00000000-0000-4000-8000-000000000001` (valeur fictive) = « QWERTY », la couche 0 (B).
- **b1 = `order_id`** de la couche dans la base (G). La clé de l'entrée est aussi `order_id` : NayaCore écrit donc toujours b0 = b1 (G), ce que montrent toutes les captures (C). Ce n'est pas un drapeau DISABLED/TRANSPARENT propre à la couche, comme on l'avait supposé.
- **b2 = effet LED de la couche** (C+G+U) :

| b2 | Effet | `animation_id` en base | Vu au clavier (C+U, 30/11) |
|---|---|---|---|
| `00` | Solid | `solid`, NULL, vide ou inconnu | Couleur fixe de la carte LED |
| `01` | Breathe | `breathe` | La luminosité de chaque touche monte et descend |
| `02` | Spectrum | `spectrum` | Toutes les touches changent de couleur ensemble, au fil du temps |
| `03` | Swirl | `swirl` | Arc-en-ciel qui défile |

- Source de la valeur (G+U) : la colonne texte `layers.animation_id`, que l'interface remplit en minuscules. NayaCore la compare sans tenir compte de la casse. Toute autre valeur donne 0, sans message. Si la colonne manque (base ancienne), le journal affiche « No animation_id found in the layers table. Defaulting to SOLID. » ; une valeur NULL ne produit aucun message (G).
- Preuve (C+J+U) : capture du 30/11 (§10.1). La couche 2 passe en Breathe, Spectrum, Swirl puis Solid, avec un flash à chaque fois. Chaque flash écrit une seule entrée, b2 = 01, 02, 03 puis 00. La relecture renvoie le même b2, et le journal ne signale aucun écart. L'effet change au clavier à chaque flash.
- Cette numérotation est celle de l'énumération des effets de ZMK amont (SOLID 0, BREATHE 1, SPECTRUM 2, SWIRL 3). La table des actions de touche de NayaCore l'inverse pour Swirl et Spectrum (§9.3).
- Aucun autre paramètre d'effet par couche : ni vitesse, ni luminosité, ni couleur d'effet (G). La couleur passe par la carte LED (§9.6) ; vitesse et luminosité, par les actions de touche LED (§9.3).
- Au plus 30 couches (index ≤ 0x1D) (G).

### 9.2 Données de couche : flux d'enregistrements (C, G)

Le flux réassemblé est une suite d'enregistrements :

```
[index de touche : 1] [TYPE : 1] [LEN : 1] [DONNÉES : LEN]
```

**Index 0x00 à 0x49 (74 touches).** Ils correspondent directement à `keys.position_id` de la base NayaFlow (C+B : les TYPE des 222 enregistrements des 3 couches concordent avec `key_bindings.action_type`).

**Index 0x4A à 0x51 : emplacements de modules.** Ce n'est **pas** du TLV : chaque enregistrement fait 3 octets, `[index][valeur][00]` (C, G).

- Valeur 1 à 3 : index de config de module (§9.4). Dans l'ordre (C+B, recoupé avec `module_config_bindings`) :
  - 0x4A et 0x4B : touch, gauche et droite ;
  - 0x4C et 0x4D : track ;
  - 0x4E et 0x4F : tune ;
  - 0x50 et 0x51 : inutilisés.
- Valeur 0x00 : aucun module, sur la couche de base.
- Valeur **0x78** : non assigné sur une couche non-base. (H) hériter, comme une touche transparente.

**Index 0x52 à 0x9B : second jeu d'emplacements** de la touche `index − 0x52`, pour double-tap et tap-hold (G). En capture, seule la couche 2 les contient, tous à `07 00` (none). Les couches 0 et 1 s'arrêtent à 0x51.

**Sous-emplacements d'une touche et les deux enregistrements** (G : NayaCore `Key::serializeBindingData`, FUN_140371770 ; table des sous-emplacements FUN_1401669d0). Une touche k (0x00 à 0x49) a quatre sous-emplacements : tap (0), hold (1), double_tap (2) et tap_hold (3). L'enregistrement k porte la paire (tap, hold) ; l'enregistrement 0x52 + k porte la paire (double_tap, tap_hold). Chaque paire se sérialise de la même façon :

- deux actions : hold_tap, TYPE 0x03 LEN 0x15 (§9.3), côté hold puis côté tap ;
- une action : son enregistrement simple ;
- aucune : l'enregistrement k vaut `07 00` (none), ou `0e 00` (trans) sur une couche autre que la base, comme aujourd'hui ; l'enregistrement 0x52 + k vaut `07 00`, soit « pas de double tap ».

Si la touche a un double_tap ou un tap_hold, **les deux** sorties (enregistrement k et enregistrement 0x52 + k) sont enveloppées dans un TYPE 0x10 (§9.3). Sans l'un ni l'autre, l'enregistrement k reste simple.

Le chemin d'écriture complète de NayaCore n'émet jamais 0x52 ni au-delà : sa boucle (FUN_1402fda70) s'arrête à 0x51. Le second jeu tout à `07 00` vu sur la couche 2, ajouté à la couche 0 le 30/11/2026 et à la couche 1 avant le 01/12/2026 (ci-dessous), est donc rempli par le firmware.

**Double tap vérifié sur le clavier** (C, firmware 0.3.41.0, 30/11/2026, écrit par naya-create-web). Sur la couche 0, un WRITE LAYER DATA (0x1004) a porté la touche k enveloppée, `k 10 07 c8 00 01 35 00 07 00` (tap : usage 0x35, accent grave), et son enregistrement du second jeu `(52+k) 10 07 c8 00 01 05 00 07 00` (double tap : usage 0x05, b), tous deux avec le délai de 200 ms. L'écriture a été acquittée et la relecture correspondait à la cible. Au clavier :

- un appui donne l'action du tap, une fois le délai (environ 200 ms) écoulé ;
- deux appuis rapides donnent l'action du double tap ;
- maintenir la touche répète automatiquement l'action du tap (appuis simples répétés).

**Vérifié aussi sur la couche 1, avec un tap transparent** (C, firmware 0.3.41.0, 01/12/2026, écrit par naya-create-web). L'enregistrement k était une enveloppe 0x10 autour d'un trans interne (`0e`), et l'enregistrement 0x52 + k une enveloppe 0x10 autour d'une touche chiffre. Des doubles appuis répétés ont bien tapé le chiffre. Une enveloppe autour d'un trans est donc vérifiée, de même qu'un double tap hors de la couche 0.

La trame du second jeu est celle prévue par le code décompilé (§9.3, exemple « double tap b »), octet pour octet. Le côté tap_hold de l'enregistrement 0x52 + k vient du code décompilé (G) et a été **vérifié au clavier le 01/12/2026** (C, firmware 0.3.41.0, écrit par naya-create-web, format ci-dessous). Un tap_hold seul se sérialiserait exactement comme un double tap (enregistrement simple en 0x52 + k), le firmware ne pourrait donc pas les distinguer ; naya-create-web n'écrit donc un tap_hold qu'avec un double tap, sous forme de paire hold_tap : côté maintien = tap_hold (MO d'une couche existante, ou une touche modificatrice `[E0..E7] 00 07 00`, ou toute autre touche ou un raccourci : une lettre vérifiée en tap_hold le 01/12/2026, §9.3), côté tap = double_tap (une touche sans modificateur), flavour 0, dans l'enveloppe 0x10 avec le délai de la touche (même valeur dans l'enveloppe et dans le hold_tap, et sur l'enregistrement k). Exemple, touche k = accent grave avec double tap b et tap_hold LSHIFT, 200 ms : enregistrement k inchangé `k 10 07 c8 00 01 35 00 07 00`, enregistrement `(52+k) 10 18 c8 00 03 01 01 00 c8 00 e1 00 07 00 00 00 00 00 05 00 07 00 00 00 00 00`. Comportement constaté (C, 01/12/2026) : un appui, puis un second appui maintenu, active l'action du tap_hold ; l'action se déclenche au relâchement (constaté, pas mesuré). naya-create-web n'écrit que sur une couche dont la lecture contient déjà 0x52 + k, et n'ajoute jamais d'enregistrement.

**Key_press côté maintien, constaté** (C, firmware 0.3.41.0, 01/12/2026, écrit par naya-create-web). Un key_press d'une lettre côté maintien du hold_tap de l'enregistrement k fonctionne : maintenir la touche envoie la lettre, qui se répète automatiquement pendant le maintien. Avec un double tap et sans tap_hold sur la même touche, maintenir le second appui répète la touche du double tap ; maintenir un appui simple répète l'action du maintien. Un raccourci avec modificateurs côté maintien, et une lettre en tap_hold (côté maintien de la paire du second jeu), fonctionnent aussi. naya-create-web ne marque plus ces maintiens de touche comme expérimentaux (§9.3).

**Le clavier remplit ce jeu de lui-même** (C, firmware 0.3.41.0, 30/11/2026, écrit par naya-create-web ; NayaCore ne l'émet jamais, voir ci-dessus). Un WRITE LAYER DATA (0x1004) pour la couche 0 avec un seul enregistrement, `49 0d 04 01 00 00 00` (touche 0x49 → toggle_layer 1), a été accusé. La relecture de la couche 0 contenait ensuite tous les enregistrements précédents inchangés, la touche 0x49 mise à jour, et 74 nouveaux enregistrements 0x52 à 0x9B, chacun à `07 00` (none). Avant l'écriture, la couche 0 s'arrêtait à 0x51. La couche 1 a été remplie de la même façon (C, 01/12/2026) : elle n'avait d'abord aucun enregistrement 0x52 à 0x9B, et les contenait, tous à `07 00`, après une écriture antérieure de naya-create-web sur la couche 1. Le remplissage n'est donc propre ni à la couche 0 ni à l'action toggle_layer. On ne sait toujours pas si toute écriture de couche le déclenche. L'écriture elle-même a fonctionné : un appui active la couche 1, le suivant la désactive. naya-create-web accepte exactement cet ajout dans sa vérification après écriture (enregistrements 0x52 à 0x9B absents du profil visé, tous à `07 00` ; tout le reste comparé octet pour octet) et garde la relecture, avec eux, comme nouvelle référence.

### 9.3 Codes d'action (TYPE d'un enregistrement)

Ce sont les « behaviours » ZMK de NayaCore (G : initialiseur de la table et fonctions de sérialisation). Les paramètres sont `param1` (u32 LE) puis, si LEN = 8, `param2` (u32 LE, signé pour la souris).

| TYPE | Behaviour | LEN | Paramètres | Action NayaFlow | Source |
|---|---|---|---|---|---|
| 0x00 | bluetooth | 8 | p1 = sous-commande, p2 = argument : `3,n` = BT_DEVICE_n (n = 1 à 4), `0,0` = BT_CLEAR | `bluetooth` | C+B (valeurs en capture, noms par la base), G (behaviour) |
| 0x01 | key_press | 4 | usage HID LE16, page HID (0x07 clavier, 0x0C consumer), masque de modificateurs | `key`, `modifier` (usages 0xE0 à 0xE7), `shortcut_alias`, `combo` | C, G |
| 0x02 | macro | | Jamais émis : NayaCore le remplace par 0x07 | `macro` | G |
| 0x03 | hold_tap (« mod_tap ») | 21 | Voir ci-dessous | `layer_polite_hold` en hold avec une touche en tap ; toute liaison en hold (G), par exemple `modifier` | C, G ; hold key_press : C (30/11/2026, écrit par naya-create-web), G ; hold key_press autre qu'une touche modificatrice : C (01/12/2026, écrit par naya-create-web), G |
| 0x04 | grave_escape | | Jamais émis | | G |
| 0x05 | mo | 4 | p1 = index de couche | `layer_polite_hold` en press (MO_LAYER_<uuid>) | C, G |
| 0x06 | naya_integrations | 4 | p1 : `0x191` = MODULE_FORCE_CHARGING | `naya` | C+B (valeur en capture, nom par la base), G (behaviour) |
| 0x07 | none | 0 | — | `none` / DISABLE, ou touche non définie sur la couche de base | C, G |
| 0x08 | outputs | 4 | p1 : 1 = USB_DEVICE, 2 = BT_OUT | `out` | C+B (valeurs 1 et 2 en capture, couche 2, touches 0x30 et 0x2F ; noms par la base) |
| 0x09 | rgb_ug | 8 | Voir ci-dessous | `LED` | C, G |
| 0x0A | sticky_key | | Jamais émis | | G |
| 0x0B | sticky_layer | 4 | p1 = couche | `layer_polite_oneshot` | G ; vérifié au clavier le 30/11/2026 (C, écrit par naya-create-web, firmware 0.3.41.0 : couche pour une touche, seule la touche suivante vient de la couche cible) |
| 0x0C | to_layer | 4 | p1 = couche | `layer_rude_toggle` | G ; vérifié au clavier le 30/11/2026 (C, écrit par naya-create-web, firmware 0.3.41.0 : le clavier reste sur la couche cible) |
| 0x0D | toggle_layer | 4 | p1 = couche | `layer_polite_toggle` | G ; vérifié au clavier le 30/11/2026 (C, écrit par naya-create-web : `49 0d 04 01 00 00 00` sur la couche 0, un appui active la couche 1, le suivant la désactive ; voir §9.2 pour le second jeu d'emplacements ajouté lors de cette écriture) |
| 0x0E | trans | 0 | — | Transparent, ou touche non définie sur une couche non-base : une liaison supprimée dans NayaFlow est écrite ainsi (C+B+J, §10.5) | C, G |
| 0x0F | mouse | 8 | p1 = sous-type, p2 = valeur signée : 0 X, 1 Y, 2 position statique, 3 boutons (masque 1/2/4/8/0x10 = M1 à M5), 4 molette verticale (+ = haut), 5 et 7 défilement statique, 6 molette horizontale (+ = droite), 8 zoom | `mouse`, `value` (modules) | C (0, 1, 3, 4, 6), G. Bouton M2 = `03 00 00 00 02 00 00 00`, écrit sur une touche (C+J, §10.5) |
| 0x10 | enveloppe double tap | 3 + LEN interne | Délai (tapping term, u16 LE), puis l'enregistrement interne sans son octet LEN (voir ci-dessous) | Touche avec un `double_tap` ou un `tap_hold` (§9.2) | G (FUN_140371770) ; vérifié au clavier le 30/11/2026 (C, écrit par naya-create-web : tap et double tap d'une touche de la couche 0, §9.2). Le côté tap_hold (un hold_tap dans l'enveloppe de 0x52 + k) vérifié le 01/12/2026 (C, écrit par naya-create-web, §9.2) |

**Touche HID (TYPE 0x01).** Les 4 octets sont : usage HID sur les octets 0-1 (little-endian), page HID sur l'octet 2, masque de modificateurs sur l'octet 3 (C+G). Les modificateurs sont ceux du HID standard : 0x01 LCTRL, 0x02 LSHIFT, 0x04 LALT, 0x08 LGUI ; 0x10 à 0x80 pour leurs équivalents droits (partie droite d'après la disposition HID standard ; vérifié au clavier le 30/11/2026 : C, écrit par naya-create-web sur une touche simple, firmware 0.3.41.0, chaque bit vu comme ControlRight, ShiftRight, AltRight, MetaRight). Exemples confirmés contre la base (C+B) :

| Octets | Action |
|---|---|
| `29 00 07 00` | ESC |
| `3d 00 07 04` | LALT + F4 |
| `2b 00 07 03` | LCTRL + LSHIFT + TAB |
| `26 00 07 02` | « ( » (9 + LSHIFT) |
| `50 00 07 09` | LGUI + LCTRL + LEFT |
| `e1 00 07 00` | LSHIFT |
| `30 00 0c 00` | C_POWER |
| `e9 00 0c 00` | C_VOL_UP |
| `2c 00 07 01` | LCTRL + SPACE |
| `0e 00 07 03` | LSHIFT + LCTRL + K, action NayaFlow `combo` (C+B+J : écrit au flash de 14:17:57, §10.5). Un combo s'encode exactement comme un raccourci : l'ordre des modificateurs dans NayaFlow ne compte pas |

**Hold-tap (TYPE 0x03, LEN 21 = 0x15)** (C, G) :

| Octets | Contenu |
|---|---|
| 0 | TYPE de l'action « hold » |
| 1 | TYPE de l'action « tap » |
| 2 | Flavour : 0 = hold-preferred (défaut), 1 = balanced, 2 = tap-preferred, 3 = tap-unless-interrupted |
| 3-4 | Tapping term, u16 LE (200 ms par défaut) |
| 5-12 | p1 et p2 de l'action hold |
| 13-20 | p1 et p2 de l'action tap |

Exemple (C), touche 7 de la couche 0 : `05 01 00 c8 00 | 02 00 00 00 00 00 00 00 | 28 00 07 00 00 00 00 00`. Cela se lit : hold = MO couche 2 (« System »), tap = RETURN, 200 ms.

**Délai par touche** (G pour le format, C pour le comportement). NayaCore écrit toujours son tapping term global (table de réglages, 200 ms par défaut, §10.2) dans tous les champs de délai : octets 3-4 d'un hold_tap, et délai d'une enveloppe 0x10 sur l'enregistrement k et sur l'enregistrement 0x52 + k (voir plus bas) ; il n'écrit jamais de valeur par touche. naya-create-web peut écrire un délai **par touche** de 100 à 1000 ms : pour une touche, la même valeur dans tous ses champs de délai (hold_tap, y compris dans une enveloppe 0x10, enveloppe de la touche et enveloppe du second jeu). Le firmware le respecte : vérifié le 01/12/2026 (C, écrit par naya-create-web, firmware 0.3.41.0) sur une touche à double appui réglée à 1000 ms. L'appui simple est sorti après une attente nettement perceptible d'environ 1 s (à peine perceptible à 200 ms) ; dans une trace xev, les appuis simples émis n'ont jamais été à moins d'environ 930 ms d'écart, même en tapant plus vite, et chaque appui émis avait un appui→relâchement court et fixe (environ 50 à 130 ms) produit par le clavier. Vérifié à l'usage, pas mesuré précisément ; un délai de hold_tap autre que 200 n'a pas été essayé seul.

**Hold-tap avec un maintien key_press (« mod-tap »)** (C, G). NayaCore sérialise le côté hold d'un hold-tap comme n'importe quelle liaison (FUN_140372350) : une liaison `modifier` (une touche modificatrice seule) donne un TYPE de hold 0x01 et, en p1, les 4 octets key_press de la touche modificatrice elle-même, `[usage E0..E7] 00 07 00` (LCTRL E0, LSHIFT E1, LALT E2, LGUI E3, RCTRL E4, RSHIFT E5, RALT E6, RGUI E7 ; page 0x07, masque 0x00), p2 = 0. C'est la représentation d'une touche modificatrice simple (par exemple `01 04 e1 00 07 00` pour LSHIFT, tableau ci-dessus). Exemple, tap A avec hold LSHIFT, hold-preferred, 200 ms : `01 01 00 c8 00 | e1 00 07 00 00 00 00 00 | 04 00 07 00 00 00 00 00`. Jamais vu dans une capture de NayaFlow. **Vérifié sur le clavier le 30/11/2026** (C, écrit par naya-create-web, firmware 0.3.41.0) : l'appui court donne la touche, l'appui long le modificateur, avec les modificateurs gauches et droits ; relu identique. naya-create-web l'écrit sous cette seule forme (usage du hold E0..E7, page 07, masque 00, p2 = 0 ; flavour 0, délai de 200 ms par défaut ou délai par touche de 100 à 1000 ms (voir plus haut), tap = une touche sans modificateur).

**Hold-tap avec un autre maintien key_press (« maintien touche »)** (C, G ; écrit par naya-create-web, **vérifié au clavier le 01/12/2026**, firmware 0.3.41.0). Même sérialisation que le mod-tap, avec côté hold les 4 octets d'une touche simple quelconque : `[usage LE16] [page] [masque]`, page clavier (0x07) avec n'importe quel usage accepté sur une touche simple et n'importe quel masque de modificateurs de 0x00 à 0xFF (modificateurs gauches et droits), ou page consumer (0x0C) avec masque 0x00 ; p2 = 0. Mêmes règles de flavour (0), de délai (100 à 1000 ms, 200 par défaut) et de tap que ci-dessus. Exemple, tap K avec hold Ctrl+Alt+K (LCTRL 0x01 | LALT 0x04 = 0x05), 200 ms : `03 15 01 01 00 c8 00 | 0e 00 07 05 00 00 00 00 | 0e 00 07 00 00 00 00 00`. Comportement constaté (C, 01/12/2026) : une lettre côté maintien et un raccourci avec modificateurs côté maintien fonctionnent, ainsi qu'une lettre en tap_hold (§9.2) ; la touche du maintien se répète automatiquement pendant le maintien (une lettre se répète). Avec un double tap et sans tap_hold sur la même touche, maintenir le second appui répète la touche du double tap ; maintenir un appui simple répète l'action du maintien. Une touche média (consumer) côté maintien n'a pas été essayée. Les formes vérifiées (MO, une touche modificatrice seule `[E0..E7] 00 07 00`) ne changent pas ; une touche modificatrice avec un masque non nul est un maintien touche. naya-create-web ne marque plus le maintien touche comme expérimental (il le faisait jusqu'à cette vérification). Un usage inconnu des tables, une touche consumer avec un masque, un p2 non nul ou un TYPE de hold autre que MO et key_press (souris, LED, TO, TG, OSL…) restent refusés.

**LED (TYPE 0x09)** : p1 = opération, p2 = argument. Table complète des actions LED de NayaCore (G : table lue dans le binaire). Les lignes marquées ✔ ont aussi été relevées en capture contre la base (C+B), sur des touches ou dans des valeurs combinées de modules.

| Action NayaFlow | p1 | p2 | Capt. |
|---|---|---|---|
| LED_EFFECT_ON_OFF | 0x00 | 0 | ✔ |
| LED_BRIGHTNESS_UP | 0x07 | 0 | ✔ |
| LED_BRIGHTNESS_DOWN | 0x08 | 0 | ✔ |
| LED_SPEED_UP | 0x09 | 0 | ✔ |
| LED_SPEED_DOWN | 0x0A | 0 | ✔ |
| LED_EFFECT (effet suivant) | 0x0B | 0 | ✔ |
| LED_SOLID, LED_BREATHE, LED_SWIRL, LED_SPEC (sélection d'effet) | 0x0D | 0, 1, 2, 3 | ✔ |
| LED_COLOR_RED | 0x0F | `0x00006464` : H 0, S 100, V 100 | ✔ |
| LED_COLOR_ORANGE | 0x0F | `0x001E6464` : H 30 | |
| LED_COLOR_YELLOW | 0x0F | `0x003C6464` : H 60 | |
| LED_COLOR_GREEN | 0x0F | `0x00786464` : H 120 | ✔ |
| LED_COLOR_CYAN | 0x0F | `0x00B46464` : H 180 | |
| LED_COLOR_BLUE | 0x0F | `0x00F06464` : H 240 | ✔ |
| LED_COLOR_MAGENTA | 0x0F | `0x010E6464` : H 270 | |
| LED_COLOR_PINK | 0x0F | `0x012C6464` : H 300 | |
| LED_COLOR_WHITE | 0x0F | `0x00000064` : S 0, V 100 | ✔ |

- **Couleur (p1 = 0x0F).** Les octets de p2, dans l'ordre de la trame (little-endian), sont `[V][S][H lo][H hi]` (G). WHITE, écrit `64 00 00 00`, le prouve : pour le blanc, S = 0, donc l'octet 0 est V. Cet ordre n'est pas celui de la carte LED (§9.6), qui commence par H et ne porte pas V.
- MAGENTA vaut 270° dans la table de NayaCore, et non 300° comme on l'attendrait (G : valeur lue ; jamais capturée). PINK vaut 300°.
- **Sélection d'effet (p1 = 0x0D) : SWIRL et SPEC inversés.** NayaCore écrit LED_SWIRL avec p2 = 2 et LED_SPEC avec p2 = 3 (G, C+B). Or le firmware numérote les effets Solid 0, Breathe 1, Spectrum 2, Swirl 3 : c'est prouvé pour l'effet de couche (C+U, §9.1), et c'est aussi l'ordre de ZMK, dont p1 0x0D est la commande « effet » (RGB_EFS_CMD = 13). Une touche « LED_SWIRL » donnerait donc Spectrum, et « LED_SPEC » donnerait Swirl (H : non testé au clavier). Un outil tiers devrait donc écrire p2 = 3 pour Swirl et p2 = 2 pour Spectrum (H).
- Il n'existe pas de LED_TOGGLE : le basculement est LED_EFFECT_ON_OFF (G : la chaîne est absente du binaire).
- Les p1 0x01 à 0x06, 0x0C et 0x0E ne sont pas utilisés par NayaCore (G). (H) Par analogie avec RGB_UG de ZMK, le firmware les gère peut-être.

**Enveloppe double tap (TYPE 0x10)** (G ; vérifiée au clavier le 30/11/2026, C, écrite par naya-create-web, §9.2 ; le côté tap_hold vérifié le 01/12/2026, C, écrit par naya-create-web) :

```
[index] 10 [LEN] [délai u16 LE] [TYPE interne] [paramètres internes]
```

- L'enregistrement interne est l'encodage simple de la paire (§9.2) sans son octet LEN : LEN = 2 + 1 + LEN interne.
- Le délai est le tapping term global de NayaCore : 200 ms par défaut, lu dans une table de réglages vide. C'est la même valeur que dans hold_tap. naya-create-web peut écrire à la place un délai par touche (100 à 1000 ms, respecté par le firmware, vérifié le 01/12/2026 ; voir « Délai par touche » plus haut).
- Exemples, avec a = usage 0x04 et b = usage 0x05 (page 07, sans modificateur) :
  - enregistrement k, tap a : `k 10 07 c8 00 01 04 00 07 00` ;
  - enregistrement 0x52 + k, double tap b : `(52+k) 10 07 c8 00 01 05 00 07 00` (écrit et vérifié au clavier, §9.2) ;
  - enregistrement k, tap usage 0x35 (accent grave) : `k 10 07 c8 00 01 35 00 07 00` (écrit et vérifié au clavier avec le précédent, §9.2) ;
  - enregistrement k quand la touche n'a qu'un double tap : `k 10 03 c8 00 07` (none interne) ;
  - hold_tap interne : LEN 0x18 (2 + 1 + 21).
- naya-create-web n'écrit que ces formes :
  - enregistrement k : enveloppe d'une action permise sur une touche simple, de none, de trans (pas sur la couche 0 ; vérifié au clavier le 01/12/2026, §9.2) ou d'un hold_tap permis (hold MO, ou hold d'une touche modificatrice ; EXPÉRIMENTAL : hold d'une touche ou d'un raccourci, §9.3) ;
  - enregistrement 0x52 + k : enveloppe d'une action permise sur une touche simple, ou de none, ou `07 00` pour vider ; ou enveloppe d'un hold_tap = double tap + tap_hold qui respecte exactement les règles du hold_tap de l'enregistrement k (maintien MO d'une couche existante ou une touche modificatrice, ou toute touche ou un raccourci, tap une touche sans modificateur, flavour 0, délai égal à celui de l'enveloppe). Un tap_hold n'est jamais écrit sans double tap. Pas de trans.
  - Les deux enregistrements sont enveloppés, ou aucun.
  - Le délai doit valoir 100 à 1000 ms (200 par défaut), et être le même sur l'enregistrement k, sur l'enregistrement 0x52 + k et dans un hold_tap placé dans l'enregistrement k. Toute modification de la touche les aligne sur le délai de la touche (enregistrement k d'abord).
  - Il n'écrit que sur une couche dont la lecture contient déjà 0x52 + k.

**Codes forcés à none** : WINDOWS_OS, MAC_OS, TUNE_MODE_L/R et SCROLL_DIRECTION_L/R sont émis comme TYPE 0x07 (G).

### 9.4 Liste des configs de modules (C, G)

Même structure que la liste des couches : DATA = `00`, suivi d'entrées `[index][b1][type][lenNom][nom]`. En capture (C ; noms par la base, B) :

| Index | Octets | Contenu |
|---|---|---|
| 0 | `00 00 80 05 00 00 00 00 00` | Config « vide » : type 0x80, nom de 5 octets nuls (H) |
| 1 | `01 01 00 10` + UUID | « Naya Touch Windows », type 0 = TOUCH |
| 2 | `02 02 01 10` + UUID | « Naya Track », type 1 = TRACK |
| 3 | `03 03 02 10` + UUID | « Naya Tune », type 2 = TUNE |

Les types 0, 1 et 2 sont d'abord venus du rapprochement avec la base (B). Ils sont confirmés depuis : le journal préfixe les réglages et les gestes de chaque config par TOUCH, TRACK ou TUNE, et chaque réglage modifié dans NayaFlow est écrit dans la config du type correspondant (C+J, §10.1).

### 9.5 Données d'une config de module (C, G)

Le flux, après l'octet d'index de config, contient 40 enregistrements (index 0x00 à 0x27), au format `[index][TYPE][LEN][données]`. Un index ≥ 0x28 est rejeté par NayaCore (G). La config 0 contient 40 enregistrements `[i] 00 00`.

**Réglages et liaisons se distinguent par l'index, et non par TYPE ou LEN** (G).

- Les premiers index sont des **emplacements de réglages** : 5 pour Touch et Track (0x00 à 0x04), 8 pour Tune (0x00 à 0x07). Le nombre par type vient de la capture (C) ; la règle de classement, de NayaCore (G).
- Un réglage n'est lu que si son TYPE vaut 0x01. Sa valeur est un entier little-endian de LEN octets ; LEN vaut 1 dans toutes les captures (C). NayaCore étend chaque octet en signé : une valeur ≥ 0x80 serait mal relue (G).
- Au-delà des emplacements de réglages, tout enregistrement autre que `00 00` est une **liaison**. `[i] 00 00` est un emplacement vide (C : Touch 0x1F à 0x27, Track et Tune 0x24 à 0x27). Classer par TYPE et LEN prendrait ces emplacements vides pour des liaisons bluetooth (TYPE 0x00).

**Table des réglages.** Les noms d'index forment une table commune aux trois types (G : chaînes du binaire). Le journal les affiche en majuscules, préfixés du type, avec la valeur déjà convertie, par exemple « TUNE:TICK_ANGLE (0x5) = {3} » (J). Les libellés, contrôles, bornes et défauts sont ceux de l'interface (U).

| Index | Nom (G, J) | Libellé dans NayaFlow (U) | Touch | Track | Tune | Valeur écrite | Bornes et défaut de l'interface (U) |
|---|---|---|---|---|---|---|---|
| 0x00 | POINTER_SPEED | Pointer speed | MS-3 | MS-9 | MS-13 | Entier, tel quel | 1 à 100 ; défaut 10 |
| 0x01 | SCROLL_SPEED | Scroll speed | MS-2 | MS-7 | MS-12 | Entier, tel quel | 1 à 100 ; défaut 50 (Touch), 10 (Track, Tune) |
| 0x02 | POINTER_ACCELERATION | Pointer acceleration | MS-4 | MS-8 | MS-14 | Entier, tel quel | 1 à 100 ; défaut 50 |
| 0x03 | POINTER_ACCELERATION_TOGGLE | Pointer acceleration ON/OFF | MS-5 | MS-10 | MS-15 | « on » → 1, « off » → 0 | Interrupteur ; défaut « on » |
| 0x04 | MODE | aucun | — | — | — | Vaut 0 sur les trois configs (C) | Aucun réglage d'interface |
| 0x05 | TICK_ANGLE | Ticks per rotation | | | MS-16 | Angle d'un cran = partie entière de 360 / crans par tour | 5 à 170 crans par tour ; défaut 72 |
| 0x06 | TICK_CURRENT | Set tick strength | | | MS-17 | Entier, tel quel | **0** à 100 ; défaut 75 |
| 0x07 | TICK_TOGGLE | Toggle ticks | | | MS-18 | « on » → 1, « off » → 0 | Interrupteur ; défaut « on » |

Exemple (C) : passer le pointeur du Touch de 1 à 37 et son accélération de 20 à 43 écrit, dans la config 1, `00 01 01 25 02 01 01 2b` (§10.1).

Statut de cette table :

- **Index, noms et valeurs écrites : (C+J)** pour les 15 réglages. La capture du 26/11 (§10.1) modifie chacun d'eux dans NayaFlow : la valeur apparaît à l'index attendu dans l'écriture, dans la relecture et dans le profil journalisé, qui nomme l'index.
- **Lien entre le libellé de l'interface et l'identifiant `MS-n` : (U).** **Lien entre `MS-n` et l'index : (G)**, par la fonction de NayaCore qui ajoute les réglages lus dans la base à une config (désassemblée, hors de l'export Ghidra). Elle n'accepte, par type, que les identifiants de la table ; tout autre identifiant est refusé (« Invalid correlation id for … config »). Il n'existe ni MS-1, ni MS-6, ni MS-11 (G, U).
- Recoupement par la base (B) : l'état final de `module_settings` concorde avec la dernière écriture pour Touch (1, 30, 50, « on ») et Tune (10, 1, 50, « on », 25 crans, 100, « on »), dont les valeurs sont distinctes. Pour Track, la base finale porte 10 pour MS-7 comme pour MS-9 : elle ne départage pas 0x00 et 0x01. Il restait à confirmer que la valeur 41 écrite en 0x00 a bien été saisie dans « Pointer speed » et la valeur 19 écrite en 0x01 dans « Scroll speed ». Le testeur ne s'en souvient pas (26/11) ; dans NayaFlow, le champ « Scroll speed » est affiché avant « Pointer speed ». La chaîne libellé → `MS-n` → index (U+G, la même que pour Touch et Tune, où elle est vérifiée par des valeurs distinctes) donne Pointer speed = 0x00. **Confirmé au toucher le 26/11/2026** : la vitesse du pointeur du Track, réglée depuis naya-create-web (index 0x00), agit bien sur le pointeur.

Conversions :

- **Crans par tour → angle (Tune 0x05).** NayaCore calcule l'angle à partir de la valeur de la base, et le tronque à l'entier (G). La capture le confirme (C+J) : 100 crans donnent `03` (360 / 100 = 3,6 ; un arrondi au plus proche donnerait 4) ; 25 crans donnent `0e` = 14 (14,4) ; 36 crans donnent 10. L'aller-retour n'est pas exact : pour relire, crans ≈ 360 / angle. L'interface prévient d'ailleurs que la valeur peut être arrondie (U). NayaCore n'applique **aucune borne** au nombre de crans (G) : seules les bornes de l'interface (5 à 170, U) le limitent. Une valeur 0 en base donnerait une division par zéro, dont l'octet bas converti vaut 0x00 (G, cas théorique).
- **Interrupteurs** (index 0x03 et Tune 0x07). Ils sont stockés en base sous forme de chaîne « on » ou « off » (B, U) et écrits 1 ou 0 (C+J : « off » écrit `00`, « on » écrit `01`). Seule la chaîne exacte « on » donne 1 ; toute autre valeur, y compris « On », donne 0 (G).
- **Curseurs.** Ils sont stockés en base sous forme de chaîne décimale (B), et la valeur part telle quelle (C). Une chaîne non numérique vaut 0 (G).
- **Seuls les réglages présents dans `module_settings` entrent dans le profil** (J+B). Le journal ne liste que ceux qui ont une ligne en base ; un réglage jamais touché dans NayaFlow n'a pas de ligne, et n'est jamais écrit. Ainsi, aucun réglage Track n'apparaît dans le journal avant la création des lignes Track, juste avant le flash de 11:13:44.
- **NayaCore n'écrit jamais l'index 0x04 (MODE)** (C+J) : aucun identifiant `MS-n` n'y mène (G), et il n'apparaît dans aucune écriture.
- **Bornes.** Celles du tableau sont celles de l'interface (U). Les bornes du firmware ne sont pas connues.

**Liaisons.** Les enregistrements qui suivent les emplacements de réglages sont des liaisons, avec les mêmes TYPE que les touches. Exemples (C) :

- Tune : `08 01 04 2c 00 07 01` = LCTRL + SPACE (tap 1 doigt) ; `22 … 2b 00 07 00` = TAB (rotation horaire) ; `23 … 2b 00 07 02` = LSHIFT + TAB.
- Track : boutons `03/1`, `03/4`, `03/2`, `03/8` pour button_1 à button_4 ; axes `0/±1` et `1/±1`.

Une liaison de module s'écrit exactement comme celle d'une touche (C+J) : affecter F13 au tap 1 doigt du Tune écrit `08 01 04 68 00 07 00` (TYPE 0x01, usage 0x68, page 0x07), et rétablir LCTRL + SPACE réécrit `08 01 04 2c 00 07 01` (§10.1). La page consumer s'écrit de même : `10 01 04 6f 00 0c 00` = C_BRIGHTNESS_INC.

**Gestes confirmés en écriture** (C+J, captures du 26/11, §10.1). Chaque geste modifié dans NayaFlow est écrit à l'index que le journal lui donne, puis relu identique :

| Config | Index (nom du journal) | Geste dans NayaFlow | Écrit (C) |
|---|---|---|---|
| Touch | 0x11 (PINCH_2) | pincer, 2 doigts | `11 01 04 68 00 07 00` (F13) |
| Touch | 0x12 (SPREAD_2) | écarter, 2 doigts | `12 01 04 69 00 07 00` (F14) |
| Touch | 0x19 (TAP_4) | appui, 4 doigts | effacé : `19 07 00` ; rétabli : `19 01 04 2b 00 07 00` |
| Track | 0x0B (BUTTON_1) | maintien du bouton 1 (voir ci-dessous) | `0b 01 04 6a 00 07 00` (F15) |
| Tune | 0x08 (TAP_1) | appui, 1 doigt | `08 01 04 68 00 07 00` (F13) |
| Tune | 0x10 (UP_2) et 0x11 (DOWN_2) | vertical, 2 doigts, combiné « SCROLL_UP − SCROLL_DOWN » | `10 0f 08 04 00 00 00 ff ff ff ff` (SCROLL_DOWN) et `11 0f 08 04 00 00 00 01 00 00 00` (SCROLL_UP) |
| Tune | 0x15 (PINCH_OUT_2) | écarter, 2 doigts | `15 01 04 6c 00 07 00` (F17) |
| Touch | 0x11 et 0x12 | pincer et écarter, 2 doigts, combiné V_VOLUME puis V_LED_BRIGHTNESS | `11 01 04 ea 00 0c 00` (C_VOL_DOWN), `12 01 04 e9 00 0c 00` (C_VOL_UP) ; `11 09 08 08 00 00 00 00 00 00 00` (LED_BRIGHTNESS_DOWN), `12 09 08 07 00 00 00 00 00 00 00` (LED_BRIGHTNESS_UP) |
| Track | 0x09 (ROTATE_CW) et 0x0A (ROTATE_CCW) | rotation, combiné V_MOUSE_HORIZONTAL puis V_MOUSE_VERTICAL | `09 0f 08 00 00 00 00 ff ff ff ff` (MOUSE_LEFT), `0a 0f 08 00 00 00 00 01 00 00 00` (MOUSE_RIGHT) ; `09 0f 08 01 00 00 00 01 00 00 00` (MOUSE_DOWN), `0a 0f 08 01 00 00 00 ff ff ff ff` (MOUSE_UP) |
| Tune | 0x14 (PINCH_IN_2) et 0x15 | pincer et écarter, 2 doigts, combiné V_VOLUME, puis aucune action, puis V_LED_SPEED | `14 01 04 ea 00 0c 00`, `15 01 04 e9 00 0c 00` ; `14 07 00`, `15 07 00` ; `14 09 08 09 00 00 00 00 00 00 00` (LED_SPEED_UP), `15 09 08 0a 00 00 00 00 00 00 00` (LED_SPEED_DOWN) |
| Tune | 0x18 (UP_3) | vers le haut, 3 doigts : C_VOLUME_UP, puis LED_BRIGHTNESS_UP (action LED simple) | `18 01 04 e9 00 0c 00`, puis `18 01 04 00 00 00 00` (touche nulle) |

- **Effacer un geste écrit none (`07 00`)** (C+J), et non `00 00` ni trans : c'est vrai aussi pour un emplacement qui valait déjà `07 00` à l'origine (Touch 0x11 et 0x12, Tune 0x15 au retour). Un emplacement à `07 00` accepte une nouvelle liaison.
- **Gestes à deux sens.** Un geste combiné « A − B » occupe deux index : la 1re action va à l'index bas de la paire que NayaCore associe au geste, la 2e à l'index haut (G). L'écriture le confirme (C) : pour le vertical 2 doigts du Tune (paire 0x10/0x11), SCROLL_UP, 1re action, est écrit en 0x11 et SCROLL_DOWN en 0x10. Les noms du journal (UP_2 en 0x10) ne suivent donc pas le sens de l'action.
  (G) Pour une paire, NayaCore découpe `action_code` sur « - » : 2 segments « A - B » donnent deux touches combo, crochets retirés ; 3 segments « TYPE - A - B », un type commun, pris dans le 1er segment avec sa casse ; 4 segments « TA - TB - A - B », un type par action. Avec 1 segment, ou 5 et plus, rien n'est écrit et rien n'est journalisé.
- **Colonnes `invert`, `direction`, `threshold` et `mode` de `module_bindings`** (G, jamais capturé). NayaCore les sélectionne, mais ne lit par leur nom que `behavior`, `action_code`, `invert` et `action_type`. **`direction`, `threshold` et `mode` n'ont aucun effet** sur les octets écrits. **`invert` ≠ 0 échange les deux actions d'un geste à deux sens** : la 1re va à l'index haut, la 2e à l'index bas. Il est sans effet sur un geste à emplacement simple et sur les boutons du Track. naya-create-web écrit cette paire échangée (son interrupteur « Inverser le sens », sur une valeur combinée : mêmes octets que NayaFlow avec `invert = 1`, les deux moitiés dans la même commande). C'est expérimental : aucune paire inversée n'a été capturée, et son effet au clavier n'est pas encore vérifié (H).
- **Maintien d'un bouton Track : écrasement** (C+J+B). Affecter F15 au « hold » du bouton 1 écrit F15 en 0x0B, l'emplacement BUTTON_1, à la place de l'appui (M1, `0b 0f 08 03 00 00 00 01 00 00 00`), que le journal remplace aussi.
  Cause (G) : NayaCore associe bien un sous-emplacement à chaque geste de bouton (appui 0x000B, maintien 0x010B, double appui 0x020B, appui-maintien 0x030B ; de même pour les boutons 2 à 4, en 0x0C à 0x0E), mais ne le sérialise pas. **L'appui, le maintien, le double appui et l'appui-maintien du bouton n tombent tous sur le même index, 0x0B + (n − 1)**, et chaque liaison lue remplace la précédente : un emplacement ne porte qu'une action. Les lignes de `module_bindings` sont lues sans tri (G) ; leur ordre est en pratique celui de l'insertion (H), d'où le maintien, créé après l'appui, qui l'emporte. NayaCore n'écrit jamais de hold_tap (0x03) dans une config de module (G). (H) Un outil tiers pourrait essayer un hold_tap au format des couches (`0b 03 15 …`) dans l'emplacement d'un bouton, sans garantie que le firmware l'accepte. Le double appui n'a aucun encodage connu. NayaCore refuse le double appui sur Touch et Tune (G : « Encountered unsupported double tap behaviour … »), pas sur Track.
- **Valeurs combinées : catalogue de NayaFlow** (frontendType « value » de `flow-bg-server.exe` ; C pour les valeurs écrites en capture). L'actionCode est « 1re − 2e » ; la 1re action va à l'index bas du geste (règle ci-dessus) :

  | actionId | 1re action | 2e action | Écrit en capture (C) |
  |---|---|---|---|
  | V_SCROLL_VERTICAL | SCROLL_UP `0f 08 04 00 00 00 01 00 00 00` | SCROLL_DOWN `0f 08 04 00 00 00 ff ff ff ff` | Tune vertical 2 doigts ; Track rotation (depuis naya-create-web, 15:07) |
  | V_SCROLL_HORIZONTAL | SCROLL_LEFT `0f 08 06 … ff ff ff ff` | SCROLL_RIGHT `0f 08 06 … 01 00 00 00` | lu seulement |
  | V_MOUSE_VERTICAL | MOUSE_DOWN `0f 08 01 … 01 00 00 00` | MOUSE_UP `0f 08 01 … ff ff ff ff` | Track rotation |
  | V_MOUSE_HORIZONTAL | MOUSE_LEFT `0f 08 00 … ff ff ff ff` | MOUSE_RIGHT `0f 08 00 … 01 00 00 00` | Track rotation |
  | V_VOLUME | C_VOL_DOWN `01 04 ea 00 0c 00` | C_VOL_UP `01 04 e9 00 0c 00` | Touch et Tune pincer/écarter |
  | V_BRIGHTNESS | C_BRIGHTNESS_DEC `01 04 70 00 0c 00` | C_BRIGHTNESS_INC `01 04 6f 00 0c 00` | Tune vertical 2 doigts (retour G4) |
  | V_VERTICAL | DOWN `01 04 51 00 07 00` | UP `01 04 52 00 07 00` | non |
  | V_HORIZONTAL | LEFT `01 04 50 00 07 00` | RIGHT `01 04 4f 00 07 00` | non |
  | V_LED_BRIGHTNESS | LED_BRIGHTNESS_DOWN `09 08 08 00 00 00 00 00 00 00` | LED_BRIGHTNESS_UP `09 08 07 00 00 00 00 00 00 00` | Touch pincer/écarter |
  | V_LED_SPEED | LED_SPEED_UP `09 08 09 00 00 00 00 00 00 00` | LED_SPEED_DOWN `09 08 0a 00 00 00 00 00 00 00` | Tune pincer/écarter |

  Une valeur combinée LED s'écrit en rgb_ug (TYPE 0x09), comme une touche LED dans une couche (C, `strace-led.txt`). Les pincer/écarter à 2 doigts du Touch (paire 0x11/0x12) et du Tune (paire 0x14/0x15) acceptent une valeur combinée (C, `strace-gestes2.txt`).
- **Valeurs combinées sur la molette du Tune (0x22/0x23) : écrites par naya-create-web, non vérifiées** (H). Aucune capture ni lecture ne montre de valeur combinée sur la molette ; on n'y a vu qu'une touche par sens (par exemple TAB `01 04 2b 00 07 00` en 0x22 et Maj+TAB `01 04 2b 00 07 02` en 0x23). naya-create-web y propose pourtant tout le catalogue, marqué expérimental, les deux moitiés dans la même commande, dans un sens ou dans l'autre (comme `invert`, ci-dessus). Son orientation est une convention, pas une observation : la 1re action va en 0x23 (COUNTER_CLOCKWISE_ROTATE), la 2e en 0x22 (CLOCKWISE_ROTATE), d'après l'index de la paire de la molette dans la table des emplacements. V_SCROLL_VERTICAL écrit ainsi `23 0f 08 04 00 00 00 01 00 00 00` (sens antihoraire = SCROLL_UP) et `22 0f 08 04 00 00 00 ff ff ff ff` (sens horaire = SCROLL_DOWN). La rotation du Track est l'inverse (1re action en 0x09, ROTATE_CW). À vérifier au clavier : que la molette exécute bien une valeur combinée, et dans quel sens.
- **Pincer à 2 doigts du Tune (0x14) : seulement en valeur combinée** (C+J+G). Affecté seul (F16), le pincer n'est écrit nulle part : seul l'écarter l'est, en 0x15 (capture des gestes). NayaCore associe au pincer seul (`pinch:tune:2_fingers`) la même valeur qu'au geste combiné « pincer et écarter » (`pinch&spread:tune:2_fingers` = 0x1514), et non un emplacement simple comme pour l'écarter (G : valeur lue). Ce serait une coquille pour 0x1414 : le Touch a `pinch` = 0x1111 et `spread` = 0x1212, le Tune `spread` = 0x1515 (H, très probable). Les deux octets de 0x1514 diffèrent : le geste est donc traité comme une paire, et une touche seule (F16, un seul segment) n'y produit rien, sans message (G). C'est ce que montre la capture. Un outil tiers peut écrire une liaison simple directement en 0x14 (H : cet index accepte une liaison en valeur combinée, C). En valeur combinée, en revanche, 0x14 est écrit avec 0x15 dans la même commande : V_VOLUME (`14 01 04 ea 00 0c 00`, `15 01 04 e9 00 0c 00`), puis aucune action sur les deux (`14 07 00`, `15 07 00`), puis V_LED_SPEED (C, `strace-gestes2.txt` et `strace-led.txt`). Sur le Touch, le pincer a son propre emplacement et s'écrit aussi seul, en 0x11.
- **Modificateur entre crochets non transmis** (C+J+B). Au retour, l'appui à 4 doigts du Touch est stocké en base et journalisé « [LALT] + TAB », mais écrit `2b 00 07 00` : TAB seul, sans modificateur. Le Touch portait à l'origine `2b 00 07 08` (LGUI + TAB). Cause (G) : sur un emplacement simple, NayaCore découpe le code sur « + » et cherche chaque modificateur dans sa table, dont les clés sont `LALT`, `LCTRL`… sans crochets. « [LALT] » n'y est pas trouvé et compte pour 0 : le modificateur est perdu. Seul le traitement des gestes à deux sens retire les crochets.
- **Action LED simple dans un module** (C+B+J). Les gestes Tune 0x18 et 0x19 (UP_3, DOWN_3) portent LED_BRIGHTNESS_UP et LED_BRIGHTNESS_DOWN en base et dans le journal, mais valent `01 04 00 00 00 00` au clavier, un key_press nul. L'écriture le confirme : remettre LED_BRIGHTNESS_UP sur 0x18 écrit `18 01 04 00 00 00 00` (C, `strace-gestes2.txt`, flash 3). Sur une touche, la même action s'écrit rgb_ug (TYPE 0x09), et dans une **valeur combinée** LED aussi (V_LED_BRIGHTNESS, V_LED_SPEED, voir ci-dessus). Le même emplacement 0x18 accepte une touche : C_VOLUME_UP y est écrit `18 01 04 e9 00 0c 00` (C).
  Cause (G) : **un défaut de casse dans NayaCore.** Pour les configs de modules (et pour elles seules), NayaCore passe `action_type` en minuscules avant de le chercher dans sa table des types, qui tient compte de la casse et dont la clé est `LED` (et `Value` pour les valeurs). « led » n'y figure pas, et un type inconnu vaut `key`. Le nom « LED_BRIGHTNESS_UP » n'existe pas dans la table des touches HID : p1 = 0, d'où `01 04 00 00 00 00`. Les couches ne passent pas par les minuscules (une touche LED s'écrit rgb_ug), et les valeurs combinées tirent leur type du 1er segment de `action_code`, casse conservée : les deux fonctionnent. (H) `Value` subirait le même sort sur un geste à emplacement simple, si l'interface le permet.
  **Encodage correct** pour un outil tiers : rgb_ug, `[index] 09 08 [p1 u32 LE] [p2 u32 LE]`, avec p1 et p2 de §9.3. Par exemple, LED_BRIGHTNESS_UP sur Tune 0x18 : `18 09 08 07 00 00 00 00 00 00 00`. C'est le format des valeurs combinées LED, que le firmware accepte déjà dans une config de module (C). L'effet au clavier d'une action LED simple ainsi écrite n'a pas été testé (H, forte).

La signification de chaque index dépend du type de module. Le journal (J) en nomme une partie, ceux qui portent une liaison dans le profil (y compris ceux affectés pendant les captures du 26/11) :

- Touch : 0x0D à 0x10 UP_2, DOWN_2, LEFT_2, RIGHT_2 ; 0x11 PINCH_2 ; 0x12 SPREAD_2 ; 0x13 TAP_3 ; 0x15 à 0x18 UP_3 à RIGHT_3 ; 0x19 TAP_4 ; 0x1B à 0x1E UP_4 à RIGHT_4 ;
- Track : 0x05 à 0x08 UP, DOWN, LEFT, RIGHT ; 0x09 ROTATE_CW ; 0x0A ROTATE_CCW ; 0x0B à 0x0E BUTTON_1 à BUTTON_4 ;
- Tune : 0x08 TAP_1 ; 0x0A à 0x0D UP_1 à RIGHT_1 ; 0x0E TAP_2 ; 0x10 à 0x13 UP_2 à RIGHT_2 ; 0x14 PINCH_IN_2 ; 0x15 PINCH_OUT_2 ; 0x16 TAP_3 ; 0x18 à 0x1B UP_3 à RIGHT_3 ; 0x22 CLOCKWISE_ROTATE ; 0x23 COUNTER_CLOCKWISE_ROTATE.

Les autres index ne sont pas nommés par le journal. Sur Track, les index 0x10 à 0x13 portent des liaisons de défilement (C), mais aucun nom ni aucun geste de NayaFlow n'y mène (G).

### 9.6 Carte LED par couche (C, G)

Flux d'enregistrements fixes de 4 octets : `[index de LED][3 octets]`. Les index vont de 0 à 0x87 (136 LED, G).

- **Index de LED = `keys.position_id`** pour les touches (C+B : changer la couleur des touches 16 et 30 de la couche 2 écrit les LED 0x10 et 0x1E, §10.5).
- **LED 0x58 à 0x87** (G). Les `position_id` 88 (0x58) et 89 (0x59) ne sont pas des touches. NayaCore recopie la couleur de la position 88 sur les 24 LED 0x58 à 0x6F, et celle de la position 89 sur les 24 LED 0x70 à 0x87. (H) Ce sont deux barres lumineuses. Seules les positions < 0x4A ont en plus une entrée de keymap (§9.2).

**Couleur : `[index de LED][H lo][H hi][S]`** (C+G).

| Octets | Contenu | Source |
|---|---|---|
| 1-2 | **H** : teinte HSV en degrés (0 à 359), u16 little-endian, **tronquée** vers zéro | C+G |
| 3 | **S** : saturation HSV, de 0 à 100, **tronquée**. Ce n'est pas la luminosité | C+G |
| — | **V** (luminosité) : **jamais transmise**. NayaCore la calcule implicitement, puis la jette | G |

NayaCore convertit la couleur `#RRGGBB` de la base (`keys.color_hex`) en HSV standard, garde H et S, et tronque les deux (G). Cas particuliers (G) :

| Couleur en base | Octets | Remarque |
|---|---|---|
| Noir, blanc, tout gris (`#000000`, `#ffffff`, `#808080`…) | `00 00 00` | Indiscernables. Au clavier, la LED reste **allumée en blanc** (C, constaté par le testeur le 30/11/2026 : touche réglée en `#000000` depuis naya-create-web). Pour éteindre une LED seule, la valeur est `00 00 96` (« LED OFF », plus bas), pas le noir |
| `#800000` (rouge sombre) | `00 00 64` | Comme `#ff0000` : V est perdu (G ; non capturé, le sélecteur de couleurs de NayaFlow ne permettait pas de le saisir) |
| Vide, NULL ou hexadécimal invalide | `00 00 64` | Rouge, avec « Invalid hex color code » au journal |
| `#xxxxxx`, sans tenir compte de la casse | `00 00 96` | Valeur sentinelle, H = 0 et S = 150 (hors 0-100) : l'état **« LED OFF »** officiel de NayaFlow 1.25 (G : pastille `led-off` de la palette, de couleur `#xxxxxx`, infobulle « Turns LED OFF when applied with Brush or Fill All » ; notes de version 1.25.0 « Colour Mapping LED OFF State », firmware NayaCreate 3.41.0, lu ici 0.3.41.0). Rendu **confirmé (C)** le 30/11/2026 : la LED est éteinte, la relecture renvoie `00 00 96` et l'accusé est `[carte]` (plus bas) |
| `#RGB` court ou `#AARRGGBB` | faux | Lu comme un entier : les octets sont décalés. Seul `#RRGGBB` est correct |

Deux couleurs différentes peuvent donc donner les mêmes octets : `#4080C0` et `#336699` donnent toutes deux `d2 00 42` (210°, 66 ; G). NayaCore ne reconvertit jamais la carte LED en couleur : la base reste la source (G). Pour un outil tiers, la relecture d'une LED donne au mieux **HSV(H, S, 100 %)**.

**Éteindre une LED seule** (G+C) : écrire `[LED] 00 00 96`, exactement. Écriture réelle du 30/11/2026 (C, naya-create-web, couche 2, LED 0x01 et 0x11, auparavant `00 00 00`) : DATA `02 01 00 00 96 11 00 00 96`, accusé de DATA `02`, les deux touches vues éteintes au clavier, relecture `01 00 00 96` et `11 00 00 96`. C'est la seule valeur hors bornes à envoyer : on ne sait pas si le firmware teste `S == 150` ou `S > 100`. naya-create-web l'écrit avec « Éteindre » (onglet LED), et sa liste blanche refuse toute autre valeur hors bornes (`00 00 97`, `00 00 65`, H = 360…).

**Écriture (WRITE LED MAP DATA, 0x100E)** (C) : DATA = `[n° de carte]` puis `([n° de LED][H lo][H hi][S])*`, les LED modifiées seulement (§10.4). L'accusé a pour DATA `[n° de carte]`. Capture des couleurs (26/11, `analysis/strace-couleurs.txt`, flash de 18:19:52, §10.1), carte de la couche 2 :

| LED | Couleur en base | Octets écrits | Ce que cela établit |
|---|---|---|---|
| 0x45 | `#8000FF` | `0e 01 64` | H = 270 = 0x010E : u16 little-endian, octet fort à 1 |
| 0x46 | `#FF8080` | `00 00 31` | Octet 3 = S = 49 (49,8 tronqué ; un arrondi donnerait 50, et V vaudrait 100 = 0x64) |
| 0x47 | `#FF0000` | `00 00 64` | Rouge pur : H = 0, S = 100 |

DATA complète : `02 45 0e 01 64 46 00 00 31 47 00 00 64` ; accusé : DATA `02`. La relecture qui suit renvoie ces octets. Couleurs plus anciennes (C+B) : `#FFA500` (orange, 38,8°, S = 100) donne `26 00 64`.

## 10. Écriture (« flash »)

Cette section repose sur trois captures (C) : `analysis/strace-ecriture.txt`, qui contient 4 flashs de 14:12 à 14:18, `analysis/strace-retour.txt`, qui contient un flash de restauration à 14:19:58, `analysis/strace-modules.txt`, qui contient 6 flashs de configs de modules du 26/11, de 11:12 à 11:19, et `analysis/strace-gestes.txt`, qui contient 4 flashs de gestes de modules du 26/11, de 12:30 à 12:36. Elle s'appuie aussi sur les journaux de ces quatre sessions (J) et sur la différence entre la base d'origine et la base modifiée (B). S'y ajoutent les captures du 26/11 citées en §10.1 et, le 30/11, `analysis/strace-effets.txt`, avec son journal. Toutes les écritures observées sont différentielles. Jusqu'au 30/11, elles étaient petites et tenaient en un seul paquet. La capture du 30/11 montre la première écriture de liste (WRITE LAYER LIST) et la première écriture en plusieurs paquets (§10.7). L'écriture de la liste des configs et CLEAR ALL DATA ne sont connues que par le décompilé.

### 10.1 Flashs capturés et vérité terrain

La différence entre les deux bases (B) ne donne que l'état final. Le journal et la capture montrent en plus une étape intermédiaire : avant d'être supprimée, la liaison de la touche 30 est passée par M2 (clic droit). Les heures sont celles du journal (commande `update_keymap`).

| Flash | Durée (J) | Étapes journalisées (J) | Écritures capturées (C), DATA après l'octet d'index | Modification (B, J) |
|---|---|---|---|---|
| 1 : 14:12:41 | 1 853 ms | « Writing data for 1 layer indices » (données de couche) | WRITE LAYER DATA, couche 2 : `1e 0f 08 03 00 00 00 02 00 00 00` | Couche « System », touche 30 : DISABLE → M2. État intermédiaire, absent de la base finale. Le profil journalisé à 14:12:41 porte « tap: (M2) » |
| 2 : 14:13:31 | 2 009 ms | « Writing data for 1 module config indices » | WRITE MODULE CONFIG DATA, config 1 : `01 01 01 23` | Module Touch, MS-2 : 30 → 35. Le renommage du module « Naya Touch Windows » → « Naya Touch » part avec ce flash, sans aucune trame correspondante : seul `01 01 01 23` est écrit (§10.6) |
| 3 : 14:15:33 | 2 142 ms | « Writing data for 1 layer indices » (étape des couleurs) | WRITE LED MAP DATA, couche 2 : `1e 00 00 64` | Couleur de la touche 30 : `#FFA500` → `#ff0000`. Les 2 couleurs de palette sont créées dans la base 2 s plus tôt (horodatage `created_at`, en UTC, soit l'heure locale moins 1 h) |
| 4 : 14:17:57 | 2 068 ms | 2 × « Writing data for 1 layer indices » (données de couche, puis couleurs) | WRITE LAYER DATA, couche 2 : `10 01 04 0e 00 07 03 1e 0e 00`, puis WRITE LED MAP DATA, couche 2 : `10 00 00 64` | Touche 16 : DISABLE → combo LSHIFT + LCTRL + K (liaison créée dans la base 1 s plus tôt, même conversion UTC). Touche 30 : M2 → aucune liaison. Couleur de la touche 16 → `#ff0000` |
| Retour : 14:19:58 | 2 099 ms | « 1 layer indices », « 1 module config indices », « 1 layer indices » | WRITE LAYER DATA, couche 2 : `10 07 00 1e 07 00` ; WRITE MODULE CONFIG DATA, config 1 : `01 01 01 1e` ; WRITE LED MAP DATA, couche 2 : `10 26 00 64 1e 26 00 64` | Retour à l'état d'origine |

Recoupements (C) :

- Après chaque flash, la relecture (§10.2) renvoie exactement l'état écrit.
- À son démarrage, la session de 14:19:17 lit le clavier, qui porte alors les modifications. Comparée à `strace-lecture.txt` (état d'origine), cette lecture ne diffère qu'en 5 points :
  - couche 2, touche 16 : `01 04 0e 00 07 03` ;
  - couche 2, touche 30 : `0e 00` ;
  - config 1, réglage 0x01 : 35 ;
  - carte LED de la couche 2, LED 0x10 et 0x1E : `00 00 64`.
  
  Tout le reste est identique à l'octet près, y compris les deux listes (couches et configs) : leurs 8 lectures dans les trois captures du 25/11 donnent les mêmes octets, tout comme leurs 7 lectures dans la capture du 26/11. Le flux de la couche 2 passe de 696 à 700 octets.
- Après le flash de restauration, la relecture est identique à `strace-lecture.txt`.

**Flashs des configs de modules (26/11).** Ils modifient des réglages, puis un geste, du Touch (config 1), du Track (config 2) et du Tune (config 3). Les heures sont celles du journal (commande `update_keymap`). Chaque flash n'émet que des WRITE MODULE CONFIG DATA (8 en tout, aucun autre type d'écriture), chacun en un seul paquet, accusé `[index de config]`. Dans la colonne des écritures, les octets sont la DATA après l'index, coupée par enregistrement.

| Flash | Durée (J) | Écritures capturées (C) | Modification dans NayaFlow (J, B) |
|---|---|---|---|
| M1 : 11:12:02 | 2 102 ms | Config 1 : `00 01 01 25`, `02 01 01 2b` | Touch : Pointer speed 1 → 37, Pointer acceleration 20 → 43 |
| M2 : 11:13:11 | 1 609 ms | Config 1 : `03 01 01 00` | Touch : Pointer acceleration ON/OFF → off |
| M3 : 11:13:44 | 1 711 ms | Config 2 : `00 01 01 29`, `01 01 01 13`, `02 01 01 2f`, `03 01 01 00` | Track : 41, 19, 47, accélération off. Premières lignes Track en base (B) |
| M4 : 11:15:18 | 2 112 ms | Config 3 : `00 01 01 29`, `01 01 01 13`, `02 01 01 2f`, `03 01 01 00`, `05 01 01 03`, `06 01 01 3d` | Tune : Pointer speed 41, Scroll speed 1 → 19, Pointer acceleration 47, accélération off, 36 → 100 crans par tour (angle 3), force des crans 100 → 61 |
| M5 : 11:16:40 | 1 870 ms | Config 3 : `07 01 01 00`, `08 01 04 68 00 07 00` | Tune : crans désactivés ; tap 1 doigt LCTRL + SPACE → F13 |
| M6 : 11:19:30 | 2 083 ms | Config 1 : `00 01 01 01`, `02 01 01 32`, `03 01 01 01` ; config 2 : `00 01 01 0a`, `01 01 01 0a`, `02 01 01 32`, `03 01 01 01` ; config 3 : `00 01 01 0a`, `01 01 01 01`, `02 01 01 32`, `03 01 01 01`, `05 01 01 0e`, `06 01 01 64`, `07 01 01 01`, `08 01 04 2c 00 07 01` | Retour, en trois écritures (configs 1, 2 et 3, dans cet ordre ; journal « Writing data for 3 module config indices »). Deux réglages gardés volontairement : accélération du Touch à 50 (au lieu de 20) et 25 crans par tour (angle 14, au lieu de 10) |

Recoupements (C+J) :

- Le profil journalisé avant chaque flash donne, pour chaque index, le nom et la valeur convertie : par exemple « TOUCH:POINTER_ACCELERATION_TOGGLE (0x3) = {0} » au flash M2, « TUNE:TICK_ANGLE (0x5) = {3} » au flash M4 et « TUNE:TAP_1 (0x8) », suivi de la liaison « (F13) », au flash M5.
- La capture contient 7 lectures complètes du profil : une au démarrage, puis une relecture après chacun des 6 flashs. Chaque relecture redonne exactement l'état écrit, sans aucun autre changement ; couches et cartes LED restent identiques d'un bout à l'autre.
- La lecture du démarrage est identique, à l'octet près, à celle de `strace-lecture.txt`. La dernière relecture n'en diffère qu'en deux points, les deux réglages gardés : config 1, index 0x02 = 50 (au lieu de 20) ; config 3, index 0x05 = 14 (au lieu de 10). L'état du clavier après cette capture n'est donc plus exactement l'état d'origine des captures du 25/11.

**Flashs des gestes de modules (26/11, après-midi).** Même déroulement : uniquement des WRITE MODULE CONFIG DATA (7 en tout), chacun en un seul paquet, accusé `[index de config]`. Entre les deux captures, la vitesse de défilement du Track (config 2, index 0x01) avait été passée de 10 à 33 depuis naya-create-web, sans passer par NayaFlow.

| Flash | Durée (J) | Écritures capturées (C) | Modification dans NayaFlow (J, B) |
|---|---|---|---|
| G1 : 12:30:37 | 1 958 ms | Config 1 : `11 01 04 68 00 07 00`, `12 01 04 69 00 07 00`, `19 07 00` ; config 2 : `01 01 01 0a` | Touch : pincer 2 doigts → F13, écarter → F14, appui 4 doigts effacé. Config 2 : NayaCore remet la vitesse de défilement du Track à 10, sa valeur en base, sans que l'utilisateur y ait touché (journal « Writing data for 2 module config indices ») |
| G2 : 12:31:56 | 1 728 ms | Config 2 : `0b 01 04 6a 00 07 00` | Track : maintien du bouton 1 → F15. Écrit à la place de l'appui M1 (§9.5) |
| G3 : 12:33:27 | 2 111 ms | Config 3 : `10 0f 08 04 00 00 00 ff ff ff ff`, `11 0f 08 04 00 00 00 01 00 00 00`, `15 01 04 6c 00 07 00` | Tune : vertical 2 doigts → combiné « SCROLL_UP − SCROLL_DOWN » ; pincer → F16 (jamais écrit) ; écarter → F17 |
| G4 : 12:36:04 | 1 853 ms | Config 1 : `11 07 00`, `12 07 00`, `19 01 04 2b 00 07 00` ; config 2 : `0b 0f 08 03 00 00 00 01 00 00 00` ; config 3 : `10 01 04 6f 00 0c 00`, `11 01 04 70 00 0c 00`, `15 07 00` | Retour, en trois écritures (configs 1, 2 et 3). Pincer et écarter effacés (écrits `07 00`), appui 4 doigts rétabli (journalisé « [LALT] + TAB », écrit TAB seul), bouton 1 → M1, vertical 2 doigts du Tune → C_BRIGHTNESS_INC / C_BRIGHTNESS_DEC |

Recoupements (C+J) :

- La capture contient 5 lectures complètes du profil : une au démarrage, puis une relecture après chacun des 4 flashs. Chaque relecture redonne exactement l'état écrit ; couches, cartes LED et listes ne changent pas.
- La lecture du démarrage est identique à la dernière relecture de `strace-modules.txt`, sauf Track 0x01 = 33 (réglé entre-temps). La dernière relecture ne diffère de la lecture du démarrage qu'en deux points : Touch 0x19 = `2b 00 07 00` (au lieu de `2b 00 07 08`, LGUI + TAB) et Track 0x01 = 10 (au lieu de 33).

**Flashs des valeurs combinées (26/11, `strace-gestes2.txt`, 14:22-14:28).** 3 flashs, 8 WRITE MODULE CONFIG DATA, chacun en un seul paquet et accusé ; 4 lectures complètes (une au démarrage, une après chaque flash), chacune identique à l'état écrit. Avant la capture, naya-create-web avait écrit Touch 0x19 = LGUI + TAB et Track 0x01 = 33 (14:14).

| Flash | Écritures capturées (C) | Modification dans NayaFlow |
|---|---|---|
| V1 | Config 1 : `19 01 04 2b 00 07 00` ; config 2 : `01 01 01 0a` ; config 3 : `14 01 04 ea 00 0c 00`, `15 01 04 e9 00 0c 00`, `18 01 04 e9 00 0c 00` | Tune pincer/écarter 2 doigts → V_VOLUME ; Tune 3 doigts vers le haut → C_VOLUME_UP. NayaCore réécrit aussi Touch 0x19 (TAB, sans le LGUI) et Track 0x01 = 10, valeurs de sa base |
| V2 | Config 1 : `11 01 04 ea 00 0c 00`, `12 01 04 e9 00 0c 00` ; config 2 : `09 0f 08 00 00 00 00 ff ff ff ff`, `0a 0f 08 00 00 00 00 01 00 00 00` | Touch pincer/écarter → V_VOLUME ; Track rotation → V_MOUSE_HORIZONTAL |
| V3 | Config 1 : `11 07 00`, `12 07 00` ; config 2 : `09 0f 08 01 00 00 00 01 00 00 00`, `0a 0f 08 01 00 00 00 ff ff ff ff` ; config 3 : `14 07 00`, `15 07 00`, `18 01 04 00 00 00 00` | Pincer/écarter Touch et Tune effacés ; Track rotation → V_MOUSE_VERTICAL ; Tune 3 doigts vers le haut → LED_BRIGHTNESS_UP, écrit en touche nulle |

Puis, depuis naya-create-web (15:07, relecture identique) : config 1 `19 01 04 2b 00 07 08` (LGUI + TAB) ; config 2 `01 01 01 21`, `09 0f 08 04 00 00 00 01 00 00 00`, `0a 0f 08 04 00 00 00 ff ff ff ff` (Track rotation → V_SCROLL_VERTICAL).

**Flash des valeurs combinées LED (26/11, `strace-led.txt`, 15:13:56 ; journal NayaCore du 26/11 15:12).** 1 flash, 3 écritures accusées, une lecture avant et une après, identique à l'état écrit :

| Flash | Écritures capturées (C) | Modification dans NayaFlow |
|---|---|---|
| L1 | Config 1 : `11 09 08 08 00 00 00 00 00 00 00`, `12 09 08 07 00 00 00 00 00 00 00`, `19 01 04 2b 00 07 00` ; config 2 : `01 01 01 0a`, `09 0f 08 01 00 00 00 01 00 00 00`, `0a 0f 08 01 00 00 00 ff ff ff ff` ; config 3 : `14 09 08 09 00 00 00 00 00 00 00`, `15 09 08 0a 00 00 00 00 00 00 00` | Touch pincer/écarter → V_LED_BRIGHTNESS ; Tune pincer/écarter → V_LED_SPEED. NayaCore réécrit aussi, depuis sa base, Touch 0x19 (TAB), Track 0x01 = 10 et la rotation du Track (V_MOUSE_VERTICAL) que naya-create-web avait changés |

**Flash des couleurs (26/11, `analysis/strace-couleurs.txt`, 18:19:52).** 1 flash, 3 écritures, chacune en un seul paquet et accusée ; la relecture qui suit est identique à l'état écrit :

| Flash | Écritures capturées (C) | Modification dans NayaFlow |
|---|---|---|
| C1 | Config 2 : `09 0f 08 01 00 00 00 01 00 00 00`, `0a 0f 08 01 00 00 00 ff ff ff ff` ; config 3 : `14 09 08 09 00 00 00 00 00 00 00`, `15 09 08 0a 00 00 00 00 00 00 00` ; carte LED 2 : `45 0e 01 64`, `46 00 00 31`, `47 00 00 64` | Couleurs des LED 0x45, 0x46 et 0x47 de la couche 2 : `#8000FF`, `#FF8080`, `#FF0000` (§9.6). NayaCore réécrit aussi les configs 2 et 3 depuis sa base : rotation du Track (V_MOUSE_VERTICAL), pincer/écarter du Tune (V_LED_SPEED) |

**Flashs des effets (30/11, `analysis/strace-effets.txt`, 09:27 à 09:32 ; journal NayaCore du 30/11 09:27:14).** 5 flashs, 8 écritures accusées, 6 lectures complètes (une au démarrage, une après chaque flash). Les heures et durées sont celles du journal (J).

| Flash | Durée (J) | Écritures capturées (C) | Modification |
|---|---|---|---|
| E0 : 09:29:29 | 2 282 ms | Config 2 : `00 01 01 0a`, puis 6 liaisons (0x09 à 0x0E) ; cartes LED 0, 1 et 2 : les 136 LED de chacune, une commande de 3 paquets par carte (§10.7) | Premier flash de la session, avant tout changement d'effet. Le clavier portait un état posé hors de NayaFlow (H : depuis naya-create-web) : 136 LED à `81 00 64` (129°) sur les trois cartes, Track 0x00 = 5, rotation en défilement, boutons dans un autre ordre. NayaCore le ramène à sa base : LED `26 00 64` (`#FFA500`), sauf 0x45 à 0x47 de la carte 2 (§9.6) ; Track 0x00 = 10, rotation V_MOUSE_VERTICAL, boutons 0x0B à 0x0E. Journal : « Writing data for 1 module config indices », puis « Writing data for 3 layer indices » (couleurs) |
| E1 : 09:29:52 | 1 949 ms | Liste des couches : `02 02 01 10` + UUID de la couche 2 | Couche 2 « System » → Breathe |
| E2 : 09:30:12 | 2 157 ms | Liste des couches : `02 02 02 10` + UUID | → Spectrum |
| E3 : 09:30:32 | 2 252 ms | Liste des couches : `02 02 03 10` + UUID | → Swirl |
| E4 : 09:30:59 | 1 926 ms | Liste des couches : `02 02 00 10` + UUID | → Solid |

Trame de E1 à E4 (C), E = effet : `aa 00 50 00 30 18 10 02 00 | 00 | 02 02 E 10 <UUID de la couche 2, 16 octets> | CHK 04`. LEN = 0x18 : 3 + `00` + une entrée de 20 octets. Accusé : `aa 50 00 00 30 04 10 02 00 00 12 04`, DATA `00`, en 32 à 145 ms.

Recoupements (C+J) :

- E1 à E4 n'écrivent que la liste : le journal affiche « Writing list for 1 layer indices », puis « No data to write » pour toutes les autres étapes. Seule l'entrée modifiée part ; les couches 0 et 1 ne sont pas réécrites.
- Chaque READ LAYER LIST qui suit renvoie la couche 2 avec le b2 écrit, et les couches 0 et 1 inchangées (`00 00 00 10`, `01 01 00 10`). Le journal ne signale aucun écart de vérification.
- Hors liste des couches, les relectures après E0, …, E4 sont identiques entre elles et à l'état écrit par E0. À la fin, la couche 2 est revenue à Solid : le clavier est dans l'état de la base.
- Effet constaté au clavier après chaque flash (U) : voir §9.1.

### 10.2 Séquence d'un flash (C, J)

1. NayaFlow envoie la commande `update_keymap` à NayaCore (J). NayaCore relit le profil dans la base (environ 180 ms), puis le compare au profil lu sur le clavier et gardé en cache. **Aucune lecture du clavier ne précède l'écriture** (C) : sur le port du Left, la première trame émise, 340 à 840 ms après la commande selon le flash, est déjà une écriture (vérifié pour les 15 flashs du 25 et du 26/11, et pour les 5 du 30/11). Un flash suppose donc un profil lu auparavant, au démarrage de la session ou au flash précédent (G : « Keymap profile missing or not read; cannot flash keymap to board. »).
2. **WRITE LAYER LIST**, si une entrée de la liste a changé : UUID, `order_id` ou effet (G). Une seule commande porte toutes les entrées modifiées (G). Observé le 30/11 pour un changement d'effet : une entrée, un paquet (C, §10.1).
3. **WRITE LAYER DATA**, une commande par couche dont une liaison a changé.
4. **WRITE MODULE CONFIG LIST**, si la liste des configs a changé. Jamais observé.
5. **WRITE MODULE CONFIG DATA**, une commande par config modifiée.
6. **WRITE LED MAP DATA**, une commande par couche dont une couleur a changé. Le journal nomme cette étape « color data », mais affiche lui aussi « Writing data for N layer indices ».
7. **Relecture complète** (§8) : READ LAYER LIST, READ LAYER DATA pour chaque couche, READ MODULE CONFIG LIST, READ MODULE CONFIG DATA pour chaque config, READ LED MAP DATA pour chaque couche. Ici : 1 + 8 + 1 + 4 + 9 requêtes. NayaCore compare ensuite ce qu'il relit à ce qu'il voulait écrire (G : listes, touches, configs, LED et `led_layer_override`). Une vérification réussie ne laisse aucune trace dans le journal (J) ; un écart y fait apparaître « Profile verification FAILED » (G).
8. **SYSTEM SET ACTIVITY TIMEOUTS** (C), avec les mêmes 12 octets que ceux lus au démarrage : 90 000, 300 000 et 30 000 (3 × u32 LE). NayaCore lit des délais « idle » et « sleep » dans la table `settings` de la base, avec des valeurs par défaut s'ils sont absents (G) ; ici, la table est vide (B). Que ce soient ces valeurs qui partent dans cette commande reste une hypothèse (H). La même table porte aussi le tapping term, le tap hold flavour et trois réglages LED du profil : PWM scanmode, luminosité maximale, led_layer_override (G). Ces trois-là ne partent jamais (§6.5).
9. **SYSTEM GET ACTIVITY TIMEOUTS** (C).
10. NayaCore répond « success » à NayaFlow (J), 7 à 90 ms après la réponse à GET ACTIVITY TIMEOUTS (C+J) : environ 79, 62, 8, 10 et 9 ms pour les flashs 1 à 4 et le flash de retour du 25/11 ; 87, 7, 7, 90, 8 et 20 ms pour les flashs M1 à M6 du 26/11 ; 86, 7, 46 et 21 ms pour les flashs G1 à G4.

Ordre complet prévu par NayaCore (G), cohérent avec toutes les captures (C) : WRITE LAYER LIST, WRITE LAYER DATA, WRITE MODULE CONFIG LIST, WRITE MODULE CONFIG DATA, WRITE LED MAP DATA, relecture, puis SET et GET ACTIVITY TIMEOUTS. Viennent ensuite, dans le code, SET LED MAX BRIGHTNESS (0x1013), SET LED LAYER OVERRIDE (0x1014) et SET SCANMODE PWM (0x1012), toujours écartées (§6.5).

Règles observées (C) :

- Les étapes sans changement sont sautées (journal « No data to write for … ») et n'émettent **aucune trame**. Un flash sans aucun changement relit quand même tout le profil : c'est le cas du flash de 12:27:51 (J, 1 562 ms), qui n'a rien écrit. Les flashs de 12:30:09 et 12:33:34, une couche écrite chacun, ont duré 1 472 et 2 179 ms (J).
- Une modification de couleur seule n'entraîne pas de WRITE LAYER DATA (flash 3), et inversement (flash 1).
- Un changement d'effet de couche n'émet qu'un WRITE LAYER LIST : ni données de couche, ni carte LED (flashs E1 à E4 du 30/11).
- Tout le flash passe par le port du Left. Une seule requête est en vol à la fois : l'hôte attend l'accusé avant la requête suivante, puis laisse environ 25 ms d'intervalle. Les interrogations périodiques continuent sur le port du Right pendant ce temps.
- Délai de l'accusé : 119 à 128 ms pour WRITE LAYER DATA ; 4 à 117 ms pour WRITE LED MAP DATA ; 4 à 128 ms pour WRITE MODULE CONFIG DATA, le plus souvent en deux groupes (environ 4 à 19 ms, ou 118 à 128 ms ; une fois 69 ms), sans lien apparent avec la taille de l'écriture ; environ 2 ms pour SET ACTIVITY TIMEOUTS ; 32 à 145 ms pour WRITE LAYER LIST ; 2 à 4 ms pour un accusé intermédiaire d'écriture en plusieurs paquets, et environ 5 ms pour l'accusé final (30/11). (H) Le délai le plus long correspond à l'enregistrement en flash.
- Chaque trame est émise en un seul `write()`.

Exemple complet, flash 4 (C) :

| Heure | Sens | Trame |
|---|---|---|
| 14:17:58.074 | H→K | `aa 00 50 00 30 0e 10 04 00 02 10 01 04 0e 00 07 03 1e 0e 00 19 04` (WRITE LAYER DATA, couche 2) |
| 14:17:58.201 | K→H | `aa 50 00 00 30 04 10 04 00 02 16 04` (accusé) |
| 14:17:58.227 | H→K | `aa 00 50 00 30 08 10 0e 00 02 10 00 00 64 68 04` (WRITE LED MAP DATA, couche 2) |
| 14:17:58.344 | K→H | accusé `… 10 0e 00 02 …` |
| 14:17:58.365 à 14:17:59.562 | | relecture complète |
| 14:17:59.593 | H→K | `aa 00 50 00 fe 0f 10 0a 00 90 5f 01 00 e0 93 04 00 30 75 00 00 e6 04` (SET ACTIVITY TIMEOUTS) |
| 14:17:59.595 | K→H | `aa 50 00 00 fe 03 10 0a 00 1a 04` (réponse vide) |
| 14:17:59.618 | | GET ACTIVITY TIMEOUTS et sa réponse, puis fin du flash |

### 10.3 Paquets écrits et accusés (C)

| Champ | Paquet écrit (H→K) | Accusé (K→H) |
|---|---|---|
| SRC / DST | `00` / `50` | `50` / `00` |
| ID | `00` (un seul paquet) ; N-1 … 0 en plusieurs paquets (§10.7) | `00` |
| TYPE | `30` | `30` |
| CMD | 0x1002, 0x1004, 0x100C ou 0x100E | même CMD |
| STATUS | `00`, dans chaque paquet | `00` (succès) ; `01` après un paquet non final |
| DATA | `[index]` + enregistrements (§10.4) | `[index]` seul, en écho (LEN = 4) |

- L'index est celui de la couche (0x1004, 0x100E) ou de la config (0x100C), comme en lecture. Pour WRITE LAYER LIST, c'est l'octet statique `00`, renvoyé seul dans l'accusé (C, 30/11).
- Jusqu'au 26/11, la plus grande écriture observée avait un LEN de 39 (36 octets de DATA : config 3 au flash M6). Le 30/11, une carte LED entière (544 octets) part en une commande de 3 paquets, LEN 0xF5, 0xF5 et 0x42 (§10.7).
- Depuis naya-create-web (C, 26 et 28/11/2026) : une WRITE LED MAP DATA de LEN 0x68 (101 octets de DATA, 25 LED) le 26/11 à 19:51, puis une couche entière (136 LED) envoyée en **3 commandes 0x100E successives et indépendantes** de 60, 60 et 16 LED (LEN 0xF4, 0xF4, 0x44), chacune en un seul paquet (ID 0) et accusée `[carte]`, le 28/11. Le clavier les a toutes appliquées (constaté au clavier ; journal non conservé). Ce n'est pas une écriture en plusieurs paquets au sens du §2. NayaCore, lui, envoie une carte entière en une seule commande de plusieurs paquets (C, 30/11, §10.7) ; les deux façons sont acceptées.
- L'accusé ne contient aucune autre donnée : la vérification passe par la relecture de l'étape 7.

### 10.4 Contenu : écriture différentielle, même format qu'en lecture (C, J)

- **Seuls les enregistrements modifiés sont envoyés**, et non la couche ou la config entière : 1 à 8 enregistrements par écriture dans les captures du 25 et du 26/11 (1 ou 2 pour les couches et les cartes LED), au lieu de tous ceux de la couche : 82 pour les couches 0 et 1 (0x00 à 0x51), 156 pour la couche 2 (0x00 à 0x9B, avec le second jeu d'emplacements). Une écriture peut pourtant tout couvrir quand tout diffère : au flash E0 du 30/11, les 136 LED des trois cartes différaient de la base (`81 00 64` au clavier, `26 00 64` en base), et les 136 sont parties. Dans le même flash, la config 2 n'a reçu que ses 7 enregistrements différents. Ce n'est donc pas le mode « écriture complète » ci-dessous.
- **La différence est calculée par rapport à l'état lu sur le clavier**, et non par rapport à l'état précédent de la base. Le flash de retour le montre : NayaCore a redémarré à 14:19:17 et la base d'origine a été restaurée, mais le clavier porte encore les modifications. Les trois écritures du flash de 14:19:58 sont exactement l'écart entre la lecture du démarrage et la base (C+B). La cible est donc toujours le profil de la base NayaFlow, et non l'intention de l'utilisateur : au flash G1, une vitesse de défilement du Track réglée sur le clavier hors de NayaFlow (33) est ramenée à sa valeur en base (10), alors que l'utilisateur n'avait modifié que des gestes du Touch (C+J).
- **Le format est identique à celui de la lecture** (§9.2, §9.5, §9.6), octet pour octet. Pour une touche : `[index][TYPE][LEN][données]`. Pour un réglage de module : `[index][01][01][valeur]`. Pour une LED : `[LED][3 octets]`. Chaque enregistrement écrit est aussi identique au champ « wire » du profil journalisé, par exemple `1001040e000703` pour la touche 16 (J), et à ce que renvoie la relecture au même index.
- Les enregistrements sont envoyés par index croissant (touche 16, puis 30 ; réglages 0x00 à 0x07, puis liaison 0x08). Une même écriture de config peut mêler réglages et liaisons (flash M5 : `07 01 01 00` puis `08 01 04 68 00 07 00`). Quand plusieurs configs changent, chacune reçoit sa propre commande, par index de config croissant (flash M6 : configs 1, 2, puis 3).
- Un enregistrement peut changer de longueur. Par exemple, `1e 07 00` (3 octets) devient `1e 0f 08 …` (11 octets). Le clavier réinsère l'enregistrement dans la couche : l'hôte n'a pas à réécrire la suite.
- (G, non observé) Sans profil en cache, ou après CLEAR ALL DATA, NayaCore écrit tout : tous les enregistrements de chaque couche et les LED 0 à 0x87. Sa boucle d'écriture complète (FUN_1402fda70) s'arrête à 0x51 (touches 0x00 à 0x49, emplacements de modules 0x4A à 0x51) : elle n'émet jamais le second jeu 0x52 à 0x9B. Le second jeu tout à `07 00` lu sur le clavier est un remplissage du firmware (§9.2). Les couches présentes sur l'appareil mais retirées du profil reçoivent une couche par défaut (« wipe list »).

### 10.5 Encodages reliés à la vérité terrain (C+B, J)

Les modifications de touches et de couleurs portent toutes sur la couche 2, « System » (index 2 de la liste, `layer_id` fictif `00000000-0000-4000-8000-000000000003`), qui n'est pas la couche de base. Les modifications de modules portent sur les configs 1 (Touch), 2 (Track) et 3 (Tune).

| Modification dans NayaFlow (B) | Commande | Enregistrement écrit (C) | Lecture |
|---|---|---|---|
| Touche 16 : DISABLE (état d'origine, rétabli au retour) | WRITE LAYER DATA | `10 07 00` | TYPE 0x07 none, sans paramètre |
| Touche 16 : combo LSHIFT + LCTRL + K | WRITE LAYER DATA | `10 01 04 0e 00 07 03` | TYPE 0x01 key_press : usage 0x000E (K), page 0x07, modificateurs 0x03 = LCTRL + LSHIFT |
| Touche 30 : M2 (état intermédiaire, J) | WRITE LAYER DATA | `1e 0f 08 03 00 00 00 02 00 00 00` | TYPE 0x0F mouse : p1 = 3 (boutons), p2 = 2 (M2) |
| Touche 30 : liaison supprimée | WRITE LAYER DATA | `1e 0e 00` | TYPE 0x0E trans |
| Couleur des touches 30 puis 16 : `#ff0000` | WRITE LED MAP DATA | `1e 00 00 64`, `10 00 00 64` | LED = `position_id`. Teinte 0, puis saturation 100 |
| Couleur d'origine `#FFA500` (retour) | WRITE LED MAP DATA | `10 26 00 64 1e 26 00 64` | Teinte 38, puis saturation 100 (§9.6) |
| Touch MS-2 : 30 → 35 | WRITE MODULE CONFIG DATA, config 1 | `01 01 01 23` | Réglage 0x01 (SCROLL_SPEED), TYPE 0x01, LEN 1, valeur 35 (`1e` = 30 au retour) |
| Touch MS-3 : 1 → 37 ; MS-4 : 20 → 43 | WRITE MODULE CONFIG DATA, config 1 | `00 01 01 25`, `02 01 01 2b` | Réglages 0x00 (POINTER_SPEED) et 0x02 (POINTER_ACCELERATION), valeurs telles quelles |
| Touch MS-5 : « on » → « off », puis « on » au retour | WRITE MODULE CONFIG DATA, config 1 | `03 01 01 00`, puis `03 01 01 01` | Réglage 0x03 (POINTER_ACCELERATION_TOGGLE) : « off » = 0, « on » = 1 |
| Track : 41, 19, 47, accélération « off » | WRITE MODULE CONFIG DATA, config 2 | `00 01 01 29`, `01 01 01 13`, `02 01 01 2f`, `03 01 01 00` | Réglages 0x00 à 0x03, mêmes noms et même ordre que sur le Touch (§9.5) |
| Tune MS-16 : 36 → 100 crans par tour, puis 25 | WRITE MODULE CONFIG DATA, config 3 | `05 01 01 03`, puis `05 01 01 0e` | Réglage 0x05 (TICK_ANGLE) = partie entière de 360 / crans : 3 (3,6), puis 14 (14,4) |
| Tune MS-17 : 100 → 61 ; MS-18 : « on » → « off » | WRITE MODULE CONFIG DATA, config 3 | `06 01 01 3d` ; `07 01 01 00` | Réglages 0x06 (TICK_CURRENT), tel quel, et 0x07 (TICK_TOGGLE) |
| Tune, tap 1 doigt : LCTRL + SPACE → F13, puis retour | WRITE MODULE CONFIG DATA, config 3 | `08 01 04 68 00 07 00`, puis `08 01 04 2c 00 07 01` | Liaison 0x08 (TAP_1) : TYPE 0x01 key_press, exactement comme une touche |
| Touch, pincer / écarter 2 doigts : F13 / F14, puis effacés | WRITE MODULE CONFIG DATA, config 1 | `11 01 04 68 00 07 00`, `12 01 04 69 00 07 00`, puis `11 07 00`, `12 07 00` | Liaisons 0x11 (PINCH_2) et 0x12 (SPREAD_2). Un geste effacé est écrit none |
| Touch, appui 4 doigts : effacé, puis « [LALT] + TAB » | WRITE MODULE CONFIG DATA, config 1 | `19 07 00`, puis `19 01 04 2b 00 07 00` | Liaison 0x19 (TAP_4). Le modificateur entre crochets n'est pas écrit |
| Track, maintien du bouton 1 : F15, puis retour | WRITE MODULE CONFIG DATA, config 2 | `0b 01 04 6a 00 07 00`, puis `0b 0f 08 03 00 00 00 01 00 00 00` | F15 remplace l'appui M1 en 0x0B (BUTTON_1) ; le retour réécrit M1 |
| Tune, vertical 2 doigts : « SCROLL_UP − SCROLL_DOWN », puis retour | WRITE MODULE CONFIG DATA, config 3 | `10 0f 08 04 00 00 00 ff ff ff ff`, `11 0f 08 04 00 00 00 01 00 00 00`, puis `10 01 04 6f 00 0c 00`, `11 01 04 70 00 0c 00` | 1re action (SCROLL_UP) en 0x11, 2e en 0x10 ; retour en page consumer (C_BRIGHTNESS_INC, C_BRIGHTNESS_DEC) |
| Tune, pincer / écarter 2 doigts : F16 / F17, puis effacés | WRITE MODULE CONFIG DATA, config 3 | `15 01 04 6c 00 07 00`, puis `15 07 00` | Seul l'écarter est écrit, en 0x15 (PINCH_OUT_2) ; rien n'est écrit en 0x14 |
| Tune, pincer et écarter 2 doigts : V_VOLUME, aucune action, V_LED_SPEED | WRITE MODULE CONFIG DATA, config 3 | `14 01 04 ea 00 0c 00`, `15 01 04 e9 00 0c 00` ; `14 07 00`, `15 07 00` ; `14 09 08 09 …`, `15 09 08 0a …` | En valeur combinée, 0x14 est écrit, toujours avec 0x15 ; 1re action en 0x14 |
| Touch, pincer et écarter 2 doigts : V_VOLUME, V_LED_BRIGHTNESS | WRITE MODULE CONFIG DATA, config 1 | `11 01 04 ea 00 0c 00`, `12 01 04 e9 00 0c 00` ; `11 09 08 08 …`, `12 09 08 07 …` | 1re action en 0x11 ; une valeur combinée LED s'écrit rgb_ug |
| Track, rotation : V_MOUSE_HORIZONTAL, V_MOUSE_VERTICAL | WRITE MODULE CONFIG DATA, config 2 | `09 0f 08 00 … ff ff ff ff`, `0a 0f 08 00 … 01 00 00 00` ; `09 0f 08 01 … 01 00 00 00`, `0a 0f 08 01 … ff ff ff ff` | 1re action en 0x09 (ROTATE_CW) |
| Tune, 3 doigts vers le haut : C_VOLUME_UP, puis LED_BRIGHTNESS_UP | WRITE MODULE CONFIG DATA, config 3 | `18 01 04 e9 00 0c 00`, puis `18 01 04 00 00 00 00` | Une touche s'écrit normalement ; une action LED simple part en touche nulle |

- **Supprimer une liaison n'équivaut pas à DISABLE.**
  - DISABLE est la behaviour none (`07 00`) : la touche ne fait rien.
  - Une touche sans aucune liaison, c'est-à-dire sans ligne dans `key_bindings`, est écrite `0e 00`, soit transparente : sur une couche non-base, elle laisse passer la couche inférieure. C'est cohérent avec le réglage « transparent as default: 1 » du profil journalisé (J).
  - Sur la couche de base, une touche sans liaison serait écrite none (G, §9.3). Ce cas n'a pas été observé (H).
  - On avait envisagé une autre explication : un octet propre à chaque couche dans la liste. Elle tombe : cet octet est `order_id` (G, §9.1). Reste à départager la règle « couche de base » et le réglage « transparent as default », par une suppression sur la couche 0 (§12, point 5).
- **Un combo n'a pas de TYPE propre.** C'est une touche HID (TYPE 0x01) dont l'octet 3 porte le masque des modificateurs, exactement comme un raccourci (§9.3).
- **La couleur d'une touche** est écrite dans la carte LED de sa couche, à l'index de LED égal à sa position, et non dans l'enregistrement de touche. Pour le format, voir §9.6.
- **Un réglage de module** est écrit dans la config de module (WRITE MODULE CONFIG DATA), à l'index du réglage (§9.5). La config 1 est celle du module Touch (UUID fictif `00000000-0000-4000-8000-000000000004`, §9.4), la config 2 celle du Track, la config 3 celle du Tune. Seuls les enregistrements des réglages modifiés sont envoyés, et seulement pour les réglages qui ont une ligne dans `module_settings` (J+B). L'index 0x04 (MODE) n'est jamais écrit.
- **Un geste de module** s'écrit comme une touche : `[index du geste][TYPE][LEN][données]`, dans la même commande que les réglages de la même config (C+J). Douze index de gestes ont été écrits en capture, sur les trois modules : Touch 0x11, 0x12, 0x19 ; Track 0x09, 0x0A, 0x0B ; Tune 0x08, 0x10, 0x11, 0x14, 0x15, 0x18 (§9.5). Effacer un geste écrit none (`07 00`).

### 10.6 Ce qui n'est pas transmis au clavier (C+J+B)

- **Le nom d'un module.** Le renommage « Naya Touch Windows » → « Naya Touch » n'émet aucune trame : aucun WRITE MODULE CONFIG LIST dans les captures, et le journal affiche « No data to write for module config list » à chaque flash. La liste des configs ne porte que l'UUID (§9.4), et la relecture est inchangée. Le nom ne vit que dans la base.
  - Le renommage est parti avec le flash 2 (J) : le journal de flow-bg-server (`logs/run15-strace.log`, l. 479-481) montre à 14:13:30 une sauvegarde « Processing update for table moduleConfigs » (la config renommée) et « Processing upsert for table moduleSettings » (MS-2), suivie à 14:13:31 de la demande de flash. Ce flash n'écrit que `01 01 01 23` (C).
  - Une sauvegarde « Processing update for table keys » a lieu à 14:14:15 (J, même journal, l. 608-611), sans demande de flash ensuite : la suivante est celle du flash 3, à 14:15:33. Aucune écriture n'apparaît entre les flashs 2 et 3 (C). Le contenu de cette sauvegarde n'est pas identifié (H).
- **La palette.** Les 2 couleurs ajoutées dans `color_swatches` n'émettent aucune trame. Le clavier ne reçoit que la couleur de chaque touche, par la carte LED.
- **Les noms de couches** : la liste ne porte que des UUID (§9.1).
- **Le Right** ne reçoit rien (§7.2).

### 10.7 Écriture en plusieurs paquets, listes et CLEAR ALL DATA

Le découpage en paquets et WRITE LAYER LIST sont connus par le décompilé (G) et confirmés par la capture du 30/11 (C). WRITE MODULE CONFIG LIST, CLEAR ALL DATA et les réponses d'erreur n'ont jamais été capturés.

**Écriture en plusieurs paquets** (G, confirmé par C).

- Chaque commande d'écriture a une partie statique, répétée dans chaque paquet, et une partie dynamique découpée en morceaux.
- DATA d'un paquet = statique + morceau suivant, 242 octets au plus.
- Avec N paquets, l'octet ID vaut N-1, N-2, …, 0. Au plus 256 paquets par commande (G).
- Le STATUS hôte vaut `00` dans **chaque** paquet, y compris les non finaux (C). Le clavier accuse chaque paquet non final avec `STATUS=01`, DATA = partie statique ; le dernier avec `STATUS=00` (C). L'hôte attend chaque accusé avant le paquet suivant (C).
- La partie dynamique est un flux continu, coupé sans égard aux enregistrements : un enregistrement peut chevaucher deux paquets (C). Le clavier recolle le flux, comme l'hôte le fait en lecture (§6.1).

Exemple (C, 30/11, flash E0) : carte LED 0, les 136 LED (544 octets) en une commande 0x100E.

| Paquet | ID | LEN | STATUS hôte | DATA | Accusé |
|---|---|---|---|---|---|
| 1 | 02 | 0xF5 | 00 | `00` + `00 26 00 64 01 26 00 64 … 3b 26 00 64 3c` (241 octets) | `aa 50 00 00 30 04 10 0e 01 00 1f 04` : STATUS 01, DATA `00` |
| 2 | 01 | 0xF5 | 00 | `00` + `26 00 64 3d 26 00 64 … 78 26` (241 octets) | idem, STATUS 01 |
| 3 | 00 | 0x42 | 00 | `00` + `00 64 79 26 00 64 … 87 26 00 64` (62 octets) | STATUS 00, DATA `00` |

La LED 0x3C est coupée entre les paquets 1 et 2 (`3c` | `26 00 64`), la LED 0x78 entre les paquets 2 et 3 (`78 26` | `00 64`). Cartes 1 et 2 : même découpage, partie statique `01` puis `02`. La relecture qui suit renvoie exactement les octets écrits.

**Contenu des commandes de liste et de CLEAR ALL DATA.**

| Commande | Statique | Dynamique |
|---|---|---|
| WRITE LAYER LIST 0x1002 | `00` | Entrées de §9.1, `[order_id][order_id][effet][10][UUID]`, pour les seules couches modifiées (G ; C pour une entrée). Une couche supprimée est écrite `[i] 00 00 00`, à la fin (G) |
| WRITE MODULE CONFIG LIST 0x100A | `00` | Entrées de §9.4. Une config supprimée est écrite `[i] 00 00 00` (G) |
| CLEAR ALL DATA 0x10CA | `00` | rien. Délai d'attente de 11,5 s. Vide le profil en cache : l'écriture suivante est donc complète (H) |

**Réponses à un paquet écrit.**

| STATUS de la réponse | Effet |
|---|---|
| 0x01 | L'hôte envoie le paquet suivant (C, 30/11) |
| 0x00 | Commande terminée (C) |
| 0x12 Busy | L'hôte réémet la commande |
| 0x11, 0x13 à 0x18 | Échec de la commande, avec un message par code (« 'Memory full' response received… ») |
| 0x19 Invalid ID | Hors du switch principal de traitement des réponses écrites : il y tombe dans le cas par défaut, « Unknown status received ». Le message « 'Invalid ID' response received » n'existe que dans le traitement des réponses de lecture |

## 11. Erreurs, délais et retransmissions

- **Délai de réponse** (G), par message :
  - 1,5 s par défaut et pour REMAP ;
  - 11,5 s pour CLEAR ALL DATA et pour POWER ;
  - 20 s pour SPIFLASH.
  
  Le journal affiche « Protocol CDC operation timed out. » en cas de dépassement.
- **Association réponse/requête** (G) : il n'y a qu'une commande en cours par port. Une réponse dont TYPE et CMD ne correspondent pas est **jetée**, avec le message « Message does not match command. Expected: …, Received: … ». L'ID ne semble pas servir à l'association (H).
- **Réessais à deux niveaux** (G) :
  - **par message** (`repeatLastMessage`) : le message est remis en tête de file et réémis tant que son compteur le permet, puis « Max message retries reached » ;
  - **par commande** (`_doCommand`) : la commande entière est réémise tant que son propre compteur le permet, sinon elle échoue.
  
  Les valeurs initiales des compteurs n'ont pas été retrouvées. Les journaux montrent « retries left for command: 0 ».
- **STATUS ≠ 0** sur une commande simple (hors REMAP) : échec immédiat, sans réessai (« ERROR status received. STATUS: … »).
- **STATUS 0x12 (Busy)** en REMAP : la commande est réessayée.
- **STATUS 0x01 dans l'accusé d'une écriture** : ce n'est pas une erreur, mais la demande du paquet suivant (C, 30/11, §10.7). Il arrive en 2 à 4 ms ; l'hôte envoie le paquet suivant environ 25 ms plus tard.
- **Désynchronisation.** Un journal antérieur (12:14) montre des réponses décalées d'une requête (« Expected: [TEST FLASH], Received: [GET FW VERSION] ») et des EOT invalides : l'hôte et le clavier se désynchronisent quand le port est partagé ou lent. La resynchronisation se fait par recherche du `0xAA` suivant (§2).

## 12. Zones d'ombre et captures à faire

Levées par les captures d'écriture : STATUS et ID d'un paquet écrit, réponse du clavier, écriture différentielle et format du flux écrit, correspondance de MS-2, nature de la couleur (pas du RGB (C+B) ; teinte (H)), SET ACTIVITY TIMEOUTS. Levées par la capture des modules du 26/11 : index, noms et encodage des 15 réglages de modules, conversion des crans par tour (troncature), encodage des interrupteurs, format d'un geste de module (§9.5). Levés par la capture des gestes du 26/11 : index de neuf gestes en écriture, effacement d'un geste (none), répartition d'un geste à deux sens (§9.5). Levés par les captures `strace-gestes2.txt` et `strace-led.txt` du 26/11 : catalogue des valeurs combinées (souris, touches, LED en rgb_ug), écriture du pincer Tune 0x14 (seulement en valeur combinée, avec 0x15), action LED simple écrite en touche nulle (§9.5). Levés par la capture des couleurs du 26/11 : teinte sur 16 bits et octet 3 = saturation dans la carte LED (§9.6). Levés par la capture des effets du 30/11 : sens des octets b1 (`order_id`) et b2 (effet LED) de la liste des couches, numérotation des effets vue au clavier, écriture de la liste des couches, écriture en plusieurs paquets (STATUS hôte `00` partout, accusés intermédiaires `01`, enregistrement coupé entre deux paquets) (§9.1, §10.7). Levé par une écriture de naya-create-web le 30/11/2026 : le double tap (enveloppe TYPE 0x10 sur la touche k et sur son enregistrement du second jeu 0x52 + k) fonctionne au clavier (§9.2).

1. **Écriture en plusieurs paquets** : levée le 30/11 pour les cartes LED (§10.7). STATUS hôte `00` dans chaque paquet, accusé intermédiaire `01`, enregistrement coupé recollé par le clavier. Reste à voir le même cas sur des données de couche (0x1004), où un enregistrement de longueur variable serait coupé. À faire : un flash qui modifie assez de touches d'une même couche pour dépasser 242 octets, par exemple une trentaine de hold-tap.
2. **Écriture des listes** : WRITE LAYER LIST est capturée pour un changement d'effet, une entrée à la fois (§10.1). Restent jamais observés : l'ajout, la suppression ou le déplacement d'une couche (entrée `[i] 00 00 00`), et WRITE MODULE CONFIG LIST. À faire : ajouter ou supprimer une couche, ou une config de module, puis capturer.
3. **Écriture complète** : capturer un flash après CLEAR ALL DATA, ou un premier flash sur un clavier vierge, pour voir l'écriture de tous les enregistrements d'une couche (82, ou 156 avec le second jeu d'emplacements) et la « wipe list ». Attention : c'est une opération destructive.
4. **Réponses d'erreur** (0x11 à 0x19, Busy) à une écriture : jamais observées.
5. **Touche sans liaison sur la couche de base** : écrite none (`07 00`) d'après (G), non vérifié. Seul le cas d'une couche non-base (écrite `0e 00`) est confirmé. À faire : supprimer une liaison sur la couche 0 et capturer. Cela départagera aussi la règle « couche de base » et le réglage « transparent as default » (§10.5). L'octet b1 de la liste n'y joue aucun rôle : c'est `order_id` (G, §9.1).
6. **Configs de modules.** Les réglages sont levés : les 15 réglages Touch, Track et Tune sont reliés à leur index (C+J) et à leur identifiant `MS-n` (G+U), conversion des crans comprise (§9.5). Pour Track 0x00 et 0x01, il restait à confirmer quel libellé a reçu 41 et lequel 19. La saisie n'a pas pu être confirmée, mais l'index 0x00 a été vérifié au toucher (pointeur) le 26/11/2026. Restent ouverts :
   - le rôle de l'index 0x04 (MODE), qu'aucun réglage de NayaFlow n'alimente et que NayaCore n'écrit jamais ;
   - les index Track 0x10 à 0x13, qui portent des liaisons de défilement au clavier mais qu'aucun geste de NayaFlow n'atteint ;
   - les sous-emplacements des boutons Track (maintien, double appui, appui-maintien) : NayaCore les ramène tous au même emplacement (G, §9.5). Reste à savoir si le firmware accepte un hold_tap dans l'emplacement d'un bouton (H), et le double appui n'a aucun encodage connu ;
   - les emplacements des gestes masqués dans l'interface (double appui, pincer et écarter à 3 et 4 doigts du Touch, etc.) et les index que le journal ne nomme pas ;
   - l'action LED simple dans un module et le modificateur entre crochets (« [LALT] ») : causes établies (G, §9.5). Reste à vérifier au clavier qu'une action LED simple écrite en rgb_ug (`18 09 08 07 00 00 00 00 00 00 00`) fonctionne (H, forte) ;
   - les colonnes `invert`, `direction`, `threshold` et `mode` de `module_bindings` : seul `invert` a un effet, l'échange des deux actions d'une paire (G, §9.5). À confirmer par capture : `invert = 1` sur le vertical 2 doigts du Tune devrait écrire SCROLL_UP en 0x10. naya-create-web écrit déjà cette paire échangée (expérimental, §9.5) ; à vérifier au clavier : le sens s'inverse bien ;
   - les valeurs combinées sur la molette du Tune (0x22/0x23) : jamais capturées ; naya-create-web les écrit (expérimental, §9.5). À vérifier au clavier : la molette les exécute, et dans quel sens va le sens horaire (1re action en 0x23 par convention) ;
   - les bornes du firmware : seules celles de l'interface sont connues (U).
7. **Carte LED** : le format est levé (§9.6) : teinte u16 LE et saturation, confirmées en écriture (C). Restent ouverts : l'abandon de V, connu par (G) seulement (à faire : capturer `#800000`, attendu `00 00 64`, saisi hors du sélecteur de NayaFlow) ; si le firmware éteint sur `S == 150` seulement ou sur tout `S > 100` (H ; seul `00 00 96` est jamais écrit). Levé le 30/11/2026 (C) : la sentinelle « LED OFF » `00 00 96` éteint la LED, les gris `00 00 00` l'allument en blanc ; le rôle des LED 0x58 à 0x87 (H : deux barres lumineuses).
8. **Délais d'activité** : laquelle des 3 valeurs de SET ACTIVITY TIMEOUTS est le délai « idle », laquelle le délai « sleep », et le sens de la troisième. À faire : modifier ces réglages dans NayaFlow, puis capturer.
9. **Macros** (0x1005 à 0x1008) : **non prises en charge par le firmware 0.3.41.0** : READ MACRO LIST répond 0x11 Invalid Command (C, 01/12/2026, sonde en lecture seule, §6.1). Aucune macro n'a été créée pendant les tests. NayaCore v6.11.0 n'implémente aucune des quatre commandes et sérialise le TYPE 0x02 en `07` (G, §6.1) : les macros de NayaFlow n'atteignent jamais le clavier. On ne sait pas si le firmware 0.3.41.0 répond à READ MACRO LIST. À faire : lancer la sonde en lecture seule de naya-create-web (§6.1) et noter la réponse (Invalid Command 0x11, No Data 0x18, une liste, ou pas de réponse).
10. **Second jeu d'emplacements (0x52 à 0x9B)** : le double tap est vérifié au clavier (C, 30/11/2026, écrit par naya-create-web, §9.2) : tap après le délai, double tap sur deux appuis rapides, répétition automatique du tap en maintien, relecture identique. Vérifié aussi sur la couche 1 (C, 01/12/2026), avec une enveloppe autour d'un tap transparent. Le firmware a ajouté le second jeu aux couches 0 et 1 après des écritures sur celles-ci : le remplissage n'est donc propre ni à la couche 0 ni à un type d'action. Le côté tap_hold (un hold_tap dans l'enveloppe de 0x52 + k, §9.2) est vérifié aussi (C, 01/12/2026, écrit par naya-create-web) : un appui, puis un second appui maintenu, active l'action du tap_hold, déclenchée au relâchement (constaté). Reste ouvert : la capture d'un flash NayaFlow qui définit un double tap ; savoir si toute écriture de couche fait ajouter le second jeu par le firmware (§9.2).
11. **Sous-codes bluetooth, out et naya** : seuls ceux présents dans le keymap actuel sont connus (C). Leurs tables complètes ne sont pas dans le décompilé exporté. La table LED, elle, est connue (G, §9.3) ; restent les p1 LED que NayaCore n'utilise pas (0x01 à 0x06, 0x0C, 0x0E), à tester par écriture directe (H). À vérifier aussi au clavier : une touche LED_SWIRL (p2 = 2) devrait donner Spectrum, et LED_SPEC (p2 = 3) Swirl (H, §9.3).
12. **Autres écritures SYSTEM et BLE** (SET HOST OS, SET BLE NAME, SELECT BLE PROFILE…) : jamais capturées.
13. **Détection texte** (fwvchk, keyboard_mode_release_toggle) : exécutée et journalisée le 25/11 à 12:10:45 (J), mais jamais capturée avec strace ; les réponses texte attendues ne sont donc pas connues. Elle s'est déclenchée sur un clavier laissé dans un état incohérent par un arrêt brutal de NayaCore. (H) Elle pourrait aussi servir pour un firmware ancien ou un mode particulier.
14. **Validateur de champs** et **calcul du checksum** : absents du décompilé (le parseur se contente de lire l'octet CHK). La plage du XOR n'est donc établie que par les captures (C, 4 322 trames sur 4 322, dont les trames écrites par l'hôte).
15. **Réglages LED du profil** (PWM scanmode, luminosité maximale, led_layer_override) : jamais envoyés par NayaCore 6.11.0 (G, §6.5), donc jamais capturés. Le format de DATA (`FF` puis la valeur) est (H). À tester par envoi direct, par exemple `aa 00 50 00 ed 05 10 14 00 ff 01 fa 04` (SET LED LAYER OVERRIDE à 1), puis la même avec `00`. (H) led_layer_override déciderait si une action LED faite à la touche garde son effet jusqu'au redémarrage du clavier (0), ou seulement jusqu'au prochain changement de couche (1), où l'effet de la couche (b2) reviendrait.
16. **Commandes LED 0xED « commande unique »** : NayaCore peut les relayer, mais leur origine côté NayaFlow n'est pas tracée (G, U). Aucune n'a été capturée.

## Annexe : outil de décodage

`scripts/decode-capture.py` (Python ≥ 3.8, bibliothèque standard, `python3 -I`) :

- lit une capture strace ;
- réassemble les flux par descripteur et par sens, en gérant `<unfinished …>` et `<… resumed>` et en ignorant `ERESTARTSYS` ;
- découpe les trames, vérifie CHK et EOT, et signale SRC/DST inconnue, TYPE inconnu ou LEN > 0xF5 (« OK (cadrage) » ne garantit que le cadrage) ;
- signale les échappements invalides, les chaînes tronquées par strace (`-s` trop petit) et l'absence d'horodatage `-tt`/`-ttt` ;
- affiche une trame par ligne.

Il ne traite que `read`, `write` et `close` : `readv`, `writev`, `pread64`, `recv` et apparentés sont seulement signalés.

Les blocs REMAP (lectures multi-paquets et écritures) sont réassemblés dans tous les modes. Étiquettes d'un bloc douteux :

| Étiquette | Cas |
|---|---|
| INCOMPLET | Paquet manquant ; accusé manquant, c'est-à-dire requête REMAP suivante commencée vers le même appareil avant l'accusé (« accusé manquant … : écriture suivante commencée ») ; bloc non terminé à la fin de la capture |
| DÉSORDONNÉ | Doublon, ordre des ID, accusé orphelin ; accusé mal formé : ID ≠ 00, sans DATA, ou DATA différent de `[index]` (LEN ≠ 4) ; accusé final (STATUS 00) reçu avant l'envoi du paquet d'ID 00 |
| ERREUR | STATUS d'erreur (0x11 à 0x19). Choix conservateur : un Busy (0x12) suivi d'une réémission réussie donne quand même un bloc ERREUR (la réémission forme un second bloc, complet) et le code 1 |
| MALFORMÉ | Le flux réassemblé ne se découpe pas exactement : enregistrement TLV tronqué, emplacement de module 0x4A à 0x51 de moins de 3 octets, carte LED de longueur non multiple de 4, entrée de liste tronquée, reste non découpé |

Code de sortie, quel que soit le mode : 0 sans anomalie ; 1 en cas de trames invalides, d'octets hors trame, de lignes strace douteuses ou d'au moins un bloc douteux (INCOMPLET, DÉSORDONNÉ, ERREUR ou MALFORMÉ) ; 2 si la capture est absente ou inexploitable.

| Option | Effet |
|---|---|
| `--summary` | Compte les commandes, les blocs de lecture REMAP et les écritures REMAP |
| `--keymap` | Réassemble et décode, dans l'ordre chronologique : les lectures de couches, de configs de modules et de cartes LED (une relecture du même index forme un bloc distinct) ; les écritures REMAP (WRITE LAYER LIST/DATA, WRITE MODULE CONFIG LIST/DATA, WRITE LED MAP DATA, CLEAR ALL DATA), c'est-à-dire les paquets H→K d'une même commande (ID N-1 … 0, octet d'index retiré de chaque paquet) avec leurs accusés K→H. Les enregistrements écrits sont décodés comme ceux lus. Une carte LED est résumée par valeur, ses index donnés en plages (exemple : `26 00 64  teinte= 38  octet 3=100  : 134 LED : 0x00-0x0f, 0x11-0x1d, 0x1f-0x87`, puis `00 00 64  teinte=  0  octet 3=100  : LED 16 (0x10), 30 (0x1e)`). Chaque bloc est marqué « complet » ou par une ou plusieurs étiquettes (voir ci-dessous) |
| `--fd N` | Filtre sur un descripteur |
| `--max-bytes N` | Tronque l'affichage des données |
| `--invalid-only` | N'affiche que les trames invalides |

Résultats sur les six captures (code de sortie 0 dans les trois modes, aucun bloc douteux ni MALFORMÉ) :

| Capture | Trames valides | Blocs de lecture | Écritures REMAP |
|---|---|---|---|
| `strace-lecture.txt` | 228 / 228 | 10 complets | 0 |
| `strace-ecriture.txt` | 1 750 / 1 750 | 50 complets | 5 complètes |
| `strace-retour.txt` (figée, 72 368 721 octets) | 354 / 354 | 20 complets | 3 complètes |
| `strace-modules.txt` (figée, 171 433 574 octets) | 1 354 / 1 354 | 70 complets | 8 complètes |
| `strace-gestes.txt` (figée, 96 159 821 octets) | 636 / 636 | 50 complets | 7 complètes |
| `strace-effets.txt` (30/11, 86 619 465 octets) | 850 / 850 | 60 complets | 8 complètes, dont 3 en 3 paquets |

