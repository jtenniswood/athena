package com.athena.android

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import org.json.JSONArray
import org.json.JSONObject

class NativeNotifications(private val context: Context) {
    companion object {
        const val OPEN_APP_UPDATE = "com.athena.android.OPEN_APP_UPDATE"
        private const val UPDATE_TAG = "athena-app-update"
        private val receiptsLock = Any()

        fun conversationIntent(context: Context, target: String): PendingIntent {
            val intent = Intent(context, MainActivity::class.java)
                .setAction("com.athena.android.OPEN_CONVERSATION")
                .setData(android.net.Uri.parse(target))
                .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
            return PendingIntent.getActivity(context, 0, intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        }
    }
    private val manager = context.getSystemService(NotificationManager::class.java)
    private val notifiedChats = context.getSharedPreferences("notified-chats", Context.MODE_PRIVATE)

    private val notifiedReplies = context.getSharedPreferences("notified-replies", Context.MODE_PRIVATE)

    init {
        manager.createNotificationChannel(NotificationChannel("responses", "Responses and alerts", NotificationManager.IMPORTANCE_DEFAULT))
        manager.createNotificationChannel(NotificationChannel("app-updates", "App updates", NotificationManager.IMPORTANCE_DEFAULT))
        manager.createNotificationChannel(NotificationChannel("silent", "Silent alerts", NotificationManager.IMPORTANCE_LOW))
    }

    fun permission(): String {
        if (Build.VERSION.SDK_INT >= 33 && context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            return if (context.getSharedPreferences("athena", Context.MODE_PRIVATE).getBoolean("notificationAsked", false)) "denied" else "default"
        }
        return if (manager.areNotificationsEnabled()) "granted" else "denied"
    }

    fun showUpdate(version: String, code: Long, channel: String): Unit = synchronized(receiptsLock) {
        val prefs = context.getSharedPreferences("athena", Context.MODE_PRIVATE)
        val release = "$channel:$code"
        if (permission() != "granted" || prefs.getString("notifiedAppUpdate", null) == release ||
            prefs.getString("updateChannel", "stable") != channel ||
            manager.getNotificationChannel("app-updates")?.importance == NotificationManager.IMPORTANCE_NONE) return@synchronized
        val intent = Intent(context, MainActivity::class.java).setAction(OPEN_APP_UPDATE)
            .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        val pending = PendingIntent.getActivity(context, 0, intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        val notification = Notification.Builder(context, "app-updates")
            .setSmallIcon(R.drawable.ic_athena)
            .setContentTitle("Athena update available")
            .setContentText("Version $version is ready to install.")
            .setContentIntent(pending).setAutoCancel(true).build()
        try { manager.notify(UPDATE_TAG, 0, notification) } catch (_: SecurityException) { return@synchronized }
        prefs.edit().putString("notifiedAppUpdate", release).apply()
    }

    fun clearUpdate() = manager.cancel(UPDATE_TAG, 0)

    fun show(origin: String, payload: JSONObject): Boolean = synchronized(receiptsLock) {
        if (permission() != "granted") return@synchronized false
        val expires = payload.optString("expiresAt").toLongOrNull()
        if (expires != null && expires <= System.currentTimeMillis()) return@synchronized false
        val event = payload.optString("eventId")
        val prefs = context.getSharedPreferences("athena", Context.MODE_PRIVATE)
        val receipts = prefs.getStringSet("pushReceipts", emptySet()) ?: emptySet()
        if (event.isNotEmpty() && event in receipts) return@synchronized true
        val sessionId = (payload.opt("focusSessionId") as? String).orEmpty()
        val kind = payload.optString("kind")
        val profile = payload.optString("focusProfile").trim()
        val chatKeys = if (sessionId.isNotBlank() && (kind == "turnDone" || kind == "turnError")) {
            val aliases = payload.optJSONArray("chatAliases")
            val ids = listOf(sessionId) + (0 until (aliases?.length() ?: 0)).mapNotNull { aliases?.opt(it) as? String }
            ids.filter { it.isNotBlank() }.distinct().map { ServerAddress.conversationUrl(origin, it, profile) }
        } else emptyList()
        val replyId = payload.optString("replyId")
        // Hermes row IDs are primary keys within a profile database, including across chat aliases.
        val replyKey = if (replyId.isNotEmpty() && kind == "turnDone" && sessionId.isNotEmpty())
            JSONArray(listOf(origin, profile.ifEmpty { "default" }, replyId)).toString() else null
        val now = System.currentTimeMillis()
        if (replyKey != null && notifiedReplies.getLong(replyKey, 0) > now) return@synchronized true
        if (replyKey == null && chatKeys.any(notifiedChats::contains)) {
            // The WebView can link compression aliases after a Firebase alert arrives.
            rememberChats(chatKeys)
            return@synchronized true
        }
        val channel = if (payload.optBoolean("silent")) "silent" else "responses"
        if (manager.getNotificationChannel(channel)?.importance == NotificationManager.IMPORTANCE_NONE) return@synchronized false
        val target = ServerAddress.conversationUrl(origin, sessionId, profile)
        val tag = if (profile.isNotEmpty() && chatKeys.isNotEmpty()) target
            else payload.optString("tag").take(256).ifBlank { "athena" }
        val pending = conversationIntent(context, target)
        val title = (payload.opt("chatTitle") as? String).orEmpty().trim().ifBlank {
            if (kind == "turnDone") "Athena · Response ready" else payload.optString("title", "Athena")
        }
        val notification = Notification.Builder(context, channel)
            .setSmallIcon(com.athena.android.R.drawable.ic_athena)
            .setContentTitle(title.take(200))
            .setContentText(payload.optString("body").take(2000))
            .setStyle(Notification.BigTextStyle().bigText(payload.optString("body").take(2000)))
            .setContentIntent(pending).setAutoCancel(true).setOnlyAlertOnce(replyKey == null)
            .setVisibility(Notification.VISIBILITY_PRIVATE)
            .build()
        try { manager.notify(tag, 0, notification) } catch (_: SecurityException) { return@synchronized false }
        if (replyKey == null) rememberChats(chatKeys) else rememberReply(replyKey, now)
        if (event.isNotEmpty()) prefs.edit().putStringSet("pushReceipts", (receipts.toList().takeLast(199) + event).toSet()).apply()
        return@synchronized true
    }

    private fun rememberReply(replyKey: String, now: Long) {
        val edit = notifiedReplies.edit()
        for ((key, expires) in notifiedReplies.all) {
            if (expires !is Long || expires <= now) edit.remove(key)
        }
        // Server retries and recovered replies expire after one hour.
        edit.putLong(replyKey, now + 2 * 60 * 60 * 1000L)
        edit.apply()
    }

    private fun rememberChats(keys: List<String>) {
        val unseen = keys.filterNot(notifiedChats::contains)
        if (unseen.isEmpty()) return
        val edit = notifiedChats.edit()
        for (key in unseen) edit.putBoolean(key, true)
        edit.apply()
    }
}
