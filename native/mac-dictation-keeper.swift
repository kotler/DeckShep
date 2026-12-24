/// Decides when dictation that a key started has to end. It only does arithmetic, so
/// it is tested on its own. It runs in the helper, which outlives a plugin crash.
///
/// The app's shortcut switches dictation on and off. Sending it once too often would
/// start listening again, so each stop is sent once and only while the app listens.
struct DictationKeeper {
    enum Act: Equatable {
        case none
        /// Send the shortcut that stops.
        case stop
        /// Stopping did not work, so the user has to do it in the app.
        case stuck
        /// Dictation is over, or never began.
        case ended
    }
    static let limit = 120.0
    /// macOS may first ask the user whether the app can use the microphone.
    static let startWait = 60.0
    /// How long an app gets to stop before the stop counts as failed.
    static let gap = 3.0
    static let settle = 0.3
    /// The microphone can drop out for a moment while dictation goes on.
    static let dropout = 3.0

    let began: Double
    private(set) var onSince: Double?
    private(set) var stopping = false
    private(set) var isStuck = false
    private var offSince: Double?
    private var stoppedAt: Double?

    init(began: Double) { self.began = began }

    /// However often this is asked, the stop is sent once.
    mutating func wantStop() { stopping = true }
    /// The user pressed again after a stop had failed, which allows one more.
    mutating func retryStop() {
        stopping = true
        if isStuck { isStuck = false; stoppedAt = nil }
    }
    /// `on` is whether the app uses the microphone.
    mutating func step(now: Double, on: Bool) -> Act {
        if on {
            offSince = nil
            if onSince == nil { onSince = now }
        } else if onSince != nil {
            let since = offSince ?? now
            offSince = since
            // Until a stop has been sent, a pause may only be a dropout.
            if now - since >= (stoppedAt == nil ? Self.dropout : Self.settle) { return .ended }
        } else if now - began > Self.startWait {
            return .ended
        }
        if let onSince, now - onSince >= Self.limit { stopping = true }
        guard stopping, on, !isStuck else { return .none }
        guard let stoppedAt else { self.stoppedAt = now; return .stop }
        guard now - stoppedAt >= Self.gap else { return .none }
        isStuck = true
        return .stuck
    }
}
