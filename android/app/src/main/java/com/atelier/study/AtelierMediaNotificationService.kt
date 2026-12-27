package com.atelier.study

import android.app.Notification
import android.app.PendingIntent
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.media.AudioManager
import android.media.MediaMetadata
import android.media.session.MediaController
import android.media.session.MediaSessionManager
import android.media.session.PlaybackState
import android.os.SystemClock
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import android.view.KeyEvent
import androidx.core.app.NotificationManagerCompat
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.CopyOnWriteArrayList

class AtelierMediaNotificationService : NotificationListenerService() {

    data class NotifItem(
        val key: String,
        val packageName: String,
        val appName: String,
        val title: String,
        val text: String,
        val postTime: Long,
        val contentIntent: PendingIntent?
    )

    override fun onListenerConnected() {
        super.onListenerConnected()
        activeService = this
        refreshActiveNotifications(this)
    }

    override fun onListenerDisconnected() {
        super.onListenerDisconnected()
        if (activeService === this) activeService = null
    }

    override fun onNotificationPosted(sbn: StatusBarNotification?) {
        if (sbn == null) return
        val entry = toNotifItem(this, sbn) ?: return
        upsertNotification(entry)
    }

    override fun onNotificationRemoved(sbn: StatusBarNotification?) {
        if (sbn == null) return
        recentNotifications.removeAll { it.key == sbn.key }
    }

    companion object {
        @Volatile
        private var activeService: AtelierMediaNotificationService? = null
        private val recentNotifications = CopyOnWriteArrayList<NotifItem>()

        private val KUGOU_PKGS = listOf("com.kugou.android.hd", "com.kugou.android.pad", "com.kugou.android", "com.kugou.android.lite")
        private val QQ_PKGS = listOf("com.tencent.qqmusicpad", "com.tencent.qqmusic", "com.tencent.qqmusiclite")
        private val NETEASE_PKGS = listOf("com.netease.cloudmusic.pad", "com.netease.cloudmusic", "com.netease.cloudmusic.lite")

        fun hasNotificationAccess(context: Context): Boolean {
            return try {
                NotificationManagerCompat.getEnabledListenerPackages(context)
                    .contains(context.packageName)
            } catch (_: Exception) {
                false
            }
        }

        private fun resolveInstalledPackage(context: Context, candidates: List<String>): String? {
            val pm = context.packageManager
            for (pkg in candidates) {
                try {
                    if (pm.getLaunchIntentForPackage(pkg) != null) return pkg
                } catch (_: Exception) {}
            }
            return null
        }

        private fun getAppDisplayName(context: Context, pkg: String): String {
            val low = pkg.lowercase()
            when {
                low == "com.tencent.mm" -> return "微信"
                low == "com.tencent.mobileqq" || low == "com.tencent.tim" -> return "QQ"
                low.contains("kugou") -> return "酷狗音乐"
                low.contains("qqmusic") -> return "QQ音乐"
                low.contains("cloudmusic") -> return "网易云音乐"
                low.contains("dingtalk") || low.contains("rimet") -> return "钉钉"
                low.contains("lark") || low.contains("feishu") -> return "飞书"
                low.contains("calendar") -> return "日历"
                low.contains("mms") || low.contains("messaging") -> return "短信"
                low.contains("bili") -> return "Bilibili"
                low.contains("zhihu") -> return "知乎"
                low.contains("xhs") || low.contains("xingin") -> return "小红书"
            }
            return try {
                val ai = context.packageManager.getApplicationInfo(pkg, 0)
                context.packageManager.getApplicationLabel(ai).toString()
            } catch (_: Exception) {
                pkg.substringAfterLast('.')
            }
        }

        private fun toNotifItem(context: Context, sbn: StatusBarNotification): NotifItem? {
            val pkg = sbn.packageName ?: return null
            if (pkg == context.packageName) return null
            val n = sbn.notification ?: return null

            // Filter out noisy persistent/ongoing background services, group summaries & media transport cards
            if (sbn.isOngoing) return null
            if ((n.flags and Notification.FLAG_GROUP_SUMMARY) != 0) return null
            if ((n.flags and Notification.FLAG_FOREGROUND_SERVICE) != 0) return null
            if (n.category == Notification.CATEGORY_TRANSPORT || n.category == Notification.CATEGORY_SERVICE) return null

            val extras = n.extras ?: return null
            val title = (extras.getCharSequence(Notification.EXTRA_TITLE)?.toString() ?: "").trim()
            val bigText = (extras.getCharSequence(Notification.EXTRA_BIG_TEXT)?.toString() ?: "").trim()
            val rawText = (extras.getCharSequence(Notification.EXTRA_TEXT)?.toString() ?: "").trim()
            val body = if (bigText.isNotEmpty()) bigText else rawText
            if (title.isEmpty() && body.isEmpty()) return null

            return NotifItem(
                key = sbn.key,
                packageName = pkg,
                appName = getAppDisplayName(context, pkg),
                title = title.ifEmpty { getAppDisplayName(context, pkg) },
                text = body.take(180),
                postTime = sbn.postTime,
                contentIntent = n.contentIntent
            )
        }

        private fun upsertNotification(item: NotifItem) {
            recentNotifications.removeAll { it.key == item.key }
            recentNotifications.add(0, item)
            while (recentNotifications.size > 24) {
                recentNotifications.removeAt(recentNotifications.size - 1)
            }
        }

        private fun refreshActiveNotifications(context: Context) {
            val svc = activeService ?: return
            try {
                val list = svc.activeNotifications ?: return
                val fresh = mutableListOf<NotifItem>()
                for (sbn in list.sortedByDescending { it.postTime }) {
                    val item = toNotifItem(context, sbn) ?: continue
                    fresh.add(item)
                    if (fresh.size >= 24) break
                }
                recentNotifications.clear()
                recentNotifications.addAll(fresh)
            } catch (_: Exception) {}
        }

        fun getSystemNotificationsJson(context: Context): String {
            val hasAccess = hasNotificationAccess(context)
            if (hasAccess && recentNotifications.isEmpty()) {
                refreshActiveNotifications(context)
            }
            val arr = JSONArray()
            for (item in recentNotifications) {
                arr.put(JSONObject().apply {
                    put("key", item.key)
                    put("packageName", item.packageName)
                    put("appName", item.appName)
                    put("title", item.title)
                    put("text", item.text)
                    put("timeMs", item.postTime)
                    put("canOpen", item.contentIntent != null)
                })
            }
            return JSONObject().apply {
                put("hasAccess", hasAccess)
                put("connected", activeService != null)
                put("items", arr)
            }.toString()
        }

        fun openSystemNotification(key: String): Boolean {
            val item = recentNotifications.firstOrNull { it.key == key } ?: return false
            val pi = item.contentIntent ?: return false
            return try {
                pi.send()
                true
            } catch (_: Exception) {
                false
            }
        }

        fun dismissSystemNotification(key: String): Boolean {
            recentNotifications.removeAll { it.key == key }
            try {
                activeService?.cancelNotification(key)
            } catch (_: Exception) {}
            return true
        }

        fun clearAllSystemNotifications(): Boolean {
            val keys = recentNotifications.map { it.key }
            recentNotifications.clear()
            for (k in keys) {
                try { activeService?.cancelNotification(k) } catch (_: Exception) {}
            }
            return true
        }

        private fun formatPackageName(pkg: String?): Pair<String, String> {
            val p = (pkg ?: "").lowercase()
            return when {
                p.contains("kugou") -> "kugou" to "酷狗音乐"
                p.contains("qqmusic") -> "qqmusic" to "QQ音乐"
                p.contains("netease") || p.contains("cloudmusic") -> "netease" to "网易云音乐"
                p.contains("spotify") -> "system" to "Spotify"
                p.contains("apple") -> "system" to "Apple Music"
                p.contains("bili") -> "system" to "Bilibili"
                p.contains("kuwo") -> "system" to "酷我音乐"
                p.contains("migu") -> "system" to "咪咕音乐"
                p.contains("luna") || p.contains("soda") -> "system" to "汽水音乐"
                p.contains("chrome") -> "system" to "Chrome 音频"
                p.contains("edge") -> "system" to "Edge 音频"
                else -> "system" to "安卓本机音乐"
            }
        }

        private fun pickActiveController(context: Context): MediaController? {
            if (!hasNotificationAccess(context)) return null
            return try {
                val mgr = context.getSystemService(Context.MEDIA_SESSION_SERVICE) as? MediaSessionManager
                    ?: return null
                val cn = ComponentName(context, AtelierMediaNotificationService::class.java)
                val list = mgr.getActiveSessions(cn)
                if (list.isEmpty()) return null
                list.firstOrNull { it.playbackState?.state == PlaybackState.STATE_PLAYING }
                    ?: list.firstOrNull { it.metadata != null }
                    ?: list[0]
            } catch (_: Exception) {
                null
            }
        }

        fun launchMusicApp(context: Context, appId: String): String {
            val id = appId.lowercase()
            val (label, pkgs) = when (id) {
                "qqmusic" -> "QQ音乐" to QQ_PKGS
                "netease" -> "网易云音乐" to NETEASE_PKGS
                else -> "酷狗音乐" to KUGOU_PKGS
            }
            val pkg = resolveInstalledPackage(context, pkgs)
            if (pkg == null) {
                return JSONObject().apply {
                    put("ok", false)
                    put("notInstalled", true)
                    put("message", "未在平板检测到 $label，可先安装或直接点「切内置音频」无需后台听歌")
                }.toString()
            }
            return try {
                val intent = context.packageManager.getLaunchIntentForPackage(pkg)
                    ?: throw RuntimeException("no launch intent")
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                context.startActivity(intent)
                JSONObject().apply {
                    put("ok", true)
                    put("message", "正在打开 $label，播放歌曲后切回本窗口即可自动同步歌词")
                }.toString()
            } catch (_: Exception) {
                JSONObject().apply {
                    put("ok", false)
                    put("message", "无法直接唤起 $label，请手动从桌面打开一次")
                }.toString()
            }
        }

        fun getLiveMediaStatusJson(context: Context): String {
            val hasNotif = hasNotificationAccess(context)
            val kgPkg = resolveInstalledPackage(context, KUGOU_PKGS)
            val qqPkg = resolveInstalledPackage(context, QQ_PKGS)
            val nePkg = resolveInstalledPackage(context, NETEASE_PKGS)

            val ctrl = pickActiveController(context)
            val activePkg = (ctrl?.packageName ?: "").lowercase()
            val clientsObj = JSONObject().apply {
                put("kugou", JSONObject().apply {
                    put("installed", kgPkg != null)
                    put("running", activePkg.contains("kugou"))
                    put("exePath", kgPkg ?: "")
                })
                put("qqmusic", JSONObject().apply {
                    put("installed", qqPkg != null)
                    put("running", activePkg.contains("qqmusic"))
                    put("exePath", qqPkg ?: "")
                })
                put("netease", JSONObject().apply {
                    put("installed", nePkg != null)
                    put("running", activePkg.contains("netease") || activePkg.contains("cloudmusic"))
                    put("exePath", nePkg ?: "")
                })
            }

            val root = JSONObject().apply {
                put("installed", kgPkg != null || qqPkg != null || nePkg != null)
                put("running", ctrl != null)
                put("clients", clientsObj)
                put("hasNotificationAccess", hasNotif)
                put("activeApp", "none")
                put("source", "idle")
                put("appName", "")
                put("playing", false)
                put("title", "")
                put("artist", "")
                put("album", "")
                put("positionMs", 0L)
                put("estimatedPosMs", 0L)
                put("durationMs", 0L)
                put("hasTimeline", false)
                put("canSeek", false)
                put("syncMode", "idle")
                put("serverTimeMs", System.currentTimeMillis())
                put("recentTracks", JSONArray())
            }

            if (ctrl == null) return root.toString()

            val meta = ctrl.metadata
            val pb = ctrl.playbackState
            val title = (meta?.getString(MediaMetadata.METADATA_KEY_TITLE) ?: "").trim()
            val artist = (meta?.getString(MediaMetadata.METADATA_KEY_ARTIST)
                ?: meta?.getString(MediaMetadata.METADATA_KEY_ALBUM_ARTIST)
                ?: "").trim()
            val album = (meta?.getString(MediaMetadata.METADATA_KEY_ALBUM) ?: "").trim()
            val durationMs = (meta?.getLong(MediaMetadata.METADATA_KEY_DURATION) ?: 0L).coerceAtLeast(0L)
            val isPlaying = pb?.state == PlaybackState.STATE_PLAYING
            val canSeek = pb != null && ((pb.actions and PlaybackState.ACTION_SEEK_TO) != 0L)

            var posMs = (pb?.position ?: 0L).coerceAtLeast(0L)
            val hasUpdate = pb != null && pb.lastPositionUpdateTime > 0L
            if (isPlaying && hasUpdate) {
                val speed = if (pb!!.playbackSpeed > 0f) pb.playbackSpeed else 1f
                val delta = ((SystemClock.elapsedRealtime() - pb.lastPositionUpdateTime) * speed).toLong()
                if (delta in 0..600_000L) posMs += delta
                if (durationMs > 1000L && posMs > durationMs) posMs = durationMs
            }

            val hasTimeline = (durationMs > 1000L && (hasUpdate || posMs > 0L)) || (posMs > 0L && hasUpdate)
            val (cid, appLabel) = formatPackageName(ctrl.packageName)

            root.put("running", true)
            root.put("activeApp", cid)
            root.put("source", "smtc_$cid")
            root.put("appName", appLabel)
            root.put("playing", isPlaying)
            root.put("title", title)
            root.put("artist", artist)
            root.put("album", album)
            root.put("positionMs", posMs)
            root.put("estimatedPosMs", posMs)
            root.put("durationMs", durationMs)
            root.put("hasTimeline", hasTimeline)
            root.put("canSeek", canSeek)
            root.put("syncMode", if (hasTimeline) "exact_smtc" else "estimated")
            return root.toString()
        }

        fun sendMediaControl(context: Context, action: String, posMs: Long, appId: String = "kugou"): String {
            if (action == "launch") {
                return launchMusicApp(context, appId)
            }

            val ctrl = pickActiveController(context)
            val (_, appLabel) = formatPackageName(ctrl?.packageName)

            if (action == "seek" && posMs >= 0L) {
                if (ctrl != null) {
                    val canSeek = ((ctrl.playbackState?.actions ?: 0L) and PlaybackState.ACTION_SEEK_TO) != 0L
                    return try {
                        ctrl.transportControls.seekTo(posMs)
                        val sec = posMs / 1000L
                        val mmss = String.format("%02d:%02d", sec / 60L, sec % 60L)
                        JSONObject().apply {
                            put("ok", true)
                            put("seeked", true)
                            put("positionMs", posMs)
                            put("message", "$appLabel 已跳转至 $mmss")
                        }.toString()
                    } catch (_: Exception) {
                        JSONObject().apply {
                            put("ok", false)
                            put("seekUnsupported", true)
                            put("canSeek", canSeek)
                            put("message", "$appLabel 暂不支持外部拖进度，本次仅对齐了歌词")
                        }.toString()
                    }
                }
                return JSONObject().apply {
                    put("ok", false)
                    put("seekUnsupported", true)
                    put("message", "后台暂无播放中的音乐，可点「启动酷狗」或切换到「音频台」无需后台直接听歌")
                }.toString()
            }

            if (ctrl != null) {
                try {
                    when (action) {
                        "playpause" -> {
                            if (ctrl.playbackState?.state == PlaybackState.STATE_PLAYING) {
                                ctrl.transportControls.pause()
                            } else {
                                ctrl.transportControls.play()
                            }
                        }
                        "next" -> ctrl.transportControls.skipToNext()
                        "prev" -> ctrl.transportControls.skipToPrevious()
                    }
                    return JSONObject().apply { put("ok", true) }.toString()
                } catch (_: Exception) {}
            }

            // If no active music session exists and user hits Play, try media key AND offer helpful hint / fallback
            val keyCode = when (action) {
                "playpause" -> KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE
                "next" -> KeyEvent.KEYCODE_MEDIA_NEXT
                "prev" -> KeyEvent.KEYCODE_MEDIA_PREVIOUS
                else -> 0
            }
            if (keyCode != 0) {
                return try {
                    val am = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
                    val now = SystemClock.uptimeMillis()
                    am.dispatchMediaKeyEvent(KeyEvent(now, now, KeyEvent.ACTION_DOWN, keyCode, 0))
                    am.dispatchMediaKeyEvent(KeyEvent(now, now, KeyEvent.ACTION_UP, keyCode, 0))
                    JSONObject().apply {
                        put("ok", true)
                        if (ctrl == null && !am.isMusicActive) {
                            put("noActivePlayer", true)
                            put("message", "后台暂未检测到播放中的音乐，可点上方「启动」唤醒音乐 App，或点「免开后台 · 切内置音乐」")
                        }
                    }.toString()
                } catch (_: Exception) {
                    JSONObject().apply {
                        put("ok", false)
                        put("message", "请先点上方启动音乐 App，或切换到「音频台」直接播放")
                    }.toString()
                }
            }

            return JSONObject().apply { put("ok", false) }.toString()
        }
    }
}
