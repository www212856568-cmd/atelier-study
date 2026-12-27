package com.atelier.study

import android.content.ComponentName
import android.content.Context
import android.media.AudioManager
import android.media.MediaMetadata
import android.media.session.MediaController
import android.media.session.MediaSessionManager
import android.media.session.PlaybackState
import android.os.SystemClock
import android.service.notification.NotificationListenerService
import android.view.KeyEvent
import androidx.core.app.NotificationManagerCompat
import org.json.JSONArray
import org.json.JSONObject

class AtelierMediaNotificationService : NotificationListenerService() {

    companion object {
        fun hasNotificationAccess(context: Context): Boolean {
            return try {
                NotificationManagerCompat.getEnabledListenerPackages(context)
                    .contains(context.packageName)
            } catch (_: Exception) {
                false
            }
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

        fun getLiveMediaStatusJson(context: Context): String {
            val hasNotif = hasNotificationAccess(context)
            val root = JSONObject().apply {
                put("installed", true)
                put("running", false)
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

            val ctrl = pickActiveController(context) ?: return root.toString()
            val meta = ctrl.metadata
            val pb = ctrl.playbackState
            val title = (meta?.getString(MediaMetadata.METADATA_KEY_TITLE) ?: "").trim()
            val artist = (meta?.getString(MediaMetadata.METADATA_KEY_ARTIST)
                ?: meta?.getString(MediaMetadata.METADATA_KEY_ALBUM_ARTIST)
                ?: "").trim()
            val album = (meta?.getString(MediaMetadata.METADATA_KEY_ALBUM) ?: "").trim()
            val durationMs = (meta?.getLong(MediaMetadata.METADATA_KEY_DURATION) ?: 0L).coerceAtLeast(0L)
            val isPlaying = pb?.state == PlaybackState.STATE_PLAYING
            val canSeek = pb != null && (pb.actions and PlaybackState.ACTION_SEEK_TO) != 0L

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

        fun sendMediaControl(context: Context, action: String, posMs: Long): String {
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
                    put("message", "请先点击「授权读歌名」开启通知读取权限以支持拖动跳转歌曲")
                }.toString()
            }

            // Use MediaController directly when authorized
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

            // Universal fallback: standard Android AudioManager media key events (zero permissions required!)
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
                    JSONObject().apply { put("ok", true) }.toString()
                } catch (_: Exception) {
                    JSONObject().apply {
                        put("ok", false)
                        put("message", "请先在音乐 App 中播放歌曲")
                    }.toString()
                }
            }

            return JSONObject().apply { put("ok", false) }.toString()
        }
    }
}
