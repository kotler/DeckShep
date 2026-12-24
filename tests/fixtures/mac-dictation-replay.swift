// Replays microphone readings from standard input through the keeper: one line of
// "<seconds> <on|off> [stop|retry]", answered with what the keeper decides.
@main
struct Replay {
    static func main() {
        var keeper = DictationKeeper(began: 0)
        while let line = readLine() {
            let words = line.split(separator: " ")
            if words.last == "stop" { keeper.wantStop() }
            if words.last == "retry" { keeper.retryStop() }
            print(keeper.step(now: Double(words[0])!, on: words[1] == "on"))
        }
    }
}
