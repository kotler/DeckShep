#define _GNU_SOURCE
#include <errno.h>
#include <limits.h>
#include <poll.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/un.h>
#include <sys/wait.h>
#include <unistd.h>

static int server_start(pid_t pid, unsigned long long *start) {
  char path[64], buf[4096];
  snprintf(path, sizeof(path), "/proc/%ld/stat", (long)pid);
  FILE *f = fopen(path, "re");
  if (!f) return -1;
  size_t size = fread(buf, 1, sizeof(buf) - 1, f);
  int failed = ferror(f);
  fclose(f);
  if (failed || !size || size == sizeof(buf) - 1) return -1;
  buf[size] = '\0';
  char *field = strrchr(buf, ')');
  if (!field || field[1] != ' ') return -1;
  field += 2;
  for (int i = 0; i < 19; i++) {
    field = strchr(field, ' ');
    if (!field) return -1;
    field++;
  }
  char *end = NULL;
  errno = 0;
  *start = strtoull(field, &end, 10);
  return errno || end == field ||
                 (*end && *end != ' ' && *end != '\n') || !*start
             ? -1
             : 0;
}

static int authenticate_server(int fd, pid_t expected_pid,
                               unsigned long long expected_start,
                               const char *expected_image) {
  struct ucred cred;
  socklen_t size = sizeof(cred);
  if (getsockopt(fd, SOL_SOCKET, SO_PEERCRED, &cred, &size) ||
      size != sizeof(cred) || cred.pid != expected_pid || cred.uid != getuid())
    return 1;
  int pidfd = -1;
  size = sizeof(pidfd);
  if (getsockopt(fd, SOL_SOCKET, SO_PEERPIDFD, &pidfd, &size) ||
      size != sizeof(pidfd) || pidfd < 0)
    return 2;
  struct pollfd item = {.fd = pidfd, .events = POLLIN};
  int ready = poll(&item, 1, 0);
  unsigned long long start = 0;
  char path[64];
  snprintf(path, sizeof(path), "/proc/%ld/exe", (long)cred.pid);
  struct stat actual, expected;
  close(pidfd);
  if (ready != 0) return 3;
  if (server_start(cred.pid, &start)) return 4;
  if (start != expected_start) return 5;
  if (stat(path, &actual)) return 6;
  if (stat(expected_image, &expected)) return 7;
  if (!S_ISREG(actual.st_mode) || !S_ISREG(expected.st_mode) ||
      actual.st_dev != expected.st_dev || actual.st_ino != expected.st_ino)
    return 8;
  return 0;
}

static int connect_to(const char *file, pid_t server_pid,
                      unsigned long long server_start, const char *server_image) {
  int fd = socket(AF_UNIX, SOCK_STREAM, 0);
  if (fd < 0) return -1;
  struct sockaddr_un addr = {.sun_family = AF_UNIX};
  if (strlen(file) >= sizeof(addr.sun_path)) return -1;
  strcpy(addr.sun_path, file);
  if (connect(fd, (struct sockaddr *)&addr,
              (socklen_t)(sizeof(addr.sun_family) + strlen(file) + 1))) {
    close(fd);
    return -1;
  }
  int proof = authenticate_server(fd, server_pid, server_start, server_image);
  if (proof) {
    close(fd);
    return -(10 + proof);
  }
  return fd;
}

static int read_ready(int fd) {
  char line[6];
  size_t size = 0;
  while (size < sizeof(line)) {
    ssize_t count = read(fd, line + size, sizeof(line) - size);
    if (count < 0 && errno == EINTR) continue;
    if (count <= 0) return 1;
    size += (size_t)count;
  }
  return memcmp(line, "ready\n", sizeof(line)) ? 2 : 0;
}

int main(int argc, char **argv) {
  if (argc != 6) return 2;
  char *end = NULL;
  errno = 0;
  long pid = strtol(argv[3], &end, 10);
  if (errno || end == argv[3] || *end || pid < 2) return 2;
  errno = 0;
  unsigned long long start = strtoull(argv[4], &end, 10);
  if (errno || end == argv[4] || *end || !start) return 2;
  int fd = connect_to(argv[2], (pid_t)pid, start, argv[5]);
  if (fd < 0) return -fd;
  int ready = read_ready(fd);
  if (ready) {
    close(fd);
    return 8 + ready;
  }
  if (!strcmp(argv[1], "valid")) {
    static const char request[] = "prove\n";
    if (write(fd, request, sizeof(request) - 1) != sizeof(request) - 1) return 7;
    char response[256] = {0};
    ssize_t count = read(fd, response, sizeof(response) - 1);
    close(fd);
    long peer = 0, parent = 0;
    unsigned uid = 0;
    unsigned long long peer_start = 0;
    int peer_session = 0;
    unsigned long long local_start = 0;
    if (server_start(getpid(), &local_start)) return 8;
    if (count <= 0 ||
        sscanf(response, "peer %ld %u %ld %llu %d\n", &peer, &uid, &parent,
               &peer_start, &peer_session) != 5)
      return 9;
    return peer == getpid() && uid == getuid() && parent == getppid() &&
                   peer_start == local_start && peer_session == getsid(0)
               ? 0
               : 10;
  }
  if (!strcmp(argv[1], "exit")) {
    close(fd);
    return 0;
  }
  if (!strcmp(argv[1], "timeout")) {
    sleep(3);
    close(fd);
    return 0;
  }
  if (!strcmp(argv[1], "exec")) {
    if (fd != 3) {
      if (dup2(fd, 3) < 0) return 4;
      close(fd);
    }
    execl("/bin/sh", "sh", "-c", "printf 'prove\\n' >&3; sleep 1; exec 3>&-", (char *)NULL);
    return 5;
  }
  if (strcmp(argv[1], "fork")) return 2;
  pid_t child = fork();
  if (child < 0) return 4;
  if (child == 0) {
    static const char request[] = "prove\n";
    (void)write(fd, request, sizeof(request) - 1);
    close(fd);
    _exit(0);
  }
  close(fd);
  int status = 0;
  while (waitpid(child, &status, 0) < 0 && errno == EINTR) {}
  return WIFEXITED(status) ? WEXITSTATUS(status) : 5;
}
