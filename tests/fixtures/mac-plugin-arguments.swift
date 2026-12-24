import Foundation
import Security

/// Says whether the arguments after the first one start the script named first, or
/// whether the process after --signed is the Node that Stream Deck brings.
@main
struct Arguments {
    static func main() {
        let given = CommandLine.arguments
        if given[1] == "--signed" {
            print(signed([kSecGuestAttributePid: pid_t(given[2])!], as: nodeRequirement!))
        } else {
            print(runsPlugin(["node"] + given.dropFirst(2), given[1]))
        }
    }
}
