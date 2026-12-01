# TikTok Playlist Downloader

Télécharge toutes les vidéos d'une **playlist TikTok** en MP4 (sans filigrane quand TikTok le permet),
dans l'ordre de la playlist, avec un dossier par playlist.

Fonctionne aussi avec : les **short dramas** (toute la série à partir du lien d'un épisode, compte TikTok
connecté nécessaire), les **collections** (favoris publics), les **profils** entiers, les **vidéos seules**
et les liens courts `vm.tiktok.com`.

## Application Windows (.exe)

Après `Construire-exe.bat`, dans le dossier `dist\` (les .exe ne sont pas versionnés dans le dépôt) :

| Fichier | Usage |
| --- | --- |
| `TikTok-Playlist-Downloader-Setup-1.0.0.exe` | **Installateur** : raccourcis Bureau + menu Démarrer, désinstallable. Recommandé. |
| `TikTok-Playlist-Downloader-Portable-1.0.0.exe` | **Portable** : un seul fichier, rien à installer (s'ouvre en ~20 s : il se décompresse à chaque lancement). |

Ces .exe **n'ont besoin ni de Python ni de Node.js** : le moteur de téléchargement est inclus.
Le bouton **Mettre à jour** télécharge la dernière version de yt-dlp depuis PyPI (empreinte SHA-256 vérifiée,
testée avant d'être utilisée) dans `%APPDATA%\TikTok Playlist Downloader\yt-dlp\`.

Les .exe ne sont pas signés : au premier lancement, Windows SmartScreen peut afficher « Windows a protégé votre
ordinateur » → *Informations complémentaires* → *Exécuter quand même*.

**Reconstruire les .exe** (après une modification du code) : double-cliquez sur `Construire-exe.bat`
(il faut Python 3.13 ou 3.12 et Node.js sur la machine qui construit). Étapes :
1. `tiktok_dl.py` est compilé avec PyInstaller dans `build\engine-dist\` (Python 3.13 : curl_cffi pour 3.14+
   ne s'embarque pas encore) ;
2. electron-builder assemble l'application et ce moteur dans `dist\`.

## Interface graphique (Electron)

Version de développement, depuis le code source : double-cliquez sur **`Interface.bat`**
(il faut [Node.js](https://nodejs.org) et [Python](https://www.python.org/downloads/)).

- Collez un ou plusieurs liens, puis **Aperçu** pour voir les vidéos (miniatures, durée, déjà téléchargées ou non)
  ou **Télécharger** (raccourci `Ctrl+Entrée`).
- Progression vidéo par vidéo et globale, bouton **Arrêter** (relancer reprend là où ça s'est arrêté).
- Pour chaque vidéo : lire le fichier, l'afficher dans le dossier, ou l'ouvrir sur TikTok.
- Choix du dossier (par défaut `Vidéos\TikTok`) et limite du nombre de vidéos.
- **Se connecter** (Compte TikTok) : ouvre tiktok.com dans une fenêtre de l'application, où vous vous connectez
  vous-même (QR code, téléphone, e-mail…). La session est gardée entre les lancements et sert aux contenus réservés
  aux comptes connectés (short dramas, vidéos privées). Avant chaque téléchargement, ses cookies sont écrits dans
  `%APPDATA%\TikTok Playlist Downloader\tiktok_cookies.txt` pour yt-dlp. **Se déconnecter** efface les deux.
- **Mettre à jour** (en haut à droite) met yt-dlp à jour : à faire si TikTok se met à bloquer.
- Au premier lancement, l'interface installe elle-même yt-dlp dans `.venv`.

L'interface est dans `app/` : `main.js` lance `tiktok_dl.py --json` et transmet ses événements (une ligne JSON
par événement) à la page `app/renderer/`. Pour la lancer à la main : `cd app; npm install; npm start`.

## Utilisation en ligne de commande simplifiée (Windows)

1. Installez [Python](https://www.python.org/downloads/) (cochez « Add Python to PATH »).
2. Double-cliquez sur **`Telecharger.bat`**.
3. Collez le lien de la playlist, par exemple :
   `https://www.tiktok.com/@natgeo/playlist/Cinematic-7509464647364283178`
4. Les vidéos arrivent dans `downloads\<créateur> - <playlist>\`.

Au premier lancement, le `.bat` installe tout seul ce qu'il faut ; ensuite il met yt-dlp à jour à chaque lancement
(TikTok change souvent, les mises à jour corrigent les blocages).

> Pour trouver le lien : sur le profil du créateur, ouvrez la playlist → Partager → Copier le lien.

## En ligne de commande

```powershell
.\Telecharger.bat "https://www.tiktok.com/@user/playlist/nom-123456789"
```

ou directement avec Python :

```powershell
.\.venv\Scripts\python.exe tiktok_dl.py URL [URL ...] [options]
```

| Option | Rôle |
| --- | --- |
| `-o DOSSIER` | Dossier de destination (défaut : `downloads`) |
| `-f liens.txt` | Fichier avec un lien par ligne (lignes `#` ignorées) |
| `-l`, `--list` | Affiche la liste des vidéos sans rien télécharger |
| `-n 10` | Ne prend que les 10 premières vidéos |
| `--sleep 2` | Pause entre les vidéos (augmentez-la si TikTok bloque) |
| `--no-archive` | Re-télécharge même les vidéos déjà récupérées |
| `--cookies-from-browser firefox` | Utilise votre session TikTok du navigateur (contenu privé / restreint) |
| `--cookies cookies.txt` | Fichier de cookies au format Netscape |

### Exemples

```powershell
# voir ce que contient une playlist
.\.venv\Scripts\python.exe tiktok_dl.py -l "https://www.tiktok.com/@natgeo/playlist/Cinematic-7509464647364283178"

# plusieurs playlists d'un coup, dans D:\Videos\TikTok
.\.venv\Scripts\python.exe tiktok_dl.py -f liens.txt -o "D:\Videos\TikTok"
```

## Bon à savoir

- **Reprise automatique** : les vidéos déjà téléchargées sont notées dans `downloads\deja_telecharges.txt`.
  Relancer la même playlist ne récupère que les nouvelles vidéos.
- Une vidéo supprimée ou privée est ignorée, le reste de la playlist continue.
- Les fichiers sont nommés `001 - <description> [id].mp4` pour garder l'ordre de la playlist.
- Chrome et Edge chiffrent leurs cookies : si `--cookies-from-browser chrome` échoue, fermez le navigateur
  ou utilisez Firefox.
- yt-dlp ne gère pas les playlists de créateurs (`/playlist/`) nativement : `tiktok_dl.py` ajoute un extracteur
  (`TikTokPlaylistIE`) qui lit l'API `mix/item_list` de TikTok. Si TikTok change cette API, c'est cette classe à corriger.
- Les **short dramas** (`/shortdrama/episode/<série>/<épisode>`) sont gérés par `TikTokShortDramaIE`
  (API `drama/detail` et `drama/episode/item_list`). La liste des épisodes fonctionne sans compte ; TikTok ne fournit
  les vidéos qu'aux comptes connectés, et seulement les épisodes que le compte a le droit de regarder
  (ce sont alors des MP4 ordinaires, sans DRM).
- Format choisi : MP4 **H.264** quand il existe (lisible partout). Certaines vidéos existent aussi en H.265, que
  Windows ne lit pas sans l'extension « HEVC » ; il n'est pris que s'il n'y a pas de H.264.

Téléchargez uniquement des vidéos que vous avez le droit de conserver (usage personnel, vos propres contenus, ou
avec l'accord des créateurs) et respectez les conditions d'utilisation de TikTok.
