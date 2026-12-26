#define _GNU_SOURCE
#include <errno.h>
#include <string.h>
#include <sys/socket.h>
#include <sys/un.h>
#include <sys/wait.h>
#include <unistd.h>

static int connect_to(const char *file) {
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
  return fd;
}

int main(int argc, char **argv) {
  if (argc != 3) return 2;
  int fd = connect_to(argv[2]);
  if (fd < 0) return 3;
  if (!strcmp(argv[1], "exit")) {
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
