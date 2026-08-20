import SwiftUI

@main
struct RecordReplayFixtureApp: App {
    var body: some Scene {
        WindowGroup("Record & Replay Fixture") {
            FixtureView()
                .frame(width: 560, height: 440)
        }
        .defaultSize(width: 560, height: 440)
    }
}

private struct FixtureView: View {
    @State private var note = ""
    @State private var password = ""
    @State private var selection = "Alpha"
    @State private var status = "Ready"
    @State private var slider = 30.0

    var body: some View {
        VStack(alignment: .leading, spacing: 18) {
            Text("Record & Replay Fixture")
                .font(.title)
            TextField("Workflow note", text: $note)
                .accessibilityIdentifier("fixture-note")
            SecureField("Synthetic secret", text: $password)
                .accessibilityIdentifier("fixture-secret")
            Picker("Fixture item", selection: $selection) {
                Text("Alpha").tag("Alpha")
                Text("Beta").tag("Beta")
                Text("Gamma").tag("Gamma")
            }
            .pickerStyle(.segmented)
            .accessibilityIdentifier("fixture-selection")
            Slider(value: $slider, in: 0...100)
                .accessibilityLabel("Fixture slider")
                .accessibilityIdentifier("fixture-slider")
            HStack {
                Button("Save") {
                    status = note.isEmpty ? "Nothing to save" : "Saved \(note)"
                }
                .keyboardShortcut(.return)
                .accessibilityIdentifier("fixture-save")
                Button("Reset") {
                    note = ""
                    password = ""
                    selection = "Alpha"
                    slider = 30
                    status = "Ready"
                }
                .accessibilityIdentifier("fixture-reset")
            }
            Text(status)
                .accessibilityLabel("Fixture status")
                .accessibilityIdentifier("fixture-status")
            Spacer()
        }
        .padding(28)
    }
}
