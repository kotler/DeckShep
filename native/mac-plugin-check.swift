// Proves that the program at the other end of a socket is DeckShep's own plugin. The
// control hook and the dictation helper both act only on what that plugin says.
import Darwin
import Foundation
import Security

enum ControlHookError: Error { case unavailable }

func processFact(_ pid: Int32) throws -> proc_bsdinfo {
    var info = proc_bsdinfo()
    let size = Int32(MemoryLayout<proc_bsdinfo>.size)
    guard pid > 1, proc_pidinfo(pid, PROC_PIDTBSDINFO, 0, &info, size) == size,
          info.pbi_uid == getuid(), info.pbi_ruid == getuid() else {
        throw ControlHookError.unavailable
    }
    return info
}

func realPath(_ file: String) -> String? {
    guard let resolved = realpath(file, nil) else { return nil }
    defer { free(resolved) }
    return String(cString: resolved)
}

/// The arguments a process was started with.
func arguments(_ pid: Int32) throws -> [String] {
    var name = [CTL_KERN, KERN_PROCARGS2, pid]
    var size = 0
    guard sysctl(&name, 3, nil, &size, nil, 0) == 0, size > 4, size <= 4_194_304 else {
        throw ControlHookError.unavailable
    }
    var buffer = [UInt8](repeating: 0, count: size)
    guard sysctl(&name, 3, &buffer, &size, nil, 0) == 0, size > 4 else {
        throw ControlHookError.unavailable
    }
    let count = buffer.withUnsafeBytes { Int($0.loadUnaligned(as: Int32.self)) }
    guard count > 0, count <= 256 else { throw ControlHookError.unavailable }
    var index = 4
    // The executable's path and its padding come first.
    while index < size, buffer[index] != 0 { index += 1 }
    while index < size, buffer[index] == 0 { index += 1 }
    var found: [String] = []
    while found.count < count, index < size {
        guard let end = buffer[index..<size].firstIndex(of: 0) else { break }
        found.append(String(decoding: buffer[index..<end], as: UTF8.self))
        index = end + 1
    }
    return found
}

/// Whether Node was started with this script. An option that loads other code could
/// make another plugin look like this one.
func runsScript(_ arguments: [String], _ script: String) -> Bool {
    let loading = ["--require", "--import", "--loader", "--experimental-loader", "--eval", "--print", "--env-file", "--inspect"]
    for argument in arguments.dropFirst() {
        guard argument.hasPrefix("-") else { return realPath(argument) == script }
        guard argument.hasPrefix("--"), !loading.contains(where: { argument.hasPrefix($0) }) else { return false }
    }
    return false
}

func signed(_ attributes: [CFString: Any], as text: String) -> Bool {
    var requirement: SecRequirement?
    var code: SecCode?
    return SecRequirementCreateWithString(text as CFString, [], &requirement) == errSecSuccess
        && SecCodeCopyGuestWithAttributes(nil, attributes as CFDictionary, [], &code) == errSecSuccess
        && requirement != nil && code != nil
        && SecCodeCheckValidity(code!, [], requirement) == errSecSuccess
}

/// The real path of this program.
func ownProgram() throws -> URL {
    var buffer = [CChar](repeating: 0, count: 4 * Int(MAXPATHLEN))
    guard proc_pidpath(getpid(), &buffer, UInt32(buffer.count)) > 0,
          let own = realPath(String(cString: buffer)) else { throw ControlHookError.unavailable }
    return URL(fileURLWithPath: own)
}

/// Another program could own the socket. What it says counts only if it comes from the
/// plugin in this folder, started by Stream Deck.
func checkPlugin(_ descriptor: Int32, folder: URL) throws {
    var token = audit_token_t()
    var size = socklen_t(MemoryLayout<audit_token_t>.size)
    guard getsockopt(descriptor, SOL_LOCAL, LOCAL_PEERTOKEN, &token, &size) == 0,
          size == MemoryLayout<audit_token_t>.size,
          audit_token_to_euid(token) == getuid() else { throw ControlHookError.unavailable }
    let pid = audit_token_to_pid(token)
    let before = try processFact(pid)

    let plugin = folder.appendingPathComponent("plugin.js").path
    let audit = withUnsafeBytes(of: &token) { Data($0) }
    guard try runsPlugin(arguments(pid), plugin),
          nodeRequirement.map({ signed([kSecGuestAttributeAudit: audit], as: $0) }) ?? true else {
        throw ControlHookError.unavailable
    }

    let parent = Int32(bitPattern: before.pbi_ppid)
    guard parent > 1, signed([kSecGuestAttributePid: parent], as: deckRequirement) else {
        throw ControlHookError.unavailable
    }
    // The token names one process, even if its ID has been used again since.
    var current = token
    var buffer = [CChar](repeating: 0, count: 4 * Int(MAXPATHLEN))
    guard proc_pidpath_audittoken(&current, &buffer, UInt32(buffer.count)) > 0 else {
        throw ControlHookError.unavailable
    }
    let after = try processFact(pid)
    guard before.pbi_ppid == after.pbi_ppid,
          before.pbi_start_tvsec == after.pbi_start_tvsec,
          before.pbi_start_tvusec == after.pbi_start_tvusec else { throw ControlHookError.unavailable }
}
