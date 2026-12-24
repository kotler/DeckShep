// Starts and stops dictation in Claude and ChatGPT by sending the app's own shortcut
// to that app alone. It reads whether the app uses the microphone. It never records
// sound, reads a window, or uses the clipboard.
//
// It ends what it started: at the time limit, when the app is no longer in front, and
// when the plugin closes or crashes.
//
// It is an app of its own, opened through macOS, so that the user can allow it without
// allowing Stream Deck and every other plugin. The plugin opens it with the path of a
// private socket. Commands arrive there, one per line:
//   start <claude|codex> <pid> <key> <modifier+modifier> <milliseconds since 1970>
//   stop <claude|codex>, for every reason to stop
//   retry <claude|codex>, for a press after a stop has failed
// Every change goes back as a line of JSON with the app and its phase.
import AppKit
import ApplicationServices
import Carbon
import CoreAudio

let bundles = ["claude": "com.anthropic.claudefordesktop", "codex": "com.openai.codex"]
/// The app gets this long to use the microphone before the key says that it did not.
let startSeconds = 5.0
let problemSeconds = 3.0

/// A start that waited longer than this, such as while the Mac slept, is not sent.
let startAge = 2.0

/// Keeps counting while the Mac sleeps, so that the time limit does too.
func uptime() -> Double { Double(clock_gettime_nsec_np(CLOCK_MONOTONIC_RAW)) / 1_000_000_000 }

// MARK: The plugin

func connectToPlugin(_ file: String) -> Int32? {
    var folder = stat()
    let parent = (file as NSString).deletingLastPathComponent
    // Only a folder that belongs to this user and nobody else.
    guard lstat(parent, &folder) == 0, folder.st_mode & S_IFMT == S_IFDIR,
          folder.st_uid == getuid(), folder.st_mode & 0o077 == 0 else { return nil }
    var address = sockaddr_un()
    address.sun_family = sa_family_t(AF_UNIX)
    let bytes = Array(file.utf8)
    guard bytes.count < MemoryLayout.size(ofValue: address.sun_path) else { return nil }
    withUnsafeMutableBytes(of: &address.sun_path) { $0.copyBytes(from: bytes) }
    let descriptor = socket(AF_UNIX, SOCK_STREAM, 0)
    let result = withUnsafePointer(to: &address) {
        $0.withMemoryRebound(to: sockaddr.self, capacity: 1) {
            Darwin.connect(descriptor, $0, socklen_t(MemoryLayout<sockaddr_un>.size))
        }
    }
    guard descriptor >= 0, result == 0 else { return nil }
    // This program lies in bin/<name>.app/Contents/MacOS, and the plugin in bin.
    var bin: URL?
    if let own = try? ownProgram() { bin = own }
    for _ in 0..<4 { bin?.deleteLastPathComponent() }
    guard let bin, (try? checkPlugin(descriptor, folder: bin)) != nil else { return nil }
    return descriptor
}

// MARK: Permission

/// These constants are new in macOS 27.3, so they are looked up while running.
func newConstant(_ name: String) -> CFString? {
    dlsym(UnsafeMutableRawPointer(bitPattern: -2), name)?.assumingMemoryBound(to: CFString.self).pointee
}
let targetOption = newConstant("kAXTrustedCheckOptionTargetBundleIdentifier")

/// Asks for this one app where macOS can answer that, and for all apps before.
func allowed(_ app: String) -> Bool {
    guard let targetOption else { return AXIsProcessTrusted() }
    return AXIsProcessTrustedWithOptions([targetOption: bundles[app]! as CFString] as CFDictionary)
}

// MARK: Keys

struct Shortcut {
    let key: CGKeyCode
    let modifiers: [(CGKeyCode, CGEventFlags)]
}
let modifierKeys: [String: (CGKeyCode, CGEventFlags)] = [
    "command": (55, .maskCommand), "shift": (56, .maskShift),
    "option": (58, .maskAlternate), "control": (59, .maskControl),
]
let functionKeys = [122, 120, 99, 118, 96, 97, 98, 100, 101, 109, 103, 111, 105, 107, 113, 106, 64, 79, 80, 90]

/// The key that types this letter or digit now. Its place depends on the keyboard
/// layout, and the wrong key would be another command.
func keyCode(_ name: String, command: Bool) -> CGKeyCode? {
    if name.count > 1 {
        guard name.hasPrefix("F"), let number = Int(name.dropFirst()), functionKeys.indices.contains(number - 1)
        else { return nil }
        return CGKeyCode(functionKeys[number - 1])
    }
    guard let source = TISCopyCurrentASCIICapableKeyboardLayoutInputSource()?.takeRetainedValue(),
          let property = TISGetInputSourceProperty(source, kTISPropertyUnicodeKeyLayoutData) else { return nil }
    let layout = Unmanaged<CFData>.fromOpaque(property).takeUnretainedValue() as Data
    return layout.withUnsafeBytes { bytes -> CGKeyCode? in
        guard let table = bytes.baseAddress?.assumingMemoryBound(to: UCKeyboardLayout.self) else { return nil }
        for code in UInt16(0)..<128 {
            var dead: UInt32 = 0
            var length = 0
            var typed = [UniChar](repeating: 0, count: 4)
            let result = UCKeyTranslate(
                table, code, UInt16(kUCKeyActionDisplay), command ? UInt32(cmdKey >> 8) : 0,
                UInt32(LMGetKbdType()), OptionBits(kUCKeyTranslateNoDeadKeysMask), &dead, typed.count, &length, &typed)
            if result == noErr, length == 1, String(utf16CodeUnits: typed, count: 1).uppercased() == name { return code }
        }
        return nil
    }
}
/// Return, Escape and plain typing have no name here, so no command can send a message.
func shortcut(_ key: String, _ names: String) -> Shortcut? {
    let words = names.split(separator: "+").map(String.init)
    let modifiers = words.compactMap { modifierKeys[$0] }
    guard modifiers.count == words.count, words.contains("command") || words.contains("control"),
          key.range(of: "^([A-Z0-9]|F[0-9]{1,2})$", options: .regularExpression) != nil,
          let code = keyCode(key, command: words.contains("command")) else { return nil }
    return Shortcut(key: code, modifiers: modifiers)
}
let events = CGEventSource(stateID: .privateState)
/// One short press, sent to the one app and never to whatever is in front.
func press(_ shortcut: Shortcut, _ pid: pid_t) {
    func post(_ key: CGKeyCode, _ down: Bool, _ flags: CGEventFlags) {
        guard let event = CGEvent(keyboardEventSource: events, virtualKey: key, keyDown: down) else { return }
        event.flags = flags
        event.postToPid(pid)
    }
    var flags: CGEventFlags = []
    for (key, flag) in shortcut.modifiers { flags.insert(flag); post(key, true, flags) }
    post(shortcut.key, true, flags)
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.06) {
        post(shortcut.key, false, flags)
        for (key, flag) in shortcut.modifiers.reversed() { flags.remove(flag); post(key, false, flags) }
    }
}

// MARK: Apps and their microphone

func running(_ app: String) -> NSRunningApplication? {
    let found = NSRunningApplication.runningApplications(withBundleIdentifier: bundles[app]!)
    return found.count == 1 ? found[0] : nil
}
func inFront(_ pid: pid_t) -> Bool { NSWorkspace.shared.frontmostApplication?.processIdentifier == pid }

func audioAddress(_ selector: AudioObjectPropertySelector) -> AudioObjectPropertyAddress {
    AudioObjectPropertyAddress(
        mSelector: selector, mScope: kAudioObjectPropertyScopeGlobal, mElement: kAudioObjectPropertyElementMain)
}
func audioProperty<T>(_ object: AudioObjectID, _ selector: AudioObjectPropertySelector, _ value: inout T) -> Bool {
    var address = audioAddress(selector)
    var size = UInt32(MemoryLayout<T>.size)
    return withUnsafeMutablePointer(to: &value) {
        AudioObjectGetPropertyData(object, &address, 0, nil, &size, $0) == noErr
    }
}
func programPath(_ pid: pid_t) -> String {
    var buffer = [CChar](repeating: 0, count: 4 * Int(MAXPATHLEN))
    return proc_pidpath(pid, &buffer, UInt32(buffer.count)) > 0 ? String(cString: buffer) : ""
}
/// The apps that record sound now. Each does so in a helper process inside its bundle.
/// Nothing when macOS does not say, which is not the same as a microphone that is off.
func recordingApps() -> Set<String>? {
    let system = AudioObjectID(kAudioObjectSystemObject)
    var address = audioAddress(kAudioHardwarePropertyProcessObjectList)
    var size: UInt32 = 0
    guard AudioObjectGetPropertyDataSize(system, &address, 0, nil, &size) == noErr else { return nil }
    if size == 0 { return [] }
    var objects = [AudioObjectID](repeating: 0, count: Int(size) / MemoryLayout<AudioObjectID>.size)
    guard AudioObjectGetPropertyData(system, &address, 0, nil, &size, &objects) == noErr else { return nil }
    // A second copy of an app must not hide the one that listens.
    let folders = bundles.keys.compactMap { app in
        (sessions[app]?.folder ?? running(app)?.bundleURL?.path).map { (app, $0 + "/") }
    }
    var found: Set<String> = []
    for object in objects.prefix(Int(size) / MemoryLayout<AudioObjectID>.size) {
        var on: UInt32 = 0
        var pid: pid_t = 0
        // A program that has just ended has neither.
        guard audioProperty(object, kAudioProcessPropertyPID, &pid) else { continue }
        let program = programPath(pid)
        for (app, folder) in folders where program.hasPrefix(folder) {
            guard audioProperty(object, kAudioProcessPropertyIsRunningInput, &on) else { return nil }
            if on != 0 { found.insert(app) }
        }
    }
    return found
}

// MARK: Dictation that a key started

struct Session {
    let pid: pid_t
    let folder: String
    let shortcut: Shortcut
    var keeper: DictationKeeper
}
var plugin: Int32 = -1
var sessions: [String: Session] = [:]
var problems: [String: (name: String, until: Double)] = [:]
var shown: [String: String] = [:]
var recording: Set<String>?
var closeBy: Double?

func start(_ app: String, _ pid: pid_t, _ wanted: Shortcut?, asked: Double) {
    func refuse(_ name: String) { problems[app] = (name, uptime() + problemSeconds) }
    guard closeBy == nil, abs(Date().timeIntervalSince1970 - asked) < startAge else { return }
    if let old = sessions[app] {
        // The shortcut only toggles, so a second one could end what just began. Once
        // the key has said that nothing started, the user may try again. The new
        // session then watches the microphone, whichever of the two turns it on.
        guard old.keeper.onSince == nil, uptime() - old.keeper.began > startSeconds else { return }
    }
    problems[app] = nil
    recording = recordingApps()
    guard let process = running(app), process.processIdentifier == pid, let folder = process.bundleURL?.path else { return refuse("notOpen") }
    guard inFront(pid) else { return refuse("notInFront") }
    guard let wanted else { return refuse("noShortcut") }
    // The state of the app says why, for as long as it lasts.
    guard allowed(app), let recording, !recording.contains(app) else { return }
    sessions[app] = Session(pid: pid, folder: folder, shortcut: wanted, keeper: DictationKeeper(began: uptime()))
    press(wanted, pid)
}
func look(after app: String) {
    guard var session = sessions[app] else { return }
    if !inFront(session.pid) { session.keeper.wantStop() }
    sessions[app] = session
    // Without knowing, a stop could just as well start it. The next look may tell.
    guard let on = recording?.contains(app) else { return }
    let act = session.keeper.step(now: uptime(), on: on)
    sessions[app] = act == .ended ? nil : session
    if act == .stop { press(session.shortcut, session.pid) }
}
func phase(_ app: String) -> String {
    if let keeper = sessions[app]?.keeper {
        if keeper.isStuck { return "stuck" }
        if keeper.onSince == nil { return uptime() - keeper.began > startSeconds ? "notStarted" : "starting" }
        return keeper.stopping ? "stopping" : "listening"
    }
    if let problem = problems[app], uptime() < problem.until { return problem.name }
    if running(app) == nil { return "notOpen" }
    if !allowed(app) { return "noAccess" }
    guard let recording else { return "unknown" }
    return recording.contains(app) ? "micInUse" : "ready"
}
func report() {
    for app in bundles.keys.sorted() {
        let now = phase(app)
        guard shown[app] != now else { continue }
        shown[app] = now
        let line = Data("{\"app\":\"\(app)\",\"phase\":\"\(now)\"}\n".utf8)
        _ = line.withUnsafeBytes { write(plugin, $0.baseAddress, $0.count) }
    }
}
/// Often while an app listens for a key, and once a second otherwise.
var quiet = 0
func tick() {
    quiet = sessions.isEmpty ? quiet + 1 : 0
    if quiet % 20 == 0 {
        recording = recordingApps()
        for app in bundles.keys { look(after: app) }
        report()
    }
    // Nothing more can be done about a stop that has failed.
    if let closeBy, sessions.values.allSatisfy(\.keeper.isStuck) || uptime() > closeBy { exit(0) }
}
func handle(_ line: String) {
    let words = line.split(separator: " ").map(String.init)
    guard words.count > 1, bundles[words[1]] != nil else { return }
    if words[0] == "stop" { sessions[words[1]]?.keeper.wantStop() }
    if words[0] == "retry" { sessions[words[1]]?.keeper.retryStop() }
    if words[0] == "start", words.count == 6, let pid = pid_t(words[2]), let asked = Double(words[5]) {
        start(words[1], pid, shortcut(words[3], words[4]), asked: asked / 1000)
        // The plugin expects an answer, even when nothing changed.
        shown[words[1]] = nil
    }
    report()
}
/// Ends what is still running before the program goes away.
func close() {
    guard closeBy == nil else { return }
    // An app that has not begun to listen may still do so.
    closeBy = uptime() + DictationKeeper.startWait + 5
    for app in sessions.keys { sessions[app]?.keeper.wantStop() }
}

@main
struct MacDictation {
    static func main() {
        signal(SIGPIPE, SIG_IGN)
        guard CommandLine.arguments.count == 2, let connected = connectToPlugin(CommandLine.arguments[1])
        else { exit(2) }
        plugin = connected
        let watchers = [SIGTERM, SIGINT, SIGHUP].map { number -> DispatchSourceSignal in
            signal(number, SIG_IGN)
            let watcher = DispatchSource.makeSignalSource(signal: number, queue: .main)
            watcher.setEventHandler { close() }
            watcher.resume()
            return watcher
        }
        // Commands are read off the main thread, because the main one has to keep
        // running for macOS to report which app is in front.
        Thread.detachNewThread {
            let input = fdopen(dup(connected), "r")
            var buffer = [CChar](repeating: 0, count: 256)
            while fgets(&buffer, Int32(buffer.count), input) != nil {
                let line = String(cString: buffer).trimmingCharacters(in: .newlines)
                DispatchQueue.main.async { handle(line) }
            }
            DispatchQueue.main.async { close() }
        }
        let timer = Timer(timeInterval: 0.05, repeats: true) { _ in tick() }
        RunLoop.main.add(timer, forMode: .common)
        let application = NSApplication.shared
        application.setActivationPolicy(.accessory)
        withExtendedLifetime((watchers, timer)) { application.run() }
    }
}
