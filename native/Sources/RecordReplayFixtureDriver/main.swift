import AppKit
import ApplicationServices
import Foundation

enum DriverError: Error, CustomStringConvertible {
    case message(String)
    var description: String {
        switch self {
        case .message(let value): return value
        }
    }
}

@main
enum FixtureDriver {
    static func main() throws {
        let bundleIdentifier = argumentValue("--bundle-id")
            ?? "org.openrecordreplay.fixture"
        if CommandLine.arguments.contains("--quit") {
            for app in NSRunningApplication.runningApplications(
                withBundleIdentifier: bundleIdentifier
            ) {
                app.terminate()
            }
            return
        }
        guard AXIsProcessTrusted() else {
            throw DriverError.message(
                "Accessibility permission is required for the fixture driver."
            )
        }
        let app = try targetApplication(bundleIdentifier: bundleIdentifier)
        app.activate(options: [.activateAllWindows])
        Thread.sleep(forTimeInterval: 0.8)

        let root = AXUIElementCreateApplication(app.processIdentifier)
        if CommandLine.arguments.contains("--inspect-controls") {
            inspectControls(root)
            return
        }
        if let controlAction = argumentValue("--control-action") {
            try performControlAction(controlAction, root: root)
            return
        }
        let focusedWindow = elementAttribute(
            root,
            kAXFocusedWindowAttribute as CFString
        )
        let window = focusedWindow ?? elementArrayAttribute(
            root,
            kAXWindowsAttribute as CFString
        ).first
        if let window {
            AXUIElementPerformAction(window, kAXRaiseAction as CFString)
            if CommandLine.arguments.contains("--minimal"),
               let frame = frame(window)
            {
                let point = CGPoint(x: frame.midX, y: frame.midY)
                click(
                    point,
                    button: .left
                )
                postShortcut(keyCode: 0, flags: .maskCommand)
                postKey(keyCode: 36)
                Thread.sleep(forTimeInterval: 0.3)
                click(point, button: .right)
                Thread.sleep(forTimeInterval: 0.6)
                return
            }
        }
        if CommandLine.arguments.contains("--minimal") {
            throw DriverError.message("Fixture window is not available.")
        }

        let note = try requiredElement(root, identifier: "fixture-note")
        try focus(note)
        postShortcut(keyCode: 0, flags: .maskCommand)
        type("Replay note")
        Thread.sleep(forTimeInterval: 0.6)
        try? setSelectedTextRange(
            CFRange(location: 0, length: 6),
            on: note
        )
        Thread.sleep(forTimeInterval: 0.6)
        postShortcut(keyCode: 0, flags: .maskCommand)
        Thread.sleep(forTimeInterval: 0.6)
        postKey(keyCode: 36)
        Thread.sleep(forTimeInterval: 0.5)

        let selection = try requiredElement(
            root,
            identifier: "fixture-selection"
        )
        if let beta = descendants(selection).first(where: {
            stringAttribute($0, kAXTitleAttribute as CFString) == "Beta"
        }) {
            AXUIElementPerformAction(beta, kAXPressAction as CFString)
        }
        Thread.sleep(forTimeInterval: 0.4)

        let slider = try requiredElement(root, identifier: "fixture-slider")
        try focus(slider)
        Thread.sleep(forTimeInterval: 0.5)
        if let frame = frame(slider) {
            drag(
                from: CGPoint(x: frame.minX + frame.width * 0.3, y: frame.midY),
                to: CGPoint(x: frame.minX + frame.width * 0.75, y: frame.midY)
            )
        }
        Thread.sleep(forTimeInterval: 0.4)

        let terminal = try requiredElement(
            root,
            identifier: "fixture-terminal"
        )
        try focus(terminal)
        try setValue(
            "Synthetic terminal ready\ncommand output complete",
            on: terminal
        )
        Thread.sleep(forTimeInterval: 0.8)

        let secret = try requiredElement(root, identifier: "fixture-secret")
        try focus(secret)
        try setValue("fixture-only-secret", on: secret)
        Thread.sleep(forTimeInterval: 0.6)

        let reset = try requiredElement(root, identifier: "fixture-reset")
        if let frame = frame(reset) {
            click(CGPoint(x: frame.midX, y: frame.midY), button: .right)
            Thread.sleep(forTimeInterval: 0.4)
            click(CGPoint(x: frame.midX, y: frame.midY), button: .left)
        }
        Thread.sleep(forTimeInterval: 0.4)
    }

    private static func targetApplication(
        bundleIdentifier: String
    ) throws -> NSRunningApplication {
        if let value = argumentValue("--pid"),
           let pid = pid_t(value),
           let app = NSRunningApplication(processIdentifier: pid) {
            return app
        }
        let running = NSRunningApplication
            .runningApplications(withBundleIdentifier: bundleIdentifier)
        guard let app = running.first(where: \.isActive) ?? running.first else {
            throw DriverError.message("Record Replay Fixture is not running.")
        }
        return app
    }

    private static func argumentValue(_ name: String) -> String? {
        guard let index = CommandLine.arguments.firstIndex(of: name),
              CommandLine.arguments.indices.contains(index + 1)
        else {
            return nil
        }
        return CommandLine.arguments[index + 1]
    }

    private static func requiredElement(
        _ root: AXUIElement,
        identifier: String
    ) throws -> AXUIElement {
        guard let element = descendants(root).first(where: {
            stringAttribute($0, kAXIdentifierAttribute as CFString) == identifier
        }) else {
            throw DriverError.message("Missing fixture control: \(identifier)")
        }
        return element
    }

    private static func performControlAction(
        _ action: String,
        root: AXUIElement
    ) throws {
        let controlLabel: String
        switch action {
        case "stop":
            controlLabel = "Stop recording"
        case "discard":
            controlLabel = "Discard recording"
        default:
            throw DriverError.message("Unknown control action: \(action)")
        }
        guard let button = descendants(root).first(where: {
            stringAttribute($0, kAXRoleAttribute as CFString)
                == kAXButtonRole as String &&
            [
                stringAttribute($0, kAXTitleAttribute as CFString),
                stringAttribute($0, kAXDescriptionAttribute as CFString),
                stringAttribute($0, kAXHelpAttribute as CFString),
            ].compactMap { $0 }.contains(controlLabel)
        }) else {
            throw DriverError.message(
                "Missing recording control: \(controlLabel)"
            )
        }
        guard press(button) else {
            throw DriverError.message(
                "Could not press recording control: \(controlLabel)"
            )
        }
        guard action == "discard" else { return }
        Thread.sleep(forTimeInterval: 0.5)
        guard let confirm = descendants(root).first(where: {
            stringAttribute($0, kAXRoleAttribute as CFString)
                == kAXButtonRole as String &&
            stringAttribute($0, kAXTitleAttribute as CFString) == "Discard"
        }) else {
            throw DriverError.message("Missing discard confirmation button.")
        }
        guard press(confirm) else {
            throw DriverError.message(
                "Could not confirm discarded recording."
            )
        }
    }

    private static func inspectControls(_ root: AXUIElement) {
        let controls = descendants(root).compactMap { element
            -> [String: Any]? in
            guard stringAttribute(element, kAXRoleAttribute as CFString)
                == kAXButtonRole as String
            else { return nil }
            var actions: CFArray?
            AXUIElementCopyActionNames(element, &actions)
            return [
                "title": stringAttribute(
                    element,
                    kAXTitleAttribute as CFString
                ) ?? "",
                "description": stringAttribute(
                    element,
                    kAXDescriptionAttribute as CFString
                ) ?? "",
                "help": stringAttribute(
                    element,
                    kAXHelpAttribute as CFString
                ) ?? "",
                "actions": actions as? [String] ?? [],
                "hasFrame": frame(element) != nil,
            ]
        }
        if let data = try? JSONSerialization.data(
            withJSONObject: controls,
            options: [.prettyPrinted, .sortedKeys]
        ) {
            FileHandle.standardOutput.write(data)
            FileHandle.standardOutput.write(Data("\n".utf8))
        }
    }

    private static func press(_ element: AXUIElement) -> Bool {
        let result = AXUIElementPerformAction(
            element,
            kAXPressAction as CFString
        )
        if result == .success {
            return true
        }
        Thread.sleep(forTimeInterval: 0.2)
        guard let frame = frame(element) else {
            return result == .cannotComplete
        }
        click(
            CGPoint(x: frame.midX, y: frame.midY),
            button: .left
        )
        Thread.sleep(forTimeInterval: 0.3)
        return true
    }

    private static func focus(_ element: AXUIElement) throws {
        let result = AXUIElementSetAttributeValue(
            element,
            kAXFocusedAttribute as CFString,
            kCFBooleanTrue
        )
        guard result == .success else {
            throw DriverError.message("Could not focus fixture control.")
        }
        Thread.sleep(forTimeInterval: 0.2)
    }

    private static func setValue(
        _ value: String,
        on element: AXUIElement
    ) throws {
        let result = AXUIElementSetAttributeValue(
            element,
            kAXValueAttribute as CFString,
            value as CFString
        )
        guard result == .success else {
            throw DriverError.message("Could not set fixture text value.")
        }
    }

    private static func setSelectedTextRange(
        _ range: CFRange,
        on element: AXUIElement
    ) throws {
        var mutableRange = range
        guard let value = AXValueCreate(.cfRange, &mutableRange) else {
            throw DriverError.message("Could not create selected text range.")
        }
        let result = AXUIElementSetAttributeValue(
            element,
            kAXSelectedTextRangeAttribute as CFString,
            value
        )
        guard result == .success else {
            throw DriverError.message("Could not select fixture text.")
        }
    }

    private static func type(_ text: String) {
        let source = CGEventSource(stateID: .hidSystemState)
        for character in text {
            let characters = Array(String(character).utf16)
            let down = CGEvent(
                keyboardEventSource: source,
                virtualKey: 0,
                keyDown: true
            )
            down?.keyboardSetUnicodeString(
                stringLength: characters.count,
                unicodeString: characters
            )
            down?.post(tap: .cghidEventTap)
            let up = CGEvent(
                keyboardEventSource: source,
                virtualKey: 0,
                keyDown: false
            )
            up?.keyboardSetUnicodeString(
                stringLength: characters.count,
                unicodeString: characters
            )
            up?.post(tap: .cghidEventTap)
            Thread.sleep(forTimeInterval: 0.02)
        }
        Thread.sleep(forTimeInterval: 0.3)
    }

    private static func postShortcut(
        keyCode: CGKeyCode,
        flags: CGEventFlags
    ) {
        let source = CGEventSource(stateID: .hidSystemState)
        let down = CGEvent(
            keyboardEventSource: source,
            virtualKey: keyCode,
            keyDown: true
        )
        down?.flags = flags
        down?.post(tap: .cghidEventTap)
        let up = CGEvent(
            keyboardEventSource: source,
            virtualKey: keyCode,
            keyDown: false
        )
        up?.flags = flags
        up?.post(tap: .cghidEventTap)
        Thread.sleep(forTimeInterval: 0.2)
    }

    private static func postKey(keyCode: CGKeyCode) {
        let source = CGEventSource(stateID: .hidSystemState)
        CGEvent(
            keyboardEventSource: source,
            virtualKey: keyCode,
            keyDown: true
        )?.post(tap: .cghidEventTap)
        CGEvent(
            keyboardEventSource: source,
            virtualKey: keyCode,
            keyDown: false
        )?.post(tap: .cghidEventTap)
    }

    private static func drag(from: CGPoint, to: CGPoint) {
        let source = CGEventSource(stateID: .hidSystemState)
        CGEvent(
            mouseEventSource: source,
            mouseType: .mouseMoved,
            mouseCursorPosition: from,
            mouseButton: .left
        )?.post(tap: .cghidEventTap)
        CGEvent(
            mouseEventSource: source,
            mouseType: .leftMouseDown,
            mouseCursorPosition: from,
            mouseButton: .left
        )?.post(tap: .cghidEventTap)
        Thread.sleep(forTimeInterval: 0.1)
        CGEvent(
            mouseEventSource: source,
            mouseType: .leftMouseDragged,
            mouseCursorPosition: to,
            mouseButton: .left
        )?.post(tap: .cghidEventTap)
        CGEvent(
            mouseEventSource: source,
            mouseType: .leftMouseUp,
            mouseCursorPosition: to,
            mouseButton: .left
        )?.post(tap: .cghidEventTap)
    }

    private static func click(_ point: CGPoint, button: CGMouseButton) {
        let source = CGEventSource(stateID: .hidSystemState)
        let downType: CGEventType = button == .right
            ? .rightMouseDown : .leftMouseDown
        let upType: CGEventType = button == .right
            ? .rightMouseUp : .leftMouseUp
        CGEvent(
            mouseEventSource: source,
            mouseType: .mouseMoved,
            mouseCursorPosition: point,
            mouseButton: button
        )?.post(tap: .cghidEventTap)
        CGEvent(
            mouseEventSource: source,
            mouseType: downType,
            mouseCursorPosition: point,
            mouseButton: button
        )?.post(tap: .cghidEventTap)
        CGEvent(
            mouseEventSource: source,
            mouseType: upType,
            mouseCursorPosition: point,
            mouseButton: button
        )?.post(tap: .cghidEventTap)
        Thread.sleep(forTimeInterval: 0.2)
    }

    private static func descendants(_ root: AXUIElement) -> [AXUIElement] {
        var result: [AXUIElement] = []
        var queue = [root]
        while !queue.isEmpty && result.count < 500 {
            let element = queue.removeFirst()
            result.append(element)
            queue.append(
                contentsOf: elementArrayAttribute(
                    element,
                    kAXChildrenAttribute as CFString
                )
            )
        }
        return result
    }

    private static func frame(_ element: AXUIElement) -> CGRect? {
        guard let position = axValueAttribute(
            element,
            kAXPositionAttribute as CFString
        ), let size = axValueAttribute(element, kAXSizeAttribute as CFString)
        else { return nil }
        var point = CGPoint.zero
        var dimensions = CGSize.zero
        AXValueGetValue(position, .cgPoint, &point)
        AXValueGetValue(size, .cgSize, &dimensions)
        return CGRect(origin: point, size: dimensions)
    }

    private static func elementAttribute(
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

    private static func elementArrayAttribute(
        _ element: AXUIElement,
        _ attribute: CFString
    ) -> [AXUIElement] {
        var value: CFTypeRef?
        guard AXUIElementCopyAttributeValue(element, attribute, &value)
            == .success
        else { return [] }
        return value as? [AXUIElement] ?? []
    }

    private static func stringAttribute(
        _ element: AXUIElement,
        _ attribute: CFString
    ) -> String? {
        var value: CFTypeRef?
        guard AXUIElementCopyAttributeValue(element, attribute, &value)
            == .success
        else { return nil }
        return value as? String
    }

    private static func axValueAttribute(
        _ element: AXUIElement,
        _ attribute: CFString
    ) -> AXValue? {
        var value: CFTypeRef?
        guard AXUIElementCopyAttributeValue(element, attribute, &value)
            == .success,
              let value,
              CFGetTypeID(value) == AXValueGetTypeID()
        else { return nil }
        return unsafeDowncast(value, to: AXValue.self)
    }
}
