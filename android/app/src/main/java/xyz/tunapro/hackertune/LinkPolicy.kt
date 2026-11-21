package xyz.tunapro.hackertune

import android.net.Uri

/**
 * Hangi ana çerçeve adresleri uygulamada kalır, hangileri dışarıda açılır (iOS LinkPolicy.swift'in eşi).
 * Alt çerçeveler (gömülü YouTube oynatıcısı) her zaman serbest; bu yalnız ana çerçeve ve yeni pencere
 * isteklerine (target=_blank, window.open) uygulanır.
 */
object LinkPolicy {
    const val HOME = "https://ht.tunapro.xyz/"

    /** Site (yt.tunapro.xyz eski ad, ht.tunapro.xyz'e yönlenir). */
    val appHosts = setOf("ht.tunapro.xyz", "yt.tunapro.xyz")

    private val mediaHostSuffixes = listOf("youtube-nocookie.com", "googlevideo.com", "ytimg.com")
    private val youtubeHosts = setOf("youtube.com", "www.youtube.com", "m.youtube.com")

    fun isAppUrl(uri: Uri): Boolean =
        uri.scheme.equals("https", true) && (uri.host?.lowercase() in appHosts)

    fun staysInApp(uri: Uri): Boolean {
        val host = uri.host?.lowercase() ?: return false
        if (host in appHosts) return true
        if (mediaHostSuffixes.any { host == it || host.endsWith(".$it") }) return true
        if (host in youtubeHosts && (uri.path ?: "").startsWith("/embed")) return true
        return false
    }

    /** WebView'in sayfadan çıkmadan kendisinin işlediği şemalar. */
    fun isInternalScheme(scheme: String?): Boolean =
        scheme?.lowercase() in setOf("about", "data", "blob", "javascript")

    /** İzleme sayfası (/v/<id>): uygulamadan çıkarken PiP'e girilir. */
    fun isWatchPage(url: String?): Boolean {
        val uri = url?.let { Uri.parse(it) } ?: return false
        return isAppUrl(uri) && (uri.path ?: "").startsWith("/v/")
    }
}
