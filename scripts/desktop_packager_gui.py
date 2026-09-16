#!/usr/bin/env python3
"""PyQt6 interface for the Dagflow Windows packaging tool.

This module is intentionally outside the Dagflow runtime entrypoint. It is a
build-time assistant and PyQt6 must never become a dependency of Dagflow.exe.
"""

from __future__ import annotations

from datetime import datetime
from pathlib import Path
import sys
from typing import Any

from PyQt6.QtCore import QProcess, Qt, QUrl
from PyQt6.QtGui import QColor, QDesktopServices, QFont, QPalette, QTextCursor
from PyQt6.QtWidgets import (
    QAbstractItemView,
    QApplication,
    QCheckBox,
    QFileDialog,
    QFrame,
    QHBoxLayout,
    QHeaderView,
    QLabel,
    QLineEdit,
    QMainWindow,
    QMessageBox,
    QPlainTextEdit,
    QProgressBar,
    QPushButton,
    QSplitter,
    QTableWidget,
    QTableWidgetItem,
    QVBoxLayout,
    QWidget,
)


STYLE = """
QMainWindow, QWidget#root {
    background: #f4f7fb;
    color: #14213d;
    font-family: "Segoe UI", Arial, sans-serif;
    font-size: 13px;
}
QDialog, QMessageBox {
    background: #f4f7fb;
    color: #14213d;
}
QLabel {
    background: transparent;
    color: #14213d;
}
QFrame#card {
    background: #ffffff;
    border: 1px solid #dce5f0;
    border-radius: 12px;
}
QLabel#eyebrow {
    color: #a95d18;
    font-size: 11px;
    font-weight: 700;
    letter-spacing: 1px;
}
QLabel#title { color: #101a33; font-size: 24px; font-weight: 700; }
QLabel#section { color: #101a33; font-size: 15px; font-weight: 700; }
QLabel#muted { color: #65748b; }
QLabel#ready {
    background: #e9f9f0;
    border: 1px solid #a8e1bf;
    border-radius: 13px;
    color: #087a3c;
    font-weight: 700;
    padding: 6px 12px;
}
QLabel#blocked {
    background: #fff4e7;
    border: 1px solid #f0c995;
    border-radius: 13px;
    color: #9a4b09;
    font-weight: 700;
    padding: 6px 12px;
}
QPushButton {
    background: #ffffff;
    border: 1px solid #cfd9e7;
    border-radius: 7px;
    color: #21304a;
    font-weight: 600;
    padding: 8px 13px;
}
QPushButton:hover { background: #f5f8fc; border-color: #9eafc5; }
QPushButton:disabled { color: #9ba8ba; background: #eef2f7; }
QPushButton#primary {
    background: #ad641f;
    border-color: #ad641f;
    color: white;
    padding: 9px 17px;
}
QPushButton#primary:hover { background: #945216; }
QPushButton#primary:disabled {
    background: #d8dee8;
    border-color: #d8dee8;
    color: #8c99aa;
}
QPushButton#success {
    background: #0b9b58;
    border-color: #0b9b58;
    color: white;
}
QLineEdit, QPlainTextEdit, QTableWidget {
    background: #fbfdff;
    border: 1px solid #d7e0ec;
    border-radius: 7px;
    color: #14213d;
    selection-background-color: #d9e9ff;
    selection-color: #14213d;
}
QLineEdit { padding: 7px 9px; }
QLineEdit:disabled, QPlainTextEdit:disabled {
    background: #eef2f7;
    color: #78869a;
}
QCheckBox {
    background: transparent;
    color: #21304a;
    spacing: 7px;
}
QCheckBox:disabled { color: #8c99aa; }
QHeaderView::section {
    background: #edf3f9;
    border: none;
    border-bottom: 1px solid #d7e0ec;
    color: #53637a;
    font-size: 11px;
    font-weight: 700;
    padding: 7px;
}
QTableWidget { gridline-color: #e7edf5; }
QTableWidget:disabled { color: #78869a; }
QToolTip {
    background: #101a33;
    border: 1px solid #263554;
    color: #ffffff;
    padding: 5px;
}
QProgressBar {
    background: #e9eef5;
    border: none;
    border-radius: 4px;
    height: 8px;
    text-align: center;
}
QProgressBar::chunk { background: #ad641f; border-radius: 4px; }
QSplitter::handle { background: transparent; width: 8px; }
"""


def _apply_application_theme(app: QApplication) -> None:
    """Keep build UI readable regardless of the active Windows theme.

    Windows can preserve dark-mode text roles even when a Qt stylesheet paints
    a light control background.  Fusion plus an explicit palette gives every
    native and styled child widget the same light-theme source of truth.
    """

    app.setStyle("Fusion")
    palette = QPalette()
    colors = {
        QPalette.ColorRole.Window: "#f4f7fb",
        QPalette.ColorRole.WindowText: "#14213d",
        QPalette.ColorRole.Base: "#fbfdff",
        QPalette.ColorRole.AlternateBase: "#f1f5fa",
        QPalette.ColorRole.ToolTipBase: "#101a33",
        QPalette.ColorRole.ToolTipText: "#ffffff",
        QPalette.ColorRole.Text: "#14213d",
        QPalette.ColorRole.Button: "#ffffff",
        QPalette.ColorRole.ButtonText: "#21304a",
        QPalette.ColorRole.BrightText: "#ffffff",
        QPalette.ColorRole.Highlight: "#d9e9ff",
        QPalette.ColorRole.HighlightedText: "#14213d",
        QPalette.ColorRole.Link: "#1769aa",
        QPalette.ColorRole.LinkVisited: "#6c43a1",
        QPalette.ColorRole.PlaceholderText: "#7d8ba0",
    }
    for role, color in colors.items():
        palette.setColor(role, QColor(color))

    disabled = QPalette.ColorGroup.Disabled
    palette.setColor(disabled, QPalette.ColorRole.WindowText, QColor("#78869a"))
    palette.setColor(disabled, QPalette.ColorRole.Text, QColor("#78869a"))
    palette.setColor(disabled, QPalette.ColorRole.ButtonText, QColor("#8c99aa"))
    palette.setColor(disabled, QPalette.ColorRole.Base, QColor("#eef2f7"))
    app.setPalette(palette)
    app.setStyleSheet(STYLE)


def _card() -> tuple[QFrame, QVBoxLayout]:
    frame = QFrame()
    frame.setObjectName("card")
    layout = QVBoxLayout(frame)
    layout.setContentsMargins(16, 14, 16, 14)
    layout.setSpacing(9)
    return frame, layout


def _label(text: str, object_name: str = "") -> QLabel:
    label = QLabel(text)
    if object_name:
        label.setObjectName(object_name)
    label.setWordWrap(True)
    return label


class PackagerWindow(QMainWindow):
    def __init__(self, packager: Any) -> None:
        super().__init__()
        self.packager = packager
        self.process: QProcess | None = None
        self.command_queue: list[tuple[str, list[str]]] = []
        self.current_operation = ""
        self.process_output_chunks: list[str] = []
        self.last_checks: list[Any] = []
        self.setWindowTitle("Empaquetador de Dagflow")
        self.resize(1120, 780)
        self.setMinimumSize(920, 660)
        self._build_ui()
        self.refresh()

    def _build_ui(self) -> None:
        root = QWidget()
        root.setObjectName("root")
        self.setCentralWidget(root)
        outer = QVBoxLayout(root)
        outer.setContentsMargins(18, 16, 18, 16)
        outer.setSpacing(12)

        header, header_layout = _card()
        header_row = QHBoxLayout()
        heading = QVBoxLayout()
        heading.setSpacing(2)
        heading.addWidget(_label("DAGFLOW · BUILD DE WINDOWS", "eyebrow"))
        heading.addWidget(_label("Empaquetador de Dagflow", "title"))
        heading.addWidget(
            _label(
                "Verifica el equipo, incorpora las imágenes compiladas en el Mac y genera un único Dagflow.exe sin permisos de administrador.",
                "muted",
            )
        )
        header_row.addLayout(heading, 1)
        self.global_status = _label("Verificando…", "blocked")
        self.global_status.setAlignment(Qt.AlignmentFlag.AlignCenter)
        header_row.addWidget(self.global_status)
        header_layout.addLayout(header_row)
        outer.addWidget(header)

        splitter = QSplitter(Qt.Orientation.Horizontal)
        splitter.setChildrenCollapsible(False)
        splitter.addWidget(self._requirements_card())
        splitter.addWidget(self._images_card())
        splitter.setStretchFactor(0, 3)
        splitter.setStretchFactor(1, 2)
        outer.addWidget(splitter, 1)

        settings, settings_layout = _card()
        settings_layout.addWidget(_label("Configuración del ejecutable", "section"))
        settings_row = QHBoxLayout()
        version_box = QVBoxLayout()
        version_box.addWidget(_label("Versión", "muted"))
        self.version_input = QLineEdit(self.packager.package_version(None))
        self.version_input.setPlaceholderText("1.0.0")
        version_box.addWidget(self.version_input)
        settings_row.addLayout(version_box, 1)

        output_box = QVBoxLayout()
        output_box.addWidget(_label("Carpeta de salida", "muted"))
        output_row = QHBoxLayout()
        self.output_input = QLineEdit(str(self.packager.DEFAULT_OUTPUT))
        output_row.addWidget(self.output_input, 1)
        browse_output = QPushButton("Elegir…")
        browse_output.clicked.connect(self.choose_output)
        output_row.addWidget(browse_output)
        output_box.addLayout(output_row)
        settings_row.addLayout(output_box, 3)

        profile_box = QVBoxLayout()
        self.console_checkbox = QCheckBox("Mostrar consola técnica")
        self.console_checkbox.setChecked(False)
        self.console_checkbox.setToolTip(
            "Déjala desmarcada para usuarios finales. Actívala solo para soporte: "
            "Dagflow mostrará la terminal además del icono de bandeja."
        )
        profile_box.addWidget(self.console_checkbox)
        self.low_memory_checkbox = QCheckBox("Equipo con poca memoria (más lento)")
        self.low_memory_checkbox.setChecked(False)
        self.low_memory_checkbox.setToolTip(
            "Déjala desmarcada: Dagflow usa compilación paralela y caché persistente. "
            "Actívala únicamente si el compilador informa que agotó la memoria."
        )
        profile_box.addWidget(self.low_memory_checkbox)
        settings_row.addLayout(profile_box)
        settings_layout.addLayout(settings_row)
        outer.addWidget(settings)

        log_card, log_layout = _card()
        log_header = QHBoxLayout()
        log_header.addWidget(_label("Actividad", "section"))
        log_header.addStretch(1)
        clear_log = QPushButton("Limpiar")
        clear_log.clicked.connect(lambda: self.log.clear())
        log_header.addWidget(clear_log)
        log_layout.addLayout(log_header)
        self.log = QPlainTextEdit()
        self.log.setReadOnly(True)
        self.log.setMaximumBlockCount(5000)
        self.log.setLineWrapMode(QPlainTextEdit.LineWrapMode.WidgetWidth)
        self.log.setMinimumHeight(150)
        self.log.setMaximumHeight(220)
        log_layout.addWidget(self.log)
        self.progress = QProgressBar()
        self.progress.setTextVisible(False)
        self.progress.setRange(0, 1)
        self.progress.setValue(0)
        self.progress.setFixedHeight(8)
        log_layout.addWidget(self.progress)
        outer.addWidget(log_card)

        actions = QHBoxLayout()
        license_note = _label(
            "PyQt6 se usa solo en esta herramienta de build y se excluye de Dagflow.exe.",
            "muted",
        )
        actions.addWidget(license_note, 1)
        self.refresh_button = QPushButton("Volver a verificar")
        self.refresh_button.clicked.connect(self.refresh)
        actions.addWidget(self.refresh_button)
        self.install_button = QPushButton("Instalar librerías")
        self.install_button.setObjectName("success")
        self.install_button.clicked.connect(self.install_dependencies)
        actions.addWidget(self.install_button)
        self.build_button = QPushButton("Generar Dagflow.exe")
        self.build_button.setObjectName("primary")
        self.build_button.clicked.connect(self.build_executable)
        actions.addWidget(self.build_button)
        self.fast_build_button = QPushButton("Generar edición rápida")
        self.fast_build_button.setToolTip(
            "Crea una carpeta standalone que abre más rápido porque no necesita extraerse."
        )
        self.fast_build_button.clicked.connect(lambda: self.build_executable(True))
        actions.addWidget(self.fast_build_button)
        outer.addLayout(actions)

    def _requirements_card(self) -> QFrame:
        frame, layout = _card()
        layout.addWidget(_label("Requisitos del equipo", "section"))
        layout.addWidget(
            _label(
                "El diagnóstico no modifica el sistema. Los elementos pendientes permanecen visibles con su causa exacta.",
                "muted",
            )
        )
        self.requirements_table = QTableWidget(0, 3)
        self.requirements_table.setHorizontalHeaderLabels(["Estado", "Requisito", "Detalle"])
        self.requirements_table.setEditTriggers(QAbstractItemView.EditTrigger.NoEditTriggers)
        self.requirements_table.setSelectionMode(QAbstractItemView.SelectionMode.NoSelection)
        self.requirements_table.verticalHeader().setVisible(False)
        header = self.requirements_table.horizontalHeader()
        header.setSectionResizeMode(0, QHeaderView.ResizeMode.ResizeToContents)
        header.setSectionResizeMode(1, QHeaderView.ResizeMode.ResizeToContents)
        header.setSectionResizeMode(2, QHeaderView.ResizeMode.Stretch)
        layout.addWidget(self.requirements_table, 1)
        return frame

    def _images_card(self) -> QFrame:
        frame, layout = _card()
        layout.addWidget(_label("Imágenes del frontend", "section"))
        layout.addWidget(
            _label(
                "Kadabra no transporta imágenes. Selecciónalas aquí y Dagflow verificará su SHA-256 antes de copiarlas.",
                "muted",
            )
        )
        self.images_table = QTableWidget(0, 2)
        self.images_table.setHorizontalHeaderLabels(["Estado", "Ruta obligatoria"])
        self.images_table.setEditTriggers(QAbstractItemView.EditTrigger.NoEditTriggers)
        self.images_table.setSelectionMode(QAbstractItemView.SelectionMode.NoSelection)
        self.images_table.setMinimumHeight(138)
        self.images_table.verticalHeader().setVisible(False)
        image_header = self.images_table.horizontalHeader()
        image_header.setSectionResizeMode(0, QHeaderView.ResizeMode.ResizeToContents)
        image_header.setSectionResizeMode(1, QHeaderView.ResizeMode.Stretch)
        layout.addWidget(self.images_table, 1)

        image_actions = QHBoxLayout()
        files_button = QPushButton("Seleccionar imágenes…")
        files_button.clicked.connect(self.choose_images)
        image_actions.addWidget(files_button)
        folder_button = QPushButton("Buscar en carpeta…")
        folder_button.clicked.connect(self.choose_image_folder)
        image_actions.addWidget(folder_button)
        location_button = QPushButton("Abrir destino")
        location_button.clicked.connect(self.open_static_folder)
        image_actions.addWidget(location_button)
        layout.addLayout(image_actions)
        self.image_summary = _label("", "muted")
        layout.addWidget(self.image_summary)
        return frame

    def refresh(self) -> None:
        if self.process is not None:
            return
        try:
            checks = self.packager.collect_checks(
                require_windows=True,
                icon=None,
            )
            image_checks = self.packager.inspect_static_images()
        except Exception as exc:
            QMessageBox.critical(self, "No se pudo verificar", str(exc))
            return
        self.last_checks = checks
        self.requirements_table.setRowCount(len(checks))
        for row, check in enumerate(checks):
            if check.ok:
                status, color = "✓ Listo", QColor("#087a3c")
            elif check.required:
                status, color = "● Pendiente", QColor("#a84f0a")
            else:
                status, color = "○ Opcional", QColor("#65748b")
            status_item = QTableWidgetItem(status)
            status_item.setForeground(color)
            font = status_item.font()
            font.setBold(True)
            status_item.setFont(font)
            self.requirements_table.setItem(row, 0, status_item)
            self.requirements_table.setItem(row, 1, QTableWidgetItem(check.label))
            self.requirements_table.setItem(row, 2, QTableWidgetItem(check.detail))
            self.requirements_table.setRowHeight(row, 30)

        self.images_table.setRowCount(len(image_checks))
        ready_images = 0
        for row, check in enumerate(image_checks):
            if check.ok:
                status, color = "✓ Lista", QColor("#087a3c")
                ready_images += 1
            else:
                status, color = "● Falta", QColor("#a84f0a")
            status_item = QTableWidgetItem(status)
            status_item.setForeground(color)
            font = status_item.font()
            font.setBold(True)
            status_item.setFont(font)
            path_item = QTableWidgetItem(check.relative_path)
            path_item.setToolTip(
                f"Destino: {self.packager.STATIC_DIR / check.relative_path}\n"
                f"SHA-256: {check.expected_sha256}\n{check.detail}"
            )
            self.images_table.setItem(row, 0, status_item)
            self.images_table.setItem(row, 1, path_item)
            self.images_table.setRowHeight(row, 32)
        self.image_summary.setText(
            f"{ready_images}/{len(image_checks)} listas · destino: {self.packager.STATIC_DIR}"
        )

        failures = [check for check in checks if check.required and not check.ok]
        images_ready = ready_images == len(image_checks)
        ready = not failures and images_ready
        if ready:
            self.global_status.setObjectName("ready")
            self.global_status.setText("✓ Listo para empaquetar")
        else:
            self.global_status.setObjectName("blocked")
            pending = len(failures) + (len(image_checks) - ready_images)
            self.global_status.setText(f"{pending} pendiente(s)")
        self.global_status.style().unpolish(self.global_status)
        self.global_status.style().polish(self.global_status)
        self.build_button.setEnabled(ready)
        self.fast_build_button.setEnabled(ready)
        self.log.appendPlainText(
            f"Diagnóstico actualizado: {len(checks) - len(failures)}/{len(checks)} requisitos; "
            f"{ready_images}/{len(image_checks)} imágenes."
        )

    def choose_images(self) -> None:
        selected, _ = QFileDialog.getOpenFileNames(
            self,
            "Selecciona las imágenes exportadas desde el Mac",
            str(Path.home()),
            "Imágenes (*.png *.jpg *.jpeg *.gif *.webp *.svg *.ico)",
        )
        if selected:
            self._import_images([Path(path) for path in selected])

    def choose_image_folder(self) -> None:
        selected = QFileDialog.getExistingDirectory(
            self,
            "Selecciona la carpeta que contiene las imágenes",
            str(Path.home()),
        )
        if selected:
            self._import_images([Path(selected)])

    def _import_images(self, sources: list[Path]) -> None:
        try:
            imported, rejected = self.packager.import_static_images(sources)
        except Exception as exc:
            QMessageBox.critical(self, "No se pudieron cargar las imágenes", str(exc))
            return
        self.refresh()
        detail = ""
        if imported:
            detail += "Incluidas:\n- " + "\n- ".join(imported)
        if rejected:
            detail += ("\n\n" if detail else "") + "No utilizadas:\n- " + "\n- ".join(rejected)
        if not detail:
            detail = "No se encontraron imágenes compatibles en la selección."
        QMessageBox.information(self, "Carga de imágenes terminada", detail)

    def open_static_folder(self) -> None:
        self.packager.STATIC_DIR.mkdir(parents=True, exist_ok=True)
        QDesktopServices.openUrl(QUrl.fromLocalFile(str(self.packager.STATIC_DIR)))

    def choose_output(self) -> None:
        selected = QFileDialog.getExistingDirectory(
            self,
            "Carpeta de salida de Dagflow.exe",
            self.output_input.text().strip() or str(self.packager.DEFAULT_OUTPUT),
        )
        if selected:
            self.output_input.setText(selected)

    def install_dependencies(self) -> None:
        answer = QMessageBox.question(
            self,
            "Instalar librerías",
            "Se instalarán las dependencias de Dagflow y las herramientas de build "
            "en el entorno Python actual. No se modificarán las imágenes ni el código.\n\n"
            f"Python: {sys.executable}\n\n¿Continuar?",
        )
        if answer != QMessageBox.StandardButton.Yes:
            return
        self._start_commands(
            "Instalación de librerías",
            [
                ["-m", "pip", "install", "-e", str(self.packager.ROOT)],
                ["-m", "pip", "install", "-r", str(self.packager.BUILD_REQUIREMENTS)],
            ],
        )

    def build_executable(self, standalone: bool = False) -> None:
        self.refresh()
        failures = [check for check in self.last_checks if check.required and not check.ok]
        missing_images = [check for check in self.packager.inspect_static_images() if not check.ok]
        if failures or missing_images:
            items = [check.label for check in failures] + [check.relative_path for check in missing_images]
            QMessageBox.warning(
                self,
                "El entorno todavía no está listo",
                "Resuelve primero:\n- " + "\n- ".join(items[:10]),
            )
            return
        answer = QMessageBox.question(
            self,
            "Generar edición rápida" if standalone else "Generar Dagflow.exe",
            ("Dagflow será compilado como una carpeta standalone de inicio rápido. " if standalone else "Dagflow será compilado como un único ejecutable. ") + "Nuitka administrará "
            "MinGW dentro de tu perfil de usuario, sin instalarlo en Windows. El perfil "
            "predeterminado compila en paralelo y reutiliza la caché C; la primera "
            "compilación todavía puede tardar y requerir descarga de componentes.\n\n"
            "La entrega final abrirá sin terminal y quedará controlable desde el icono "
            "de Dagflow en la bandeja: abrir, reiniciar o cerrar completamente.\n\n"
            "El ejecutable anterior solo será reemplazado cuando el nuevo supere todas "
            "las validaciones.\n\n¿Continuar?",
        )
        if answer != QMessageBox.StandardButton.Yes:
            return
        command = [
            str(self.packager.ROOT / "empaquetar_dagflow.py"),
            "standalone" if standalone else "onefile",
            "--output-dir",
            (
                str(self.packager.DEFAULT_STANDALONE_OUTPUT)
                if standalone and self.output_input.text().strip() in {"", str(self.packager.DEFAULT_OUTPUT)}
                else self.output_input.text().strip() or str(self.packager.DEFAULT_OUTPUT)
            ),
            "--version",
            self.version_input.text().strip() or self.packager.package_version(None),
        ]
        if self.console_checkbox.isChecked():
            command.append("--console")
        if self.low_memory_checkbox.isChecked():
            command.append("--low-memory-build")
        self._start_commands(
            "Generación de edición rápida" if standalone else "Generación de Dagflow.exe",
            [command],
        )

    def _start_commands(self, operation: str, commands: list[list[str]]) -> None:
        if self.process is not None:
            return
        self.current_operation = operation
        self.process_output_chunks = []
        self.command_queue = [(operation, command) for command in commands]
        self.log.appendPlainText(f"\n▶ {operation}")
        self._set_busy(True)
        self._run_next_command()

    def _run_next_command(self) -> None:
        if not self.command_queue:
            self._set_busy(False)
            self.log.appendPlainText(f"✓ {self.current_operation} terminada.\n")
            self.refresh()
            if self.current_operation in {"Generación de Dagflow.exe", "Generación de edición rápida"}:
                standalone = self.current_operation == "Generación de edición rápida"
                QMessageBox.information(
                    self,
                    "Edición rápida generada" if standalone else "Dagflow.exe generado",
                    "Dagflow fue compilado, autodiagnosticado y publicado correctamente.\n\n"
                    + ("La carpeta Dagflow-fast contiene el runtime completo y debe distribuirse junta.\n\n" if standalone else "")
                    + "La carpeta de salida contiene el ejecutable final; los temporales "
                    "de compilación permanecen fuera de ella.\n\n"
                    f"Salida: {self.packager.DEFAULT_STANDALONE_OUTPUT if standalone else (self.output_input.text().strip() or self.packager.DEFAULT_OUTPUT)}",
                )
            return
        _operation, arguments = self.command_queue.pop(0)
        self.process = QProcess(self)
        self.process.setProgram(sys.executable)
        self.process.setArguments(arguments)
        self.process.setWorkingDirectory(str(self.packager.ROOT))
        self.process.setProcessChannelMode(QProcess.ProcessChannelMode.MergedChannels)
        self.process.readyReadStandardOutput.connect(self._read_process_output)
        self.process.finished.connect(self._process_finished)
        command_text = f"$ {sys.executable} {' '.join(arguments)}\n"
        self.process_output_chunks.append(command_text)
        self.log.appendPlainText(command_text.rstrip())
        self.process.start()

    def _read_process_output(self) -> None:
        if self.process is None:
            return
        self._drain_process_output(self.process)

    def _drain_process_output(self, process: QProcess) -> None:
        """Consume all pending merged stdout/stderr, including the final QProcess chunk."""

        output = bytes(process.readAllStandardOutput()).decode("utf-8", errors="replace")
        if output:
            self.process_output_chunks.append(output)
            self.log.moveCursor(QTextCursor.MoveOperation.End)
            self.log.insertPlainText(output)
            self.log.ensureCursorVisible()

    def _save_failure_log(self, exit_code: int) -> Path:
        logs_dir = self.packager.user_build_cache_root() / "logs"
        logs_dir.mkdir(parents=True, exist_ok=True)
        timestamp = datetime.now().strftime("%Y%m%d-%H%M%S")
        path = logs_dir / f"dagflow-build-{timestamp}.log"
        body = "".join(self.process_output_chunks)
        path.write_text(
            f"Operacion: {self.current_operation}\n"
            f"Python: {sys.executable}\n"
            f"Codigo de salida: {exit_code}\n\n{body}",
            encoding="utf-8",
            errors="replace",
        )
        return path

    @staticmethod
    def _failure_summary(output: str) -> str:
        lines = [line.strip() for line in output.splitlines() if line.strip()]
        markers = (
            "[dagflow desktop] error:",
            "fatal:",
            "error:",
            "modulenotfounderror:",
            "permissionerror:",
            "memoryerror",
        )
        for line in reversed(lines):
            if any(marker in line.lower() for marker in markers):
                return line[-700:]
        return lines[-1][-700:] if lines else "Nuitka no entregó detalles del fallo."

    def _failure_guidance(self, output: str) -> str:
        normalized = output.lower()
        cache = self.packager.user_build_cache_root() / "nuitka"
        if any(token in normalized for token in ("ssl", "proxy", "timed out", "connection")):
            return (
                "La red corporativa parece haber bloqueado una descarga de Nuitka. "
                f"La caché portable debe precargarse en: {cache}"
            )
        if "windowsapps" in normalized or "microsoft store" in normalized:
            return "El build debe ejecutarse con CPython oficial/portable, no con Python de Microsoft Store."
        if "passlib.handlers" in normalized:
            return (
                "El kit de empaquetado es anterior a la inclusión explícita de los "
                "manejadores dinámicos de Passlib. Transporta nuevamente el Packager Kit "
                "actualizado y recompila; el nuevo autodiagnóstico prueba app.main:app y bcrypt."
            )
        if "no module named" in normalized or "package not found" in normalized:
            return "Falta una dependencia en este mismo entorno virtual. Pulsa ‘Instalar librerías’ y verifica de nuevo."
        if "memoryerror" in normalized or "not enough memory" in normalized:
            return (
                "El compilador agotó memoria. Cierra aplicaciones pesadas, activa "
                "‘Equipo con poca memoria’ y vuelve a ejecutar el build."
            )
        if "anti-bloat" in normalized and "syntaxerror" in normalized:
            return (
                "La versión de Nuitka o sus reglas de paquetes no coincide con el kit. "
                "Pulsa ‘Instalar librerías’, vuelve a verificar y recompila; Dagflow exige "
                "Nuitka 4.1.3 y excluye las interfaces opcionales de Streamlit."
            )
        return "Abre ‘Mostrar detalles’ para copiar la causa completa; el EXE anterior no fue modificado."

    def _process_finished(self, exit_code: int, _status: QProcess.ExitStatus) -> None:
        process = self.process
        if process is not None:
            # QProcess may emit finished before the last merged stderr chunk is
            # delivered through readyReadStandardOutput on Windows.
            self._drain_process_output(process)
        self.process = None
        if process is not None:
            process.deleteLater()
        if exit_code != 0:
            self.command_queue.clear()
            self._set_busy(False)
            self.log.appendPlainText(f"\n✕ Proceso terminado con código {exit_code}.\n")
            output = "".join(self.process_output_chunks)
            try:
                log_path = self._save_failure_log(exit_code)
                log_note = f"\n\nLog completo: {log_path}"
            except OSError as exc:
                log_note = f"\n\nNo se pudo guardar el log: {exc}"
            dialog = QMessageBox(self)
            dialog.setIcon(QMessageBox.Icon.Critical)
            dialog.setWindowTitle("No se pudo generar Dagflow.exe")
            dialog.setText(self._failure_summary(output))
            dialog.setInformativeText(self._failure_guidance(output) + log_note)
            dialog.setDetailedText(output[-120_000:] or "Sin salida capturada.")
            dialog.setStandardButtons(QMessageBox.StandardButton.Ok)
            dialog.exec()
            self.refresh()
            return
        self._run_next_command()

    def _set_busy(self, busy: bool) -> None:
        self.progress.setRange(0, 0 if busy else 1)
        if not busy:
            self.progress.setValue(0)
        self.refresh_button.setEnabled(not busy)
        self.install_button.setEnabled(not busy)
        if busy:
            self.build_button.setEnabled(False)
            self.fast_build_button.setEnabled(False)

    def closeEvent(self, event) -> None:  # noqa: N802 - Qt API name.
        if self.process is None:
            event.accept()
            return
        answer = QMessageBox.question(
            self,
            "Proceso en curso",
            "Hay una operación activa. ¿Deseas cancelarla y cerrar?",
        )
        if answer == QMessageBox.StandardButton.Yes:
            self.process.kill()
            self.process.waitForFinished(3000)
            event.accept()
        else:
            event.ignore()


def launch_gui(packager: Any) -> int:
    app = QApplication.instance()
    owns_app = app is None
    if app is None:
        app = QApplication(sys.argv)
    app.setApplicationName("Empaquetador de Dagflow")
    app.setOrganizationName("Dagflow")
    _apply_application_theme(app)
    font = QFont("Segoe UI", 10)
    app.setFont(font)
    window = PackagerWindow(packager)
    window.show()
    if owns_app:
        return app.exec()
    return 0
