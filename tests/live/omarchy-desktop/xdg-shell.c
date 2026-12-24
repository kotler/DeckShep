/* Hyprland 0.57 needs version 6 of xdg_wm_base from the compositor it runs in.
 * wlroots has it, but Sway asks for version 5. Used only inside the sandbox. */
#define _GNU_SOURCE
#include <dlfcn.h>
#include <stdint.h>
void *wlr_xdg_shell_create(void *display, uint32_t version) {
  void *(*create)(void *, uint32_t) = dlsym(RTLD_NEXT, "wlr_xdg_shell_create");
  return create(display, version < 6 ? 6 : version);
}
