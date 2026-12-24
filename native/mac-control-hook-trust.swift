/// Who may answer for the user: Elgato's own Stream Deck app, which starts the
/// plugin. Tests compile their own copy of this file, so the shipped hook has no
/// switch that turns the check off.
let deckRequirement = """
anchor apple generic and identifier "com.elgato.StreamDeck" \
and certificate leaf[subject.OU] = "Y93VXCB8Q5"
"""
/// The Node that Stream Deck runs its plugins with. Its version may change.
let nodeRequirement: String? = """
anchor apple generic and identifier "node" \
and certificate leaf[subject.OU] = "HX7739G8FX"
"""
/// Stream Deck puts options of its own before the script.
func runsPlugin(_ arguments: [String], _ plugin: String) -> Bool { runsScript(arguments, plugin) }
