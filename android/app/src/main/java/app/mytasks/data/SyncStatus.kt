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

    fun report(where: String, e: Exception) {
        _problems.value = _problems.value + (where to describe(e))
    }

    fun clear(where: String) {
        if (where in _problems.value) _problems.value = _problems.value - where
    }

    fun clearAll() {
        _problems.value = emptyMap()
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
