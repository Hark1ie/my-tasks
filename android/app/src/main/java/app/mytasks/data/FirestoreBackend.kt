package app.mytasks.data

import android.os.Handler
import android.os.Looper
import android.util.Log
import com.google.firebase.firestore.FirebaseFirestore
import com.google.firebase.firestore.ListenerRegistration
import com.google.firebase.firestore.MetadataChanges

/**
 * Firestore as the app's database. Its offline cache makes every read and
 * write work without a connection; listeners fire at once for local writes and
 * again when another device changes something.
 */
class FirestoreBackend(private val db: FirebaseFirestore, private val uid: String) : Backend {
    private val registrations = HashMap<String, ListenerRegistration>()
    private val main = Handler(Looper.getMainLooper())
    @Volatile private var stopped = false

    private fun collection(name: String) = db.collection("users").document(uid).collection(name)

    override fun start(onSnapshot: (String, Map<String, Map<String, Any?>>, Boolean) -> Unit) {
        stopped = false
        SyncStatus.startedAt = System.currentTimeMillis()
        for (name in Collections.ALL) listen(name, onSnapshot, 0)
    }

    /**
     * A Firestore listener that hits an error stops for good, which used to
     * leave the app showing stale tasks until it was restarted. Each listener
     * is therefore started again after a pause (5 s, doubling up to 5 min).
     */
    private fun listen(name: String, onSnapshot: (String, Map<String, Map<String, Any?>>, Boolean) -> Unit, attempt: Int) {
        registrations.remove(name)?.remove()
        registrations[name] = collection(name).addSnapshotListener(MetadataChanges.INCLUDE) { snapshot, error ->
            if (error != null) {
                Log.w("MyTasks", "Sync stopped on $name", error)
                SyncStatus.report(name, error)
                registrations.remove(name)?.remove()
                val wait = minOf(5_000L shl minOf(attempt, 6), 300_000L)
                main.postDelayed({ if (!stopped) listen(name, onSnapshot, attempt + 1) }, wait)
                return@addSnapshotListener
            }
            if (snapshot == null) return@addSnapshotListener
            val docs = HashMap<String, Map<String, Any?>>()
            for (doc in snapshot.documents) doc.data?.let { docs[doc.id] = it }
            val fromServer = !snapshot.metadata.isFromCache
            if (fromServer) {
                SyncStatus.clear(name)
                SyncStatus.heardFromServer()
            }
            onSnapshot(name, docs, fromServer)
        }
    }

    override fun put(collection: String, id: String, data: Map<String, Any?>) {
        // If the server already has a newer edit, the security rules reject this
        // write and Firestore restores the newer copy locally.
        val key = "$collection/$id/${System.nanoTime()}"
        SyncStatus.writeStarted(key)
        collection(collection).document(id).set(data)
            .addOnCompleteListener { SyncStatus.writeDone(key) }
            .addOnSuccessListener {
                SyncStatus.clear("write")
                SyncStatus.heardFromServer()
            }
            .addOnFailureListener { e ->
                Log.w("MyTasks", "Write to $collection/$id failed", e)
                SyncStatus.report("write", e)
            }
    }

    override fun stop() {
        stopped = true
        main.removeCallbacksAndMessages(null)
        registrations.values.forEach { it.remove() }
        registrations.clear()
        SyncStatus.clearAll()
    }
}
