// Says whether the arguments after the first one start the script named first.
let runsPlugin = runsScript
let nodeRequirement: String? = nil
let deckRequirement = ""
@main
struct Arguments {
    static func main() {
        let given = CommandLine.arguments
        print(runsScript(["node"] + given.dropFirst(2), given[1]))
    }
}
