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
#include <sys/un.h>
#include <unistd.h>

/* Fixture boundary for a future Omarchy control broker. It reports facts from
 * the accepted socket and procfs; it never accepts identity claims in payload. */
static int read_all(int fd, char *buf, size_t cap, size_t *used) {
  *used = 0;
  while (*used < cap) {
    ssize_t n = read(fd, buf + *used, cap - *used);
    if (n == 0) return 0;
    if (n < 0) {
      if (errno == EINTR) continue;
      return -1;
    }
    *used += (size_t)n;
  }
  return 1;
}

static int process_facts(pid_t pid, uid_t uid, pid_t *parent, unsigned long long *start,
                         char *exe, size_t exe_cap) {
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
  /* /proc/PID/stat field 22 (starttime) is token 20 after state. */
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
  *start = found;
  return 0;
}

static void remove_owned(const char *file, const struct stat *own) {
  struct stat after;
  if (!lstat(file, &after) && after.st_dev == own->st_dev && after.st_ino == own->st_ino)
    unlink(file);
}

static int serve(const char *file) {
  if (!file || file[0] != '/' || strlen(file) >= sizeof(((struct sockaddr_un *)0)->sun_path))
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
  char request[32];
  size_t used = 0;
  int read_result = read_all(client, request, sizeof(request), &used);
  if (read_result != 0 || used != 6 || memcmp(request, "prove\n", 6)) {
    close(client);
    remove_owned(file, &own);
    return 4;
  }
  pid_t parent = 0;
  unsigned long long start = 0;
  char exe[PATH_MAX];
  if (process_facts(cred.pid, cred.uid, &parent, &start, exe, sizeof(exe))) {
    close(client);
    remove_owned(file, &own);
    return 5;
  }
  int size = dprintf(client, "peer %ld %lu %ld %llu %s\n", (long)cred.pid,
                     (unsigned long)cred.uid, (long)parent, start, exe);
  close(client);
  remove_owned(file, &own);
  return size > 0 ? 0 : 6;
}

int main(int argc, char **argv) {
  if (argc != 2) return 2;
  return serve(argv[1]);
}
