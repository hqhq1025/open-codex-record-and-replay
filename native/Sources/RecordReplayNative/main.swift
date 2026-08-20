import AppKit
import ApplicationServices
import Foundation

final class NativeRecorder: @unchecked Sendable {
    private struct Snapshot {
        let app: [String: Any]
        let window: [String: Any]?
        let target: [String: Any]?
        let secureInput: Bool
        let axText: String?
    }

    private struct MouseDown {
        let button: String
        let clickCount: Int
        let point: CGPoint
        let snapshot: Snapshot?
        var didDrag: Bool
    }

    private var eventTap: CFMachPort?
    private var runLoopSource: CFRunLoopSource?
    private var timer: Timer?
    private var mouseDown: MouseDown?
    private var previousWindowSignature: String?
    private var previousSelection: String?
    private var previousAXText: String?
    private var previousTextTargetSignature: String?
    private var previousTextValue: String?

    func start() throws {
        guard AXIsProcessTrusted() else {
            throw RecorderError(
                "Accessibility permission is required for record-replay-native."
            )
        }
        let types: [CGEventType] = [
            .leftMouseDown, .leftMouseUp,
            .leftMouseDragged,
            .rightMouseDown, .rightMouseUp,
            .rightMouseDragged,
            .otherMouseDown, .otherMouseUp,
            .otherMouseDragged,
            .keyDown, .tapDisabledByTimeout, .tapDisabledByUserInput,
        ]
        let mask = types.reduce(CGEventMask(0)) {
            $0 | (CGEventMask(1) << $1.rawValue)
        }
        let context = Unmanaged.passUnretained(self).toOpaque()
        guard let tap = CGEvent.tapCreate(
            tap: .cghidEventTap,
            place: .headInsertEventTap,
            options: .listenOnly,
            eventsOfInterest: mask,
            callback: eventTapCallback,
            userInfo: context
        ) else {
            throw RecorderError(
                "Input Monitoring permission is required for record-replay-native."
            )
        }
        eventTap = tap
        let source = CFMachPortCreateRunLoopSource(kCFAllocatorDefault, tap, 0)
        runLoopSource = source
        CFRunLoopAddSource(CFRunLoopGetMain(), source, .commonModes)
        CGEvent.tapEnable(tap: tap, enable: true)

        pollState()
        timer = Timer.scheduledTimer(withTimeInterval: 0.2, repeats: true) {
            [weak self] _ in
            self?.pollState()
        }
    }

    func stop() {
        timer?.invalidate()
        timer = nil
        if let source = runLoopSource {
            CFRunLoopRemoveSource(CFRunLoopGetMain(), source, .commonModes)
        }
        if let tap = eventTap {
            CGEvent.tapEnable(tap: tap, enable: false)
            CFMachPortInvalidate(tap)
        }
        eventTap = nil
        runLoopSource = nil
    }

    func handle(type: CGEventType, event: CGEvent) {
        if type == .tapDisabledByTimeout || type == .tapDisabledByUserInput {
            if let eventTap {
                CGEvent.tapEnable(tap: eventTap, enable: true)
            }
            emit([
                "kind": "debug.error",
                "diagnostic": ["message": "Event tap was disabled and re-enabled."],
            ])
            return
        }
        switch type {
        case .keyDown:
            handleKeyDown(event)
        case .leftMouseDown, .rightMouseDown, .otherMouseDown:
            mouseDown = MouseDown(
                button: mouseButton(type),
                clickCount: Int(
                    event.getIntegerValueField(.mouseEventClickState)
                ),
                point: event.location,
                snapshot: snapshot(includeAXTree: false),
                didDrag: false
            )
        case .leftMouseDragged, .rightMouseDragged, .otherMouseDragged:
            mouseDown?.didDrag = true
        case .leftMouseUp, .rightMouseUp, .otherMouseUp:
            handleMouseUp(event)
        default:
            break
        }
    }

    private func handleKeyDown(_ event: CGEvent) {
        guard let snapshot = snapshot(includeAXTree: false) else { return }
        let modifiers = modifierNames(event.flags)
        let keyCode = event.getIntegerValueField(.keyboardEventKeycode)
        let target = snapshot.target as Any
        if keyCode == 36 || keyCode == 76 {
            emitEvent(
                kind: "keyboard.submit",
                snapshot: snapshot,
                keyboard: [
                    "keyEquivalent": "Return",
                    "modifiers": modifiers,
                    "target": target,
                ]
            )
            return
        }
        if modifiers.contains(where: { $0 != "shift" }) {
            emitEvent(
                kind: "keyboard.shortcut",
                snapshot: snapshot,
                keyboard: [
                    "keyEquivalent": keyEquivalent(event),
                    "modifiers": modifiers,
                    "target": target,
                ]
            )
            return
        }
        guard !snapshot.secureInput, let text = unicodeText(event), !text.isEmpty
        else {
            if snapshot.secureInput {
                emitEvent(
                    kind: "keyboard.text_input",
                    snapshot: snapshot,
                    keyboard: [
                        "modifiers": modifiers,
                        "target": target,
                    ]
                )
            }
            return
        }
        emitEvent(
            kind: "keyboard.text_input",
            snapshot: snapshot,
            keyboard: [
                "text": text,
                "modifiers": modifiers,
                "target": target,
            ]
        )
    }

    private func handleMouseUp(_ event: CGEvent) {
        guard let down = mouseDown else { return }
        mouseDown = nil
        let destination = snapshot(includeAXTree: false)
        let distance = hypot(
            event.location.x - down.point.x,
            event.location.y - down.point.y
        )
        if down.didDrag || distance > 5 {
            emitEvent(
                kind: "mouse.drag",
                snapshot: destination ?? down.snapshot,
                mouse: [
                    "button": down.button,
                    "clickCount": down.clickCount,
                    "modifiers": modifierNames(event.flags),
                    "origin": dragEndpoint(down.snapshot),
                    "destination": dragEndpoint(destination),
                ]
            )
        } else {
            emitEvent(
                kind: down.button == "right"
                    ? "mouse.context_menu" : "mouse.click",
                snapshot: destination ?? down.snapshot,
                mouse: [
                    "button": down.button,
                    "clickCount": down.clickCount,
                    "modifiers": modifierNames(event.flags),
                    "target": (destination ?? down.snapshot)?.target as Any,
                ]
            )
        }
    }

    private func pollState() {
        guard let current = snapshot(includeAXTree: true) else { return }
        let signature = [
            current.app["bundleIdentifier"] as? String ?? "",
            current.window?["title"] as? String ?? "",
        ].joined(separator: "\u{0}")
        if signature != previousWindowSignature {
            previousWindowSignature = signature
            previousSelection = nil
            let ax = axPayload(current.axText)
            emitEvent(kind: "window.changed", snapshot: current, ax: ax)
        }

        pollTextValue(current)
        let selectedText = current.target?["selectedText"] as? String
        if !current.secureInput,
           let selectedText,
           !selectedText.isEmpty,
           selectedText != previousSelection
        {
            previousSelection = selectedText
            emitEvent(
                kind: "selection.changed",
                snapshot: current,
                selection: [
                    "target": current.target as Any,
                    "selectedText": selectedText,
                    "selectedItems": [],
                ]
            )
        }
    }

    private func pollTextValue(_ snapshot: Snapshot) {
        guard let target = snapshot.target,
              let role = target["role"] as? String,
              role.lowercased().contains("text")
        else {
            previousTextTargetSignature = nil
            previousTextValue = nil
            return
        }
        let signature = [
            snapshot.app["bundleIdentifier"] as? String ?? "",
            snapshot.window?["title"] as? String ?? "",
            target["identifier"] as? String ?? "",
            target["label"] as? String ?? "",
            role,
        ].joined(separator: "\u{0}")
        let value = target["value"] as? String ?? ""
        guard signature == previousTextTargetSignature else {
            previousTextTargetSignature = signature
            previousTextValue = value
            return
        }
        guard value != previousTextValue else { return }
        let previous = previousTextValue ?? ""
        previousTextValue = value
        var keyboard: [String: Any] = [
            "modifiers": [],
            "target": target,
        ]
        if !snapshot.secureInput {
            let inserted = insertedText(from: previous, to: value)
            if !inserted.isEmpty { keyboard["text"] = inserted }
        }
        emitEvent(
            kind: "keyboard.text_input",
            snapshot: snapshot,
            keyboard: keyboard
        )
    }

    private func insertedText(from previous: String, to current: String) -> String {
        let old = Array(previous)
        let new = Array(current)
        var prefix = 0
        while prefix < old.count,
              prefix < new.count,
              old[prefix] == new[prefix]
        {
            prefix += 1
        }
        var suffix = 0
        while suffix < old.count - prefix,
              suffix < new.count - prefix,
              old[old.count - 1 - suffix] == new[new.count - 1 - suffix]
        {
            suffix += 1
        }
        return String(new[prefix..<(new.count - suffix)])
    }

    private func snapshot(includeAXTree: Bool) -> Snapshot? {
        guard let app = NSWorkspace.shared.frontmostApplication else {
            return nil
        }
        let appElement = AXUIElementCreateApplication(app.processIdentifier)
        let windowElement = elementAttribute(
            appElement,
            kAXFocusedWindowAttribute as CFString
        )
        let focusedElement = elementAttribute(
            appElement,
            kAXFocusedUIElementAttribute as CFString
        )
        let role = stringAttribute(
            focusedElement,
            kAXRoleAttribute as CFString
        )
        let subrole = stringAttribute(
            focusedElement,
            kAXSubroleAttribute as CFString
        )
        let roleDescription = stringAttribute(
            focusedElement,
            kAXRoleDescriptionAttribute as CFString
        )
        let secureInput = [role, subrole, roleDescription]
            .compactMap { $0?.lowercased() }
            .contains { $0.contains("secure") }

        var appPayload: [String: Any] = [
            "secureInput": secureInput,
            "processIdentifier": app.processIdentifier,
        ]
        if let name = app.localizedName { appPayload["name"] = name }
        if let bundleIdentifier = app.bundleIdentifier {
            appPayload["bundleIdentifier"] = bundleIdentifier
        }

        var windowPayload: [String: Any]?
        if let windowElement {
            var payload: [String: Any] = [:]
            if let title = stringAttribute(
                windowElement,
                kAXTitleAttribute as CFString
            ) {
                payload["title"] = title
            }
            windowPayload = payload.isEmpty ? nil : payload
        }

        var targetPayload = elementPayload(
            focusedElement,
            includeValue: !secureInput
        )
        if !secureInput,
           let selectedText = stringAttribute(
               focusedElement,
               kAXSelectedTextAttribute as CFString
           )
        {
            targetPayload?["selectedText"] = selectedText
        }
        return Snapshot(
            app: appPayload,
            window: windowPayload,
            target: targetPayload,
            secureInput: secureInput,
            axText: includeAXTree && !secureInput
                ? accessibilityTree(windowElement ?? focusedElement)
                : nil
        )
    }

    private func axPayload(_ text: String?) -> [String: Any]? {
        guard let text, !text.isEmpty else { return nil }
        defer { previousAXText = text }
        guard let previousAXText else {
            return ["mode": "fullTree", "text": text]
        }
        if previousAXText == text { return nil }
        let previousLines = Set(previousAXText.split(separator: "\n"))
        let changed = text.split(separator: "\n").filter {
            !previousLines.contains($0)
        }
        return [
            "mode": "diffFromPrevious",
            "text": changed.isEmpty ? text : changed.joined(separator: "\n"),
        ]
    }

    private func emitEvent(
        kind: String,
        snapshot: Snapshot?,
        mouse: [String: Any]? = nil,
        keyboard: [String: Any]? = nil,
        selection: [String: Any]? = nil,
        ax: [String: Any]? = nil
    ) {
        var event: [String: Any] = ["kind": kind]
        if let snapshot {
            event["app"] = snapshot.app
            if let window = snapshot.window { event["window"] = window }
        }
        if let mouse { event["mouse"] = clean(mouse) }
        if let keyboard { event["keyboard"] = clean(keyboard) }
        if let selection { event["selection"] = clean(selection) }
        if let ax { event["ax"] = clean(ax) }
        emit(event)
    }

    private func emit(_ event: [String: Any]) {
        guard JSONSerialization.isValidJSONObject(event),
              let data = try? JSONSerialization.data(withJSONObject: event),
              let line = String(data: data, encoding: .utf8)
        else { return }
        FileHandle.standardOutput.write(Data("\(line)\n".utf8))
    }

    private func clean(_ dictionary: [String: Any]) -> [String: Any] {
        var result: [String: Any] = [:]
        for (key, value) in dictionary {
            if let value = unwrapOptional(value) {
                result[key] = value
            }
        }
        return result
    }

    private func unwrapOptional(_ value: Any) -> Any? {
        let mirror = Mirror(reflecting: value)
        guard mirror.displayStyle == .optional else { return value }
        guard let child = mirror.children.first else { return nil }
        return unwrapOptional(child.value)
    }

    private func dragEndpoint(_ snapshot: Snapshot?) -> [String: Any] {
        guard let snapshot else { return [:] }
        var result: [String: Any] = ["app": snapshot.app]
        if let window = snapshot.window { result["window"] = window }
        if let target = snapshot.target { result["element"] = target }
        return result
    }

    private func accessibilityTree(_ root: AXUIElement?) -> String? {
        guard let root else { return nil }
        var lines: [String] = []
        var queue: [(AXUIElement, Int)] = [(root, 0)]
        while !queue.isEmpty && lines.count < 120 {
            let (element, depth) = queue.removeFirst()
            let payload = elementPayload(element, includeValue: true) ?? [:]
            let parts = [
                payload["role"] as? String,
                payload["label"] as? String,
                payload["title"] as? String,
                payload["value"] as? String,
            ].compactMap { $0 }.filter { !$0.isEmpty }
            if !parts.isEmpty {
                lines.append("\(String(repeating: "  ", count: depth))\(parts.joined(separator: " | "))")
            }
            if depth < 8 {
                queue.append(
                    contentsOf: elementArrayAttribute(
                        element,
                        kAXChildrenAttribute as CFString
                    ).map { ($0, depth + 1) }
                )
            }
        }
        return lines.joined(separator: "\n")
    }

    private func elementPayload(
        _ element: AXUIElement?,
        includeValue: Bool
    ) -> [String: Any]? {
        guard let element else { return nil }
        var result: [String: Any] = [:]
        let attributes: [(String, CFString)] = [
            ("role", kAXRoleAttribute as CFString),
            ("subrole", kAXSubroleAttribute as CFString),
            ("title", kAXTitleAttribute as CFString),
            ("label", kAXDescriptionAttribute as CFString),
            ("roleDescription", kAXRoleDescriptionAttribute as CFString),
            ("help", kAXHelpAttribute as CFString),
            ("identifier", kAXIdentifierAttribute as CFString),
        ]
        for (key, attribute) in attributes {
            if let value = stringAttribute(element, attribute) {
                result[key] = value
            }
        }
        if includeValue,
           let value = stringAttribute(element, kAXValueAttribute as CFString)
        {
            result["value"] = value
        }
        return result.isEmpty ? nil : result
    }

    private func elementAttribute(
        _ element: AXUIElement,
        _ attribute: CFString
    ) -> AXUIElement? {
        var value: CFTypeRef?
        guard AXUIElementCopyAttributeValue(element, attribute, &value)
            == .success,
              let value,
              CFGetTypeID(value) == AXUIElementGetTypeID()
        else { return nil }
        return unsafeDowncast(value, to: AXUIElement.self)
    }

    private func elementArrayAttribute(
        _ element: AXUIElement,
        _ attribute: CFString
    ) -> [AXUIElement] {
        var value: CFTypeRef?
        guard AXUIElementCopyAttributeValue(element, attribute, &value)
            == .success
        else { return [] }
        return value as? [AXUIElement] ?? []
    }

    private func stringAttribute(
        _ element: AXUIElement?,
        _ attribute: CFString
    ) -> String? {
        guard let element else { return nil }
        var value: CFTypeRef?
        guard AXUIElementCopyAttributeValue(element, attribute, &value)
            == .success
        else { return nil }
        if let string = value as? String { return string }
        if let number = value as? NSNumber { return number.stringValue }
        return nil
    }

    private func unicodeText(_ event: CGEvent) -> String? {
        var length = 0
        var buffer = [UniChar](repeating: 0, count: 32)
        event.keyboardGetUnicodeString(
            maxStringLength: buffer.count,
            actualStringLength: &length,
            unicodeString: &buffer
        )
        guard length > 0 else { return nil }
        return String(utf16CodeUnits: buffer, count: length)
    }

    private func keyEquivalent(_ event: CGEvent) -> String {
        unicodeText(event)?.lowercased()
            ?? "keycode-\(event.getIntegerValueField(.keyboardEventKeycode))"
    }

    private func modifierNames(_ flags: CGEventFlags) -> [String] {
        var result: [String] = []
        if flags.contains(.maskCommand) { result.append("super") }
        if flags.contains(.maskControl) { result.append("ctrl") }
        if flags.contains(.maskAlternate) { result.append("alt") }
        if flags.contains(.maskShift) { result.append("shift") }
        return result
    }

    private func mouseButton(_ type: CGEventType) -> String {
        switch type {
        case .rightMouseDown: return "right"
        case .otherMouseDown: return "middle"
        default: return "left"
        }
    }
}

private struct RecorderError: Error, CustomStringConvertible {
    let description: String
    init(_ description: String) { self.description = description }
}

private func eventTapCallback(
    proxy: CGEventTapProxy,
    type: CGEventType,
    event: CGEvent,
    userInfo: UnsafeMutableRawPointer?
) -> Unmanaged<CGEvent>? {
    guard let userInfo else { return Unmanaged.passUnretained(event) }
    let recorder = Unmanaged<NativeRecorder>
        .fromOpaque(userInfo)
        .takeUnretainedValue()
    recorder.handle(type: type, event: event)
    return Unmanaged.passUnretained(event)
}

let recorder = NativeRecorder()
var controls: RecordingControls?
do {
    NSApplication.shared.setActivationPolicy(.accessory)
    NSApplication.shared.finishLaunching()
    try recorder.start()
    controls = RecordingControls { discard in
        let reason = discard
            ? "recording_controls_cancelled"
            : "recording_controls_stopped"
        let message = ["control": reason]
        if let data = try? JSONSerialization.data(withJSONObject: message) {
            FileHandle.standardOutput.write(data)
            FileHandle.standardOutput.write(Data("\n".utf8))
        }
        recorder.stop()
        terminateApplication()
    }
    controls?.show()
    signal(SIGINT, SIG_IGN)
    let source = DispatchSource.makeSignalSource(signal: SIGINT, queue: .main)
    source.setEventHandler {
        controls?.close()
        recorder.stop()
        terminateApplication()
    }
    source.resume()
    NSApplication.shared.run()
} catch {
    FileHandle.standardError.write(Data("\(error)\n".utf8))
    exit(1)
}

@MainActor
private func terminateApplication() {
    NSApplication.shared.terminate(nil)
}
