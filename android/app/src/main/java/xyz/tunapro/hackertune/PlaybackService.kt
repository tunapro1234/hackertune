package xyz.tunapro.hackertune

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.wifi.WifiManager
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import android.support.v4.media.MediaMetadataCompat
import android.support.v4.media.session.MediaSessionCompat
import android.support.v4.media.session.PlaybackStateCompat
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors

/**
 * Ön plan "mediaPlayback" servisi: süreç ekran kapalıyken/arka planda yaşasın, kilit ekranı ve bildirim
 * denetimleri (MediaSession) olsun. Sesi WebView'deki <audio> çalar; servis yalnızca oturumu tutar ve
 * düğmeleri [MediaBridge] üzerinden sayfaya iletir. Oturum açık kaldıkça (duraklatılmışken de) ön planda
 * kalır, çünkü Android 12+ arka plandan yeniden ön plana geçmeye izin vermez; "Kapat" ile biter.
 */
class PlaybackService : Service() {

    private lateinit var session: MediaSessionCompat
    private lateinit var nm: NotificationManager
    private val main = Handler(Looper.getMainLooper())
    private val io = Executors.newSingleThreadExecutor()
    private var wakeLock: PowerManager.WakeLock? = null
    private var wifiLock: WifiManager.WifiLock? = null

    private var artUrl: String? = null
    private var art: Bitmap? = null
    private var inForeground = false
    private var stopped = false

    override fun onCreate() {
        super.onCreate()
        nm = getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(
            NotificationChannel(CHANNEL, getString(R.string.channel_playback), NotificationManager.IMPORTANCE_LOW).apply {
                setShowBadge(false)
            }
        )
        session = MediaSessionCompat(this, "HackerTune").apply {
            setSessionActivity(openAppIntent())
            setCallback(object : MediaSessionCompat.Callback() {
                override fun onPlay() = MediaBridge.dispatch("play")
                override fun onPause() = MediaBridge.dispatch("pause")
                override fun onSkipToNext() = MediaBridge.dispatch("nexttrack")
                override fun onSkipToPrevious() = MediaBridge.dispatch("previoustrack")
                override fun onFastForward() = MediaBridge.dispatch("seekforward")
                override fun onRewind() = MediaBridge.dispatch("seekbackward")
                override fun onSeekTo(pos: Long) = MediaBridge.dispatch("seekto", pos / 1000.0)
                override fun onStop() = shutdown()
            })
            isActive = true
        }
        val pm = getSystemService(PowerManager::class.java)
        wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "HackerTune:playback").apply { setReferenceCounted(false) }
        @Suppress("DEPRECATION")
        wifiLock = (applicationContext.getSystemService(Context.WIFI_SERVICE) as WifiManager)
            .createWifiLock(WifiManager.WIFI_MODE_FULL_HIGH_PERF, "HackerTune:playback").apply { setReferenceCounted(false) }

        MediaBridge.serviceRunning = true
        MediaBridge.listener = { refresh() }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        // startForegroundService'ten sonra 5 sn içinde startForeground şart: önce bildirimi kur.
        stopped = false
        MediaBridge.serviceRunning = true
        refresh()
        when (intent?.action) {
            ACT_PLAY -> MediaBridge.dispatch("play")
            ACT_PAUSE -> MediaBridge.dispatch("pause")
            ACT_NEXT -> MediaBridge.dispatch("nexttrack")
            ACT_PREV -> MediaBridge.dispatch("previoustrack")
            ACT_BACK -> MediaBridge.dispatch("seekbackward")
            ACT_FWD -> MediaBridge.dispatch("seekforward")
            ACT_STOP -> shutdown()
        }
        return START_NOT_STICKY
    }

    override fun onTaskRemoved(rootIntent: Intent?) {
        // Görev kaydırılıp kapatıldı: WebView (ve ses) gitti, oturumu da kapat.
        shutdown()
    }

    override fun onDestroy() {
        MediaBridge.serviceRunning = false
        if (MediaBridge.listener != null) MediaBridge.listener = null
        releaseLocks()
        session.isActive = false
        session.release()
        io.shutdownNow()
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    private fun shutdown() {
        if (stopped) return
        stopped = true
        MediaBridge.serviceRunning = false
        MediaBridge.dispatch("pause")
        releaseLocks()
        ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
        inForeground = false
        stopSelf()
    }

    private fun releaseLocks() {
        wakeLock?.takeIf { it.isHeld }?.release()
        wifiLock?.takeIf { it.isHeld }?.release()
    }

    /** MediaBridge durumunu oturuma + bildirime yansıt. */
    private fun refresh() {
        if (stopped) return
        val meta = MediaBridge.meta
        if (meta == null) {
            if (inForeground) shutdown() else { startInForeground(placeholderNotification()); shutdown() }
            return
        }
        val playing = MediaBridge.playing

        if (playing) {
            wakeLock?.acquire(4 * 60 * 60 * 1000L)
            wifiLock?.takeIf { !it.isHeld }?.acquire()
        } else releaseLocks()

        loadArtwork(meta.artwork)

        session.setMetadata(
            MediaMetadataCompat.Builder()
                .putString(MediaMetadataCompat.METADATA_KEY_TITLE, meta.title)
                .putString(MediaMetadataCompat.METADATA_KEY_ARTIST, meta.artist)
                .putString(MediaMetadataCompat.METADATA_KEY_ALBUM, meta.album)
                .putLong(MediaMetadataCompat.METADATA_KEY_DURATION, (MediaBridge.durationSec * 1000).toLong().coerceAtLeast(0))
                .apply { art?.let { putBitmap(MediaMetadataCompat.METADATA_KEY_ALBUM_ART, it) } }
                .build()
        )

        val a = MediaBridge.actions
        var mask = PlaybackStateCompat.ACTION_PLAY or PlaybackStateCompat.ACTION_PAUSE or
            PlaybackStateCompat.ACTION_PLAY_PAUSE or PlaybackStateCompat.ACTION_STOP
        if ("nexttrack" in a) mask = mask or PlaybackStateCompat.ACTION_SKIP_TO_NEXT
        if ("previoustrack" in a) mask = mask or PlaybackStateCompat.ACTION_SKIP_TO_PREVIOUS
        if ("seekforward" in a) mask = mask or PlaybackStateCompat.ACTION_FAST_FORWARD
        if ("seekbackward" in a) mask = mask or PlaybackStateCompat.ACTION_REWIND
        if ("seekto" in a) mask = mask or PlaybackStateCompat.ACTION_SEEK_TO
        session.setPlaybackState(
            PlaybackStateCompat.Builder()
                .setActions(mask)
                .setState(
                    if (playing) PlaybackStateCompat.STATE_PLAYING else PlaybackStateCompat.STATE_PAUSED,
                    (MediaBridge.currentPositionSec() * 1000).toLong(),
                    if (playing) MediaBridge.rate.toFloat() else 0f,
                    SystemClock.elapsedRealtime(),
                )
                .build()
        )

        startInForeground(buildNotification(meta, playing, a))
    }

    private fun startInForeground(n: android.app.Notification) {
        if (inForeground) { nm.notify(NOTIF_ID, n); return }
        val type = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK else 0
        ServiceCompat.startForeground(this, NOTIF_ID, n, type)
        inForeground = true
    }

    private fun buildNotification(meta: MediaBridge.Meta, playing: Boolean, a: Set<String>): android.app.Notification {
        val b = NotificationCompat.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_play)
            .setContentTitle(meta.title)
            .setContentText(meta.artist)
            .setLargeIcon(art)
            .setContentIntent(openAppIntent())
            .setDeleteIntent(actionIntent(ACT_STOP))
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setOnlyAlertOnce(true)
            .setSilent(true)
            .setOngoing(playing)
            .setCategory(NotificationCompat.CATEGORY_TRANSPORT)

        val compact = mutableListOf<Int>()
        var i = 0
        fun add(icon: Int, title: Int, act: String, inCompact: Boolean = false) {
            b.addAction(icon, getString(title), actionIntent(act)); if (inCompact) compact += i; i++
        }
        if ("seekbackward" in a) add(R.drawable.ic_replay, R.string.act_back, ACT_BACK)
        if (playing) add(R.drawable.ic_pause, R.string.act_pause, ACT_PAUSE, true)
        else add(R.drawable.ic_play, R.string.act_play, ACT_PLAY, true)
        if ("seekforward" in a) add(R.drawable.ic_forward, R.string.act_fwd, ACT_FWD)
        if ("nexttrack" in a) add(R.drawable.ic_next, R.string.act_next, ACT_NEXT, true)
        add(R.drawable.ic_close, R.string.act_stop, ACT_STOP)

        b.setStyle(
            androidx.media.app.NotificationCompat.MediaStyle()
                .setMediaSession(session.sessionToken)
                .setShowActionsInCompactView(*compact.toIntArray())
                .setShowCancelButton(true)
                .setCancelButtonIntent(actionIntent(ACT_STOP))
        )
        return b.build()
    }

    private fun placeholderNotification() =
        NotificationCompat.Builder(this, CHANNEL).setSmallIcon(R.drawable.ic_stat_play)
            .setContentTitle(getString(R.string.app_name)).setSilent(true).build()

    private fun openAppIntent(): PendingIntent = PendingIntent.getActivity(
        this, 0,
        Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
    )

    private fun actionIntent(action: String): PendingIntent = PendingIntent.getService(
        this, action.hashCode(),
        Intent(this, PlaybackService::class.java).setAction(action),
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
    )

    private fun loadArtwork(url: String?) {
        if (url == artUrl) return
        artUrl = url
        art = null
        if (url == null) return
        io.execute {
            val bmp = try {
                (URL(url).openConnection() as HttpURLConnection).run {
                    connectTimeout = 8000; readTimeout = 8000
                    try { inputStream.use { BitmapFactory.decodeStream(it) } } finally { disconnect() }
                }
            } catch (e: Exception) { null }
            if (bmp != null) main.post { if (artUrl == url) { art = bmp; refresh() } }
        }
    }

    companion object {
        private const val CHANNEL = "playback"
        private const val NOTIF_ID = 1
        private const val ACT_PLAY = "xyz.tunapro.hackertune.PLAY"
        private const val ACT_PAUSE = "xyz.tunapro.hackertune.PAUSE"
        private const val ACT_NEXT = "xyz.tunapro.hackertune.NEXT"
        private const val ACT_PREV = "xyz.tunapro.hackertune.PREV"
        private const val ACT_BACK = "xyz.tunapro.hackertune.BACK"
        private const val ACT_FWD = "xyz.tunapro.hackertune.FWD"
        private const val ACT_STOP = "xyz.tunapro.hackertune.STOP"
    }
}
