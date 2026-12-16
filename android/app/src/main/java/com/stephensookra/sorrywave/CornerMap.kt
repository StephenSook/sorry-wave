package com.stephensookra.sorrywave

import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.material3.Text
import androidx.compose.ui.Alignment
import androidx.compose.ui.input.pointer.pointerInput
import android.graphics.Paint
import android.graphics.RectF
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.*
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import kotlin.math.cos
import kotlin.math.sin

@Composable
fun CornerMap(map: StreetMap, pile: Pile, saved: Saved?) {
    BoxWithConstraints(Modifier.fillMaxWidth().aspectRatio(1f)) {
        val width = maxWidth.value
        val spots = remember(pile, width) {
            groupSpots(pile.records.map { Point(it.x, it.y) }, width)
        }
        var selected by remember(spots) { mutableStateOf<Point?>(null) }
        val label = "North up. ${spots.size} crash spots. Largest count ${spots.values.maxOrNull() ?: 0}."
        Canvas(Modifier.fillMaxSize().clip(RoundedCornerShape(20.dp)).background(Panel)
            .pointerInput(spots) {
                detectTapGestures { tap ->
                    val scale = size.width / 120f
                    fun distance(p: Point) = (Offset(
                        size.width / 2f + p.x.toFloat() * scale,
                        size.height / 2f - p.y.toFloat() * scale,
                    ) - tap).getDistance()
                    selected = spots.keys.minByOrNull(::distance)?.takeIf { distance(it) <= 18.dp.toPx() }
                }
            }
            .semantics { contentDescription = label }) {
            val scale = size.width / 120f
            fun at(x: Double, y: Double) = center + Offset(x.toFloat(), -y.toFloat()) * scale
            for (i in -5..5) {
                val v = i * 10.0
                drawLine(Color.White.copy(.06f), at(v, -60.0), at(v, 60.0))
                drawLine(Color.White.copy(.06f), at(-60.0, v), at(60.0, v))
            }
            for (curb in listOf(true, false)) {
                for (road in map.roads) {
                    drawPoints(road.points.map { (x, y) -> at(x, y) }, PointMode.Polygon,
                        if (curb) Color(0xFF7A8091) else Color(0xFF262B38),
                        (road.width + if (curb) 1.2f else 0f) * scale, StrokeCap.Round)
                }
            }
            drawCircle(Color.White.copy(.35f), pile.corner.radiusM.toFloat() * scale,
                style = Stroke(1.dp.toPx(), pathEffect = PathEffect.dashPathEffect(floatArrayOf(6f, 8f))))

            val canvas = drawContext.canvas.nativeCanvas
            val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                textSize = 11.dp.toPx()
                textAlign = Paint.Align.CENTER
                color = Color.White.toArgb()
            }
            val backing = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Background.toArgb() }
            val occupied = mutableListOf<RectF>()
            fun label(text: String, pos: Offset): Boolean {
                val w = paint.measureText(text) / 2 + 3.dp.toPx()
                val h = 8.dp.toPx()
                if (2 * w > size.width || 2 * h > size.height) return false
                val x = pos.x.coerceIn(w, size.width - w)
                val y = pos.y.coerceIn(h, size.height - h)
                val box = RectF(x - w, y - h, x + w, y + h)
                if (occupied.any { RectF.intersects(box, it) }) return false
                occupied.add(box)
                canvas.drawRoundRect(box, h, h, backing)
                canvas.drawText(text, x, y - (paint.ascent() + paint.descent()) / 2, paint)
                return true
            }
            label("N ↑", Offset(center.x, 12.dp.toPx()))
            pile.corner.legs.distinctBy { it.name }.forEach {
                val a = Math.toRadians(it.bearingDeg)
                label(it.name, at(49 * sin(a), 49 * cos(a)))
            }
            val radius = 3.2.dp.toPx()
            for (point in spots.keys) {
                val pos = at(point.x, point.y)
                if (point == selected) drawCircle(Gold, radius * 2, pos)
                drawCircle(Background, radius, pos)
                drawCircle(Color.White, radius, pos, style = Stroke(1.25.dp.toPx()))
                occupied.add(RectF(pos.x - radius, pos.y - radius, pos.x + radius, pos.y + radius))
            }
            for ((point, count) in spots.entries.sortedByDescending { it.value }) {
                if (count == 1) continue
                val pos = at(point.x, point.y)
                val gap = 13.dp.toPx()
                val side = gap + paint.measureText(count.toString()) / 2
                val offsets = listOf(Offset(0f, -gap), Offset(0f, gap), Offset(side, 0f), Offset(-side, 0f))
                offsets.any { label(count.toString(), pos + it) }
            }
            if (saved != null) {
                val legs = pile.corner.legs
                val from = legs.find { it.legId == saved.fromLeg } ?: return@Canvas
                val to = exitLeg(legs, saved.fromLeg, saved.movement) ?: return@Canvas
                fun radial(degrees: Double): Offset {
                    val a = Math.toRadians(degrees)
                    return Offset(sin(a).toFloat(), -cos(a).toFloat()) * scale
                }
                val start = center + radial(from.bearingDeg) * 30f + radial(from.bearingDeg - 90) * 3f
                val end = center + radial(to.bearingDeg) * 30f + radial(to.bearingDeg + 90) * 3f
                val path = Path().apply {
                    moveTo(start.x, start.y)
                    quadraticTo(center.x, center.y, end.x, end.y)
                }
                val direction = (end - center) / (end - center).getDistance()
                val side = Offset(-direction.y, direction.x)
                for (sign in listOf(-1f, 1f)) {
                    val wing = end - direction * 13.dp.toPx() + side * (sign * 8.dp.toPx())
                    path.moveTo(end.x, end.y)
                    path.lineTo(wing.x, wing.y)
                }
                drawPath(path, Background, style = Stroke(7.dp.toPx(), cap = StrokeCap.Round))
                drawPath(path, Gold, style = Stroke(4.dp.toPx(), cap = StrokeCap.Round))
            }
        }
        selected?.let { spots[it] }?.let { count ->
            Text(if (count == 1) "1 crash here" else "$count crashes here",
                Modifier.align(Alignment.BottomCenter).padding(8.dp)
                    .background(Background, RoundedCornerShape(12.dp)).padding(8.dp), color = Gold)
        }
    }
}
