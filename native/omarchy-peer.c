#define _GNU_SOURCE
#include <errno.h>
#include <limits.h>
#include <linux/limits.h>
#include <stddef.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <poll.h>
#include <sys/syscall.h>
#include <sys/un.h>
#include <sys/time.h>
#include <unistd.h>

/* Fixture boundary for a future Omarchy control broker. It reports facts from
 * the accepted socket and procfs; it never accepts identity claims in payload. */
static int process_facts(pid_t pid, uid_t uid, pid_t *parent, pid_t *session,
                         unsigned long long *start, char *exe, size_t exe_cap) {
  char path[64], statbuf[4096];
  struct stat info;
  snprintf(path, sizeof(path), "/proc/%ld", (long)pid);
  if (stat(path, &info) || info.st_uid != uid) return -1;
  snprintf(path, sizeof(path), "/proc/%ld/stat", (long)pid);
  FILE *f = fopen(path, "re");
  if (!f) return -1;
  size_t n = fread(statbuf, 1, sizeof(statbuf) - 1, f);
  int failed = ferror(f);
  fclose(f);
  if (failed || n == 0 || n == sizeof(statbuf) - 1) return -1;
  statbuf[n] = '\0';
  char *end = strrchr(statbuf, ')');
  if (!end || end[1] != ' ') return -1;
  char state;
  long ppid;
  unsigned long long values[19];
  int fields = sscanf(end + 2,
                      "%c %ld %llu %llu %llu %llu %llu %llu %llu %llu %llu %llu %llu %llu %llu %llu %llu %llu %llu",
                      &state, &ppid, &values[0], &values[1], &values[2], &values[3],
                      &values[4], &values[5], &values[6], &values[7], &values[8],
                      &values[9], &values[10], &values[11], &values[12], &values[13],
                      &values[14], &values[15], &values[16]);
  if (fields != 19 || ppid < 1) return -1;
  /* /proc/PID/stat field 22 (starttime) is token 20 including state. */
  char *cursor = end + 2;
  int token = 0;
  unsigned long long found = 0;
  while (*cursor && token < 20) {
    while (*cursor == ' ') cursor++;
    if (!*cursor) return -1;
    char *next = cursor;
    while (*next && *next != ' ') next++;
    token++;
    if (token == 20) {
      char saved = *next;
      *next = '\0';
      char *tail = NULL;
      errno = 0;
      found = strtoull(cursor, &tail, 10);
      int invalid = errno || tail == cursor || *tail != '\0';
      *next = saved;
      if (invalid) return -1;
    }
    cursor = next;
  }
  if (!found) return -1;
  snprintf(path, sizeof(path), "/proc/%ld/exe", (long)pid);
  ssize_t len = readlink(path, exe, exe_cap - 1);
  if (len <= 0 || (size_t)len >= exe_cap - 1) return -1;
  exe[len] = '\0';
  *parent = (pid_t)ppid;
  *session = (pid_t)values[1];
  *start = found;
  return 0;
}

static int same_image(const char *actual, const struct stat *expected) {
  struct stat found;
  return !stat(actual, &found) && S_ISREG(found.st_mode) &&
         found.st_dev == expected->st_dev && found.st_ino == expected->st_ino;
}

static int peer_alive(int pidfd) {
  struct pollfd item = {.fd = pidfd, .events = POLLIN};
  int result;
  do result = poll(&item, 1, 0); while (result < 0 && errno == EINTR);
  return result == 0;
}

static int process_pidfd(pid_t pid) {
#ifdef SYS_pidfd_open
  return (int)syscall(SYS_pidfd_open, pid, 0);
#else
  (void)pid;
  errno = ENOSYS;
  return -1;
#endif
}

static void remove_owned(const char *file, const struct stat *own) {
  struct stat after;
  if (!lstat(file, &after) && after.st_dev == own->st_dev && after.st_ino == own->st_ino)
    unlink(file);
}

static int serve(const char *file, const char *peer_image, pid_t expected_parent,
                 unsigned long long expected_parent_start,
                 const char *parent_image) {
  if (!file || file[0] != '/' || strlen(file) >= sizeof(((struct sockaddr_un *)0)->sun_path))
    return 2;
  struct stat peer_expected, parent_expected;
  if (stat(peer_image, &peer_expected) || !S_ISREG(peer_expected.st_mode) ||
      stat(parent_image, &parent_expected) || !S_ISREG(parent_expected.st_mode))
    return 2;
  char directory[PATH_MAX];
  size_t file_len = strlen(file);
  if (file_len >= sizeof(directory)) return 2;
  memcpy(directory, file, file_len + 1);
  char *slash = strrchr(directory, '/');
  if (!slash) return 2;
  if (slash == directory) slash[1] = '\0';
  else *slash = '\0';
  struct stat dirinfo;
  if (lstat(directory, &dirinfo) || !S_ISDIR(dirinfo.st_mode) ||
      dirinfo.st_uid != getuid() || (dirinfo.st_mode & 0022))
    return 2;
  int server = socket(AF_UNIX, SOCK_STREAM | SOCK_CLOEXEC, 0);
  if (server < 0) return 2;
  struct sockaddr_un addr = {.sun_family = AF_UNIX};
  strcpy(addr.sun_path, file);
  socklen_t addrlen = (socklen_t)(offsetof(struct sockaddr_un, sun_path) + strlen(file) + 1);
  mode_t old = umask(0077);
  int bound = bind(server, (struct sockaddr *)&addr, addrlen);
  umask(old);
  if (bound) {
    close(server);
    return 2;
  }
  struct stat own;
  if (lstat(file, &own) || !S_ISSOCK(own.st_mode) || own.st_uid != getuid()) {
    close(server);
    return 2;
  }
  if (chmod(file, 0600) || listen(server, 4)) {
    close(server);
    remove_owned(file, &own);
    return 2;
  }
  int client;
  do client = accept4(server, NULL, NULL, SOCK_CLOEXEC); while (client < 0 && errno == EINTR);
  close(server);
  if (client < 0) {
    remove_owned(file, &own);
    return 2;
  }
  struct ucred cred;
  socklen_t credlen = sizeof(cred);
  if (getsockopt(client, SOL_SOCKET, SO_PEERCRED, &cred, &credlen) ||
      credlen != sizeof(cred) || cred.pid < 2 || cred.uid != getuid()) {
    close(client);
    remove_owned(file, &own);
    return 3;
  }
  int pidfd = -1;
  socklen_t pidfdlen = sizeof(pidfd);
  if (getsockopt(client, SOL_SOCKET, SO_PEERPIDFD, &pidfd, &pidfdlen) ||
      pidfdlen != sizeof(pidfd) || pidfd < 0 || !peer_alive(pidfd)) {
    if (pidfd >= 0) close(pidfd);
    close(client);
    remove_owned(file, &own);
    return 3;
  }
  int passcred = 1;
  if (setsockopt(client, SOL_SOCKET, SO_PASSCRED, &passcred, sizeof(passcred))) {
    close(pidfd);
    close(client);
    remove_owned(file, &own);
    return 3;
  }
  struct timeval timeout = {.tv_sec = 2, .tv_usec = 0};
  if (setsockopt(client, SOL_SOCKET, SO_RCVTIMEO, &timeout, sizeof(timeout))) {
    close(pidfd);
    close(client);
    remove_owned(file, &own);
    return 3;
  }
  if (dprintf(client, "ready\n") <= 0) {
    close(pidfd);
    close(client);
    remove_owned(file, &own);
    return 3;
  }
  char request[32] = {0};
  struct iovec iov = {.iov_base = request, .iov_len = sizeof(request)};
  char control[CMSG_SPACE(sizeof(struct ucred))] = {0};
  struct msghdr message = {
      .msg_iov = &iov,
      .msg_iovlen = 1,
      .msg_control = control,
      .msg_controllen = sizeof(control),
  };
  ssize_t used;
  do used = recvmsg(client, &message, MSG_CMSG_CLOEXEC); while (used < 0 && errno == EINTR);
  struct cmsghdr *cmsg = CMSG_FIRSTHDR(&message);
  if (used != 6 || memcmp(request, "prove\n", 6) || (message.msg_flags & MSG_CTRUNC) ||
      !cmsg || cmsg->cmsg_level != SOL_SOCKET || cmsg->cmsg_type != SCM_CREDENTIALS ||
      cmsg->cmsg_len != CMSG_LEN(sizeof(struct ucred)) || CMSG_NXTHDR(&message, cmsg)) {
    close(client);
    close(pidfd);
    remove_owned(file, &own);
    return 4;
  }
  struct ucred sent;
  memcpy(&sent, CMSG_DATA(cmsg), sizeof(sent));
  if (sent.pid != cred.pid || sent.uid != cred.uid || sent.gid != cred.gid) {
    close(client);
    close(pidfd);
    remove_owned(file, &own);
    return 5;
  }
  pid_t parent = 0, session = 0, parent_of_parent = 0, parent_session = 0;
  unsigned long long start = 0, parent_start = 0;
  char exe[PATH_MAX];
  if (process_facts(cred.pid, cred.uid, &parent, &session, &start, exe, sizeof(exe))) {
    close(client);
    close(pidfd);
    remove_owned(file, &own);
    return 6;
  }
  if (parent != expected_parent) {
    close(client);
    close(pidfd);
    remove_owned(file, &own);
    return 8;
  }
  int parentfd = process_pidfd(parent);
  if (parentfd < 0 || !peer_alive(parentfd)) {
    if (parentfd >= 0) close(parentfd);
    close(client);
    close(pidfd);
    remove_owned(file, &own);
    return 9;
  }
  if (process_facts(parent, cred.uid, &parent_of_parent, &parent_session,
                    &parent_start, exe, sizeof(exe))) {
    close(parentfd);
    close(client);
    close(pidfd);
    remove_owned(file, &own);
    return 12;
  }
  if (parent_start != expected_parent_start) {
    close(parentfd);
    close(client);
    close(pidfd);
    remove_owned(file, &own);
    return 10;
  }
  if (session != parent_session) {
    close(parentfd);
    close(client);
    close(pidfd);
    remove_owned(file, &own);
    return 11;
  }
  char peer_path[64], parent_path[64];
  snprintf(peer_path, sizeof(peer_path), "/proc/%ld/exe", (long)cred.pid);
  snprintf(parent_path, sizeof(parent_path), "/proc/%ld/exe", (long)parent);
  if (!peer_alive(pidfd) || !peer_alive(parentfd) ||
      !same_image(peer_path, &peer_expected) ||
      !same_image(parent_path, &parent_expected)) {
    close(parentfd);
    close(client);
    close(pidfd);
    remove_owned(file, &own);
    return 7;
  }
  int size = dprintf(client, "peer %ld %lu %ld %llu %d\n", (long)cred.pid,
                     (unsigned long)cred.uid, (long)parent, start, (int)session);
  close(parentfd);
  close(pidfd);
  close(client);
  remove_owned(file, &own);
  return size > 0 ? 0 : 6;
}

int main(int argc, char **argv) {
  if (argc != 6) return 2;
  char *end = NULL;
  errno = 0;
  long expected_parent = strtol(argv[3], &end, 10);
  if (errno || end == argv[3] || *end || expected_parent < 2) return 2;
  errno = 0;
  unsigned long long expected_start = strtoull(argv[4], &end, 10);
  if (errno || end == argv[4] || *end || !expected_start) return 2;
  return serve(argv[1], argv[2], (pid_t)expected_parent, expected_start, argv[5]);
}
