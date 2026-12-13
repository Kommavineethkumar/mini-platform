// Mini CEF OSR 120Hz Helper (macOS) — compiled on demand against the downloaded CEF minimal
// distribution's own `include/capi/*.h` headers so the C ABI always matches 100%.
//
// Renders Chromium tabs off-screen at 120 FPS with `shared_texture_enabled = 1` and sends
// zero-copy GPU `IOSurface` Mach ports directly to `mini-desktop`'s `CALayer` via `mach_msg`,
// while receiving sub-millisecond JSON-line control/input commands over a Unix domain socket.

#import <Cocoa/Cocoa.h>
#import <CoreFoundation/CoreFoundation.h>
#import <IOSurface/IOSurface.h>
#import <dlfcn.h>
#import <mach/mach.h>
#import <pthread.h>
#import <stdint.h>
#import <stdio.h>
#import <stdlib.h>
#import <string.h>
#import <sys/socket.h>
#import <sys/un.h>
#import <unistd.h>

#include "include/capi/cef_app_capi.h"
#include "include/capi/cef_browser_capi.h"
#include "include/capi/cef_client_capi.h"
#include "include/capi/cef_command_line_capi.h"
#include "include/capi/cef_display_handler_capi.h"
#include "include/capi/cef_life_span_handler_capi.h"
#include "include/capi/cef_load_handler_capi.h"
#include "include/capi/cef_render_handler_capi.h"
#include "include/capi/cef_task_capi.h"
#include "include/cef_api_hash.h"

extern kern_return_t bootstrap_look_up(mach_port_t bp, const char *service_name, mach_port_t *sp);

// Dynamically resolved CEF C API symbols (zero libcef_dll_wrapper dependency; struct layouts come from CEF's own headers).
static void *g_cef_dl = NULL;
static int (*p_cef_execute_process)(const cef_main_args_t *, cef_app_t *, void *) = NULL;
static int (*p_cef_initialize)(const cef_main_args_t *, const cef_settings_t *, cef_app_t *, void *) = NULL;
static void (*p_cef_run_message_loop)(void) = NULL;
static void (*p_cef_quit_message_loop)(void) = NULL;
static void (*p_cef_shutdown)(void) = NULL;
static int (*p_cef_browser_host_create_browser)(const cef_window_info_t *, cef_client_t *, const cef_string_t *, const cef_browser_settings_t *, cef_dictionary_value_t *, cef_request_context_t *) = NULL;
static int (*p_cef_post_task)(cef_thread_id_t, cef_task_t *) = NULL;
static int (*p_cef_string_utf8_to_utf16)(const char *, size_t, cef_string_utf16_t *) = NULL;
static void (*p_cef_string_utf16_clear)(cef_string_utf16_t *) = NULL;

static int load_cef_framework(const char *path) {
  g_cef_dl = dlopen(path, RTLD_LAZY | RTLD_LOCAL | RTLD_FIRST);
  if (!g_cef_dl) {
    fprintf(stderr, "mini-cef-helper: dlopen(%s) failed: %s\n", path, dlerror());
    return 0;
  }
#ifdef CEF_API_VERSION
  // CEF 130+ requires calling cef_api_hash(CEF_API_VERSION, 0) before any other CEF C API call
  // so libcef initializes its internal API version table (otherwise CToCpp wrappers abort with version -1).
  const char *(*p_cef_api_hash)(int, int) = dlsym(g_cef_dl, "cef_api_hash");
  if (p_cef_api_hash) {
    p_cef_api_hash(CEF_API_VERSION, 0);
  }
#endif
#define LOAD_SYM(name) do { p_##name = dlsym(g_cef_dl, #name); if (!p_##name) { fprintf(stderr, "mini-cef-helper: missing symbol %s\n", #name); return 0; } } while (0)
  LOAD_SYM(cef_execute_process);
  LOAD_SYM(cef_initialize);
  LOAD_SYM(cef_run_message_loop);
  LOAD_SYM(cef_quit_message_loop);
  LOAD_SYM(cef_shutdown);
  LOAD_SYM(cef_browser_host_create_browser);
  LOAD_SYM(cef_post_task);
  LOAD_SYM(cef_string_utf8_to_utf16);
  LOAD_SYM(cef_string_utf16_clear);
#undef LOAD_SYM
  return 1;
}

// ---- Mach message carrying one IOSurface Mach send right + metadata (must match cef_surface.rs) ----
typedef struct {
  mach_msg_header_t header;
  mach_msg_body_t body;
  mach_msg_port_descriptor_t surface_port;
  uint64_t page_key;
  uint32_t width;
  uint32_t height;
  uint32_t scale_x100;
  uint32_t surface_id;
} MiniCefFrameMsg;

static mach_port_t g_mach_tx = MACH_PORT_NULL;
static int g_ctl_fd = -1;
static pthread_mutex_t g_ctl_write_mu = PTHREAD_MUTEX_INITIALIZER;
static NSMutableDictionary<NSString *, NSValue *> *g_tabs = nil;

// ---- Helpers ----

static void send_event_json(NSDictionary *dict) {
  if (g_ctl_fd < 0) return;
  NSError *err = nil;
  NSData *data = [NSJSONSerialization dataWithJSONObject:dict options:0 error:&err];
  if (!data || err) return;
  NSMutableData *line = [data mutableCopy];
  const char nl = '\n';
  [line appendBytes:&nl length:1];
  pthread_mutex_lock(&g_ctl_write_mu);
  const uint8_t *p = (const uint8_t *)line.bytes;
  size_t left = line.length;
  while (left > 0) {
    ssize_t n = write(g_ctl_fd, p, left);
    if (n <= 0) break;
    p += n;
    left -= (size_t)n;
  }
  pthread_mutex_unlock(&g_ctl_write_mu);
}

static NSString *ns_from_cef(const cef_string_t *s) {
  if (!s || !s->str || s->length == 0) return @"";
  return [[NSString alloc] initWithCharacters:(const unichar *)s->str length:s->length];
}

static void cef_str_set_ns(cef_string_t *dst, NSString *src) {
  memset(dst, 0, sizeof(*dst));
  if (!src) return;
  const char *utf8 = src.UTF8String;
  if (utf8) p_cef_string_utf8_to_utf16(utf8, strlen(utf8), dst);
}

// ---- Ref-counted CEF base helpers ----

typedef struct {
  cef_render_handler_t handler;
  _Atomic int ref_count;
  char page_id[64];
  uint64_t page_key;
  int width;
  int height;
  float scale;
} MiniRenderHandler;

typedef struct {
  cef_display_handler_t handler;
  _Atomic int ref_count;
  char page_id[64];
} MiniDisplayHandler;

typedef struct {
  cef_load_handler_t handler;
  _Atomic int ref_count;
  char page_id[64];
} MiniLoadHandler;

typedef struct {
  cef_life_span_handler_t handler;
  _Atomic int ref_count;
  char page_id[64];
  cef_browser_t *browser;
} MiniLifeSpanHandler;

typedef struct {
  cef_client_t client;
  _Atomic int ref_count;
  MiniRenderHandler *render;
  MiniDisplayHandler *display;
  MiniLoadHandler *load;
  MiniLifeSpanHandler *life;
  char page_id[64];
  uint64_t page_key;
} MiniClient;

#define DEFINE_REFCOUNT(PREFIX, TYPE) \
  static void CEF_CALLBACK PREFIX##_add_ref(cef_base_ref_counted_t *base) { \
    TYPE *self = (TYPE *)base; \
    __c11_atomic_fetch_add(&self->ref_count, 1, __ATOMIC_RELAXED); \
  } \
  static int CEF_CALLBACK PREFIX##_has_one_ref(cef_base_ref_counted_t *base) { \
    TYPE *self = (TYPE *)base; \
    return __c11_atomic_load(&self->ref_count, __ATOMIC_ACQUIRE) == 1 ? 1 : 0; \
  } \
  static int CEF_CALLBACK PREFIX##_has_at_least_one_ref(cef_base_ref_counted_t *base) { \
    TYPE *self = (TYPE *)base; \
    return __c11_atomic_load(&self->ref_count, __ATOMIC_ACQUIRE) >= 1 ? 1 : 0; \
  }

DEFINE_REFCOUNT(rh, MiniRenderHandler)
static int CEF_CALLBACK rh_release(cef_base_ref_counted_t *base) {
  MiniRenderHandler *self = (MiniRenderHandler *)base;
  if (__c11_atomic_fetch_sub(&self->ref_count, 1, __ATOMIC_RELEASE) == 1) {
    __c11_atomic_thread_fence(__ATOMIC_ACQUIRE);
    free(self);
    return 1;
  }
  return 0;
}

DEFINE_REFCOUNT(dh, MiniDisplayHandler)
static int CEF_CALLBACK dh_release(cef_base_ref_counted_t *base) {
  MiniDisplayHandler *self = (MiniDisplayHandler *)base;
  if (__c11_atomic_fetch_sub(&self->ref_count, 1, __ATOMIC_RELEASE) == 1) {
    __c11_atomic_thread_fence(__ATOMIC_ACQUIRE);
    free(self);
    return 1;
  }
  return 0;
}

DEFINE_REFCOUNT(lh, MiniLoadHandler)
static int CEF_CALLBACK lh_release(cef_base_ref_counted_t *base) {
  MiniLoadHandler *self = (MiniLoadHandler *)base;
  if (__c11_atomic_fetch_sub(&self->ref_count, 1, __ATOMIC_RELEASE) == 1) {
    __c11_atomic_thread_fence(__ATOMIC_ACQUIRE);
    free(self);
    return 1;
  }
  return 0;
}

DEFINE_REFCOUNT(ls, MiniLifeSpanHandler)
static int CEF_CALLBACK ls_release(cef_base_ref_counted_t *base) {
  MiniLifeSpanHandler *self = (MiniLifeSpanHandler *)base;
  if (__c11_atomic_fetch_sub(&self->ref_count, 1, __ATOMIC_RELEASE) == 1) {
    __c11_atomic_thread_fence(__ATOMIC_ACQUIRE);
    free(self);
    return 1;
  }
  return 0;
}

DEFINE_REFCOUNT(cl, MiniClient)
static int CEF_CALLBACK cl_release(cef_base_ref_counted_t *base) {
  MiniClient *self = (MiniClient *)base;
  if (__c11_atomic_fetch_sub(&self->ref_count, 1, __ATOMIC_RELEASE) == 1) {
    __c11_atomic_thread_fence(__ATOMIC_ACQUIRE);
    if (self->render) rh_release(&self->render->handler.base);
    if (self->display) dh_release(&self->display->handler.base);
    if (self->load) lh_release(&self->load->handler.base);
    if (self->life) ls_release(&self->life->handler.base);
    free(self);
    return 1;
  }
  return 0;
}

// ---- Render Handler (120Hz zero-copy IOSurface -> Mach port) ----

static void CEF_CALLBACK rh_get_view_rect(cef_render_handler_t *self_base, cef_browser_t *browser, cef_rect_t *rect) {
  (void)browser;
  MiniRenderHandler *self = (MiniRenderHandler *)self_base;
  rect->x = 0;
  rect->y = 0;
  rect->width = self->width > 0 ? self->width : 1280;
  rect->height = self->height > 0 ? self->height : 800;
}

static int CEF_CALLBACK rh_get_screen_info(cef_render_handler_t *self_base, cef_browser_t *browser, cef_screen_info_t *info) {
  (void)browser;
  MiniRenderHandler *self = (MiniRenderHandler *)self_base;
  memset(info, 0, sizeof(*info));
  info->device_scale_factor = self->scale > 0.0f ? self->scale : 2.0f;
  info->depth = 24;
  info->depth_per_component = 8;
  info->rect.width = self->width > 0 ? self->width : 1280;
  info->rect.height = self->height > 0 ? self->height : 800;
  info->available_rect = info->rect;
  return 1;
}

static void CEF_CALLBACK rh_on_paint(
    cef_render_handler_t *self_base,
    cef_browser_t *browser,
    cef_paint_element_type_t type,
    size_t dirtyRectsCount,
    const cef_rect_t *dirtyRects,
    const void *buffer,
    int width,
    int height) {
  (void)self_base; (void)browser; (void)dirtyRectsCount; (void)dirtyRects; (void)buffer;
  static int logged_sw = 0;
  if (!logged_sw && type == PET_VIEW) {
    logged_sw = 1;
    fprintf(stderr, "mini-cef-helper: rh_on_paint (software fallback) %dx%d\n", width, height);
  }
}

static void CEF_CALLBACK rh_on_accelerated_paint(
    cef_render_handler_t *self_base,
    cef_browser_t *browser,
    cef_paint_element_type_t type,
    size_t dirtyRectsCount,
    const cef_rect_t *dirtyRects,
    const cef_accelerated_paint_info_t *info) {
  (void)browser; (void)dirtyRectsCount; (void)dirtyRects;
  if (type != PET_VIEW || !info || !info->shared_texture_io_surface || g_mach_tx == MACH_PORT_NULL) return;
  MiniRenderHandler *self = (MiniRenderHandler *)self_base;
  IOSurfaceRef surface = (IOSurfaceRef)info->shared_texture_io_surface;
  mach_port_t surf_port = IOSurfaceCreateMachPort(surface);
  if (surf_port == MACH_PORT_NULL) return;

  MiniCefFrameMsg msg;
  memset(&msg, 0, sizeof(msg));
  msg.header.msgh_bits = MACH_MSGH_BITS(MACH_MSG_TYPE_COPY_SEND, 0) | MACH_MSGH_BITS_COMPLEX;
  msg.header.msgh_size = sizeof(msg);
  msg.header.msgh_remote_port = g_mach_tx;
  msg.header.msgh_id = 0x4D434631; // "MCF1"
  msg.body.msgh_descriptor_count = 1;
  msg.surface_port.name = surf_port;
  msg.surface_port.disposition = MACH_MSG_TYPE_MOVE_SEND;
  msg.surface_port.type = MACH_MSG_PORT_DESCRIPTOR;
  msg.page_key = self->page_key;
  msg.width = (uint32_t)IOSurfaceGetWidth(surface);
  msg.height = (uint32_t)IOSurfaceGetHeight(surface);
  msg.scale_x100 = (uint32_t)(self->scale * 100.0f + 0.5f);
  msg.surface_id = IOSurfaceGetID(surface);

  kern_return_t kr = mach_msg(&msg.header, MACH_SEND_MSG | MACH_SEND_TIMEOUT, sizeof(msg), 0, MACH_PORT_NULL, 5, MACH_PORT_NULL);
  static int logged_gpu = 0;
  if (!logged_gpu) {
    logged_gpu = 1;
    fprintf(stderr, "mini-cef-helper: first accelerated IOSurface frame %ux%u id=%u key=%llu mach_kr=%d\n",
            msg.width, msg.height, msg.surface_id, (unsigned long long)msg.page_key, kr);
  }
  if (kr != KERN_SUCCESS) {
    mach_port_deallocate(mach_task_self(), surf_port);
  }
}

// ---- Display / Load / LifeSpan Handlers ----

static void CEF_CALLBACK dh_on_address_change(cef_display_handler_t *self_base, cef_browser_t *browser, cef_frame_t *frame, const cef_string_t *url) {
  if (!frame || !frame->is_main(frame)) return;
  MiniDisplayHandler *self = (MiniDisplayHandler *)self_base;
  send_event_json(@{
    @"event": @"navigated",
    @"id": [NSString stringWithUTF8String:self->page_id],
    @"url": ns_from_cef(url),
    @"canGoBack": @(browser ? browser->can_go_back(browser) != 0 : NO),
    @"canGoForward": @(browser ? browser->can_go_forward(browser) != 0 : NO),
  });
}

static void CEF_CALLBACK dh_on_title_change(cef_display_handler_t *self_base, cef_browser_t *browser, const cef_string_t *title) {
  (void)browser;
  MiniDisplayHandler *self = (MiniDisplayHandler *)self_base;
  send_event_json(@{
    @"event": @"title",
    @"id": [NSString stringWithUTF8String:self->page_id],
    @"title": ns_from_cef(title),
  });
}

static void CEF_CALLBACK dh_on_loading_progress_change(cef_display_handler_t *self_base, cef_browser_t *browser, double progress) {
  (void)browser;
  MiniDisplayHandler *self = (MiniDisplayHandler *)self_base;
  send_event_json(@{
    @"event": @"progress",
    @"id": [NSString stringWithUTF8String:self->page_id],
    @"progress": @(progress),
  });
}

static void CEF_CALLBACK lh_on_loading_state_change(cef_load_handler_t *self_base, cef_browser_t *browser, int isLoading, int canGoBack, int canGoForward) {
  (void)browser;
  MiniLoadHandler *self = (MiniLoadHandler *)self_base;
  send_event_json(@{
    @"event": isLoading ? @"loading" : @"loaded",
    @"id": [NSString stringWithUTF8String:self->page_id],
    @"loading": @(isLoading != 0),
    @"canGoBack": @(canGoBack != 0),
    @"canGoForward": @(canGoForward != 0),
  });
}

static void CEF_CALLBACK ls_on_after_created(cef_life_span_handler_t *self_base, cef_browser_t *browser) {
  MiniLifeSpanHandler *self = (MiniLifeSpanHandler *)self_base;
  if (browser) {
    browser->base.add_ref(&browser->base);
    self->browser = browser;
    cef_browser_host_t *host = browser->get_host(browser);
    if (host) {
      host->set_focus(host, 1);
      host->base.release(&host->base);
    }
  }
}

static void CEF_CALLBACK ls_on_before_close(cef_life_span_handler_t *self_base, cef_browser_t *browser) {
  (void)browser;
  MiniLifeSpanHandler *self = (MiniLifeSpanHandler *)self_base;
  if (self->browser) {
    self->browser->base.release(&self->browser->base);
    self->browser = NULL;
  }
  send_event_json(@{
    @"event": @"closed",
    @"id": [NSString stringWithUTF8String:self->page_id],
  });
}

static cef_render_handler_t *CEF_CALLBACK cl_get_render_handler(cef_client_t *base) {
  MiniClient *self = (MiniClient *)base;
  rh_add_ref(&self->render->handler.base);
  return &self->render->handler;
}
static cef_display_handler_t *CEF_CALLBACK cl_get_display_handler(cef_client_t *base) {
  MiniClient *self = (MiniClient *)base;
  dh_add_ref(&self->display->handler.base);
  return &self->display->handler;
}
static cef_load_handler_t *CEF_CALLBACK cl_get_load_handler(cef_client_t *base) {
  MiniClient *self = (MiniClient *)base;
  lh_add_ref(&self->load->handler.base);
  return &self->load->handler;
}
static cef_life_span_handler_t *CEF_CALLBACK cl_get_life_span_handler(cef_client_t *base) {
  MiniClient *self = (MiniClient *)base;
  ls_add_ref(&self->life->handler.base);
  return &self->life->handler;
}

static MiniClient *mini_client_create(const char *page_id, uint64_t page_key, int w, int h, float scale) {
  MiniRenderHandler *rh = calloc(1, sizeof(MiniRenderHandler));
  rh->handler.base.size = sizeof(cef_render_handler_t);
  rh->handler.base.add_ref = rh_add_ref;
  rh->handler.base.release = rh_release;
  rh->handler.base.has_one_ref = rh_has_one_ref;
  rh->handler.base.has_at_least_one_ref = rh_has_at_least_one_ref;
  rh->handler.get_view_rect = rh_get_view_rect;
  rh->handler.get_screen_info = rh_get_screen_info;
  rh->handler.on_paint = rh_on_paint;
  rh->handler.on_accelerated_paint = rh_on_accelerated_paint;
  rh->ref_count = 1;
  strlcpy(rh->page_id, page_id, sizeof(rh->page_id));
  rh->page_key = page_key;
  rh->width = w;
  rh->height = h;
  rh->scale = scale;

  MiniDisplayHandler *dh = calloc(1, sizeof(MiniDisplayHandler));
  dh->handler.base.size = sizeof(cef_display_handler_t);
  dh->handler.base.add_ref = dh_add_ref;
  dh->handler.base.release = dh_release;
  dh->handler.base.has_one_ref = dh_has_one_ref;
  dh->handler.base.has_at_least_one_ref = dh_has_at_least_one_ref;
  dh->handler.on_address_change = dh_on_address_change;
  dh->handler.on_title_change = dh_on_title_change;
  dh->handler.on_loading_progress_change = dh_on_loading_progress_change;
  dh->ref_count = 1;
  strlcpy(dh->page_id, page_id, sizeof(dh->page_id));

  MiniLoadHandler *lh = calloc(1, sizeof(MiniLoadHandler));
  lh->handler.base.size = sizeof(cef_load_handler_t);
  lh->handler.base.add_ref = lh_add_ref;
  lh->handler.base.release = lh_release;
  lh->handler.base.has_one_ref = lh_has_one_ref;
  lh->handler.base.has_at_least_one_ref = lh_has_at_least_one_ref;
  lh->handler.on_loading_state_change = lh_on_loading_state_change;
  lh->ref_count = 1;
  strlcpy(lh->page_id, page_id, sizeof(lh->page_id));

  MiniLifeSpanHandler *ls = calloc(1, sizeof(MiniLifeSpanHandler));
  ls->handler.base.size = sizeof(cef_life_span_handler_t);
  ls->handler.base.add_ref = ls_add_ref;
  ls->handler.base.release = ls_release;
  ls->handler.base.has_one_ref = ls_has_one_ref;
  ls->handler.base.has_at_least_one_ref = ls_has_at_least_one_ref;
  ls->handler.on_after_created = ls_on_after_created;
  ls->handler.on_before_close = ls_on_before_close;
  ls->ref_count = 1;
  strlcpy(ls->page_id, page_id, sizeof(ls->page_id));

  MiniClient *cl = calloc(1, sizeof(MiniClient));
  cl->client.base.size = sizeof(cef_client_t);
  cl->client.base.add_ref = cl_add_ref;
  cl->client.base.release = cl_release;
  cl->client.base.has_one_ref = cl_has_one_ref;
  cl->client.base.has_at_least_one_ref = cl_has_at_least_one_ref;
  cl->client.get_render_handler = cl_get_render_handler;
  cl->client.get_display_handler = cl_get_display_handler;
  cl->client.get_load_handler = cl_get_load_handler;
  cl->client.get_life_span_handler = cl_get_life_span_handler;
  cl->ref_count = 1;
  cl->render = rh;
  cl->display = dh;
  cl->load = lh;
  cl->life = ls;
  strlcpy(cl->page_id, page_id, sizeof(cl->page_id));
  cl->page_key = page_key;
  return cl;
}

// ---- UI-thread command execution via cef_post_task ----

typedef struct {
  cef_task_t task;
  _Atomic int ref_count;
  CFTypeRef cmd_dict;
} MiniCmdTask;

DEFINE_REFCOUNT(tk, MiniCmdTask)
static int CEF_CALLBACK tk_release(cef_base_ref_counted_t *base) {
  MiniCmdTask *self = (MiniCmdTask *)base;
  if (__c11_atomic_fetch_sub(&self->ref_count, 1, __ATOMIC_RELEASE) == 1) {
    __c11_atomic_thread_fence(__ATOMIC_ACQUIRE);
    if (self->cmd_dict) CFRelease(self->cmd_dict);
    free(self);
    return 1;
  }
  return 0;
}

#define MAX_KEY_TABS 64
typedef struct {
  uint64_t key;
  MiniClient *client;
} KeyTabSlot;
static KeyTabSlot g_key_tabs[MAX_KEY_TABS];

static void key_tab_set(uint64_t key, MiniClient *client) {
  for (int i = 0; i < MAX_KEY_TABS; i++) {
    if (g_key_tabs[i].key == key || g_key_tabs[i].key == 0) {
      g_key_tabs[i].key = key;
      g_key_tabs[i].client = client;
      return;
    }
  }
}

static void key_tab_remove(uint64_t key) {
  for (int i = 0; i < MAX_KEY_TABS; i++) {
    if (g_key_tabs[i].key == key) {
      g_key_tabs[i].key = 0;
      g_key_tabs[i].client = NULL;
      return;
    }
  }
}

static MiniClient *key_tab_get(uint64_t key) {
  for (int i = 0; i < MAX_KEY_TABS; i++) {
    if (g_key_tabs[i].key == key) return g_key_tabs[i].client;
  }
  return NULL;
}

static void CEF_CALLBACK tk_execute(cef_task_t *base) {
  @autoreleasepool {
    MiniCmdTask *self = (MiniCmdTask *)base;
    NSDictionary *cmd = (__bridge NSDictionary *)self->cmd_dict;
    NSString *op = cmd[@"op"];
    NSString *pageId = cmd[@"id"];
    if (!op) return;
    if (!g_tabs) g_tabs = [NSMutableDictionary new];

    if ([op isEqualToString:@"create"] && pageId) {
      int w = [cmd[@"w"] intValue] ?: 1280;
      int h = [cmd[@"h"] intValue] ?: 800;
      float scale = [cmd[@"scale"] floatValue];
      if (scale <= 0.0f) scale = 2.0f;
      uint64_t pageKey = [cmd[@"pageKey"] unsignedLongLongValue];
      NSString *urlStr = cmd[@"url"] ?: @"about:blank";

      MiniClient *client = mini_client_create(pageId.UTF8String, pageKey, w, h, scale);
      g_tabs[pageId] = [NSValue valueWithPointer:client];
      key_tab_set(pageKey, client);

      cef_window_info_t wi;
      memset(&wi, 0, sizeof(wi));
      wi.size = sizeof(wi);
      wi.windowless_rendering_enabled = 1;
      wi.shared_texture_enabled = 1;
      wi.runtime_style = CEF_RUNTIME_STYLE_ALLOY;

      cef_browser_settings_t bs;
      memset(&bs, 0, sizeof(bs));
      bs.size = sizeof(bs);
      bs.windowless_frame_rate = 120; // True 120Hz ProMotion!
      bs.background_color = 0xFFFFFFFF; // Opaque white avoids black flash + enables opaque compositor fast-path

      cef_string_t url_cef;
      cef_str_set_ns(&url_cef, urlStr);
      cl_add_ref(&client->client.base);
      int ok = p_cef_browser_host_create_browser(&wi, &client->client, &url_cef, &bs, NULL, NULL);
      fprintf(stderr, "mini-cef-helper: create_browser id=%s url=%s %dx%d@%.2f ok=%d mach_tx=%u\n",
              pageId.UTF8String, urlStr.UTF8String, w, h, scale, ok, (unsigned)g_mach_tx);
      p_cef_string_utf16_clear(&url_cef);
      return;
    }

    if ([op isEqualToString:@"quit"]) {
      p_cef_quit_message_loop();
      return;
    }

    NSValue *val = pageId ? g_tabs[pageId] : nil;
    if (!val) return;
    MiniClient *client = (MiniClient *)val.pointerValue;
    cef_browser_t *browser = client->life->browser;
    cef_browser_host_t *host = browser ? browser->get_host(browser) : NULL;

    if ([op isEqualToString:@"resize"]) {
      int w = [cmd[@"w"] intValue];
      int h = [cmd[@"h"] intValue];
      float scale = [cmd[@"scale"] floatValue];
      if (w > 0) client->render->width = w;
      if (h > 0) client->render->height = h;
      if (scale > 0.0f) client->render->scale = scale;
      if (host) {
        host->notify_screen_info_changed(host);
        host->was_resized(host);
      }
    } else if ([op isEqualToString:@"navigate"] && browser) {
      cef_frame_t *frame = browser->get_main_frame(browser);
      if (frame) {
        cef_string_t u;
        cef_str_set_ns(&u, cmd[@"url"] ?: @"about:blank");
        frame->load_url(frame, &u);
        p_cef_string_utf16_clear(&u);
        frame->base.release(&frame->base);
      }
    } else if ([op isEqualToString:@"show"] && host) {
      host->was_hidden(host, 0);
      host->set_focus(host, 1);
      host->invalidate(host, PET_VIEW);
    } else if ([op isEqualToString:@"hide"] && host) {
      host->set_focus(host, 0);
      host->was_hidden(host, 1);
    } else if ([op isEqualToString:@"back"] && browser) {
      browser->go_back(browser);
    } else if ([op isEqualToString:@"forward"] && browser) {
      browser->go_forward(browser);
    } else if ([op isEqualToString:@"reload"] && browser) {
      browser->reload(browser);
    } else if ([op isEqualToString:@"stop"] && browser) {
      browser->stop_load(browser);
    } else if ([op isEqualToString:@"zoom"] && host) {
      double factor = [cmd[@"factor"] doubleValue];
      if (factor > 0.0) host->set_zoom_level(host, log(factor) / log(1.2));
    } else if ([op isEqualToString:@"mute"] && host) {
      host->set_audio_muted(host, [cmd[@"muted"] boolValue] ? 1 : 0);
    } else if ([op isEqualToString:@"find"] && host) {
      NSString *text = cmd[@"text"] ?: @"";
      if (text.length == 0) {
        host->stop_finding(host, 1);
      } else {
        cef_string_t q;
        cef_str_set_ns(&q, text);
        host->find(host, &q, [cmd[@"backwards"] boolValue] ? 0 : 1, 0, 1);
        p_cef_string_utf16_clear(&q);
      }
    } else if ([op isEqualToString:@"eval"] && browser) {
      cef_frame_t *frame = browser->get_main_frame(browser);
      if (frame) {
        cef_string_t js, url;
        cef_str_set_ns(&js, cmd[@"script"] ?: @"");
        cef_str_set_ns(&url, @"about:blank");
        frame->execute_java_script(frame, &js, &url, 0);
        p_cef_string_utf16_clear(&js);
        p_cef_string_utf16_clear(&url);
        frame->base.release(&frame->base);
      }
    } else if ([op isEqualToString:@"wheel"] && host) {
      cef_mouse_event_t ev;
      memset(&ev, 0, sizeof(ev));
      ev.x = [cmd[@"x"] intValue];
      ev.y = [cmd[@"y"] intValue];
      ev.modifiers = [cmd[@"modifiers"] unsignedIntValue];
      int dx = [cmd[@"dx"] intValue];
      int dy = [cmd[@"dy"] intValue];
      host->send_mouse_wheel_event(host, &ev, dx, dy);
    } else if ([op isEqualToString:@"mouse"] && host) {
      cef_mouse_event_t ev;
      memset(&ev, 0, sizeof(ev));
      ev.x = [cmd[@"x"] intValue];
      ev.y = [cmd[@"y"] intValue];
      ev.modifiers = [cmd[@"modifiers"] unsignedIntValue];
      NSString *act = cmd[@"action"];
      if ([act isEqualToString:@"move"]) {
        host->send_mouse_move_event(host, &ev, 0);
      } else {
        int btn = [cmd[@"button"] intValue];
        cef_mouse_button_type_t mbt = btn == 2 ? MBT_RIGHT : (btn == 1 ? MBT_MIDDLE : MBT_LEFT);
        int isUp = [act isEqualToString:@"up"] ? 1 : 0;
        int clicks = [cmd[@"clicks"] intValue] ?: 1;
        host->send_mouse_click_event(host, &ev, mbt, isUp, clicks);
      }
    } else if ([op isEqualToString:@"key"] && host) {
      cef_key_event_t kev;
      memset(&kev, 0, sizeof(kev));
      NSString *act = cmd[@"action"];
      kev.type = [act isEqualToString:@"up"] ? KEYEVENT_KEYUP : ([act isEqualToString:@"char"] ? KEYEVENT_CHAR : KEYEVENT_RAWKEYDOWN);
      kev.modifiers = [cmd[@"modifiers"] unsignedIntValue];
      kev.windows_key_code = [cmd[@"vk"] intValue];
      kev.native_key_code = [cmd[@"nk"] intValue];
      kev.character = (char16_t)[cmd[@"ch"] unsignedShortValue];
      kev.unmodified_character = (char16_t)[cmd[@"uch"] unsignedShortValue];
      host->send_key_event(host, &kev);
    } else if ([op isEqualToString:@"close"]) {
      if (host) host->close_browser(host, 1);
      key_tab_remove(client->page_key);
      [g_tabs removeObjectForKey:pageId];
      cl_release(&client->client.base);
    }

    if (host) host->base.release(&host->base);
  }
}

static void post_cmd_dict(NSDictionary *dict) {
  MiniCmdTask *t = calloc(1, sizeof(MiniCmdTask));
  t->task.base.size = sizeof(cef_task_t);
  t->task.base.add_ref = tk_add_ref;
  t->task.base.release = tk_release;
  t->task.base.has_one_ref = tk_has_one_ref;
  t->task.base.has_at_least_one_ref = tk_has_at_least_one_ref;
  t->task.execute = tk_execute;
  t->ref_count = 1;
  t->cmd_dict = CFRetain((__bridge CFTypeRef)dict);
  // CEF C API: cef_post_task adopts the caller's reference; only release if posting fails.
  if (!p_cef_post_task(TID_UI, &t->task)) {
    fprintf(stderr, "mini-cef-helper: cef_post_task(TID_UI) failed for op=%s\n", [dict[@"op"] UTF8String] ?: "?");
    tk_release(&t->task.base);
  }
}

// ---- Zero-Allocation 32-byte Binary Input Fast-Path (wheel, mouse, key, focus, edit) ----

typedef struct __attribute__((packed)) {
  uint8_t magic;      // 0x01
  uint8_t op;         // 1=wheel, 2=mouse, 3=key, 4=focus, 5=edit
  uint8_t sub;        // mouse: 0=move,1=down,2=up | key: 0=down,1=up,2=char | focus: 0/1 | edit: 1=copy..6=redo
  uint8_t button;     // mouse button (0=L,1=M,2=R)
  uint64_t page_key;
  int32_t x;          // x or windows_key_code
  int32_t y;          // y or native_key_code
  int32_t dx;         // wheel dx or char16
  int32_t dy;         // wheel dy or unmodified_char16
  uint32_t modifiers; // CEF event flags (for mouse down/up: clicks in top 4 bits)
} MiniCefBinCmd;

typedef struct {
  cef_task_t task;
  _Atomic int ref_count;
  MiniCefBinCmd cmd;
} MiniBinTask;

DEFINE_REFCOUNT(bt, MiniBinTask)
static int CEF_CALLBACK bt_release(cef_base_ref_counted_t *base) {
  MiniBinTask *self = (MiniBinTask *)base;
  if (__c11_atomic_fetch_sub(&self->ref_count, 1, __ATOMIC_RELEASE) == 1) {
    __c11_atomic_thread_fence(__ATOMIC_ACQUIRE);
    free(self);
    return 1;
  }
  return 0;
}

static void CEF_CALLBACK bt_execute(cef_task_t *base) {
  MiniBinTask *self = (MiniBinTask *)base;
  const MiniCefBinCmd *c = &self->cmd;
  MiniClient *client = key_tab_get(c->page_key);
  if (!client || !client->life || !client->life->browser) return;
  cef_browser_t *browser = client->life->browser;
  cef_browser_host_t *host = browser->get_host(browser);
  if (!host) return;

  if (c->op == 1) { // wheel
    cef_mouse_event_t ev;
    ev.x = c->x;
    ev.y = c->y;
    ev.modifiers = c->modifiers;
    host->send_mouse_wheel_event(host, &ev, c->dx, c->dy);
  } else if (c->op == 2) { // mouse
    cef_mouse_event_t ev;
    ev.x = c->x;
    ev.y = c->y;
    ev.modifiers = c->modifiers & 0x0FFFFFFFu;
    if (c->sub == 0) {
      host->send_mouse_move_event(host, &ev, c->button != 0 ? 1 : 0);
    } else {
      if (c->sub == 1) host->set_focus(host, 1);
      int clicks = (int)((c->modifiers >> 28) & 0xFu);
      if (clicks < 1) clicks = 1;
      cef_mouse_button_type_t btn = c->button == 2 ? MBT_RIGHT : (c->button == 1 ? MBT_MIDDLE : MBT_LEFT);
      host->send_mouse_click_event(host, &ev, btn, c->sub == 2 ? 1 : 0, clicks);
    }
  } else if (c->op == 3) { // key
    cef_key_event_t kev;
    memset(&kev, 0, sizeof(kev));
    kev.size = sizeof(kev);
    kev.type = c->sub == 1 ? KEYEVENT_KEYUP : (c->sub == 2 ? KEYEVENT_CHAR : KEYEVENT_RAWKEYDOWN);
    kev.modifiers = c->modifiers;
    kev.windows_key_code = c->x;
    kev.native_key_code = c->y;
    kev.character = (char16_t)c->dx;
    kev.unmodified_character = (char16_t)c->dy;
    host->send_key_event(host, &kev);
  } else if (c->op == 4) { // focus
    host->set_focus(host, c->sub != 0 ? 1 : 0);
  } else if (c->op == 5) { // edit (Cmd+C/V/X/A/Z/Shift+Z)
    cef_frame_t *frame = browser->get_focused_frame(browser);
    if (!frame) frame = browser->get_main_frame(browser);
    if (frame) {
      switch (c->sub) {
        case 1: frame->copy(frame); break;
        case 2: frame->paste(frame); break;
        case 3: frame->cut(frame); break;
        case 4: frame->select_all(frame); break;
        case 5: frame->undo(frame); break;
        case 6: frame->redo(frame); break;
        default: break;
      }
      frame->base.release(&frame->base);
    }
  } else if (c->op == 6) { // nav (1=back, 2=forward, 3=reload)
    if (c->sub == 1) browser->go_back(browser);
    else if (c->sub == 2) browser->go_forward(browser);
    else if (c->sub == 3) browser->reload(browser);
  }
  host->base.release(&host->base);
}

static void post_bin_cmd(const uint8_t *raw32) {
  MiniBinTask *t = (MiniBinTask *)malloc(sizeof(MiniBinTask));
  if (!t) return;
  t->task.base.size = sizeof(cef_task_t);
  t->task.base.add_ref = bt_add_ref;
  t->task.base.release = bt_release;
  t->task.base.has_one_ref = bt_has_one_ref;
  t->task.base.has_at_least_one_ref = bt_has_at_least_one_ref;
  t->task.execute = bt_execute;
  t->ref_count = 1;
  memcpy(&t->cmd, raw32, 32);
  if (!p_cef_post_task(TID_UI, &t->task)) {
    bt_release(&t->task.base);
  }
}

// ---- Control Socket Reader Thread ----

static void *ctl_reader_thread(void *arg) {
  (void)arg;
  uint8_t buf[65536];
  size_t len = 0;
  for (;;) {
    ssize_t n = read(g_ctl_fd, buf + len, sizeof(buf) - len);
    if (n <= 0) break;
    len += (size_t)n;
    size_t pos = 0;
    while (pos < len) {
      if (buf[pos] == 0x01) {
        if (len - pos < 32) break;
        post_bin_cmd(buf + pos);
        pos += 32;
      } else {
        uint8_t *nl = memchr(buf + pos, '\n', len - pos);
        if (!nl) break;
        size_t line_len = (size_t)(nl - (buf + pos));
        if (line_len > 0) {
          @autoreleasepool {
            NSData *line = [NSData dataWithBytes:buf + pos length:line_len];
            id obj = [NSJSONSerialization JSONObjectWithData:line options:0 error:nil];
            if ([obj isKindOfClass:[NSDictionary class]]) {
              post_cmd_dict((NSDictionary *)obj);
            }
          }
        }
        pos += line_len + 1;
      }
    }
    if (pos > 0) {
      if (pos < len) memmove(buf, buf + pos, len - pos);
      len -= pos;
    }
  }
  post_cmd_dict(@{@"op": @"quit"});
  return NULL;
}

static const char *arg_val(int argc, char **argv, const char *prefix) {
  size_t plen = strlen(prefix);
  for (int i = 1; i < argc; i++) {
    if (strncmp(argv[i], prefix, plen) == 0) return argv[i] + plen;
  }
  return NULL;
}

@interface MiniCefApplication : NSApplication {
  BOOL _handlingSendEvent;
}
- (BOOL)isHandlingSendEvent;
- (void)setHandlingSendEvent:(BOOL)handlingSendEvent;
@end

@implementation MiniCefApplication
- (BOOL)isHandlingSendEvent { return _handlingSendEvent; }
- (void)setHandlingSendEvent:(BOOL)handlingSendEvent { _handlingSendEvent = handlingSendEvent; }
- (void)sendEvent:(NSEvent *)event {
  BOOL prev = _handlingSendEvent;
  _handlingSendEvent = YES;
  [super sendEvent:event];
  _handlingSendEvent = prev;
}
@end

int main(int argc, char **argv) {
  @autoreleasepool {
    const char *fw = arg_val(argc, argv, "--mini-framework=");
    if (fw) {
      if (!load_cef_framework(fw)) {
        return 1;
      }
    } else {
      // Subprocesses locate the framework relative to their .app bundle
      NSString *exe = [[NSBundle mainBundle] executablePath];
      NSString *cand = [[[exe stringByDeletingLastPathComponent] stringByDeletingLastPathComponent]
          stringByAppendingPathComponent:@"Frameworks/Chromium Embedded Framework.framework/Chromium Embedded Framework"];
      if (![[NSFileManager defaultManager] fileExistsAtPath:cand]) {
        cand = [[[[[exe stringByDeletingLastPathComponent] stringByDeletingLastPathComponent]
            stringByDeletingLastPathComponent] stringByDeletingLastPathComponent]
            stringByAppendingPathComponent:@"Chromium Embedded Framework.framework/Chromium Embedded Framework"];
      }
      if (!load_cef_framework(cand.UTF8String)) {
        return 1;
      }
    }

    cef_main_args_t main_args = { .argc = argc, .argv = argv };
    int exit_code = p_cef_execute_process(&main_args, NULL, NULL);
    if (exit_code >= 0) {
      return exit_code;
    }

    // Browser process setup: CEF macOS message loop requires CrAppProtocol on NSApp.
    [MiniCefApplication sharedApplication];
    const char *mach_name = arg_val(argc, argv, "--mini-mach-service=");
    const char *ctl_path = arg_val(argc, argv, "--mini-ctl-sock=");
    const char *cache_dir = arg_val(argc, argv, "--mini-cache=");
    const char *subproc = arg_val(argc, argv, "--mini-subproc=");
    const char *fw_dir = arg_val(argc, argv, "--mini-framework-dir=");

    if (mach_name && *mach_name) {
      kern_return_t kr = bootstrap_look_up(bootstrap_port, mach_name, &g_mach_tx);
      if (kr != KERN_SUCCESS) {
        fprintf(stderr, "mini-cef-helper: bootstrap_look_up(%s) failed: %d\n", mach_name, kr);
      }
    }

    if (ctl_path && *ctl_path) {
      int fd = socket(AF_UNIX, SOCK_STREAM, 0);
      struct sockaddr_un addr;
      memset(&addr, 0, sizeof(addr));
      addr.sun_family = AF_UNIX;
      strlcpy(addr.sun_path, ctl_path, sizeof(addr.sun_path));
      if (connect(fd, (struct sockaddr *)&addr, sizeof(addr)) == 0) {
        g_ctl_fd = fd;
      } else {
        close(fd);
        fprintf(stderr, "mini-cef-helper: connect(%s) failed\n", ctl_path);
        return 2;
      }
    }

    cef_settings_t settings;
    memset(&settings, 0, sizeof(settings));
    settings.size = sizeof(settings);
    settings.no_sandbox = 1;
    settings.windowless_rendering_enabled = 1;
    settings.log_severity = LOGSEVERITY_DISABLE;
    settings.persist_session_cookies = 1;
    if (cache_dir) cef_str_set_ns(&settings.root_cache_path, [NSString stringWithUTF8String:cache_dir]);
    if (subproc) cef_str_set_ns(&settings.browser_subprocess_path, [NSString stringWithUTF8String:subproc]);
    if (fw_dir) cef_str_set_ns(&settings.framework_dir_path, [NSString stringWithUTF8String:fw_dir]);

    if (!p_cef_initialize(&main_args, &settings, NULL, NULL)) {
      fprintf(stderr, "mini-cef-helper: cef_initialize failed\n");
      return 3;
    }

    send_event_json(@{@"event": @"ready"});

    pthread_t th;
    pthread_create(&th, NULL, ctl_reader_thread, NULL);
    pthread_detach(th);

    p_cef_run_message_loop();
    p_cef_shutdown();
    if (g_cef_dl) dlclose(g_cef_dl);
    return 0;
  }
}
