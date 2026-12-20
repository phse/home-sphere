package app.heckit.ide.homesphere

import com.intellij.openapi.fileEditor.FileEditor
import com.intellij.openapi.fileEditor.FileEditorPolicy
import com.intellij.openapi.fileEditor.FileEditorProvider
import com.intellij.openapi.project.DumbAware
import com.intellij.openapi.project.Project
import com.intellij.openapi.vfs.VirtualFile

class HomeEditorProvider : FileEditorProvider, DumbAware {
    override fun accept(project: Project, file: VirtualFile) = HomeFormat.of(file) != null
    override fun createEditor(project: Project, file: VirtualFile): FileEditor = HomeEditor(file)
    override fun getEditorTypeId() = "homesphere-viewer"
    override fun getPolicy() = FileEditorPolicy.HIDE_DEFAULT_EDITOR
}
