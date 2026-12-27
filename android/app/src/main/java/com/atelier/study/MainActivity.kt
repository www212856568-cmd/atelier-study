package com.atelier.study

import android.annotation.SuppressLint
import android.app.Activity
import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.view.ViewGroup
import android.view.WindowManager
import android.webkit.JavascriptInterface
import android.webkit.PermissionRequest
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.webkit.WebViewAssetLoader
import org.json.JSONObject
import java.io.FilterInputStream
import java.io.InputStream
import java.util.concurrent.Executors

class MainActivity : AppCompatActivity() {

    private lateinit var webView: WebView
    private var filePathCallback: ValueCallback<Array<Uri>>? = null
    private val bgExecutor = Executors.newCachedThreadPool()
    private var lastBackPressMs = 0L

    private val fileChooserLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        val cb = filePathCallback
        filePathCallback = null
        if (cb == null) return@registerForActivityResult

        if (result.resultCode != Activity.RESULT_OK || result.data == null) {
            cb.onReceiveValue(null)
            return@registerForActivityResult
        }

        val data = result.data!!
        val uris = mutableListOf<Uri>()
        val clip = data.clipData
        if (clip != null) {
            for (i in 0 until clip.itemCount) {
                clip.getItemAt(i)?.uri?.let { uris.add(it) }
            }
        } else {
            data.data?.let { uris.add(it) }
        }
        cb.onReceiveValue(if (uris.isNotEmpty()) uris.toTypedArray() else null)
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        // Edge-to-edge immersive fullscreen (safe for Android 7–15 & punch-hole / rounded tablet displays)
        WindowCompat.setDecorFitsSystemWindows(window, false)
        window.statusBarColor = Color.TRANSPARENT
        window.navigationBarColor = Color.TRANSPARENT
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            val lp = window.attributes
            lp.layoutInDisplayCutoutMode =
                WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
            window.attributes = lp
        }
        // Keep tablet screen awake by default while studying (toggleable in topbar)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        applyImmersiveSystemBars()

        webView = WebView(this).apply {
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
            setBackgroundColor(Color.parseColor("#0A0B0E"))
            overScrollMode = WebView.OVER_SCROLL_NEVER
        }
        setContentView(webView)

        val assetLoader = WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this))
            .build()

        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            allowFileAccess = true
            allowContentAccess = true
            mediaPlaybackRequiresUserGesture = false
            useWideViewPort = true
            loadWithOverviewMode = true
            setSupportZoom(false)
            builtInZoomControls = false
            displayZoomControls = false
            // Prevent OS large-font scaling on Xiaomi/Huawei/Samsung tablets from breaking clock layout
            textZoom = 100
            mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
            cacheMode = WebSettings.LOAD_DEFAULT
        }

        webView.addJavascriptInterface(AtelierAndroidBridge(), "AtelierAndroid")

        webView.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(
                view: WebView,
                request: WebResourceRequest
            ): WebResourceResponse? {
                val url = request.url
                if (url.host.equals("appassets.androidplatform.net", ignoreCase = true)) {
                    val path = url.path ?: ""
                    if (path.startsWith("/assets/") &&
                        (path.endsWith(".mp4", ignoreCase = true) || path.endsWith(".webm", ignoreCase = true))
                    ) {
                        val rangeResp = serveAssetVideoWithRange(path.removePrefix("/assets/"), request)
                        if (rangeResp != null) return rangeResp
                    }
                }
                return assetLoader.shouldInterceptRequest(url)
            }

            override fun shouldOverrideUrlLoading(
                view: WebView,
                request: WebResourceRequest
            ): Boolean {
                val url = request.url.toString()
                val host = (request.url.host ?: "").lowercase()
                if (host == "appassets.androidplatform.net") return false
                // Allow embedded music platform frames without jumping out
                if (!request.isForMainFrame) return false
                // Open external links (e.g. APK updates or "原平台 ↗") cleanly in system browser
                openExternalUrlInternal(url)
                return true
            }
        }

        webView.webChromeClient = object : WebChromeClient() {
            override fun onShowFileChooser(
                webView: WebView?,
                callback: ValueCallback<Array<Uri>>?,
                params: FileChooserParams?
            ): Boolean {
                // Cancel any dangling callback so future file taps never freeze
                filePathCallback?.onReceiveValue(null)
                filePathCallback = callback

                val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
                    addCategory(Intent.CATEGORY_OPENABLE)
                    val accepts = params?.acceptTypes?.filter { !it.isNullOrBlank() } ?: emptyList()
                    val allowMulti = params?.mode == FileChooserParams.MODE_OPEN_MULTIPLE
                    putExtra(Intent.EXTRA_ALLOW_MULTIPLE, allowMulti)

                    val mimeTypes = mutableListOf<String>()
                    for (raw in accepts) {
                        for (part in raw.split(",")) {
                            val token = part.trim()
                            when {
                                token.contains("/") -> mimeTypes.add(token)
                                token.equals(".lrc", true) || token.equals(".krc", true) || token.equals(".txt", true) -> {
                                    mimeTypes.add("text/*")
                                    mimeTypes.add("application/octet-stream")
                                }
                                token.equals(".mp4", true) -> mimeTypes.add("video/mp4")
                                token.equals(".webm", true) -> mimeTypes.add("video/webm")
                            }
                        }
                    }

                    if (mimeTypes.size == 1) {
                        type = mimeTypes[0]
                    } else {
                        type = "*/*"
                        if (mimeTypes.isNotEmpty()) {
                            putExtra(Intent.EXTRA_MIME_TYPES, mimeTypes.distinct().toTypedArray())
                        }
                    }
                }

                return try {
                    fileChooserLauncher.launch(intent)
                    true
                } catch (_: Exception) {
                    filePathCallback = null
                    false
                }
            }

            override fun onPermissionRequest(request: PermissionRequest?) {
                try {
                    request?.grant(request.resources)
                } catch (_: Exception) {
                    request?.deny()
                }
            }
        }

        // Push hardware display cutout & safe-area insets into CSS custom properties
        ViewCompat.setOnApplyWindowInsetsListener(webView) { _, insets ->
            val cutout = insets.getInsets(WindowInsetsCompat.Type.displayCutout())
            val ime = insets.getInsets(WindowInsetsCompat.Type.ime())
            val density = resources.displayMetrics.density.coerceAtLeast(1f)
            val topDp = (cutout.top / density).toInt()
            val bottomDp = (maxOf(cutout.bottom, ime.bottom) / density).toInt()
            val leftDp = (cutout.left / density).toInt()
            val rightDp = (cutout.right / density).toInt()
            webView.post {
                webView.evaluateJavascript(
                    "window.__onAndroidInsets && window.__onAndroidInsets($topDp,$bottomDp,$leftDp,$rightDp);",
                    null
                )
            }
            insets
        }

        // Handle hardware / gesture Back button cleanly (dismiss drawer/modal before exit)
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                webView.evaluateJavascript(
                    "(window.__onAndroidBackPress ? window.__onAndroidBackPress() : 'exit')"
                ) { raw ->
                    val res = (raw ?: "").replace("\"", "").trim()
                    if (res != "consumed") {
                        val now = System.currentTimeMillis()
                        if (now - lastBackPressMs < 1800L) {
                            finish()
                        } else {
                            lastBackPressMs = now
                            Toast.makeText(this@MainActivity, "再按一次退出 ATELIER 研习室", Toast.LENGTH_SHORT).show()
                        }
                    }
                }
            }
        })

        webView.loadUrl("https://appassets.androidplatform.net/assets/www/index.html")
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus) applyImmersiveSystemBars()
    }

    override fun onDestroy() {
        bgExecutor.shutdownNow()
        try {
            webView.destroy()
        } catch (_: Exception) {}
        super.onDestroy()
    }

    private fun serveAssetVideoWithRange(assetPath: String, request: WebResourceRequest): WebResourceResponse? {
        return try {
            val afd = assets.openFd(assetPath)
            val totalLen = afd.length
            val mime = if (assetPath.endsWith(".webm", ignoreCase = true)) "video/webm" else "video/mp4"
            val rangeHeader = request.requestHeaders?.entries
                ?.firstOrNull { it.key.equals("Range", ignoreCase = true) }?.value

            var start = 0L
            var end = (totalLen - 1L).coerceAtLeast(0L)
            var isPartial = false

            if (!rangeHeader.isNullOrBlank() && rangeHeader.startsWith("bytes=", ignoreCase = true) && totalLen > 0L) {
                val spec = rangeHeader.substring(6).substringBefore(',').trim()
                val parts = spec.split('-')
                if (parts.size == 2) {
                    val s = parts[0].toLongOrNull()
                    val e = parts[1].toLongOrNull()
                    if (s == null && e != null && e > 0L) {
                        start = (totalLen - e).coerceAtLeast(0L)
                        end = totalLen - 1L
                        isPartial = true
                    } else if (s != null && s in 0L until totalLen) {
                        start = s
                        end = if (e != null) e.coerceAtMost(totalLen - 1L) else totalLen - 1L
                        if (end >= start) isPartial = true
                    }
                }
            }

            val contentLen = (end - start + 1L).coerceAtLeast(0L)
            val rawStream = afd.createInputStream()
            var toSkip = start
            while (toSkip > 0L) {
                val skipped = rawStream.skip(toSkip)
                if (skipped <= 0L) break
                toSkip -= skipped
            }

            val boundedStream: InputStream = object : FilterInputStream(rawStream) {
                private var remaining = contentLen
                override fun read(): Int {
                    if (remaining <= 0L) return -1
                    val b = super.read()
                    if (b >= 0) remaining--
                    return b
                }
                override fun read(b: ByteArray, off: Int, len: Int): Int {
                    if (remaining <= 0L) return -1
                    val toRead = minOf(len.toLong(), remaining).toInt()
                    val n = super.read(b, off, toRead)
                    if (n > 0) remaining -= n
                    return n
                }
                override fun close() {
                    try { super.close() } catch (_: Exception) {}
                    try { afd.close() } catch (_: Exception) {}
                }
            }

            val headers = mutableMapOf(
                "Accept-Ranges" to "bytes",
                "Content-Length" to contentLen.toString(),
                "Cache-Control" to "public, max-age=86400"
            )
            if (isPartial) {
                headers["Content-Range"] = "bytes $start-$end/$totalLen"
                WebResourceResponse(mime, null, 206, "Partial Content", headers, boundedStream)
            } else {
                WebResourceResponse(mime, null, 200, "OK", headers, boundedStream)
            }
        } catch (_: Exception) {
            null
        }
    }

    private fun applyImmersiveSystemBars() {
        try {
            val ctrl = WindowInsetsControllerCompat(window, window.decorView)
            ctrl.systemBarsBehavior =
                WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            ctrl.hide(WindowInsetsCompat.Type.systemBars())
        } catch (_: Exception) {}
    }

    private fun openExternalUrlInternal(url: String) {
        try {
            val intent = Intent(Intent.ACTION_VIEW, Uri.parse(url))
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            startActivity(intent)
        } catch (_: Exception) {
            runOnUiThread {
                Toast.makeText(this, "无法打开链接：$url", Toast.LENGTH_SHORT).show()
            }
        }
    }

    inner class AtelierAndroidBridge {
        @JavascriptInterface
        fun getAppVersion(): String = BuildConfig.VERSION_NAME

        @JavascriptInterface
        fun setKeepScreenOn(enabled: Boolean) {
            runOnUiThread {
                if (enabled) {
                    window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                } else {
                    window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                }
            }
        }

        @JavascriptInterface
        fun getMediaStatus(): String {
            return AtelierMediaNotificationService.getLiveMediaStatusJson(this@MainActivity)
        }

        @JavascriptInterface
        fun mediaControl(action: String, posMs: Long, appId: String): String {
            return AtelierMediaNotificationService.sendMediaControl(this@MainActivity, action, posMs, appId)
        }

        @JavascriptInterface
        fun launchMusicApp(appId: String): String {
            return AtelierMediaNotificationService.launchMusicApp(this@MainActivity, appId)
        }

        @JavascriptInterface
        fun getSystemNotifications(): String {
            return AtelierMediaNotificationService.getSystemNotificationsJson(this@MainActivity)
        }

        @JavascriptInterface
        fun openSystemNotification(key: String): Boolean {
            return AtelierMediaNotificationService.openSystemNotification(key)
        }

        @JavascriptInterface
        fun dismissSystemNotification(key: String): Boolean {
            return AtelierMediaNotificationService.dismissSystemNotification(key)
        }

        @JavascriptInterface
        fun clearAllSystemNotifications(): Boolean {
            return AtelierMediaNotificationService.clearAllSystemNotifications()
        }

        @JavascriptInterface
        fun checkUpdateAsync(reqId: String, feedUrl: String) {
            bgExecutor.execute {
                val json = try {
                    UpdateApiClient.checkUpdateJson(feedUrl, BuildConfig.VERSION_NAME)
                } catch (e: Exception) {
                    JSONObject().apply {
                        put("ok", false)
                        put("currentVersion", BuildConfig.VERSION_NAME)
                        put("message", "检查更新异常：${e.message ?: "请检查网络"}")
                    }.toString()
                }
                val safeId = JSONObject.quote(reqId)
                val safePayload = JSONObject.quote(json)
                runOnUiThread {
                    if (!isDestroyed && !isFinishing) {
                        webView.evaluateJavascript(
                            "window.__onAndroidUpdateResult && window.__onAndroidUpdateResult($safeId, $safePayload);",
                            null
                        )
                    }
                }
            }
        }

        @JavascriptInterface
        fun openNotificationAccessSettings() {
            runOnUiThread {
                try {
                    val intent = Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS)
                    intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    startActivity(intent)
                } catch (_: Exception) {
                    Toast.makeText(
                        this@MainActivity,
                        "请在系统设置中搜索「通知使用权」并允许 ATELIER 研习室",
                        Toast.LENGTH_LONG
                    ).show()
                }
            }
        }

        @JavascriptInterface
        fun fetchLyricsAsync(reqId: String, title: String, artist: String, durationMs: Long) {
            bgExecutor.execute {
                val json = try {
                    LyricsApiClient.fetchLyricsJson(title, artist, durationMs)
                } catch (_: Exception) {
                    "{\"ok\":false}"
                }
                val safeId = JSONObject.quote(reqId)
                val safePayload = JSONObject.quote(json)
                runOnUiThread {
                    if (!isDestroyed && !isFinishing) {
                        webView.evaluateJavascript(
                            "window.__onAndroidLyrics && window.__onAndroidLyrics($safeId, $safePayload);",
                            null
                        )
                    }
                }
            }
        }

        @JavascriptInterface
        fun openExternalUrl(url: String) {
            openExternalUrlInternal(url)
        }
    }
}
