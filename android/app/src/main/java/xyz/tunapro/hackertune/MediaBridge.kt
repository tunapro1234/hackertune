package xyz.tunapro.hackertune

import android.content.Context
import android.os.Build
import android.os.SystemClock
import android.util.Log
import androidx.core.content.ContextCompat
import org.json.JSONObject

/**
 * Sayfanın Media Session'ı ile native oynatma bildirimi arasındaki köprü.
 *
 * Android WebView, sayfanın navigator.mediaSession bilgisini sisteme (kilit ekranı, bildirim, kulaklık
 * tuşları) yansıtmaz. Belge başında enjekte edilen [SHIM] navigator.mediaSession'ı sarar: sayfanın
 * metadata / playbackState / setPositionState / setActionHandler çağrılarını `HTNative.postMessage`
 * ile buraya iletir, native düğmeler de `__htMedia.act(...)` ile sayfanın kendi işleyicisini çağırır.
 * Sitede değişiklik gerekmez. Tüm çağrılar ana iş parçacığında.
 */
object MediaBridge {
    private const val TAG = "HackerTune"

    data class Meta(val title: String, val artist: String, val album: String, val artwork: String?)

    var meta: Meta? = null; private set
    var playing = false; private set
    var durationSec = 0.0; private set
    var positionSec = 0.0; private set
    var rate = 1.0; private set
    var positionAt = SystemClock.elapsedRealtime(); private set
    var actions: Set<String> = emptySet(); private set

    /** Etkinlik (WebView sahibi) ayarlar: sayfaya eylem gönderir. */
    var actionSink: ((action: String, seekTime: Double?) -> Unit)? = null

    /** Servis ayarlar: durum değişince bildirimi/oturumu tazeler. */
    var listener: (() -> Unit)? = null

    /** Etkinlik ayarlar: oynatma durumu değişince PiP parametrelerini tazeler. */
    var stateObserver: (() -> Unit)? = null

    var serviceRunning = false

    fun onMessage(context: Context, raw: String) {
        val o = try { JSONObject(raw) } catch (e: Exception) { return }
        when (o.optString("t")) {
            "meta" -> {
                val m = o.optJSONObject("m")
                meta = m?.let {
                    Meta(it.optString("title"), it.optString("artist"), it.optString("album"),
                        it.optString("artwork").takeIf { a -> a.startsWith("http") })
                }
                if (meta == null) { playing = false; durationSec = 0.0; positionSec = 0.0 }
            }
            "state" -> {
                snapshotPosition()
                playing = o.optString("s") == "playing"
            }
            "pos" -> {
                durationSec = o.optDouble("d", 0.0).takeIf { it.isFinite() } ?: 0.0
                positionSec = o.optDouble("p", 0.0).takeIf { it.isFinite() } ?: 0.0
                rate = o.optDouble("r", 1.0).takeIf { it.isFinite() && it > 0 } ?: 1.0
                positionAt = SystemClock.elapsedRealtime()
            }
            "actions" -> {
                val a = o.optJSONArray("a")
                actions = buildSet { if (a != null) for (i in 0 until a.length()) add(a.optString(i)) }
            }
            else -> return
        }
        if (meta != null && playing && !serviceRunning) startService(context)
        listener?.invoke()
        stateObserver?.invoke()
    }

    /** Konumu şimdiye taşı (oynarken geçen süre kadar ilerlemiş say). */
    private fun snapshotPosition() {
        val now = SystemClock.elapsedRealtime()
        if (playing) positionSec += (now - positionAt) / 1000.0 * rate
        positionAt = now
    }

    fun currentPositionSec(): Double {
        val p = if (playing) positionSec + (SystemClock.elapsedRealtime() - positionAt) / 1000.0 * rate else positionSec
        return if (durationSec > 0) p.coerceIn(0.0, durationSec) else p.coerceAtLeast(0.0)
    }

    fun dispatch(action: String, seekTime: Double? = null) {
        actionSink?.invoke(action, seekTime)
    }

    /** Sayfa kapandı / etkinlik yok oldu: oturumu sıfırla. */
    fun reset() {
        meta = null; playing = false; actions = emptySet(); durationSec = 0.0; positionSec = 0.0
        listener?.invoke()
        stateObserver?.invoke()
    }

    private fun startService(context: Context) {
        try {
            ContextCompat.startForegroundService(context, android.content.Intent(context, PlaybackService::class.java))
            serviceRunning = true
        } catch (e: Exception) {
            // Android 12+: arka plandan ön plan servisi başlatılamaz. Etkinlik öne gelince tekrar denenir.
            Log.w(TAG, "foreground service start refused (sdk ${Build.VERSION.SDK_INT}): $e")
        }
    }

    /** Belge başında (yalnız sitenin kendi kökeninde) çalışır. */
    val SHIM = """
(() => {
  if (window.__htMedia) return;
  const post = (o) => { try { HTNative.postMessage(JSON.stringify(o)); } catch (e) {} };
  const abs = (s) => { try { return new URL(s, location.href).href; } catch (e) { return ""; } };
  const real = navigator.mediaSession || null;
  const handlers = {};
  let meta = null, state = "none";
  const shim = {
    get metadata() { return meta; },
    set metadata(m) {
      meta = m || null;
      try { if (real) real.metadata = m; } catch (e) {}
      const art = m && m.artwork && m.artwork.length ? abs(m.artwork[0].src) : "";
      post({ t: "meta", m: m ? { title: m.title || "", artist: m.artist || "", album: m.album || "", artwork: art } : null });
    },
    get playbackState() { return state; },
    set playbackState(s) {
      state = s;
      try { if (real) real.playbackState = s; } catch (e) {}
      post({ t: "state", s: s });
    },
    setActionHandler(a, f) {
      if (f) handlers[a] = f; else delete handlers[a];
      try { if (real) real.setActionHandler(a, f); } catch (e) {}
      post({ t: "actions", a: Object.keys(handlers) });
    },
    setPositionState(p) {
      try { if (real && real.setPositionState) real.setPositionState(p); } catch (e) {}
      p = p || {};
      post({ t: "pos", d: p.duration || 0, p: p.position || 0, r: p.playbackRate || 1 });
    },
    setCameraActive() {}, setMicrophoneActive() {}
  };
  try { Object.defineProperty(Navigator.prototype, "mediaSession", { get() { return shim; }, configurable: true }); } catch (e) {}
  if (!window.MediaMetadata) {
    window.MediaMetadata = class { constructor(o) { o = o || {}; this.title = o.title || ""; this.artist = o.artist || ""; this.album = o.album || ""; this.artwork = o.artwork || []; } };
  }
  const css = "html.ht-pip,html.ht-pip body{overflow:hidden!important}" +
    "html.ht-pip #player{position:fixed!important;inset:0!important;width:100vw!important;height:100vh!important;" +
    "max-width:none!important;margin:0!important;border-radius:0!important;z-index:2147483647!important;background:#000!important}" +
    "html.ht-pip #player iframe{width:100%!important;height:100%!important}";
  window.__htMedia = {
    act(a, d) {
      const f = handlers[a];
      if (f) { try { f(Object.assign({ action: a }, d || {})); } catch (e) {} return; }
      const el = document.querySelector("audio,video");
      if (!el) return;
      if (a === "play") el.play(); else if (a === "pause") el.pause();
      else if (a === "seekto" && d && d.seekTime != null) el.currentTime = d.seekTime;
    },
    pip(on) {
      if (!document.getElementById("ht-pip-css")) {
        const s = document.createElement("style"); s.id = "ht-pip-css"; s.textContent = css;
        (document.head || document.documentElement).appendChild(s);
      }
      document.documentElement.classList.toggle("ht-pip", !!on);
    }
  };
})();
""".trimIndent()
}
