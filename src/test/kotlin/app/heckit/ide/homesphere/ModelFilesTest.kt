package app.heckit.ide.homesphere

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Test
import java.io.ByteArrayOutputStream
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream

class ModelFilesTest {
    private fun zip(vararg entries: Pair<String, String>): ByteArray {
        val out = ByteArrayOutputStream()
        ZipOutputStream(out).use { zip ->
            for ((name, text) in entries) {
                zip.putNextEntry(ZipEntry(name))
                zip.write(text.toByteArray())
                zip.closeEntry()
            }
        }
        return out.toByteArray()
    }

    @Test
    fun readsAllEntriesWithTheirPaths() {
        val entries = ModelFiles.read(zip("Home.xml" to "<home/>", "15/Wardrobe Sevilia.obj" to "v 0 0 0", "1" to "v 1 1 1"))
        assertEquals(setOf("Home.xml", "15/Wardrobe Sevilia.obj", "1"), entries.keys)
        assertArrayEquals("v 0 0 0".toByteArray(), entries["15/Wardrobe Sevilia.obj"])
    }
}
