"""
TikTok playlist downloader.

Downloads every video of a TikTok playlist (and also collections, profiles or
single videos) using yt-dlp. TikTok "playlists" (https://www.tiktok.com/@user/playlist/name-123)
are not supported by yt-dlp out of the box, so this script adds an extractor for them.

Usage:
    python tiktok_dl.py URL [URL ...]
    python tiktok_dl.py --file urls.txt
    python tiktok_dl.py                 (asks for the link)
"""

from __future__ import annotations

import argparse
import itertools
import json
import os
import sys
import urllib.parse
import urllib.request
from pathlib import Path

# The packaged app (.exe) cannot pip-upgrade yt-dlp, so its "update" button downloads the latest
# yt-dlp wheel and points this variable at it. A wheel is a zip, importable straight from sys.path.
_YTDLP_OVERRIDE = os.environ.get('TTDL_YTDLP_PATH')
if _YTDLP_OVERRIDE and os.path.isfile(_YTDLP_OVERRIDE):
    sys.path.insert(0, _YTDLP_OVERRIDE)

try:
    import yt_dlp
    from yt_dlp.extractor.tiktok import TikTokBaseIE, TikTokIE
    from yt_dlp.utils import traverse_obj
except ImportError:
    sys.exit("yt-dlp n'est pas installé. Lancez : python -m pip install -r requirements.txt")


class TikTokPlaylistIE(TikTokBaseIE):
    """Creator playlists ("mix" in the TikTok API): tiktok.com/@user/playlist/<name>-<id>"""

    IE_NAME = 'tiktok:playlist'
    _VALID_URL = (r'https?://(?:www\.)?tiktok\.com/@(?P<user_id>[\w.-]+)/playlist/'
                  r'(?:(?P<title>[^/?#]+)-)?(?P<id>\d+)/?(?:[?#]|$)')
    _API_URL = 'https://www.tiktok.com/api/mix/item_list/'
    _PAGE_COUNT = 30

    def _entries(self, mix_id):
        cursor = 0
        for page in itertools.count(1):
            response = self._download_json(
                self._API_URL, mix_id, f'Téléchargement de la page {page} de la playlist',
                query={'aid': '1988', 'mixId': mix_id, 'count': self._PAGE_COUNT, 'cursor': cursor})

            items = traverse_obj(response, ('itemList', lambda _, v: v['id'])) or []
            for video in items:
                video_id = video['id']
                author = traverse_obj(video, ('author', ('uniqueId', 'secUid', 'id'), {str}, any)) or '_'
                webpage_url = self._create_url(author, video_id)
                yield self.url_result(
                    webpage_url, TikTokIE,
                    **self._parse_aweme_video_web(video, webpage_url, video_id, extract_flat=True))

            if not items or not traverse_obj(response, 'hasMore'):
                break
            next_cursor = traverse_obj(response, 'cursor')
            cursor = int(next_cursor) if str(next_cursor or '').isdigit() else cursor + self._PAGE_COUNT

    def _real_extract(self, url):
        mix_id, title, user_name = self._match_valid_url(url).group('id', 'title', 'user_id')
        title = urllib.parse.unquote(title) if title else mix_id
        return self.playlist_result(self._entries(mix_id), mix_id, f'{user_name} - {title}')


class TikTokShortDramaIE(TikTokBaseIE):
    """Short drama series: tiktok.com/shortdrama/episode/<drama id>/<episode number>

    Any episode link gives the whole series, in episode order. TikTok only serves the videos to
    signed-in accounts, so downloading needs cookies (the app's "Se connecter à TikTok" button).
    """

    IE_NAME = 'tiktok:shortdrama'
    _VALID_URL = r'https?://(?:www\.)?tiktok\.com/shortdrama/(?:[a-z_-]+/)*(?P<id>\d{10,})(?:/(?P<episode>\d+))?/?(?:[?#]|$)'
    _API_BASE = 'https://www.tiktok.com/api/drama/'
    _PAGE_COUNT = 24

    def _entries(self, drama_id):
        cursor = 0
        for page in itertools.count(1):
            response = self._download_json(
                self._API_BASE + 'episode/item_list/', drama_id, f'Téléchargement de la page {page} des épisodes',
                query={'aid': '1988', 'dramaID': drama_id, 'count': self._PAGE_COUNT, 'cursor': cursor})

            items = traverse_obj(response, ('itemList', lambda _, v: v['id'])) or []
            for video in items:
                video_id = video['id']
                author = traverse_obj(video, ('author', ('uniqueId', 'secUid', 'id'), {str}, any)) or '_'
                webpage_url = self._create_url(author, video_id)
                info = self._parse_aweme_video_web(video, webpage_url, video_id, extract_flat=True)
                episode = traverse_obj(video, ('dramaInfo', 'DramaVideoData', 'EpisodeNumber', {int}))
                if episode:
                    info['episode_number'] = episode
                    if not str(info.get('title') or '').lower().startswith('ep'):
                        info['title'] = f"Épisode {episode} - {info.get('title') or ''}".rstrip(' -')
                yield self.url_result(webpage_url, TikTokIE, **info)

            if not items or not traverse_obj(response, 'hasMore'):
                break
            next_cursor = traverse_obj(response, 'cursor')
            cursor = int(next_cursor) if str(next_cursor or '').isdigit() else cursor + self._PAGE_COUNT

    def _real_extract(self, url):
        drama_id = self._match_id(url)
        detail = self._download_json(
            self._API_BASE + 'detail/', drama_id, 'Téléchargement des informations de la série',
            query={'aid': '1988', 'dramaID': drama_id}, fatal=False) or {}
        info = traverse_obj(detail, 'dramaInfo') or {}
        title = info.get('dramaName') or f'Short drama {drama_id}'
        return self.playlist_result(
            self._entries(drama_id), drama_id, title, info.get('description'),
            uploader=traverse_obj(info, ('author', 'user', 'uniqueId')))


def resolve_short_link(url: str) -> str:
    """vm.tiktok.com / vt.tiktok.com / tiktok.com/t/ links redirect to the real page."""
    host = urllib.parse.urlparse(url).netloc.lower()
    path = urllib.parse.urlparse(url).path
    if host in ('vm.tiktok.com', 'vt.tiktok.com') or (host.endswith('tiktok.com') and path.startswith('/t/')):
        req = urllib.request.Request(url, method='HEAD', headers={'User-Agent': 'Mozilla/5.0'})
        try:
            with urllib.request.urlopen(req, timeout=15) as resp:
                return resp.geturl().split('?')[0]
        except Exception as exc:  # keep the original link, yt-dlp will try anyway
            print(f"Impossible de suivre le lien court {url} : {exc}", file=sys.stderr)
    return url


def build_ydl(args, logger=None) -> yt_dlp.YoutubeDL:
    out_dir = Path(args.output).resolve()
    params = {
        # one folder per playlist, numbered files so the playlist order is kept
        'outtmpl': {
            'default': str(out_dir / '%(playlist_title|Videos)s' /
                           '%(playlist_index|0)03d - %(title).70B [%(id)s].%(ext)s'),
        },
        # TikTok formats are already video+audio (no ffmpeg needed). Prefer H.264: some videos (short dramas)
        # also come in H.265, which Windows cannot play without the paid HEVC extension.
        'format': 'best[vcodec^=h264][ext=mp4]/best[ext=mp4]/best',
        'windowsfilenames': True,
        'ignoreerrors': True,               # one deleted/private video must not stop the whole playlist
        'retries': 5,
        'fragment_retries': 5,
        'sleep_interval_requests': args.sleep,
        'sleep_interval': args.sleep,
        'max_sleep_interval': args.sleep * 2 if args.sleep else 0,
        'concurrent_fragment_downloads': 4,
    }
    if not args.no_archive:
        params['download_archive'] = str(out_dir / 'deja_telecharges.txt')
    if args.cookies_from_browser:
        params['cookiesfrombrowser'] = (args.cookies_from_browser,)
    if args.cookies:
        params['cookiefile'] = args.cookies
    if logger:  # --json: run_json handles listing/limit itself, stdout is reserved for events
        params.update({'logger': logger, 'quiet': True, 'noprogress': True})
    elif args.limit:
        params['playlist_items'] = f'1:{args.limit}'
    if args.list and not logger:
        params['extract_flat'] = 'in_playlist'
        params['skip_download'] = True
        params['quiet'] = True

    # auto_init=False so our playlist extractor is tried BEFORE the generic one
    ydl = yt_dlp.YoutubeDL(params, auto_init=False)
    ydl.add_info_extractor(TikTokPlaylistIE())
    ydl.add_info_extractor(TikTokShortDramaIE())
    ydl.add_default_info_extractors()
    return ydl


#
# --json mode: machine-readable events (one JSON object per line on stdout), used by the Electron UI
#

def emit(event: str, **data) -> None:
    sys.stdout.write(json.dumps({'event': event, **data}, ensure_ascii=True) + '\n')
    sys.stdout.flush()


class JsonLogger:
    def __init__(self):
        self.last_error = None

    def debug(self, msg):
        if not msg.startswith('[debug] '):
            emit('log', level='info', message=msg)

    def info(self, msg):
        emit('log', level='info', message=msg)

    def warning(self, msg):
        emit('log', level='warning', message=msg)

    def error(self, msg):
        self.last_error = msg
        emit('log', level='error', message=msg)


def _thumbnail(entry: dict):
    if entry.get('thumbnail'):
        return entry['thumbnail']
    thumbs = [t.get('url') for t in entry.get('thumbnails') or [] if t.get('url')]
    return thumbs[-1] if thumbs else None


def run_json(ydl: yt_dlp.YoutubeDL, logger: JsonLogger, urls: list[str], list_only: bool, limit: int | None) -> int:
    failures = 0
    current = {'id': None}

    def progress_hook(d):
        if d.get('status') != 'downloading':
            return
        total = d.get('total_bytes') or d.get('total_bytes_estimate')
        emit('progress', id=current['id'], downloaded=d.get('downloaded_bytes'), total=total,
             speed=d.get('speed'), eta=d.get('eta'))

    ydl.add_progress_hook(progress_hook)

    for url in urls:
        try:
            info = ydl.extract_info(url, download=False, process=False)
        except Exception as exc:
            emit('playlist_error', url=url, message=str(exc))
            failures += 1
            continue
        if not info:
            emit('playlist_error', url=url, message=logger.last_error or 'Lien non reconnu')
            failures += 1
            continue

        if info.get('_type') in ('playlist', 'multi_video'):
            entries = [e for e in (info.get('entries') or []) if e]
            title = info.get('title') or info.get('id') or 'Videos'
        else:  # a single video
            entries = [info]
            title = 'Videos'
        if limit:
            entries = entries[:limit]

        videos = []
        for i, e in enumerate(entries, 1):
            videos.append({
                'index': i,
                'id': str(e.get('id')),
                'title': e.get('title') or e.get('description') or str(e.get('id')),
                'url': e.get('webpage_url') or e.get('url'),
                'thumbnail': _thumbnail(e),
                'duration': e.get('duration'),
                'uploader': e.get('uploader') or e.get('channel'),
                'archived': bool(ydl.in_download_archive({'id': e.get('id'), 'ie_key': e.get('ie_key') or 'TikTok'})),
            })
        emit('playlist', url=url, title=title, id=info.get('id'), count=len(videos), videos=videos)
        if list_only:
            continue

        for v in videos:
            if v['archived']:
                emit('video_skipped', id=v['id'], reason='Déjà téléchargée')
                continue
            current['id'] = v['id']
            logger.last_error = None
            emit('video_start', id=v['id'], index=v['index'])
            try:
                result = ydl.extract_info(v['url'], download=True, extra_info={
                    'playlist_title': title, 'playlist_index': v['index'], 'playlist_id': info.get('id'),
                    'playlist': title, 'n_entries': len(videos)})
            except Exception as exc:  # e.g. KeyboardInterrupt-like errors or a yt-dlp bug
                result = None
                logger.last_error = str(exc)
            path = None
            if result:
                path = (result.get('requested_downloads') or [{}])[0].get('filepath') or result.get('filepath')
            if path and Path(path).exists():
                emit('video_done', id=v['id'], file=path)
            elif ydl.in_download_archive({'id': v['id'], 'ie_key': 'TikTok'}):
                emit('video_skipped', id=v['id'], reason='Déjà téléchargée')
            else:
                failures += 1
                emit('video_error', id=v['id'], message=logger.last_error or 'Échec du téléchargement')

    emit('done', failures=failures)
    return 1 if failures else 0


def list_playlist(ydl: yt_dlp.YoutubeDL, url: str) -> None:
    info = ydl.extract_info(url, download=False)
    if not info:
        return
    entries = list(info.get('entries') or [info])
    print(f"\n{info.get('title') or url} : {len(entries)} vidéo(s)")
    for i, e in enumerate(entries, 1):
        if e:
            print(f"  {i:3d}. {(e.get('title') or '')[:70]}  ->  {e.get('url') or e.get('webpage_url')}")


def main(argv=None) -> int:
    p = argparse.ArgumentParser(description='Télécharge les vidéos des playlists TikTok.')
    p.add_argument('urls', nargs='*', help='Liens TikTok (playlist, collection, profil ou vidéo)')
    p.add_argument('-f', '--file', help='Fichier texte avec un lien par ligne')
    p.add_argument('-o', '--output', default='downloads', help='Dossier de destination (défaut : downloads)')
    p.add_argument('-l', '--list', action='store_true', help='Affiche seulement la liste des vidéos, sans télécharger')
    p.add_argument('-n', '--limit', type=int, help='Ne télécharge que les N premières vidéos')
    p.add_argument('--sleep', type=float, default=1.0, help='Pause (secondes) entre les vidéos pour éviter les blocages')
    p.add_argument('--no-archive', action='store_true', help='Re-télécharge même les vidéos déjà récupérées')
    p.add_argument('--cookies-from-browser', metavar='NAVIGATEUR',
                   help='Utilise votre session TikTok du navigateur (firefox, chrome, edge...) pour le contenu privé')
    p.add_argument('--cookies', metavar='FICHIER', help='Fichier cookies.txt (format Netscape)')
    p.add_argument('--json', action='store_true', help=argparse.SUPPRESS)  # events for the Electron UI
    p.add_argument('--ytdlp-version', action='store_true', help='Affiche la version de yt-dlp utilisée')
    args = p.parse_args(argv)

    if args.ytdlp_version:
        print(yt_dlp.version.__version__)
        return 0

    if args.json:
        sys.stdout.reconfigure(encoding='utf-8')
        if not args.urls and not args.file:
            emit('done', failures=0)
            return 1

    urls = list(args.urls)
    if args.file:
        lines = Path(args.file).read_text(encoding='utf-8').splitlines()
        urls += [l.strip() for l in lines if l.strip() and not l.strip().startswith('#')]
    if not urls:
        try:
            link = input('Collez le lien de la playlist TikTok : ').strip()
        except EOFError:
            link = ''
        if not link:
            p.print_help()
            return 1
        urls = [link]

    urls = [resolve_short_link(u) for u in urls]
    Path(args.output).mkdir(parents=True, exist_ok=True)

    if args.json:
        logger = JsonLogger()
        with build_ydl(args, logger) as ydl:
            return run_json(ydl, logger, urls, args.list, args.limit)

    with build_ydl(args) as ydl:
        if args.list:
            for u in urls:
                list_playlist(ydl, u)
            return 0
        code = ydl.download(urls)

    print(f"\nTerminé. Fichiers dans : {Path(args.output).resolve()}")
    return code


if __name__ == '__main__':
    sys.exit(main())
