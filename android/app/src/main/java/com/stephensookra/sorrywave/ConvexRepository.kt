package com.stephensookra.sorrywave

import dev.convex.android.ConvexClient

class ConvexRepository(private val client: ConvexClient = ConvexClient(BuildConfig.CONVEX_URL)) {
    fun list() = client.subscribe<List<CornerSummary>>("corners:list")

    fun live(slug: String) = client.subscribe<Live?>("corners:live", mapOf("slug" to slug))

    fun pile(slug: String) = client.subscribe<Pile?>("corners:pile", mapOf("slug" to slug))

    fun matches(slug: String, saved: Saved, pile: String) =
        client.subscribe<List<Story>?>("accounts:matches", mapOf(
            "cornerSlug" to slug, "fromLeg" to saved.fromLeg,
            "movement" to saved.movement.name, "pile" to pile,
        ))

    suspend fun add(
        roomId: String, keyHash: String, text: String, engine: String,
        publish: Boolean, fromLeg: String?,
    ): Saved {
        // Omit words so add scrubs text exactly once, just as pushPartial did.
        val args = buildMap<String, Any> {
            put("roomId", roomId)
            put("keyHash", keyHash)
            put("text", text)
            put("engine", engine)
            if (fromLeg != null) put("fromLeg", fromLeg)
            put("consent", mapOf(
                "publicCorner" to publish, "storeWords" to true, "trainingDisclosed" to false,
            ))
        }
        return client.mutation<Saved>("accounts:add", args)
    }
}
