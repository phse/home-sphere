import org.jetbrains.intellij.platform.gradle.IntelliJPlatformType
import java.util.Properties

plugins {
    id("org.jetbrains.kotlin.jvm") version "2.4.20"
    id("org.jetbrains.intellij.platform") version "2.19.0"
}

// Rechnerspezifische Einstellungen (nicht eingecheckt), z. B. platformLocalPath=/Applications/PhpStorm.app
val localProperties = Properties().apply {
    file("local.properties").takeIf { it.exists() }?.reader()?.use { load(it) }
}
val platformLocalPath: String? = localProperties.getProperty("platformLocalPath")?.takeIf { file(it).exists() }

group = providers.gradleProperty("pluginGroup").get()
version = providers.gradleProperty("pluginVersion").get()

kotlin {
    jvmToolchain(25)
    compilerOptions {
        jvmDefault.set(org.jetbrains.kotlin.gradle.dsl.JvmDefaultMode.NO_COMPATIBILITY)
    }
}

// Der 3D-Viewer (three.js) wird per esbuild aus web/ gebaut und unter /homesphere-web/ ins Plugin gepackt.
val webDir = layout.projectDirectory.dir("web")
val webResources = layout.buildDirectory.dir("web")

val installWeb = tasks.register<Exec>("installWeb") {
    workingDir = webDir.asFile
    commandLine(providers.gradleProperty("npmCommand").get(), "ci", "--no-audit", "--no-fund")
    inputs.files(webDir.file("package.json"), webDir.file("package-lock.json"))
    outputs.dir(webDir.dir("node_modules"))
}

val buildWeb = tasks.register<Exec>("buildWeb") {
    dependsOn(installWeb)
    workingDir = webDir.asFile
    commandLine(providers.gradleProperty("npmCommand").get(), "run", "build")
    inputs.dir(webDir.dir("src"))
    inputs.files(webDir.file("package.json"), webDir.file("package-lock.json"), webDir.file("build.mjs"))
    outputs.dir(webDir.dir("dist"))
}

val copyWeb = tasks.register<Sync>("copyWeb") {
    dependsOn(buildWeb)
    from(webDir.dir("dist"))
    into(webResources.map { it.dir("homesphere-web") })
}

// ./gradlew check prüft auch die Wandrechnung des Viewers (node --test)
val testWeb = tasks.register<Exec>("testWeb") {
    dependsOn(installWeb)
    workingDir = webDir.asFile
    commandLine(providers.gradleProperty("npmCommand").get(), "test")
}

tasks.named("check") {
    dependsOn(testWeb)
}

// ./gradlew runIde -Pscreenshots=<ordner> baut den Screenshot-Helfer mit ein (nie für Releases verwenden).
val screenshotDir = providers.gradleProperty("screenshots").orNull

sourceSets {
    main {
        resources.srcDir(webResources)
        if (screenshotDir != null) kotlin.srcDir("src/screenshot/kotlin")
    }
}

tasks.processResources {
    dependsOn(copyWeb)
}

repositories {
    mavenCentral()
    intellijPlatform {
        defaultRepositories()
    }
}

dependencies {
    testImplementation("junit:junit:4.13.2")

    intellijPlatform {
        if (platformLocalPath != null) {
            local(platformLocalPath)
        } else {
            create(IntelliJPlatformType.PhpStorm, providers.gradleProperty("platformVersion").get())
        }
        // Eingebetteter Browser (seit 2026.x ein eigenes, mitgeliefertes Plugin).
        bundledPlugin("com.intellij.modules.jcef")
        testFramework(org.jetbrains.intellij.platform.gradle.TestFrameworkType.Platform)
    }
}

intellijPlatform {
    pluginConfiguration {
        version = providers.gradleProperty("pluginVersion")
        ideaVersion {
            sinceBuild = providers.gradleProperty("pluginSinceBuild")
            untilBuild = provider { null }
        }
        changeNotes = """
            <h3>1.1.0</h3>
            <ul>
              <li>Measure walls in the plan of Sweet Home 3D homes: point at a side of a wall to see its full length, the
                  distances between doors, windows and walls, and the gaps between furniture; click to keep them.</li>
              <li>Measure freely in the plan of every format: click two points, the ends snap to corners and edges. A
                  measure stays until you click it and delete it.</li>
              <li>Dimensions at the edge of the plan in up to four rows: rooms, wall thicknesses and the whole house. Hover one
                  to see its walls and the place in the plan.</li>
              <li>Open the file in its associated application from the toolbar.</li>
              <li>Fix: the plan of homes without levels is cut at 1.5 m too, so doors and windows show as gaps.</li>
            </ul>
            <h3>1.0.1</h3>
            <ul>
              <li>Plugin description: links to GitHub Sponsors and Ko-fi, and an email address for ideas and bug reports.</li>
            </ul>
            <h3>1.0.0</h3>
            <ul>
              <li>First release: 3D view and plan of Sweet Home 3D (.sh3d) homes with furniture, rooms, walls with
                  openings for doors and windows, colors, textures and levels.</li>
              <li>IFC building models (.ifc): storeys as levels, room names, categories to show and hide.</li>
              <li>DXF drawings (.dxf): lines, arcs, blocks, dimensions and texts with their layers.</li>
              <li>Plan view: from above, one level at a time, cut at 1.5 m; step through the levels with the zoom kept.</li>
            </ul>
        """.trimIndent()
    }

    signing {
        certificateChain = providers.environmentVariable("CERTIFICATE_CHAIN")
        privateKey = providers.environmentVariable("PRIVATE_KEY")
        password = providers.environmentVariable("PRIVATE_KEY_PASSWORD")
    }

    // Für ./gradlew publishPlugin (erst nach dem ersten manuellen Upload möglich).
    publishing {
        token = providers.environmentVariable("PUBLISH_TOKEN")
            .orElse(providers.gradleProperty("jetbrainsMarketplaceToken"))
    }

    pluginVerification {
        ides {
            platformLocalPath?.let { local(it) }
            create(IntelliJPlatformType.PhpStorm, providers.gradleProperty("verifyOldestVersion").get())
            create(IntelliJPlatformType.PhpStorm, providers.gradleProperty("verifyNewestVersion").get())
        }
    }
}

// Apache 2.0 verlangt, dass LICENSE und NOTICE mit dem Plugin verteilt werden.
tasks.jar {
    from(files("LICENSE", "NOTICE")) { into("META-INF") }
}

// Für Screenshots wird das Demo-Projekt an einen neutralen Ort kopiert, damit kein lokaler Benutzerpfad im Bild erscheint.
val screenshotProjectDir = "/Users/Shared/home-demo"

val prepareScreenshotProject = tasks.register<Sync>("prepareScreenshotProject") {
    from("marketplace/demo-project")
    into(screenshotProjectDir)
}

tasks.runIde {
    jvmArgs("-Didea.trust.all.projects=true")
    if (screenshotDir != null) {
        dependsOn(prepareScreenshotProject)
        args(screenshotProjectDir)
        jvmArgs("-Dhomesphere.screenshots=${file(screenshotDir).absolutePath}")
        jvmArgs("-Dhomesphere.screenshotSteps=${file("marketplace/screenshots.txt").absolutePath}")
    }
    // ./gradlew runIde -PjcefDebugPort=9333 öffnet die DevTools-Schnittstelle der eingebetteten Browser.
    providers.gradleProperty("jcefDebugPort").orNull?.let { jvmArgs("-Dide.browser.jcef.debug.port=$it") }
    // ./gradlew runIde -PopenProject=/pfad/zum/projekt öffnet direkt ein Projekt in der Sandbox.
    if (screenshotDir == null) providers.gradleProperty("openProject").orNull?.let { args(it) }
}

// Ohne -Pscreenshots bleibt aus dem Build-Cache sonst ein leeres screenshot/-Verzeichnis in den Jars.
tasks.withType<Zip>().configureEach {
    includeEmptyDirs = false
}

// Release nie gegen die lokale IDE bauen (siehe SCAD Sphere): vor dem Veröffentlichen local.properties wegbenennen.
tasks.named("publishPlugin") {
    val localPlatform = platformLocalPath != null
    doFirst {
        if (localPlatform) throw GradleException(
            "platformLocalPath is set (local.properties): rename local.properties and rebuild against platformVersion before publishing."
        )
    }
}
