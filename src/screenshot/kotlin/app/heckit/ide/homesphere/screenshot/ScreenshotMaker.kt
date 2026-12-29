package app.heckit.ide.homesphere.screenshot

import app.heckit.ide.homesphere.HomeEditor
import com.intellij.ide.ui.LafManager
import com.intellij.notification.Notification
import com.intellij.notification.NotificationsManager
import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.diagnostic.logger
import com.intellij.openapi.fileEditor.FileEditorManager
import com.intellij.openapi.project.Project
import com.intellij.openapi.project.guessProjectDir
import com.intellij.openapi.wm.ToolWindowManager
import com.intellij.openapi.wm.WindowManager
import com.intellij.openapi.wm.ex.ToolWindowEx
import java.awt.image.BufferedImage
import java.io.File
import javax.imageio.ImageIO
import javax.swing.JFrame

/**
 * Erzeugt Screenshots in der Sandbox-IDE (./gradlew runIde -Pscreenshots=<ordner>). Zeichnet den Frame selbst in ein
 * Bild, braucht also keine Bildschirmaufnahme-Rechte. Die Schritte stehen in marketplace/screenshots.txt, je Zeile
 * `bildname: pfad [dark] [plan] [up:n] [layers] [furniture-off] [free:x1,y1,x2,y2] [wall:x,y]`: `plan` schaltet auf den
 * Plan, `up:n` geht n Ebenen hinauf, `layers` öffnet die Layer-/Kategorienliste, `free` misst frei zwischen zwei Punkten,
 * `wall` hält die Maße einer Wandseite fest (Stellen als Anteil der Hausbreite und -tiefe, 0 bis 1). Ist nur in Builds mit -Pscreenshots enthalten.
 */
object ScreenshotMaker {
    private const val SCALE = 2.0

    /** Klicks im Plan: Die Gesamtmaße am Rand (längste Linien) sagen, wo das Haus auf dem Bildschirm liegt. */
    private const val POINTER = "setTimeout(() => {" +
        "const boxes = [...document.querySelectorAll('#dims .edge .dim')].map(line => line.getBoundingClientRect());" +
        "const h = boxes.reduce((p, q) => q.width > p.width ? q : p), v = boxes.reduce((p, q) => q.height > p.height ? q : p);" +
        "const canvas = document.querySelector('#view canvas');" +
        "const point = (x, y) => ['pointermove', 'pointerdown', 'pointerup'].forEach(type => canvas.dispatchEvent(new PointerEvent(type," +
        "{ bubbles: true, button: 0, pointerId: 1, clientX: h.left + x * h.width, clientY: v.top + y * v.height })));"
    private val log = logger<ScreenshotMaker>()

    @JvmStatic
    fun start(project: Project, dir: String) {
        val out = File(dir).apply { mkdirs() }
        Thread({
            try {
                run(project, out)
            } catch (e: Throwable) {
                log.error("Screenshots failed", e)
            }
        }, "Home Sphere screenshots").start()
    }

    private fun run(project: Project, out: File) {
        val frame = edt { WindowManager.getInstance().getFrame(project) } ?: error("no frame")
        val laf = LafManager.getInstance()
        val previousTheme = laf.currentUIThemeLookAndFeel
        val base = edt { project.guessProjectDir() } ?: error("no project dir")
        val stepsFile = System.getProperty("homesphere.screenshotSteps")?.let(::File) ?: File(base.path, "screenshots.txt")
        val steps = stepsFile.readLines().map { it.trim() }.filter { it.isNotEmpty() && !it.startsWith("#") }
        edt {
            frame.extendedState = JFrame.NORMAL
            frame.setBounds(60, 40, 1280, 860)
            (ToolWindowManager.getInstance(project).getToolWindow("Project") as? ToolWindowEx)?.let { window ->
                window.stretchWidth(240 - window.component.width)
            }
        }
        Thread.sleep(3000)
        for (step in steps) {
            val name = step.substringBefore(':').trim()
            val words = step.substringAfter(':').trim().split(Regex("\\s+"))
            val file = edt { base.findFileByRelativePath(words.first()) } ?: error("${words.first()} missing")
            edt {
                theme(laf, "dark" in words)
                // Nur die Datei des Schritts offen (auch kein „What's New“)
                val manager = FileEditorManager.getInstance(project)
                manager.openFiles.forEach { manager.closeFile(it) }
                manager.openFile(file, true)
            }
            // IFC braucht etwas länger (WASM laden, Geometrie)
            Thread.sleep(if (file.extension == "ifc") 8000 else 5000)
            val script = buildString {
                if ("plan" in words) append("document.querySelector('[data-mode=plan]').click();")
                words.firstOrNull { it.startsWith("up:") }?.removePrefix("up:")?.toInt()?.let { n ->
                    repeat(n) { append("document.getElementById('next').click();") }
                }
                if ("furniture-off" in words) append("document.getElementById('furniture').click();")
                if ("layers" in words) append("setTimeout(() => document.getElementById('layers').click(), 700);")
                val free = words.filter { it.startsWith("free:") }.map { it.removePrefix("free:") }
                val wall = words.firstOrNull { it.startsWith("wall:") }?.removePrefix("wall:")
                if (free.isNotEmpty() || wall != null) {
                    append(POINTER)
                    if (free.isNotEmpty()) append("document.getElementById('distance').click();")
                    for (points in free) points.split(',').chunked(2).forEach { (x, y) -> append("point($x,$y);") }
                    if (wall != null) append("document.getElementById('measure').click();point($wall);")
                    append("}, 800);")
                }
            }
            if (script.isNotEmpty()) {
                edt { FileEditorManager.getInstance(project).getEditors(file).filterIsInstance<HomeEditor>().firstOrNull()?.runScript(script) }
                Thread.sleep(1500)
            }
            edt {
                NotificationsManager.getNotificationsManager().getNotificationsOfType(Notification::class.java, project).forEach { it.expire() }
            }
            Thread.sleep(500)
            shot(frame.rootPane, File(out, "$name.png"))
        }
        edt {
            FileEditorManager.getInstance(project).openFiles.forEach { FileEditorManager.getInstance(project).closeFile(it) }
            previousTheme?.let { laf.setCurrentLookAndFeel(it, false); laf.updateUI() }
        }
        log.warn("Home Sphere: screenshots written to $out")
    }

    private fun theme(laf: LafManager, dark: Boolean) {
        if (laf.currentUIThemeLookAndFeel?.isDark == dark) return
        val target = laf.installedThemes.firstOrNull { it.isDark == dark } ?: return
        laf.setCurrentLookAndFeel(target, false)
        laf.updateUI()
    }

    private fun shot(root: javax.swing.JRootPane, file: File) = edt {
        val image = BufferedImage((root.width * SCALE).toInt(), (root.height * SCALE).toInt(), BufferedImage.TYPE_INT_ARGB)
        val g = image.createGraphics()
        g.scale(SCALE, SCALE)
        root.paint(g)
        g.dispose()
        ImageIO.write(image, "png", file)
    }

    private fun <T> edt(block: () -> T): T {
        var result: Result<T>? = null
        ApplicationManager.getApplication().invokeAndWait { result = runCatching(block) }
        return result!!.getOrThrow()
    }
}
