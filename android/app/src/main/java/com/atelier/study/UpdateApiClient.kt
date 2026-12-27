package com.atelier.study

import org.json.JSONObject
import java.io.BufferedReader
import java.io.InputStreamReader
import java.net.HttpURLConnection
import java.net.URL

object UpdateApiClient {

    private fun httpGet(urlStr: String, timeoutMs: Int = 8000): String {
        val conn = (URL(urlStr).openConnection() as HttpURLConnection).apply {
            requestMethod = "GET"
            instanceFollowRedirects = true
            connectTimeout = timeoutMs
            readTimeout = timeoutMs
            setRequestProperty("User-Agent", "AtelierStudyTablet/${BuildConfig.VERSION_NAME}")
            setRequestProperty("Accept", "application/json, */*")
            setRequestProperty("Cache-Control", "no-cache")
        }
        return try {
            val code = conn.responseCode
            val stream = if (code in 200..299) conn.inputStream else conn.errorStream
            val body = if (stream != null) {
                BufferedReader(InputStreamReader(stream, Charsets.UTF_8)).use { it.readText() }
            } else {
                ""
            }
            if (code !in 200..299) {
                throw RuntimeException("HTTP $code")
            }
            body
        } finally {
            conn.disconnect()
        }
    }

    private fun compareSemVer(a: String, b: String): Int {
        fun parse(s: String): IntArray {
            val clean = s.trim().removePrefix("v").removePrefix("V").replace(Regex("[^0-9.].*$"), "")
            val parts = clean.split(".")
            return intArrayOf(
                parts.getOrNull(0)?.toIntOrNull() ?: 0,
                parts.getOrNull(1)?.toIntOrNull() ?: 0,
                parts.getOrNull(2)?.toIntOrNull() ?: 0
            )
        }
        val va = parse(a)
        val vb = parse(b)
        for (i in 0..2) {
            if (va[i] != vb[i]) return va[i].compareTo(vb[i])
        }
        return 0
    }

    fun checkUpdateJson(feedInput: String, currentVer: String): String {
        val feed = feedInput.trim().ifEmpty { "github:www212856568-cmd/atelier-study" }
        val errors = mutableListOf<String>()

        fun buildSuccess(
            latestVer: String,
            releaseDate: String,
            notes: String,
            apkUrl: String,
            mirrorUrl: String,
            sourceUsed: String
        ): String {
            val cleanLatest = latestVer.trim().removePrefix("v").removePrefix("V")
            val hasUpdate = cleanLatest.isNotEmpty() && compareSemVer(cleanLatest, currentVer) > 0
            return JSONObject().apply {
                put("ok", true)
                put("currentVersion", currentVer)
                put("latestVersion", cleanLatest)
                put("hasUpdate", hasUpdate)
                put("releaseDate", releaseDate)
                put("notes", notes)
                put("downloadUrl", apkUrl)
                put("mirrorDownloadUrl", mirrorUrl)
                put("isAndroidApk", true)
                put("sourceUsed", sourceUsed)
                put(
                    "message",
                    if (hasUpdate) "发现新版 v$cleanLatest（$sourceUsed）"
                    else "当前 v$currentVer 已是最新版本（$sourceUsed）"
                )
            }.toString()
        }

        val ghRegex = Regex("^(?:github:|https?://github\\.com/)([A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+?)(?:\\.git|/.*)?$", RegexOption.IGNORE_CASE)
        val ghMatch = if (!feed.endsWith(".json", ignoreCase = true)) ghRegex.find(feed) else null

        if (ghMatch != null) {
            val repo = ghMatch.groupValues[1]
            val ts = System.currentTimeMillis() / 60000L

            // Tier 1 & 2: China-fast CDN mirrors of latest.json on main branch (zero VPN needed!)
            val cdnUrls = listOf(
                "jsDelivr 极速源" to "https://cdn.jsdelivr.net/gh/$repo@main/latest.json?t=$ts",
                "Fastly 加速源" to "https://fastly.jsdelivr.net/gh/$repo@main/latest.json?t=$ts"
            )
            for ((label, url) in cdnUrls) {
                try {
                    val obj = JSONObject(httpGet(url, 6500))
                    val ver = obj.optString("version", "").trim().removePrefix("v").removePrefix("V")
                    if (ver.isNotEmpty()) {
                        val defaultApk = "https://github.com/$repo/releases/download/v$ver/ATELIER-Tablet-Android.apk"
                        val apkUrl = obj.optString("apkDownloadUrl", "").trim().ifEmpty { defaultApk }
                        val mirrorUrl = obj.optString("apkMirrorUrl", "").trim()
                            .ifEmpty { "https://ghfast.top/$apkUrl" }
                        return buildSuccess(
                            latestVer = ver,
                            releaseDate = obj.optString("releaseDate", ""),
                            notes = obj.optString("androidNotes", "").ifEmpty { obj.optString("notes", "") },
                            apkUrl = apkUrl,
                            mirrorUrl = mirrorUrl,
                            sourceUsed = label
                        )
                    }
                } catch (e: Exception) {
                    errors.add("$label: ${e.message ?: "连接超时"}")
                }
            }

            // Tier 3: Direct GitHub Releases REST API
            try {
                val gh = JSONObject(httpGet("https://api.github.com/repos/$repo/releases/latest", 8000))
                val ver = gh.optString("tag_name", "").trim().removePrefix("v").removePrefix("V")
                if (ver.isNotEmpty()) {
                    var apkUrl = ""
                    val assets = gh.optJSONArray("assets")
                    if (assets != null) {
                        for (i in 0 until assets.length()) {
                            val a = assets.getJSONObject(i)
                            if (a.optString("name", "").endsWith(".apk", ignoreCase = true)) {
                                apkUrl = a.optString("browser_download_url", "")
                                break
                            }
                        }
                    }
                    if (apkUrl.isEmpty()) apkUrl = gh.optString("html_url", "https://github.com/$repo/releases/latest")
                    val mirrorUrl = if (apkUrl.endsWith(".apk", true)) "https://ghfast.top/$apkUrl" else ""
                    val pubDate = gh.optString("published_at", "").take(10)
                    return buildSuccess(
                        latestVer = ver,
                        releaseDate = pubDate,
                        notes = gh.optString("body", ""),
                        apkUrl = apkUrl,
                        mirrorUrl = mirrorUrl,
                        sourceUsed = "GitHub 官方源"
                    )
                }
            } catch (e: Exception) {
                errors.add("GitHub API: ${e.message ?: "连接失败"}")
            }

            // Tier 4: Direct GitHub Raw latest.json
            try {
                val obj = JSONObject(httpGet("https://raw.githubusercontent.com/$repo/main/latest.json", 7000))
                val ver = obj.optString("version", "").trim().removePrefix("v").removePrefix("V")
                if (ver.isNotEmpty()) {
                    val apkUrl = obj.optString("apkDownloadUrl", "").trim()
                        .ifEmpty { "https://github.com/$repo/releases/download/v$ver/ATELIER-Tablet-Android.apk" }
                    return buildSuccess(
                        latestVer = ver,
                        releaseDate = obj.optString("releaseDate", ""),
                        notes = obj.optString("androidNotes", "").ifEmpty { obj.optString("notes", "") },
                        apkUrl = apkUrl,
                        mirrorUrl = "https://ghfast.top/$apkUrl",
                        sourceUsed = "GitHub Raw"
                    )
                }
            } catch (e: Exception) {
                errors.add("Raw: ${e.message ?: "连接失败"}")
            }

            return JSONObject().apply {
                put("ok", false)
                put("currentVersion", currentVer)
                put("message", "检查更新失败，请确认平板已联网（${errors.take(2).joinToString("；")}）")
            }.toString()
        }

        // Custom direct latest.json URL
        return try {
            val obj = JSONObject(httpGet(feed, 8000))
            val ver = obj.optString("version", "").trim().removePrefix("v").removePrefix("V")
            if (ver.isEmpty()) throw RuntimeException("清单缺少 version 字段")
            val apkUrl = obj.optString("apkDownloadUrl", "").trim()
                .ifEmpty { obj.optString("downloadUrl", "").trim() }
            buildSuccess(
                latestVer = ver,
                releaseDate = obj.optString("releaseDate", ""),
                notes = obj.optString("androidNotes", "").ifEmpty { obj.optString("notes", "") },
                apkUrl = apkUrl,
                mirrorUrl = obj.optString("apkMirrorUrl", "").trim(),
                sourceUsed = "自定义更新源"
            )
        } catch (e: Exception) {
            JSONObject().apply {
                put("ok", false)
                put("currentVersion", currentVer)
                put("message", "更新源连接失败：${e.message ?: "请检查网络或链接"}")
            }.toString()
        }
    }
}
