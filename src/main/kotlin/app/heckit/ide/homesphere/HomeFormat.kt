package app.heckit.ide.homesphere

import com.intellij.openapi.vfs.VirtualFile

/** Die Formate des Viewers; der Name geht als `format` an die Seite (web/src/viewer.js). */
enum class HomeFormat(val id: String, val extensions: Set<String>) {
    SH3D("sh3d", setOf("sh3d")),
    IFC("ifc", setOf("ifc")),
    DXF("dxf", setOf("dxf"));

    companion object {
        fun of(file: VirtualFile): HomeFormat? {
            val extension = file.extension?.lowercase() ?: return null
            return entries.firstOrNull { extension in it.extensions }
        }
    }
}
