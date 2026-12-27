package com.atelier.study

import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedReader
import java.io.InputStreamReader
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder

object LyricsApiClient {

    private fun httpGet(urlStr: String, timeoutMs: Int = 6000): String {
        val conn = (URL(urlStr).openConnection() as HttpURLConnection).apply {
            requestMethod = "GET"
            connectTimeout = timeoutMs
            readTimeout = timeoutMs
            setRequestProperty(
                "User-Agent",
                "Mozilla/5.0 (Linux; Android 13; Tablet) AtelierStudy/2.4"
            )
        }
        return try {
            val stream = if (conn.responseCode in 200..299) conn.inputStream else conn.errorStream
            BufferedReader(InputStreamReader(stream, Charsets.UTF_8)).use { it.readText() }
        } finally {
            conn.disconnect()
        }
    }

    fun fetchLyricsJson(title: String, artist: String, durationMs: Long): String {
        val cleanTitle = title.replace(Regex("\\(.*?\\)|（.*?）"), "").trim()
        val cleanArtist = artist.replace(Regex("\\(.*?\\)|（.*?）"), "").trim()
        val keyword = if (cleanArtist.isNotEmpty()) "$cleanArtist - $cleanTitle" else cleanTitle
        if (keyword.isEmpty()) return "{\"ok\":false}"

        // Tier 1: KuGou Cloud Lyrics API
        try {
            val enc = URLEncoder.encode(keyword, "UTF-8")
            val durParam = if (durationMs > 0L) "&duration=$durationMs" else ""
            val sJson = JSONObject(httpGet("https://lyrics.kugou.com/search?ver=1&man=yes&client=pc&keyword=$enc$durParam"))
            val cands = sJson.optJSONArray("candidates")
            if (cands != null && cands.length() > 0) {
                val best = cands.getJSONObject(0)
                val id = best.optString("id")
                val key = best.optString("accesskey")
                if (id.isNotEmpty() && key.isNotEmpty()) {
                    val dlUrl = "https://lyrics.kugou.com/download?ver=1&client=pc&id=$id&accesskey=$key&fmt=lrc&charset=utf8"
                    val dl = JSONObject(httpGet(dlUrl))
                    val b64 = dl.optString("content")
                    if (b64.isNotEmpty()) {
                        return JSONObject().apply {
                            put("ok", true)
                            put("format", "lrc_base64")
                            put("sourceName", "酷狗云端同步歌词")
                            put("title", best.optString("song", cleanTitle))
                            put("artist", best.optString("singer", cleanArtist))
                            put("durationMs", best.optLong("duration", durationMs))
                            put("content", b64)
                        }.toString()
                    }
                }
            }
        } catch (_: Exception) {}

        // Tier 2: NetEase Cloud Lyrics API
        try {
            val enc = URLEncoder.encode(keyword, "UTF-8")
            val sJson = JSONObject(httpGet("https://music.163.com/api/search/get/web?s=$enc&type=1&limit=3"))
            val songs = sJson.optJSONObject("result")?.optJSONArray("songs")
            if (songs != null && songs.length() > 0) {
                val first = songs.getJSONObject(0)
                val songId = first.optLong("id", 0L)
                if (songId > 0L) {
                    val lJson = JSONObject(httpGet("https://music.163.com/api/song/lyric?id=$songId&lv=1&kv=1&tv=-1"))
                    val lyric = lJson.optJSONObject("lrc")?.optString("lyric") ?: ""
                    if (lyric.contains("[")) {
                        return JSONObject().apply {
                            put("ok", true)
                            put("format", "lrc_plain")
                            put("sourceName", "网易云同步歌词")
                            put("title", first.optString("name", cleanTitle))
                            put("artist", cleanArtist)
                            put("durationMs", first.optLong("duration", durationMs))
                            put("content", lyric)
                        }.toString()
                    }
                }
            }
        } catch (_: Exception) {}

        // Tier 3: LRCLIB Public Synced Lyrics
        try {
            val enc = URLEncoder.encode(keyword, "UTF-8")
            val arr = JSONArray(httpGet("https://lrclib.net/api/search?q=$enc"))
            for (i in 0 until arr.length()) {
                val item = arr.getJSONObject(i)
                val synced = item.optString("syncedLyrics")
                if (synced.isNotEmpty() && synced.contains("[")) {
                    val durSec = item.optDouble("duration", 0.0)
                    return JSONObject().apply {
                        put("ok", true)
                        put("format", "lrc_plain")
                        put("sourceName", "云端同步歌词 (LRCLIB)")
                        put("title", item.optString("trackName", cleanTitle))
                        put("artist", item.optString("artistName", cleanArtist))
                        put("durationMs", (durSec * 1000.0).toLong())
                        put("content", synced)
                    }.toString()
                }
            }
        } catch (_: Exception) {}

        return "{\"ok\":false}"
    }
}
