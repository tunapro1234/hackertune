package xyz.tunapro.hackertune

import android.annotation.SuppressLint
import android.app.PictureInPictureParams
import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.res.Configuration
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Message
import android.util.Rational
import android.view.View
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.RenderProcessGoneDetail
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.FrameLayout
import android.widget.ProgressBar
import android.widget.TextView
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import org.json.JSONObject

/**
 * https://ht.tunapro.xyz için ince kabuk (iOS kabuğunun Android eşi).
 *
 * Arka plan / ekran kapalı ses: WebView'e onPause/pauseTimers ÇAĞRILMAZ, görüntü süreci görünmezken de
 * önemli sayılır, sayfanın Media Session'ı [MediaBridge] ile [PlaybackService]'e (ön plan mediaPlayback
 * servisi + MediaSession bildirimi) yansıtılır. Geri tuşu uygulamayı kapatmaz, arka plana alır (ses sürer).
 */
class MainActivity : ComponentActivity() {

    private lateinit var web: WebView
    private lateinit var root: View
    private lateinit var errorView: View
    private lateinit var errorDetail: TextView
    private lateinit var spinner: ProgressBar
    private lateinit var fullscreen: FrameLayout
    private var failedUrl: String? = null

    private var customView: View? = null
    private var customViewCallback: WebChromeClient.CustomViewCallback? = null
    private var shimViaDocumentStart = false

    private var fileCallback: ValueCallback<Array<Uri>>? = null
    private val filePicker = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { res ->
        fileCallback?.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(res.resultCode, res.data))
        fileCallback = null
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)

        root = findViewById(R.id.root)
        web = findViewById(R.id.web)
        errorView = findViewById(R.id.error)
        errorDetail = findViewById(R.id.error_detail)
        spinner = findViewById(R.id.spinner)
        fullscreen = findViewById(R.id.fullscreen)
        findViewById<Button>(R.id.retry).setOnClickListener { retry() }
        setupEdgeToEdge()

        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG)
        CookieManager.getInstance().apply {
            setAcceptCookie(true)                     // kimlik çerezi yeniden başlatmalarda kalır
            setAcceptThirdPartyCookies(web, true)     // gömülü YouTube oynatıcısı
        }

        web.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            cacheMode = WebSettings.LOAD_DEFAULT
            mediaPlaybackRequiresUserGesture = false   // dokunmadan otomatik oynatma (iOS: [] )
            allowFileAccess = false
            allowContentAccess = false
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            setSupportMultipleWindows(true)
            javaScriptCanOpenWindowsAutomatically = true
            userAgentString = WebSettings.getDefaultUserAgent(this@MainActivity) + " HackerTuneApp/1.0"
        }
        // Arka planda görüntü süreci "önemli" kalsın; yoksa bellek baskısında ses kesilir.
        web.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false)
        web.webViewClient = Client()
        web.webChromeClient = Chrome()
        web.setDownloadListener { url, _, _, _, _ -> openOutside(Uri.parse(url)) }
        installMediaBridge()

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                when {
                    customView != null -> customViewCallback?.onCustomViewHidden()
                    errorView.visibility != View.VISIBLE && web.canGoBack() -> web.goBack()
                    else -> moveTaskToBack(true)   // kapatma: ses arka planda sürsün
                }
            }
        })

        if (savedInstanceState == null || web.restoreState(savedInstanceState) == null) {
            web.loadUrl(startUrl(intent))
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        intent.data?.let { if (LinkPolicy.isAppUrl(it)) web.loadUrl(it.toString()) }
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        web.saveState(outState)
    }

    override fun onResume() {
        super.onResume()
        if (errorView.visibility == View.VISIBLE) retry()
        else if (web.url == null) web.loadUrl(LinkPolicy.HOME)
    }

    override fun onPause() {
        // Bilerek web.onPause() / pauseTimers() YOK: arka planda ses çalmaya devam etmeli.
        CookieManager.getInstance().flush()
        super.onPause()
    }

    override fun onDestroy() {
        MediaBridge.actionSink = null
        MediaBridge.stateObserver = null
        MediaBridge.reset()
        web.destroy()
        super.onDestroy()
    }

    // --- PiP ---

    /** Tam ekran video ya da izleme sayfasında çalan bir şey varken. */
    private fun wantsPip(): Boolean =
        customView != null || (LinkPolicy.isWatchPage(web.url) && MediaBridge.playing)

    private fun pipParams(): PictureInPictureParams {
        val b = PictureInPictureParams.Builder().setAspectRatio(Rational(16, 9))
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) b.setAutoEnterEnabled(wantsPip()).setSeamlessResizeEnabled(true)
        return b.build()
    }

    private var lastWantsPip: Boolean? = null

    private fun updatePipParams() {
        val w = wantsPip()
        if (w == lastWantsPip) return   // konum güncellemeleri saniyede birkaç kez gelir
        lastWantsPip = w
        try { setPictureInPictureParams(pipParams()) } catch (_: Exception) {}
    }

    override fun onUserLeaveHint() {
        super.onUserLeaveHint()
        // Android 12+ otomatik girer (setAutoEnterEnabled); öncesinde elle.
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S && wantsPip() && !isInPictureInPictureMode) {
            try { enterPictureInPictureMode(pipParams()) } catch (_: Exception) {}
        }
    }

    override fun onPictureInPictureModeChanged(isInPictureInPictureMode: Boolean, newConfig: Configuration) {
        super.onPictureInPictureModeChanged(isInPictureInPictureMode, newConfig)
        // PiP'te yalnız oynatıcı görünsün (sayfaya enjekte edilen CSS sınıfı).
        web.evaluateJavascript("window.__htMedia&&__htMedia.pip($isInPictureInPictureMode)", null)
    }

    // --- Media Session köprüsü ---

    @SuppressLint("JavascriptInterface", "AddJavascriptInterface")
    private fun installMediaBridge() {
        val origins = LinkPolicy.appHosts.map { "https://$it" }.toSet()
        val canListen = WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)
        val canInject = WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)
        if (canListen) {
            // Yalnız sitenin kendi kökeni görür (gömülü YouTube iframe'i göremez).
            WebViewCompat.addWebMessageListener(web, "HTNative", origins) { _, message, _, isMainFrame, _ ->
                if (isMainFrame) message.data?.let { MediaBridge.onMessage(applicationContext, it) }
            }
        } else {
            web.addJavascriptInterface(object {
                @JavascriptInterface fun postMessage(s: String) {
                    web.post { if (LinkPolicy.isAppUrl(Uri.parse(web.url ?: ""))) MediaBridge.onMessage(applicationContext, s) }
                }
            }, "HTNative")
        }
        if (canInject) {
            WebViewCompat.addDocumentStartJavaScript(web, MediaBridge.SHIM, origins)
            shimViaDocumentStart = true
        }
        MediaBridge.stateObserver = { updatePipParams() }
        MediaBridge.actionSink = { action, seekTime ->
            val d = JSONObject().apply { if (seekTime != null) put("seekTime", seekTime) }
            web.evaluateJavascript("window.__htMedia&&__htMedia.act(${JSONObject.quote(action)},$d)", null)
        }
    }

    // --- yardımcılar ---

    private fun setupEdgeToEdge() {
        WindowCompat.setDecorFitsSystemWindows(window, false)
        ViewCompat.setOnApplyWindowInsetsListener(root) { v, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
            val ime = insets.getInsets(WindowInsetsCompat.Type.ime())
            if (customView != null) v.setPadding(0, 0, 0, 0)
            else v.setPadding(bars.left, bars.top, bars.right, maxOf(bars.bottom, ime.bottom))
            WindowInsetsCompat.CONSUMED
        }
        val night = (resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES
        WindowCompat.getInsetsController(window, window.decorView).apply {
            isAppearanceLightStatusBars = !night
            isAppearanceLightNavigationBars = !night
        }
    }

    private fun startUrl(intent: Intent?): String =
        intent?.data?.takeIf { LinkPolicy.isAppUrl(it) }?.toString() ?: LinkPolicy.HOME

    private fun openOutside(uri: Uri) {
        try {
            val i = if (uri.scheme == "intent") Intent.parseUri(uri.toString(), Intent.URI_INTENT_SCHEME)
                else Intent(Intent.ACTION_VIEW, uri)   // YouTube linkleri kuruluysa YouTube uygulamasında açılır
            i.addCategory(Intent.CATEGORY_BROWSABLE)
            startActivity(i)
        } catch (e: Exception) {
            Toast.makeText(this, R.string.no_app, Toast.LENGTH_SHORT).show()
        }
    }

    /** true = WebView yüklemesin (dışarıda açıldı). */
    private fun routeOutside(uri: Uri): Boolean = when {
        LinkPolicy.isInternalScheme(uri.scheme) -> false
        uri.scheme.equals("http", true) || uri.scheme.equals("https", true) ->
            if (LinkPolicy.staysInApp(uri)) false else { openOutside(uri); true }
        else -> { openOutside(uri); true }   // mailto:, tel:, intent:, vnd.youtube: ...
    }

    private fun retry() {
        spinner.visibility = View.VISIBLE
        web.loadUrl(failedUrl ?: web.url ?: LinkPolicy.HOME)
    }

    private fun showError(message: String, url: String?) {
        failedUrl = url
        spinner.visibility = View.INVISIBLE
        errorDetail.text = message
        errorView.visibility = View.VISIBLE
    }

    private fun hideError() {
        failedUrl = null
        spinner.visibility = View.INVISIBLE
        errorView.visibility = View.GONE
    }

    private fun setSystemBarsHidden(hidden: Boolean) {
        WindowCompat.getInsetsController(window, window.decorView).apply {
            if (hidden) {
                systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
                hide(WindowInsetsCompat.Type.systemBars())
            } else show(WindowInsetsCompat.Type.systemBars())
        }
        ViewCompat.requestApplyInsets(root)
    }

    private inner class Client : WebViewClient() {
        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
            if (!request.isForMainFrame) return false   // iframe'ler (YouTube oynatıcısı) serbest
            return routeOutside(request.url)
        }

        override fun onPageStarted(view: WebView, url: String?, favicon: android.graphics.Bitmap?) {
            // Eski WebView (DOCUMENT_START_SCRIPT yok): mümkün olduğunca erken enjekte et.
            if (!shimViaDocumentStart && LinkPolicy.isAppUrl(Uri.parse(url ?: ""))) view.evaluateJavascript(MediaBridge.SHIM, null)
            MediaBridge.reset()   // yeni belge: eski oturum geçersiz
        }

        override fun onPageCommitVisible(view: WebView, url: String?) = hideError()

        override fun doUpdateVisitedHistory(view: WebView, url: String?, isReload: Boolean) {
            updatePipParams()   // SPA içi gezinti: izleme sayfasında mıyız?
        }

        override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
            if (request.isForMainFrame) showError(error.description?.toString() ?: "", request.url.toString())
        }

        override fun onReceivedHttpError(view: WebView, request: WebResourceRequest, response: WebResourceResponse) {
            if (request.isForMainFrame && response.statusCode in 500..599) {
                showError(getString(R.string.server_down, response.statusCode), request.url.toString())
            }
        }

        override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
            MediaBridge.reset()
            recreate()
            return true
        }
    }

    private inner class Chrome : WebChromeClient() {
        override fun onShowCustomView(view: View, callback: CustomViewCallback) {
            if (customView != null) { callback.onCustomViewHidden(); return }
            customView = view
            customViewCallback = callback
            fullscreen.addView(view, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
            fullscreen.visibility = View.VISIBLE
            setSystemBarsHidden(true)
            updatePipParams()
        }

        override fun onHideCustomView() {
            val v = customView ?: return
            fullscreen.removeView(v)
            fullscreen.visibility = View.GONE
            customView = null
            customViewCallback = null
            setSystemBarsHidden(false)
            updatePipParams()
        }

        override fun onShowFileChooser(view: WebView, callback: ValueCallback<Array<Uri>>, params: FileChooserParams): Boolean {
            fileCallback?.onReceiveValue(null)
            fileCallback = callback
            return try {
                filePicker.launch(params.createIntent().apply { addCategory(Intent.CATEGORY_OPENABLE) })
                true
            } catch (e: ActivityNotFoundException) {
                fileCallback = null
                false
            }
        }

        /** target=_blank / window.open: site aynı görünümde, gerisi dışarıda. */
        override fun onCreateWindow(view: WebView, isDialog: Boolean, isUserGesture: Boolean, resultMsg: Message): Boolean {
            val probe = WebView(view.context)
            probe.webViewClient = object : WebViewClient() {
                override fun shouldOverrideUrlLoading(v: WebView, request: WebResourceRequest): Boolean {
                    if (!routeOutside(request.url)) web.loadUrl(request.url.toString())
                    v.destroy()
                    return true
                }
            }
            (resultMsg.obj as WebView.WebViewTransport).webView = probe
            resultMsg.sendToTarget()
            return true
        }
    }
}
