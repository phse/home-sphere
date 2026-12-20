package app.heckit.ide.homesphere

import com.intellij.openapi.util.IconLoader
import com.intellij.openapi.fileTypes.FileType
import com.intellij.openapi.vfs.VirtualFile
import javax.swing.Icon

/** Dateitypen des Viewers; alle binär, damit die IDE große IFC-/DXF-Dateien nicht als Text indiziert. */
abstract class HomeFileType(
    private val name: String,
    private val description: String,
    private val extension: String,
    private val icon: Icon,
) : FileType {
    override fun getName() = name
    override fun getDescription() = description
    override fun getDefaultExtension() = extension
    override fun getIcon(): Icon = icon
    override fun isBinary() = true
    override fun isReadOnly() = true
    override fun getCharset(file: VirtualFile, content: ByteArray): String? = null
}

/** Sweet Home 3D (.sh3d): ein ZIP mit Home.xml, Modellen und Texturen. */
object Sh3dFileType : HomeFileType("Sweet Home 3D", "Sweet Home 3D home", "sh3d", HomeIcons.FILE)

/** IFC (.ifc): BIM-Modell im STEP-Format, aus ArchiCAD, Revit, Allplan, FreeCAD … */
object IfcFileType : HomeFileType("IFC", "IFC building model", "ifc", HomeIcons.FILE)

/** DXF (.dxf): CAD-Zeichnung (ASCII). */
object DxfFileType : HomeFileType("DXF drawing", "DXF CAD drawing", "dxf", HomeIcons.FILE)

/** Dateisymbol: Grundriss aus dem Logo, grau wie die Symbole der IDE (hell/dunkel per _dark.svg). */
object HomeIcons {
    @JvmField
    val FILE: Icon = IconLoader.getIcon("/icons/homeFile.svg", HomeIcons::class.java)
}
