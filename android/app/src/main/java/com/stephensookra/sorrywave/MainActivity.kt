package com.stephensookra.sorrywave

import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.catch
import kotlinx.coroutines.withContext
import java.time.Instant

val Background = Color(0xFF070912)
val Panel = Color(0xFF10131C)
val Gold = Color(0xFFFFD21F)
val Muted = Color(0xFFC7CAD1)
private val body = FontFamily(Font(R.font.nunito_sans))
private val display = FontFamily(Font(R.font.saira))
private val colors = darkColorScheme(primary = Gold, onPrimary = Color(0xFF14130E),
    background = Background, surface = Panel, onSurface = Color.White, onBackground = Color.White)
private val type = Typography(
    headlineLarge = TextStyle(fontFamily = display, fontSize = 34.sp, lineHeight = 40.sp, letterSpacing = 2.sp),
    titleLarge = TextStyle(fontFamily = display, fontSize = 23.sp, lineHeight = 28.sp),
    bodyLarge = TextStyle(fontFamily = body, fontSize = 17.sp, lineHeight = 24.sp),
    bodyMedium = TextStyle(fontFamily = body, fontSize = 15.sp, lineHeight = 20.sp),
    bodySmall = TextStyle(fontFamily = body, fontSize = 13.sp, lineHeight = 18.sp),
    labelLarge = TextStyle(fontFamily = body, fontSize = 16.sp),
)

private val repository by lazy { ConvexRepository() }

class MainActivity : ComponentActivity() {
    internal var shortcut by mutableStateOf<ShortcutRoute?>(null)
        private set

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (savedInstanceState == null) shortcut = shortcutRoute(intent)
        enableEdgeToEdge()
        setContent {
            MaterialTheme(colorScheme = colors, typography = type) {
                Surface(Modifier.fillMaxSize(), color = Background) {
                    App(repository, shortcut)
                }
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        shortcutRoute(intent)?.let { shortcut = it }
    }
}

@Composable
private fun App(repo: ConvexRepository, shortcut: ShortcutRoute?) {
    var slug by rememberSaveable(shortcut) { mutableStateOf(shortcut?.slug) }
    var typing by rememberSaveable(shortcut) { mutableStateOf(shortcut?.typing == true) }
    var judge by rememberSaveable { mutableStateOf(BuildConfig.DEBUG) }
    BackHandler(slug != null) { slug = null }
    Box(Modifier.safeDrawingPadding().imePadding(), contentAlignment = Alignment.TopCenter) {
        key(slug, shortcut) {
            Column(Modifier.widthIn(max = 520.dp).fillMaxWidth().verticalScroll(rememberScrollState())
                .padding(20.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
                val selected = slug
                if (selected == null) {
                    Text("SORRY WAVE", style = type.headlineLarge, color = Gold)
                    Text("Where did it happen?", style = type.titleLarge)
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text("Judge room", Modifier.weight(1f))
                        Switch(checked = judge, onCheckedChange = { judge = it })
                    }
                    Subscription({ repo.list() }) { corners ->
                        if (corners.isEmpty()) Text("No corners available.")
                        for (corner in corners.sortedBy { !it.slug.startsWith("ga-") }) {
                            Card(onClick = { typing = false; slug = corner.slug }, modifier = Modifier.fillMaxWidth(),
                                colors = CardDefaults.cardColors(containerColor = Panel)) {
                                Column(Modifier.padding(20.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                    Text(corner.city, color = Gold, style = type.bodyMedium)
                                    Text(corner.title, style = type.titleLarge,
        modifier = Modifier.semantics { contentDescription = spokenCornerTitle(corner.title) })
                                }
                            }
                        }
                    }
                } else {
                    TextButton(onClick = { slug = null }) { Text("‹  All corners") }
                    Subscription({ repo.pile(selected) }) { pile ->
                        if (pile == null) Text("Corner unavailable.")
                        else key(judge) { CornerScreen(repo, pile, roomKind(judge), typing) }
                    }
                }
            }
        }
    }
}

@Composable
fun <T> Subscription(source: () -> Flow<Result<T>>, show: @Composable (T) -> Unit) {
    var attempt by remember { mutableIntStateOf(0) }
    key(attempt) {
        val stream = remember { source().catch { emit(Result.failure(it)) } }
        val value by stream.collectAsStateWithLifecycle(initialValue = null)
        var overdue by remember { mutableStateOf(false) }
        LaunchedEffect(value == null) {
            if (value == null) {
                kotlinx.coroutines.delay(12000)
                overdue = true
            }
        }
        val result = value
        when {
            result != null && result.isSuccess -> show(result.getOrThrow())
            result == null && !overdue -> CircularProgressIndicator()
            else -> TextButton(onClick = { attempt++ }) { Text("Couldn't load. Try again") }
        }
    }
}

@Composable
private fun CornerScreen(repo: ConvexRepository, pile: Pile, kind: String, typing: Boolean) {
    val corner = pile.corner
    val context = LocalContext.current
    LaunchedEffect(corner.slug) { context.saveLastCorner(corner.slug) }
    Text(corner.title, style = type.titleLarge,
        modifier = Modifier.semantics { contentDescription = spokenCornerTitle(corner.title) })
    // Keep the editor above the map as it loads when entering through Tell.
    if (typing) Tell(repo, corner, kind, typing = true)
    Subscription({ repo.live(corner.slug) }) { live ->
        if (live == null) Text("Corner unavailable.") else {
            Text(corner.countLine(live.recordsTotal.toInt()))
            Text(corner.freshnessLine(Instant.now()), style = type.bodySmall, color = Muted)
            val n = live.neighboursPublic.toInt()
            // neighboursPublic counts published reports, not people (src/components/count.ts).
            Text(if (n == 1) "1 near-miss report" else "$n near-miss reports", color = Gold)
        }
    }
    val assets = context.assets
    val map by produceState<Result<StreetMap>?>(null, corner.slug) {
        value = withContext(Dispatchers.IO) {
            runCatching {
                require(corner.slug.matches(Regex("[a-z0-9-]+")))
                assets.open("corners/${corner.slug}.json").bufferedReader().use {
                    parseMap(corner.slug, it.readText())
                }
            }
        }
    }
    val streets = map?.getOrNull()
    if (streets != null) CornerMap(streets, pile, repo.saves.at(Place(corner.slug, kind)).firstOrNull()?.saved)
    else if (map != null) Text("Road map unavailable.")
    Text(if (pile.rowsHidden) "Counted, not drawn on this map."
        else "Tap a mark for its crash count.", style = type.bodySmall, color = Muted)
    if (!typing) Tell(repo, corner, kind)
    for (line in (corner.attribution + "© OpenStreetMap contributors, ODbL").distinct()) {
        Text(line, style = type.bodySmall, color = Muted)
    }
}
