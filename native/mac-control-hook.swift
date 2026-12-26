// Carries one Claude or Codex event to the running plugin and prints the answer.
// It decides nothing. Whatever goes wrong, it prints nothing and exits normally,
// so the app asks the user as usual.
import Darwin
import Foundation

let maxEvent = 4_000_000
let maxAnswer = 65_536
/// A plugin that is running says at once whether it wants the event.
let firstAnswerMs = 500.0
/// Slightly longer than the plugin holds a request, so the plugin ends it.
let holdMs = 31_000.0
/// The same for Claude in a terminal, which shows its request in the meantime.
let terminalHoldMs = 601_000.0

/// Keeps counting while the Mac sleeps, so an old request cannot be answered.
func milliseconds() -> Double {
    Double(clock_gettime_nsec_np(CLOCK_MONOTONIC_RAW)) / 1_000_000
}

func readEvent() throws -> Data {
    var event = Data()
    var buffer = [UInt8](repeating: 0, count: 65_536)
    while true {
        let count = read(STDIN_FILENO, &buffer, buffer.count)
        if count < 0 && errno == EINTR { continue }
        guard count >= 0 else { throw ControlHookError.unavailable }
        if count == 0 { break }
        // Read to the end even when it is too long: the app is still writing.
        if event.count <= maxEvent { event.append(contentsOf: buffer[0..<count]) }
    }
    guard !event.isEmpty, event.count <= maxEvent else { throw ControlHookError.unavailable }
    return event
}

final class Connection {
    let descriptor: Int32
    private var received = Data()

    init(_ file: String) throws {
        descriptor = socket(AF_UNIX, SOCK_STREAM, 0)
        guard descriptor >= 0 else { throw ControlHookError.unavailable }
        var on: Int32 = 1
        var address = sockaddr_un()
        address.sun_family = sa_family_t(AF_UNIX)
        let bytes = Array(file.utf8)
        guard !bytes.isEmpty, bytes.count < MemoryLayout.size(ofValue: address.sun_path),
              setsockopt(descriptor, SOL_SOCKET, SO_NOSIGPIPE, &on, socklen_t(MemoryLayout<Int32>.size)) == 0,
              fcntl(descriptor, F_SETFL, O_NONBLOCK) == 0,
              fcntl(descriptor, F_SETFD, FD_CLOEXEC) == 0 else { throw ControlHookError.unavailable }
        withUnsafeMutableBytes(of: &address.sun_path) { $0.copyBytes(from: bytes) }
        let result = withUnsafePointer(to: &address) {
            $0.withMemoryRebound(to: sockaddr.self, capacity: 1) {
                connect(descriptor, $0, socklen_t(MemoryLayout<sockaddr_un>.size))
            }
        }
        guard result == 0 else { throw ControlHookError.unavailable }
    }

    private func wait(_ events: Int32, until deadline: Double) throws {
        while true {
            let left = deadline - milliseconds()
            guard left > 0 else { throw ControlHookError.unavailable }
            var entry = pollfd(fd: descriptor, events: Int16(events), revents: 0)
            let ready = poll(&entry, 1, Int32(left.rounded(.up)))
            if ready < 0 && errno == EINTR { continue }
            guard ready > 0 else { throw ControlHookError.unavailable }
            return
        }
    }

    func send(_ data: Data, until deadline: Double) throws {
        var sent = 0
        try data.withUnsafeBytes { bytes in
            while sent < data.count {
                try wait(POLLOUT, until: deadline)
                let count = write(descriptor, bytes.baseAddress! + sent, data.count - sent)
                if count < 0 && (errno == EAGAIN || errno == EINTR) { continue }
                guard count > 0 else { throw ControlHookError.unavailable }
                sent += count
            }
        }
    }

    func line(until deadline: Double) throws -> Data {
        while true {
            if let end = received.firstIndex(of: 10) {
                let line = Data(received[received.startIndex..<end])
                received = Data(received[(end + 1)...])
                return line
            }
            guard received.count <= maxAnswer else { throw ControlHookError.unavailable }
            try wait(POLLIN, until: deadline)
            var buffer = [UInt8](repeating: 0, count: 8192)
            let count = read(descriptor, &buffer, buffer.count)
            if count < 0 && (errno == EAGAIN || errno == EINTR) { continue }
            guard count > 0 else { throw ControlHookError.unavailable }
            received.append(contentsOf: buffer[0..<count])
        }
    }
}

func printAnswer(_ answer: Data) throws {
    var written = 0
    try answer.withUnsafeBytes { bytes in
        while written < answer.count {
            let count = write(STDOUT_FILENO, bytes.baseAddress! + written, answer.count - written)
            if count < 0 && errno == EINTR { continue }
            guard count > 0 else { throw ControlHookError.unavailable }
            written += count
        }
    }
}

func runControlHook() throws {
    let event = try readEvent()
    let given = CommandLine.arguments
    guard given.count == 3, ["claude", "codex"].contains(given[1]) else {
        throw ControlHookError.unavailable
    }
    let connection = try Connection(given[2])
    let environment = ProcessInfo.processInfo.environment
    var header: [String: Any] = ["protocol": 1, "provider": given[1], "bytes": event.count]
    header["entry"] = environment["CLAUDE_CODE_ENTRYPOINT"]
    header["chat"] = environment["CLAUDE_CODE_HOST_SESSION_ID"]
    let first = milliseconds() + firstAnswerMs
    try connection.send(JSONSerialization.data(withJSONObject: header) + Data([10]) + event, until: first)

    var line = try connection.line(until: first)
    if line == Data("hold".utf8) {
        line = try connection.line(until: milliseconds() + holdMs)
    } else if line == Data("wait".utf8) {
        line = try connection.line(until: milliseconds() + terminalHoldMs)
    }
    let prefix = Data("print ".utf8)
    guard line.starts(with: prefix) else { return }
    let answer = Data(line.dropFirst(prefix.count))
    guard answer.count <= maxAnswer,
          try JSONSerialization.jsonObject(with: answer) is [String: Any] else { return }

    // A stalled signature check must not hold the app.
    let limit = DispatchWorkItem { _exit(0) }
    DispatchQueue.global().asyncAfter(deadline: .now() + 1, execute: limit)
    // The hook lies beside the plugin's own script.
    try checkPlugin(connection.descriptor, folder: ownProgram().deletingLastPathComponent())
    limit.cancel()
    try printAnswer(answer + Data([10]))
    try connection.send(Data("printed\n".utf8), until: milliseconds() + firstAnswerMs)
}

@main
struct MacControlHook {
    static func main() {
        signal(SIGPIPE, SIG_IGN)
        try? runControlHook()
        exit(0)
    }
}
