/// Test builds only: a shell that macOS ships stands in for Stream Deck.
let deckRequirement = "anchor apple and identifier \"com.apple.bash\""
/// Tests run with whichever Node is installed, and load TypeScript into it.
let nodeRequirement: String? = nil
func runsPlugin(_ arguments: [String], _ plugin: String) -> Bool {
    arguments.contains { $0.hasSuffix("/plugin.js") && realPath($0) == plugin }
}
