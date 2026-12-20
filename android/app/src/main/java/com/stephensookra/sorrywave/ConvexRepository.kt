package com.stephensookra.sorrywave

import dev.convex.android.ConvexClient
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout

class ConvexRepository(createClient: () -> ConvexClient = { ConvexClient(BuildConfig.CONVEX_URL) }) {
    private val client by lazy(createClient)
    val saves by lazy { Saves() }

    fun list() = client.subscribe<List<CornerSummary>>("corners:list")

    fun live(slug: String) = client.subscribe<Live?>("corners:live", mapOf("slug" to slug))

    fun pile(slug: String) = client.subscribe<Pile?>("corners:pile", mapOf("slug" to slug))

    fun matches(slug: String, saved: Saved, pile: String) =
        client.subscribe<List<Story>?>("accounts:matches", mapOf(
            "cornerSlug" to slug, "fromLeg" to saved.fromLeg,
            "movement" to saved.movement.name, "pile" to pile,
        ))

    suspend fun open(slug: String, kind: String, hash: String): Room {
        val opened = client.mutation<Opened>("rooms:open",
            mapOf("cornerSlug" to slug, "kind" to kind, "keyHash" to hash))
        return Room(opened.roomId, kind, slug, hash)
    }

    // Only a completed push can be previewed. A refused write must never reuse old words.
    suspend fun preview(room: Room, text: String, engine: String): Preview {
        require(text.isNotBlank() && text.length <= 4000)
        try {
            val pushed = client.mutation<Pushed>("rooms:pushPartial", room.args + mapOf(
                "words" to text, "progress" to 1.0, "engine" to engine,
            ))
            check(pushed.written)
            val current = client.subscribe<Current?>("rooms:current", room.args).first().getOrThrow()
            val kept = checkNotNull(current?.wordsFor(room, engine))
            return Preview(room, text, kept, engine)
        } finally {
            // Also clear on navigation or a failed read. The server expires quiet words as a fallback.
            withContext(NonCancellable) {
                withTimeout(3000) {
                    client.mutation("rooms:stop", room.args + ("reason" to "STOPPED"))
                }
            }
        }
    }

    suspend fun mint(room: Room): Mint = client.action<Mint>("speech:mintToken", room.args)

    /** What the server reads in the words at this corner. A query: it stores nothing. */
    suspend fun reading(slug: String, text: String): Reading =
        client.subscribe<Reading>("accounts:reading", mapOf("cornerSlug" to slug, "text" to text))
            .first().getOrThrow()

    suspend fun add(review: Preview, publish: Boolean, fromLeg: String, movement: Turn): Saved =
        client.mutation<Saved>("accounts:add", review.saveArgs(publish, fromLeg, movement))

    suspend fun takeBack(saved: Saved, hash: String): Removed =
        client.mutation<Removed>("accounts:removeMine", takeBackArgs(saved, hash))
}
