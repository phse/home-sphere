package app.heckit.ide.homesphere

import com.intellij.openapi.vfs.VirtualFile
import java.io.ByteArrayInputStream
import java.util.zip.ZipInputStream

/**
 * Was der Viewer von einer Datei abruft: bei .sh3d (ZIP) die Einträge (Home.xml, Modelle wie `6/roof.obj` mit .mtl,
 * Texturen), bei IFC und DXF die Datei selbst als `__file`.
 * Wird beim ersten Zugriff gelesen und nach einer Änderung der Datei per [reset] verworfen.
 */
class ModelFiles(private val file: VirtualFile) {
    @Volatile
    private var entries: Map<String, ByteArray>? = null

    /** Ein Eintrag der Datei, `__entries.json` liefert die Liste aller Pfade. */
    fun entry(path: String): ByteArray? {
        val entries = load()
        if (path == ENTRIES) return entries.keys.joinToString(",", "[", "]") { "\"" + it.replace("\\", "\\\\").replace("\"", "\\\"") + "\"" }.toByteArray()
        return entries[path]
    }

    fun reset() {
        entries = null
    }

    @Synchronized
    private fun load(): Map<String, ByteArray> {
        entries?.let { return it }
        val result = runCatching {
            val bytes = file.contentsToByteArray()
            if (HomeFormat.of(file) == HomeFormat.SH3D) read(bytes) else mapOf(FILE to bytes)
        }.getOrDefault(emptyMap())
        entries = result
        return result
    }

    companion object {
        const val ENTRIES = "__entries.json"
        const val FILE = "__file"

        fun read(bytes: ByteArray): Map<String, ByteArray> {
            val result = HashMap<String, ByteArray>()
            ZipInputStream(ByteArrayInputStream(bytes)).use { zip ->
                while (true) {
                    val entry = zip.nextEntry ?: break
                    if (!entry.isDirectory) result[entry.name] = zip.readBytes()
                }
            }
            return result
        }
    }
}
