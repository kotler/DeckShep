/* A stand-in for a coding agent, as a native program like the real ones. It
 * reads file names from a FIFO and hands each file to DeckShep's installed hook
 * command, the way Codex and Claude start a hook. It calls no provider. */
#include <fcntl.h>
#include <spawn.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/wait.h>
#include <unistd.h>
extern char **environ;

int main(void) {
  const char *base = getenv("STANDIN"), *hook = getenv("STANDIN_HOOK");
  char line[512];
  if (!base || !hook) return 2;
  snprintf(line, sizeof line, "%s.pid", base);
  FILE *file = fopen(line, "w");
  if (!file) return 2;
  fprintf(file, "%d\n", getpid());
  fclose(file);
  int fifo = open(base, O_RDWR | O_CLOEXEC);
  file = fifo < 0 ? NULL : fdopen(fifo, "r");
  if (!file) return 2;
  while (fgets(line, sizeof line - 8, file)) {
    line[strcspn(line, "\n")] = 0;
    if (!strcmp(line, "quit")) return 0;
    posix_spawn_file_actions_t io;
    posix_spawn_file_actions_init(&io);
    posix_spawn_file_actions_addopen(&io, 0, line, O_RDONLY, 0);
    posix_spawn_file_actions_addopen(&io, 1, "/dev/null", O_WRONLY, 0);
    char *args[] = {"sh", "-c", (char *)hook, NULL};
    pid_t child;
    int status = 0;
    if (posix_spawn(&child, "/bin/sh", &io, NULL, args, environ)) return 3;
    waitpid(child, &status, 0);
    posix_spawn_file_actions_destroy(&io);
    strcat(line, ".done");
    close(open(line, O_CREAT | O_WRONLY, 0600));
  }
  return 0;
}
