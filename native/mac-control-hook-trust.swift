/// Who may answer for the user: Elgato's own Stream Deck app, which starts the
/// plugin. Tests compile their own copy of this file, so the shipped hook has no
/// switch that turns the check off.
let deckRequirement = """
anchor apple generic and identifier "com.elgato.StreamDeck" \
and certificate leaf[subject.OU] = "Y93VXCB8Q5"
"""
