// swift-tools-version: 6.0

import PackageDescription

let package = Package(
    name: "OpenCodexRecordAndReplayNative",
    platforms: [.macOS(.v14)],
    products: [
        .executable(name: "record-replay-native", targets: ["RecordReplayNative"]),
        .executable(name: "record-replay-fixture", targets: ["RecordReplayFixture"]),
        .executable(
            name: "record-replay-fixture-driver",
            targets: ["RecordReplayFixtureDriver"]
        ),
    ],
    targets: [
        .executableTarget(name: "RecordReplayNative"),
        .executableTarget(name: "RecordReplayFixture"),
        .executableTarget(name: "RecordReplayFixtureDriver"),
    ]
)
