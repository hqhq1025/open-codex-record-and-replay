import AppKit

@MainActor
final class RecordingControls: NSObject, NSMenuDelegate, NSWindowDelegate {
    private let onStop: (Bool) -> Void
    private let startedAt = Date()
    private var timer: Timer?
    private var statusItem: NSStatusItem?
    private var panel: RecordingControlsPanel?
    private var timerLabel: NSTextField?
    private var hasBeenDragged = false
    private var screenParametersObserver: NSObjectProtocol?
    private var panelWillMoveObserver: NSObjectProtocol?

    init(onStop: @escaping (Bool) -> Void) {
        self.onStop = onStop
        super.init()
    }

    func show() {
        NSApplication.shared.setActivationPolicy(.accessory)
        installStatusItem()
        installPanel()
        timer = Timer.scheduledTimer(
            timeInterval: 1,
            target: self,
            selector: #selector(updateTimer),
            userInfo: nil,
            repeats: true
        )
        screenParametersObserver = NotificationCenter.default.addObserver(
            forName: NSApplication.didChangeScreenParametersNotification,
            object: nil,
            queue: .main
        ) { [weak self] _ in
            Task { @MainActor in
                guard self?.hasBeenDragged == false else { return }
                self?.positionPanel()
            }
        }
        if let panel {
            panelWillMoveObserver = NotificationCenter.default.addObserver(
                forName: NSWindow.willMoveNotification,
                object: panel,
                queue: .main
            ) { [weak self] _ in
                Task { @MainActor in
                    self?.hasBeenDragged = true
                }
            }
        }
        updateTimer()
    }

    func close() {
        timer?.invalidate()
        timer = nil
        if let screenParametersObserver {
            NotificationCenter.default.removeObserver(screenParametersObserver)
        }
        if let panelWillMoveObserver {
            NotificationCenter.default.removeObserver(panelWillMoveObserver)
        }
        screenParametersObserver = nil
        panelWillMoveObserver = nil
        panel?.orderOut(nil)
        panel = nil
        if let statusItem {
            NSStatusBar.system.removeStatusItem(statusItem)
        }
        statusItem = nil
    }

    private func installStatusItem() {
        let item = NSStatusBar.system.statusItem(
            withLength: NSStatusItem.squareLength
        )
        item.button?.image = NSImage(
            systemSymbolName: "record.circle.fill",
            accessibilityDescription: "Record & Replay is recording"
        )
        item.button?.contentTintColor = .systemRed
        let menu = NSMenu()
        menu.delegate = self
        menu.addItem(
            withTitle: "Stop Recording",
            action: #selector(stopPressed),
            keyEquivalent: ""
        ).target = self
        menu.addItem(
            withTitle: "Discard Recording",
            action: #selector(discardPressed),
            keyEquivalent: ""
        ).target = self
        item.menu = menu
        statusItem = item
    }

    private func installPanel() {
        let content = NSStackView()
        content.orientation = .horizontal
        content.alignment = .centerY
        content.spacing = 10
        content.edgeInsets = NSEdgeInsets(
            top: 8,
            left: 10,
            bottom: 8,
            right: 10
        )

        let drag = NSImageView(image: NSImage(
            systemSymbolName: "line.3.horizontal",
            accessibilityDescription: "Move recording controls"
        ) ?? NSImage())
        drag.toolTip = "Move recording controls"
        content.addArrangedSubview(drag)

        let label = NSTextField(labelWithString: "00:00")
        label.monospacedDigitFont()
        label.setContentHuggingPriority(.required, for: .horizontal)
        content.addArrangedSubview(label)
        timerLabel = label

        let stop = iconButton(
            symbol: "stop.fill",
            toolTip: "Stop recording",
            action: #selector(stopPressed)
        )
        content.addArrangedSubview(stop)
        let discard = iconButton(
            symbol: "trash",
            toolTip: "Discard recording",
            action: #selector(discardPressed)
        )
        content.addArrangedSubview(discard)

        let panel = RecordingControlsPanel(
            contentRect: NSRect(x: 0, y: 0, width: 190, height: 44),
            styleMask: [.nonactivatingPanel, .fullSizeContentView],
            backing: .buffered,
            defer: false
        )
        panel.setAccessibilityLabel("Record & Replay Recording Controls")
        panel.isFloatingPanel = true
        panel.level = .floating
        panel.backgroundColor = .windowBackgroundColor
        panel.isOpaque = true
        panel.hasShadow = true
        panel.hidesOnDeactivate = false
        panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
        panel.isMovableByWindowBackground = true
        panel.delegate = self
        panel.contentView = content
        self.panel = panel
        positionPanel()
        panel.orderFrontRegardless()
    }

    private func iconButton(
        symbol: String,
        toolTip: String,
        action: Selector
    ) -> NSButton {
        let button = NSButton(
            image: NSImage(
                systemSymbolName: symbol,
                accessibilityDescription: toolTip
            ) ?? NSImage(),
            target: self,
            action: action
        )
        button.bezelStyle = .texturedRounded
        button.toolTip = toolTip
        button.setFrameSize(NSSize(width: 30, height: 28))
        return button
    }

    private func positionPanel() {
        guard let panel, let screen = NSScreen.main else { return }
        let visible = screen.visibleFrame
        panel.setFrameOrigin(NSPoint(
            x: visible.maxX - panel.frame.width - 20,
            y: visible.maxY - panel.frame.height - 20
        ))
    }

    @objc private func updateTimer() {
        let seconds = max(0, Int(Date().timeIntervalSince(startedAt)))
        timerLabel?.stringValue = String(
            format: "%02d:%02d",
            seconds / 60,
            seconds % 60
        )
    }

    @objc private func stopPressed() {
        finish(discard: false)
    }

    @objc private func discardPressed() {
        let alert = NSAlert()
        alert.messageText = "Discard this recording?"
        alert.informativeText =
            "This action cannot be undone. The recording will not be replayed."
        alert.addButton(withTitle: "Discard")
        alert.addButton(withTitle: "Keep Recording")
        alert.alertStyle = .warning
        NSApplication.shared.activate(ignoringOtherApps: true)
        guard alert.runModal() == .alertFirstButtonReturn else { return }
        finish(discard: true)
    }

    private func finish(discard: Bool) {
        close()
        onStop(discard)
    }
}

@MainActor
private final class RecordingControlsPanel: NSPanel {
    override var canBecomeKey: Bool { false }
    override var canBecomeMain: Bool { false }
}

@MainActor
private extension NSTextField {
    func monospacedDigitFont() {
        font = NSFont.monospacedDigitSystemFont(
            ofSize: NSFont.systemFontSize,
            weight: .medium
        )
    }
}
