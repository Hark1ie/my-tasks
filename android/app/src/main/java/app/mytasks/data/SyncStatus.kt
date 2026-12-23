package app.mytasks.data

import com.google.firebase.firestore.FirebaseFirestoreException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow

/**
 * What is currently stopping sync, if anything, keyed by where it happened
 * (a collection's listener, or "write"). Shown as a bar on the main screen so
 * a problem is visible instead of tasks silently going stale.
 */
object SyncStatus {
    private val _problems = MutableStateFlow<Map<String, String>>(emptyMap())
    val problems: StateFlow<Map<String, String>> = _problems

    /** When this device last heard from the sync server (0 = not since it started). */
    private val _lastServer = MutableStateFlow(0L)
    val lastServer: StateFlow<Long> = _lastServer

    /** Changes saved on this device that the server has not confirmed yet, by key, with when they were made. */
    private val _pending = MutableStateFlow<Map<String, Long>>(emptyMap())
    val pending: StateFlow<Map<String, Long>> = _pending

    /** When syncing started on this device. */
    @Volatile var startedAt = 0L

    fun heardFromServer() {
        _lastServer.value = System.currentTimeMillis()
    }

    fun writeStarted(key: String) {
        _pending.value = _pending.value + (key to System.currentTimeMillis())
    }

    fun writeDone(key: String) {
        if (key in _pending.value) _pending.value = _pending.value - key
    }

    /**
     * A plain-words warning when this device is cut off from the server without
     * an error (no connection, or a network that blocks it), or null if fine.
     */
    fun offlineWarning(now: Long): String? {
        if (startedAt == 0L) return null
        val oldestPending = _pending.value.values.minOrNull()
        val last = _lastServer.value
        return when {
            last == 0L && now - startedAt > 20_000 ->
                "can't reach the sync server from this network. Changes are kept on this device and sent once it connects."
            oldestPending != null && now - oldestPending > 30_000 ->
                "${_pending.value.size} change(s) waiting to be sent: the sync server isn't answering from this network."
            else -> null
        }
    }

    fun report(where: String, e: Exception) {
        _problems.value = _problems.value + (where to describe(e))
    }

    fun clear(where: String) {
        if (where in _problems.value) _problems.value = _problems.value - where
    }

    fun clearAll() {
        _problems.value = emptyMap()
        _pending.value = emptyMap()
        _lastServer.value = 0L
        startedAt = 0L
    }

    fun describe(e: Exception): String = when ((e as? FirebaseFirestoreException)?.code) {
        FirebaseFirestoreException.Code.RESOURCE_EXHAUSTED ->
            "the free daily Firebase limit was reached. It resets at 1:30 PM India time."
        FirebaseFirestoreException.Code.PERMISSION_DENIED ->
            "the server refused access. Try signing out and in again (Settings)."
        FirebaseFirestoreException.Code.UNAUTHENTICATED ->
            "you are signed out. Sign in again (Settings)."
        null -> e.message ?: e.javaClass.simpleName
        else -> "${(e as FirebaseFirestoreException).code.name.lowercase().replace('_', ' ')}. Retrying."
    }
}
