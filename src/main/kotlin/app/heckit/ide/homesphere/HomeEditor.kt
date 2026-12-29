package app.heckit.ide.homesphere

import com.google.gson.Gson
import com.intellij.ide.actions.RevealFileAction
import com.intellij.ide.ui.LafManagerListener
import com.intellij.openapi.editor.colors.EditorColorsListener
import com.intellij.openapi.editor.colors.EditorColorsManager
import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.fileEditor.FileEditor
import com.intellij.openapi.fileEditor.FileEditorState
import com.intellij.openapi.fileTypes.NativeFileType
import com.intellij.openapi.util.Disposer
import com.intellij.openapi.util.UserDataHolderBase
import com.intellij.openapi.vfs.VirtualFile
import com.intellij.openapi.vfs.VirtualFileManager
import com.intellij.openapi.vfs.newvfs.BulkFileListener
import com.intellij.openapi.vfs.newvfs.events.VFileContentChangeEvent
import com.intellij.openapi.vfs.newvfs.events.VFileEvent
import com.intellij.ui.JBColor
import com.intellij.ui.components.JBLabel
import com.intellij.ui.jcef.JBCefApp
import com.intellij.ui.jcef.JBCefBrowser
import com.intellij.ui.jcef.JBCefBrowserBase
import com.intellij.ui.jcef.JBCefJSQuery
import com.intellij.util.ui.JBUI
import com.intellij.util.ui.UIUtil
import java.awt.Color
import org.cef.browser.CefBrowser
import org.cef.browser.CefFrame
import org.cef.callback.CefContextMenuParams
import org.cef.callback.CefMenuModel
import org.cef.handler.CefContextMenuHandlerAdapter
import java.beans.PropertyChangeListener
import java.util.Locale
import javax.swing.JComponent
import javax.swing.SwingConstants

/** 3D-Ansicht und Plan einer .sh3d-, .ifc- oder .dxf-Datei im eingebetteten Chromium (three.js, siehe web/). */
class HomeEditor(private val file: VirtualFile) : UserDataHolderBase(), FileEditor {
    private val home = ModelFiles(file)
    private val browser: JBCefBrowser? = if (JBCefApp.isSupported()) JBCefBrowser.createBuilder().build() else null
    /** Knopf „Open in Associated Application“ in der Werkzeugleiste der Seite. */
    private val openQuery: JBCefJSQuery? = browser?.let { JBCefJSQuery.create(it as JBCefBrowserBase) }
    private val component: JComponent

    init {
        if (browser == null || openQuery == null) {
            component = JBLabel("The 3D view needs the embedded browser (JCEF), which this IDE does not provide.", SwingConstants.CENTER)
        } else {
            Disposer.register(this, browser)
            Disposer.register(this, openQuery)
            openQuery.addHandler {
                ApplicationManager.getApplication().invokeLater({ openInAssociatedApplication() }, { !file.isValid })
                null
            }
            // Chromiums Kontextmenü (Zurück, Neu laden …) hat im Viewer nichts verloren
            browser.jbCefClient.addContextMenuHandler(NoContextMenu, browser.cefBrowser)
            browser.jbCefClient.addRequestHandler(ViewerResources(::initScript, home::entry), browser.cefBrowser)
            browser.loadURL(ViewerResources.START_URL)
            component = browser.component
            val connection = ApplicationManager.getApplication().messageBus.connect(this)
            connection.subscribe(VirtualFileManager.VFS_CHANGES, object : BulkFileListener {
                override fun after(events: List<VFileEvent>) {
                    if (events.any { it is VFileContentChangeEvent && it.file == file }) reload()
                }
            })
            // Hell/dunkel: Farben an die Seite schicken, ohne neu zu laden (Ansicht, Zoom und Plan bleiben)
            connection.subscribe(LafManagerListener.TOPIC, LafManagerListener { applyTheme() })
            // Das Farbschema des Editors wechselt mit dem Theme, manchmal erst danach
            connection.subscribe(EditorColorsManager.TOPIC, EditorColorsListener { applyTheme() })
        }
    }

    /** JavaScript in der Seite ausführen (Screenshot-Helfer). */
    fun runScript(script: String) {
        browser?.cefBrowser?.executeJavaScript(script, ViewerResources.START_URL, 0)
    }

    /** Wie die IDE-Aktion „Open in Associated Application“: Sweet Home 3D, CAD-Programm … laut Betriebssystem. */
    private fun openInAssociatedApplication() {
        RevealFileAction.findLocalFile(file)?.let(NativeFileType::openAssociatedApplication)
    }

    private fun applyTheme() {
        browser?.cefBrowser?.executeJavaScript("window.homeSphereTheme && homeSphereTheme(${themeJson()})", ViewerResources.START_URL, 0)
    }

    private fun reload() {
        home.reset()
        browser?.cefBrowser?.reloadIgnoreCache()
    }

    private fun initScript(): String {
        val format = (HomeFormat.of(file) ?: HomeFormat.SH3D).id
        // Nur Dateien auf der Platte lassen sich an ein anderes Programm geben (nicht z. B. ein Stand aus der Git-Historie)
        val open = if (openQuery != null && RevealFileAction.findLocalFile(file) != null) "() => { ${openQuery.inject("'open'")} }" else "null"
        return "window.homeSphere = Object.assign(${themeJson()}, { format: '$format', open: $open });"
    }

    /** Theme der IDE für die Seite: Hintergrund wie der Editor, Farben und Schrift wie die übrige Oberfläche. */
    private fun themeJson(): String {
        val scheme = EditorColorsManager.getInstance().globalScheme
        val dark = !JBColor.isBright()
        val background = scheme.defaultBackground
        val font = UIUtil.getLabelFont()
        val colors = mapOf(
            "fg" to css(scheme.defaultForeground),
            "muted" to css(UIUtil.getContextHelpForeground()),
            "panel" to css(background, 0.92),
            "border" to css(JBColor.border()),
            "active" to css(JBUI.CurrentTheme.Link.Foreground.ENABLED),
        )
        return Gson().toJson(mapOf("dark" to dark, "background" to css(background), "colors" to colors,
            "font" to font.family, "fontSize" to font.size))
    }

    /** Deckend als `#rrggbb`, sonst `rgba(…)`. */
    private fun css(color: Color, alpha: Double = color.alpha / 255.0): String =
        if (alpha >= 1.0) String.format(Locale.ROOT, "#%02x%02x%02x", color.red, color.green, color.blue)
        else String.format(Locale.ROOT, "rgba(%d, %d, %d, %.2f)", color.red, color.green, color.blue, alpha)

    override fun getComponent(): JComponent = component
    override fun getPreferredFocusedComponent(): JComponent? = browser?.component
    override fun getName() = "3D"
    override fun setState(state: FileEditorState) {}
    override fun isModified() = false
    override fun isValid() = file.isValid
    override fun getFile() = file
    override fun addPropertyChangeListener(listener: PropertyChangeListener) {}
    override fun removePropertyChangeListener(listener: PropertyChangeListener) {}
    override fun dispose() {
        home.reset()
    }
}

private object NoContextMenu : CefContextMenuHandlerAdapter() {
    override fun onBeforeContextMenu(browser: CefBrowser?, frame: CefFrame?, params: CefContextMenuParams?, model: CefMenuModel?) {
        model?.clear()
    }
}
