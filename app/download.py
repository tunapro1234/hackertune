"""Media endpoints for the native mobile app (mobile/).

1. Offline downloads: one muxed 720p H.264 + AAC mp4 per video, made on this server and cached under var/dl/.
     POST /api/download/<vid>      start (or join) a job, returns its status
     GET  /api/download/<vid>      status only: none | queued | running | merging | ready | error (+ progress 0..1)
     GET  /api/download/<vid>.mp4  the finished file (FileResponse, Range-capable); 404 + status JSON until ready
   The two streams come the same way the stream proxy in web.py gets them (web._audio_src: one `yt-dlp -g` for
   picture 136/135/134 + sound 140/139, then 4 MB Range requests, re-resolving on 403/410). yt-dlp's own
   download step is not used: YouTube intermittently answers it 403 while the proxy path keeps working. ffmpeg
   then joins them with `-c copy -movflags +faststart` (no re-encoding). Old and excess files are removed by
   age / total size; a job refuses to start when the disk is nearly full.

2. Streaming for native players: HLS playlists that point at the existing stream proxy (/api/audio/<vid>.mp4 and
   .m4a) with byte ranges taken from each stream's `sidx` index. AVPlayer / ExoPlayer then play picture and sound as
   one item (background audio, lock screen, PiP all work), with no transcoding and nothing new stored.
     GET /api/hls/<vid>.m3u8              master playlist (video + one audio rendition)
     GET /api/hls/<vid>/{video,audio}.m3u8 media playlists

The phone never talks to YouTube: every byte comes through this server.
"""
import asyncio
import json
import math
import os
import re
import shutil
import struct
import subprocess
import time
from pathlib import Path

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import FileResponse, JSONResponse, Response

from . import config, db, yt

router = APIRouter()

DL_DIR = config.VAR / "dl"
MAX_BYTES = int(float(os.environ.get("YT_DL_MAX_GB") or 6) * 1024 ** 3)       # all cached downloads together
MAX_AGE_S = float(os.environ.get("YT_DL_MAX_AGE_H") or 72) * 3600            # since the file was last fetched
MIN_FREE = int(float(os.environ.get("YT_DL_MIN_FREE_GB") or 8) * 1024 ** 3)   # don't start a job below this
MAX_JOBS = int(os.environ.get("YT_DL_MAX_JOBS") or 2)
MAX_DURATION_S = int(os.environ.get("YT_DL_MAX_DURATION_S") or 4 * 3600)
JOB_TIMEOUT_S = 45 * 60
FETCH_TRIES = 6       # per chunk: re-resolve the stream URL on 403/410, back off on other errors

_jobs = {}            # vid -> {"status", "progress", "error", "started", "task"}
_sem = None
_cleaned_tmp = False


def _sem_get():
    global _sem
    if _sem is None:
        _sem = asyncio.Semaphore(MAX_JOBS)
    return _sem


def _path(vid):
    return DL_DIR / f"{vid}.mp4"


def _check_vid(vid):
    if not yt.VID_RE.match(vid):
        raise HTTPException(404)
    con = db.connect()
    r = con.execute("SELECT duration FROM videos WHERE vid=?", (vid,)).fetchone()
    if not r:
        raise HTTPException(404, "This video is not in the catalog")
    return r["duration"]


def _status(vid):
    f = _path(vid)
    if f.exists():
        return {"vid": vid, "status": "ready", "progress": 1.0, "size": f.stat().st_size,
                "url": f"/api/download/{vid}.mp4"}
    j = _jobs.get(vid)
    if not j:
        return {"vid": vid, "status": "none", "progress": 0.0}
    out = {"vid": vid, "status": j["status"], "progress": round(j["progress"], 3)}
    if j.get("error"):
        out["error"] = j["error"]
    return out


def cleanup(now=None):
    """Drop downloads not fetched for MAX_AGE_S, then the least recently fetched until the cache fits MAX_BYTES."""
    global _cleaned_tmp
    DL_DIR.mkdir(parents=True, exist_ok=True)
    now = now or time.time()
    if not _cleaned_tmp:  # leftovers of jobs cut short by a restart
        for d in DL_DIR.glob("tmp-*"):
            if not any(d.name == f"tmp-{v}" for v, j in _jobs.items() if j["status"] in ("queued", "running", "merging")):
                shutil.rmtree(d, ignore_errors=True)
        _cleaned_tmp = True
    files = []
    for f in DL_DIR.glob("*.mp4"):
        try:
            st = f.stat()
        except FileNotFoundError:
            continue
        if now - st.st_mtime > MAX_AGE_S:
            f.unlink(missing_ok=True)
        else:
            files.append((st.st_mtime, st.st_size, f))
    total = sum(s for _, s, _ in files)
    for _, s, f in sorted(files):
        if total <= MAX_BYTES:
            break
        f.unlink(missing_ok=True)
        total -= s


async def _fetch_stream(vid, fmt, dest, got, key):
    """Copy one proxied stream (fmt "mp4" = picture, "m4a" = sound) to dest in CHUNK-sized Range requests, like the
    /api/audio proxy does. got[key] = [bytes so far, total] is updated as chunks arrive."""
    from . import web  # lazy: web imports this module
    src = await web._audio_src(vid, fmt)
    total = src["clen"] or None
    pos, fails = 0, 0
    got[key] = [0, total]
    with open(dest, "wb") as fh:
        while total is None or pos < total:
            end = pos + web.CHUNK - 1 if total is None else min(total - 1, pos + web.CHUNK - 1)
            try:
                r = await web._http.get(src["url"], headers={"Range": f"bytes={pos}-{end}"})
                status, body = r.status_code, r.content
            except Exception as e:  # network hiccup
                status, body = f"{type(e).__name__}", b""
            if status in (403, 410):  # the signed URL went stale or was refused: resolve again
                fails += 1
                if fails > FETCH_TRIES:
                    raise RuntimeError(f"YouTube {status} for the {fmt} stream")
                src = await web._audio_src(vid, fmt, fresh=True)
                continue
            if status != 206 or not body:
                fails += 1
                if fails > FETCH_TRIES:
                    raise RuntimeError(f"YouTube answered {status} for the {fmt} stream")
                await asyncio.sleep(min(30, 2 ** fails))
                continue
            if total is None:
                m = re.search(r"/(\d+)$", r.headers.get("content-range", ""))
                total = int(m.group(1)) if m else None
                got[key][1] = total
            fh.write(body)
            pos += len(body)
            got[key][0] = pos
            fails = 0
            if total is None and len(body) < web.CHUNK:
                break
    return pos


def _mux(video, audio, out):
    r = subprocess.run(["ffmpeg", "-nostdin", "-v", "error", "-y", "-i", str(video), "-i", str(audio),
                        "-map", "0:v:0", "-map", "1:a:0", "-c", "copy", "-movflags", "+faststart", str(out)],
                       capture_output=True, text=True, timeout=15 * 60)
    if r.returncode != 0:
        raise RuntimeError("ffmpeg failed: " + r.stderr.strip()[-300:])


async def _run(vid, j):
    tmp = DL_DIR / f"tmp-{vid}"
    try:
        async with _sem_get():
            if _path(vid).exists():
                j["status"], j["progress"] = "ready", 1.0
                return
            cleanup()
            if shutil.disk_usage(DL_DIR).free < MIN_FREE:
                raise RuntimeError("the server's disk is nearly full; try again later")
            shutil.rmtree(tmp, ignore_errors=True)
            tmp.mkdir(parents=True)
            j["status"] = "running"
            got = {}

            async def progress():
                while True:
                    await asyncio.sleep(0.5)
                    total = sum((t or 0) for _, t in got.values())
                    if len(got) == 2 and total:
                        j["progress"] = min(0.97, 0.97 * sum(d for d, _ in got.values()) / total)

            ticker = asyncio.get_running_loop().create_task(progress())
            try:
                async with asyncio.timeout(JOB_TIMEOUT_S), asyncio.TaskGroup() as tg:  # one fails -> both stop
                    tg.create_task(_fetch_stream(vid, "mp4", tmp / "video.mp4", got, "v"))
                    tg.create_task(_fetch_stream(vid, "m4a", tmp / "audio.m4a", got, "a"))
            except TimeoutError:
                raise RuntimeError("timed out")
            except ExceptionGroup as eg:
                raise eg.exceptions[0]
            finally:
                ticker.cancel()
            j["status"], j["progress"] = "merging", 0.97
            await asyncio.to_thread(_mux, tmp / "video.mp4", tmp / "audio.m4a", tmp / f"{vid}.mp4")
            out = tmp / f"{vid}.mp4"
            if not out.exists():
                raise RuntimeError("ffmpeg made no file")
            streams = await asyncio.to_thread(_probe_streams, out)
            if not {"video", "audio"} <= streams:
                raise RuntimeError(f"the file is missing a stream ({sorted(streams)})")
            os.replace(out, _path(vid))
            j["status"], j["progress"] = "ready", 1.0
    except Exception as e:
        j["status"], j["error"] = "error", str(e)[:300]
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
        j.pop("task", None)
        j["finished"] = time.time()


def _probe_streams(f):
    r = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "stream=codec_type", "-of", "json", str(f)],
                       capture_output=True, text=True, timeout=60)
    try:
        return {s["codec_type"] for s in json.loads(r.stdout).get("streams", [])}
    except Exception:
        return set()


def start(vid):
    """Start a job for vid unless the file exists or a job is already queued/running. Returns the status dict."""
    if _path(vid).exists():
        return _status(vid)
    j = _jobs.get(vid)
    if j and (j["status"] in ("queued", "running", "merging") or
              (j["status"] == "error" and time.time() - j.get("finished", 0) < 60)):
        return _status(vid)
    j = _jobs[vid] = {"status": "queued", "progress": 0.0, "error": None, "started": time.time()}
    j["task"] = asyncio.get_running_loop().create_task(_run(vid, j))
    if len(_jobs) > 200:  # forget finished jobs
        for v in [v for v, x in _jobs.items() if x["status"] in ("ready", "error")][:100]:
            _jobs.pop(v, None)
    return _status(vid)


@router.get("/api/download/{vid}.mp4")
async def download_file(vid: str):
    if not yt.VID_RE.match(vid):
        raise HTTPException(404)
    f = _path(vid)
    if not f.exists():
        return JSONResponse(_status(vid), status_code=404)
    try:
        os.utime(f)  # "last fetched" for the age / size cleanup
    except OSError:
        pass
    return FileResponse(f, media_type="video/mp4", filename=f"{vid}.mp4",
                        headers={"Cache-Control": "private, max-age=86400"})


@router.get("/api/download/{vid}")
async def download_status(vid: str):
    if not yt.VID_RE.match(vid):
        raise HTTPException(404)
    return _status(vid)


@router.post("/api/download/{vid}")
async def download_start(vid: str):
    dur = _check_vid(vid)
    if dur and dur > MAX_DURATION_S:
        raise HTTPException(413, f"Videos longer than {MAX_DURATION_S // 3600} hours can't be downloaded")
    return start(vid)


# ---------------- HLS over the stream proxy ----------------

_HLS = {}  # vid -> (made_at, {"video": info, "audio": info})
AUDIO_CODEC = {"140": "mp4a.40.2", "139": "mp4a.40.5"}


def _boxes(b, start=0, end=None):
    i, end = start, len(b) if end is None else end
    while i + 8 <= end:
        size, typ = struct.unpack(">I4s", b[i:i + 8])
        hdr = 8
        if size == 1:
            if i + 16 > end:
                return
            size, hdr = struct.unpack(">Q", b[i + 8:i + 16])[0], 16
        elif size == 0:
            size = end - i
        if size < hdr:
            return
        yield typ.decode("latin-1"), i, size, hdr
        i += size


def _find(b, path, start=0, end=None):
    """First box along a path like ['moov', 'trak', 'tkhd'] -> (offset, size, header)."""
    for typ, off, size, hdr in _boxes(b, start, end):
        if typ == path[0]:
            if len(path) == 1:
                return off, size, hdr
            return _find(b, path[1:], off + hdr, min(off + size, len(b)))
    return None


def parse_index(b):
    """ftyp+moov (init) and the sidx of a DASH fMP4 head -> init length, segments [(offset, size, seconds)],
    video size and codec. Raises ValueError if b doesn't hold the whole sidx yet (with the bytes needed)."""
    sidx = _find(b, ["sidx"])
    moov = _find(b, ["moov"])
    if not moov:
        raise ValueError("no moov")
    if not sidx:
        raise ValueError("no sidx")
    off, size, hdr = sidx
    if off + size > len(b):
        raise BufferError(off + size)
    p = off + hdr
    version = b[p]
    timescale = struct.unpack(">I", b[p + 8:p + 12])[0]
    p += 12
    if version == 0:
        _, first = struct.unpack(">II", b[p:p + 8])
        p += 8
    else:
        _, first = struct.unpack(">QQ", b[p:p + 16])
        p += 16
    count = struct.unpack(">H", b[p + 2:p + 4])[0]
    p += 4
    pos, segs = off + size + first, []
    for _ in range(count):
        ref, dur, _sap = struct.unpack(">III", b[p:p + 12])
        p += 12
        if ref >> 31:
            raise ValueError("nested sidx")
        n = ref & 0x7FFFFFFF
        segs.append((pos, n, dur / timescale))
        pos += n
    info = {"init": moov[0] + moov[1], "segments": segs}
    tkhd = _find(b, ["moov", "trak", "tkhd"])
    if tkhd:
        w, h = struct.unpack(">II", b[tkhd[0] + tkhd[1] - 8:tkhd[0] + tkhd[1]])
        if w >> 16 and h >> 16:
            info["resolution"] = (w >> 16, h >> 16)
    k = b.find(b"avcC", moov[0], moov[0] + moov[1])
    if k > 0:
        info["codec"] = "avc1.%02x%02x%02x" % (b[k + 5], b[k + 6], b[k + 7])
    return info


async def _index(vid, fmt):
    from . import web  # lazy: web imports this module
    for fresh in (False, True):
        src = await web._audio_src(vid, fmt, fresh=fresh)
        want = 65536
        for _ in range(4):
            r = await web._http.get(src["url"], headers={"Range": f"bytes=0-{want - 1}"})
            if r.status_code in (403, 410):
                break
            if r.status_code not in (200, 206):
                raise HTTPException(502, f"YouTube {r.status_code}")
            try:
                info = parse_index(r.content)
            except BufferError as e:
                want = int(e.args[0]) + 1024
                continue
            except ValueError as e:
                raise HTTPException(502, f"Can't index this stream ({e})")
            info["total"] = src["clen"]
            m = re.search(r"[?&]itag=(\d+)", src["url"])
            info["itag"] = m.group(1) if m else None
            if max(s for _, s, _ in info["segments"]) > web.CHUNK:
                raise HTTPException(502, "A segment is larger than the proxy serves in one piece")
            return info
        else:
            raise HTTPException(502, "Stream index too large")
    raise HTTPException(502, "YouTube refused the stream")


async def _hls_info(vid):
    _check_vid(vid)
    c = _HLS.get(vid)
    if c and time.time() - c[0] < 6 * 3600:
        return c[1]
    v, a = await asyncio.gather(_index(vid, "mp4"), _index(vid, "m4a"))
    info = {"video": v, "audio": a}
    _HLS[vid] = (time.time(), info)
    if len(_HLS) > 300:
        for k in sorted(_HLS, key=lambda k: _HLS[k][0])[:100]:
            _HLS.pop(k, None)
    return info


def _bandwidth(i):
    segs = [(s, d) for _, s, d in i["segments"] if d > 0]
    secs = sum(d for _, d in segs) or 1
    peak = max((s * 8 / d for s, d in segs), default=0)
    return int(peak) or 1, int(sum(s for s, _ in segs) * 8 / secs) or 1


M3U8 = "application/vnd.apple.mpegurl"
HLS_HDR = {"Cache-Control": "private, max-age=3600"}


@router.get("/api/hls/{vid}.m3u8")
async def hls_master(vid: str):
    info = await _hls_info(vid)
    v, a = info["video"], info["audio"]
    vp, va = _bandwidth(v)
    ap, aa = _bandwidth(a)
    codecs = f'{v.get("codec", "avc1.4d401f")},{AUDIO_CODEC.get(a.get("itag"), "mp4a.40.2")}'
    res = ",RESOLUTION=%dx%d" % v["resolution"] if v.get("resolution") else ""
    body = ("#EXTM3U\n#EXT-X-VERSION:7\n#EXT-X-INDEPENDENT-SEGMENTS\n"
            f'#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud",NAME="Audio",LANGUAGE="und",DEFAULT=YES,AUTOSELECT=YES,'
            f'CHANNELS="2",URI="/api/hls/{vid}/audio.m3u8"\n'
            f'#EXT-X-STREAM-INF:BANDWIDTH={vp + ap},AVERAGE-BANDWIDTH={va + aa},CODECS="{codecs}"{res},AUDIO="aud"\n'
            f"/api/hls/{vid}/video.m3u8\n")
    return Response(body, media_type=M3U8, headers=HLS_HDR)


@router.get("/api/hls/{vid}/{kind}.m3u8")
async def hls_media(vid: str, kind: str):
    if kind not in ("video", "audio"):
        raise HTTPException(404)
    i = (await _hls_info(vid))[kind]
    uri = f"/api/audio/{vid}.{'mp4' if kind == 'video' else 'm4a'}"
    target = max(1, math.ceil(max((d for _, _, d in i["segments"]), default=1)))
    lines = ["#EXTM3U", "#EXT-X-VERSION:7", f"#EXT-X-TARGETDURATION:{target}", "#EXT-X-MEDIA-SEQUENCE:0",
             "#EXT-X-PLAYLIST-TYPE:VOD", "#EXT-X-INDEPENDENT-SEGMENTS",
             f'#EXT-X-MAP:URI="{uri}",BYTERANGE="{i["init"]}@0"']
    for off, size, dur in i["segments"]:
        lines += [f"#EXTINF:{dur:.5f},", f"#EXT-X-BYTERANGE:{size}@{off}", uri]
    lines.append("#EXT-X-ENDLIST")
    return Response("\n".join(lines) + "\n", media_type=M3U8, headers=HLS_HDR)
