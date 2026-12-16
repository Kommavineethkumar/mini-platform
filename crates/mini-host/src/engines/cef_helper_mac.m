// Mini CEF OSR 120Hz Helper (macOS) — compiled on demand against the downloaded CEF minimal
// distribution's own `include/capi/*.h` headers so the C ABI always matches 100%.
//
// Production-hardened, low-RAM (1GB+ devices, 500+ tabs) architecture:
// - Owned GPU `IOSurface` Mach port delivery at adaptive 1–120Hz (0Hz/skipped when hidden).
// - Lock-free 4096-slot SPSC binary ring buffer (0 malloc/free on input/resize/nav/zoom/mute/inspect).
// - Single coalesced UI-thread drain per burst: merges mouse moves, sums wheel deltas, collapses resizes.
// - O(1) Fibonacci-hashed open-addressed tab table (1024 -> 16384+ slots) + 1-slot MRU register cache.
// - Async creation queue on MiniClient: hide/resize/navigate/zoom/mute/close/inspect never dropped before on_after_created.
// - Crash/hang protection: on_load_error, on_render_process_terminated, on_before_popup -> newWindow, dynamic read buffer.
// - Full native DevTools (`show_dev_tools` / `close_dev_tools`) + loopback remote debugging when enabled.

#import <Cocoa/Cocoa.h>
#import <CoreFoundation/CoreFoundation.h>
#import <IOSurface/IOSurface.h>
#import <dlfcn.h>
#import <limits.h>
#import <errno.h>
#import <mach/mach.h>
#import <math.h>
#import <os/signpost.h>
#import <pthread.h>
#import <stdatomic.h>
#import <stdint.h>
#import <stdio.h>
#import <stdlib.h>
#import <string.h>
#import <sys/socket.h>
#import <sys/un.h>
#import <time.h>
#import <unistd.h>

#include "include/cef_version.h"
#include "include/capi/cef_app_capi.h"
#include "include/capi/cef_browser_capi.h"
#include "include/capi/cef_client_capi.h"
#include "include/capi/cef_callback_capi.h"
#include "include/capi/cef_command_line_capi.h"
#include "include/capi/cef_cookie_capi.h"
#include "include/capi/cef_display_handler_capi.h"
#include "include/capi/cef_keyboard_handler_capi.h"
#include "include/capi/cef_life_span_handler_capi.h"
#include "include/capi/cef_load_handler_capi.h"
#include "include/capi/cef_render_handler_capi.h"
#include "include/capi/cef_request_handler_capi.h"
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
static int (*p_cef_post_delayed_task)(cef_thread_id_t, cef_task_t *, int64_t) = NULL;
static cef_cookie_manager_t *(*p_cef_cookie_manager_get_global_manager)(cef_completion_callback_t *) = NULL;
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
  LOAD_SYM(cef_post_delayed_task);
  LOAD_SYM(cef_cookie_manager_get_global_manager);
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
  int32_t content_rect[4]; // x, y, width, height in IOSurface pixels
} MiniCefFrameMsg;
_Static_assert(sizeof(MiniCefFrameMsg) == 80, "CEF frame wire layout");

static mach_port_t g_mach_tx = MACH_PORT_NULL;
static int g_ctl_fd = -1;
static int g_default_fps = 120;
static pthread_mutex_t g_ctl_write_mu = PTHREAD_MUTEX_INITIALIZER;
static NSMutableDictionary<NSString *, NSValue *> *g_tabs = nil;

// Orderly shutdown state. All of it is touched on the CEF UI thread only. The "quit" op closes every browser, flushes the
// cookie store to disk, then leaves the message loop; shutdown_advance moves it one step each time something finishes.
static int g_open_browsers = 0;  // browsers created and not yet closed
static int g_quitting = 0;       // "quit" has run
static int g_flush_started = 0;
static int g_flush_done = 0;
static int g_loop_quit = 0;      // cef_quit_message_loop has been called
static void shutdown_advance(void);

// ---- Instruments (MINI_CEF_STATS) ----
//
// Counters that measure the helper before anyone tries to make it faster: frames delivered, how often the Mach send
// stalled, resizes, script evaluations and how long startup took. They are on only when the host starts the helper with
// MINI_CEF_STATS=1 in its environment. When they are off nothing is counted, no clock is read, each instrument costs one
// never-taken branch on the path it watches, and the "stats" op answers an empty object. They never change what the
// helper does. The host reads the numbers with the "stats" op.
//
// Who writes: a tab's counters are written on the CEF UI thread only (paint, resize and eval all run there) and the
// "stats" op reads them on that same thread. They are still atomics with relaxed order, so a reader on another thread
// could never see a torn value. Every duration is in nanoseconds on the system uptime clock until it is reported.

static int g_stats_on = 0;  // set once in main, before the control thread and CEF's own threads exist
static os_log_t g_stats_log = nil;  // Instruments shows the signposts of this log as points of interest

static inline uint64_t stats_now_ns(void) { return clock_gettime_nsec_np(CLOCK_UPTIME_RAW); }
static inline uint64_t stats_get(_Atomic uint64_t *slot) { return __c11_atomic_load(slot, __ATOMIC_RELAXED); }
static inline void stats_set(_Atomic uint64_t *slot, uint64_t value) { __c11_atomic_store(slot, value, __ATOMIC_RELAXED); }
static inline void stats_add(_Atomic uint64_t *slot, uint64_t amount) { __c11_atomic_fetch_add(slot, amount, __ATOMIC_RELAXED); }

// The signpost name must be a string literal.
#define STATS_SIGNPOST(name) os_signpost_event_emit(g_stats_log, OS_SIGNPOST_ID_EXCLUSIVE, name)

// Per-tab counters. All of them start at zero (the owning handler is calloc'd) and stay zero while the switch is off.
typedef struct {
  _Atomic uint64_t frames;         // F1: frames handed to the host by mach_msg
  _Atomic uint64_t mach_timeouts;  // F2: sends that gave up at the 5 ms limit, the "stall" count
  _Atomic uint64_t mach_errors;    // F2: sends that failed for any other reason
  _Atomic uint64_t mach_last_error;  // F2: the last return code that was neither success nor a timeout (a kern_return_t)
  _Atomic uint64_t no_port;        // frames dropped because IOSurface gave no Mach port
  _Atomic uint64_t mach_ns_total;  // F2: time spent inside mach_msg, over every send
  _Atomic uint64_t mach_ns_max;    // F2: the longest single send
  _Atomic uint64_t first_frame_ns; // when the first frame was delivered, 0 until then
  _Atomic uint64_t last_frame_ns;  // when the latest frame was delivered
  _Atomic uint64_t resizes;        // R1: calls to was_resized
  _Atomic uint64_t evals;          // E1: scripts handed to the page by the eval op
  _Atomic uint64_t created_ns;     // when the create op ran
  _Atomic uint64_t first_loaded_ns; // when the page first finished loading, 0 until then
  _Atomic uint64_t show_ns;        // T1: when the latest show ran and no frame has followed yet, else 0
  _Atomic uint64_t show_count;     // T1: shows that were followed by a frame
  _Atomic uint64_t show_ns_total;  // T1: show to first frame, summed over show_count
  _Atomic uint64_t show_ns_last;   // T1: the latest show to first frame
  _Atomic uint64_t show_ns_max;    // T1: the slowest show to first frame
} MiniTabStats;

// S1: moments in the life of the helper process, each recorded once, in order of arrival.
typedef struct {
  _Atomic uint64_t main_start;      // the browser process began (every other mark is reported relative to this one)
  _Atomic uint64_t connected;       // the control socket is connected and the launch token is sent
  _Atomic uint64_t initialized;     // cef_initialize returned
  _Atomic uint64_t ready;           // the "ready" event is sent
  _Atomic uint64_t first_create;    // the first create op reached the UI thread
  _Atomic uint64_t first_browser;   // the first browser exists (on_after_created)
  _Atomic uint64_t first_frame;     // the first frame of any tab was delivered
  _Atomic uint64_t first_loaded;    // the first page of any tab finished loading
} MiniStartupMarks;
static MiniStartupMarks g_marks;

// Records `slot` the first time only, and puts a signpost on the Instruments timeline.
#define STATS_MARK_ONCE(slot, name) \
  do { \
    if (__builtin_expect(g_stats_on, 0) && stats_get(&(slot)) == 0) { \
      stats_set(&(slot), stats_now_ns()); \
      STATS_SIGNPOST(name); \
    } \
  } while (0)

// Called once for every frame the paint handler tried to send. `kr` is what mach_msg returned and `started_ns` is when
// the send began.
static void stats_record_send(MiniTabStats *s, kern_return_t kr, uint64_t started_ns) {
  uint64_t now = stats_now_ns();
  uint64_t took = now - started_ns;
  stats_add(&s->mach_ns_total, took);
  if (took > stats_get(&s->mach_ns_max)) stats_set(&s->mach_ns_max, took);
  if (kr == MACH_SEND_TIMED_OUT) {
    stats_add(&s->mach_timeouts, 1);
    return;
  }
  if (kr != KERN_SUCCESS) {
    stats_add(&s->mach_errors, 1);
    stats_set(&s->mach_last_error, (uint64_t)(uint32_t)kr);
    return;
  }
  stats_add(&s->frames, 1);
  if (stats_get(&s->first_frame_ns) == 0) stats_set(&s->first_frame_ns, now);
  stats_set(&s->last_frame_ns, now);
  uint64_t shown = stats_get(&s->show_ns);
  if (shown != 0) {
    uint64_t waited = now - shown;
    stats_set(&s->show_ns, 0);
    stats_add(&s->show_count, 1);
    stats_add(&s->show_ns_total, waited);
    stats_set(&s->show_ns_last, waited);
    if (waited > stats_get(&s->show_ns_max)) stats_set(&s->show_ns_max, waited);
    STATS_SIGNPOST("first-frame-after-show");
  }
  STATS_MARK_ONCE(g_marks.first_frame, "first-frame");
}

// ---- Fast control-socket JSON writer ----

// Returns whether every byte was written. Most callers do not care; a held script dialog does (see jd_on_jsdialog).
static BOOL write_ctl_bytes(const uint8_t *p, size_t left) {
  if (g_ctl_fd < 0 || !p || left == 0) return NO;
  pthread_mutex_lock(&g_ctl_write_mu);
  while (left > 0) {
    ssize_t n = write(g_ctl_fd, p, left);
    // A signal that lands mid-write is not a failure; give up only on a real error (the host is gone).
    if (n < 0 && errno == EINTR) continue;
    if (n <= 0) break;
    p += n;
    left -= (size_t)n;
  }
  pthread_mutex_unlock(&g_ctl_write_mu);
  return left == 0;
}

// Returns NO when the event could not be sent: no control socket, text that is not valid JSON, or a failed write.
static BOOL send_event_json(NSDictionary *dict) {
  if (g_ctl_fd < 0 || !dict) return NO;
  NSError *err = nil;
  NSData *data = [NSJSONSerialization dataWithJSONObject:dict options:0 error:&err];
  if (!data || err) return NO;
  size_t len = data.length;
  // Stack fast-path avoids NSMutableData heap allocation for typical <2KB events.
  if (len < 2047) {
    uint8_t stack_buf[2048];
    memcpy(stack_buf, data.bytes, len);
    stack_buf[len] = '\n';
    return write_ctl_bytes(stack_buf, len + 1);
  }
  NSMutableData *line = [data mutableCopy];
  const char nl = '\n';
  [line appendBytes:&nl length:1];
  return write_ctl_bytes((const uint8_t *)line.bytes, line.length);
}

// Zero-ObjC fast-path for simple fixed-shape events (progress, loading, loaded, closed).
static void send_simple_loading_event(const char *page_id, int is_loading, int can_back, int can_fwd) {
  char buf[256];
  int n = snprintf(
      buf, sizeof(buf),
      "{\"event\":\"%s\",\"id\":\"%s\",\"loading\":%s,\"canGoBack\":%s,\"canGoForward\":%s}\n",
      is_loading ? "loading" : "loaded",
      page_id,
      is_loading ? "true" : "false",
      can_back ? "true" : "false",
      can_fwd ? "true" : "false");
  if (n > 0 && (size_t)n < sizeof(buf)) {
    write_ctl_bytes((const uint8_t *)buf, (size_t)n);
  }
}

static void send_simple_progress_event(const char *page_id, double progress) {
  char buf[160];
  int n = snprintf(buf, sizeof(buf), "{\"event\":\"progress\",\"id\":\"%s\",\"progress\":%.2f}\n", page_id, progress);
  if (n > 0 && (size_t)n < sizeof(buf)) {
    write_ctl_bytes((const uint8_t *)buf, (size_t)n);
  }
}

static void send_simple_closed_event(const char *page_id) {
  char buf[128];
  int n = snprintf(buf, sizeof(buf), "{\"event\":\"closed\",\"id\":\"%s\"}\n", page_id);
  if (n > 0 && (size_t)n < sizeof(buf)) {
    write_ctl_bytes((const uint8_t *)buf, (size_t)n);
  }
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

static void cef_str_set_cstr(cef_string_t *dst, const char *utf8) {
  memset(dst, 0, sizeof(*dst));
  if (utf8 && *utf8) p_cef_string_utf8_to_utf16(utf8, strlen(utf8), dst);
}

// ---- Forward declarations ----
struct MiniClient_s;
typedef struct MiniClient_s MiniClient;

// ---- Ref-counted CEF base helpers ----

typedef struct {
  cef_render_handler_t handler;
  _Atomic int ref_count;
  char page_id[64];
  uint64_t page_key;
  int width;
  int height;
  float scale;
  _Atomic int hidden; // 1 when tab is hidden -> skip IOSurface/Mach work in ~1ns
  MiniTabStats stats; // MINI_CEF_STATS counters; stay zero while the switch is off
} MiniRenderHandler;

typedef struct {
  cef_display_handler_t handler;
  _Atomic int ref_count;
  char page_id[64];
  int last_progress_step; // quantized 0..20 (5% increments) to suppress event storms
} MiniDisplayHandler;

typedef struct {
  cef_load_handler_t handler;
  _Atomic int ref_count;
  char page_id[64];
} MiniLoadHandler;

typedef struct {
  cef_request_handler_t handler;
  _Atomic int ref_count;
  char page_id[64];
} MiniRequestHandler;

// C8: answers the page's alert, confirm and prompt boxes by handing them to the host (see "Held dialogs" below).
typedef struct {
  cef_jsdialog_handler_t handler;
  _Atomic int ref_count;
  char page_id[64];
} MiniJsDialogHandler;

typedef struct {
  cef_life_span_handler_t handler;
  _Atomic int ref_count;
  char page_id[64];
  cef_browser_t *browser;
  MiniClient *owner; // non-owning back-pointer cleared on close
  // C5: CEF delivers DevTools results to the observer only while this registration is held. Added in on_after_created,
  // released in on_before_close, never earlier: dropping it would silence every script result of the tab.
  cef_registration_t *devtools_reg;
} MiniLifeSpanHandler;

struct MiniClient_s {
  cef_client_t client;
  _Atomic int ref_count;
  MiniRenderHandler *render;
  MiniDisplayHandler *display;
  MiniLoadHandler *load;
  MiniRequestHandler *request;
  MiniJsDialogHandler *jsdialog;
  MiniLifeSpanHandler *life;
  char page_id[64];
  uint64_t page_key;
  int target_fps;
  // Queued state applied immediately in ls_on_after_created (eliminates async create race!)
  int pending_hidden;      // -1 none, 0 show, 1 hide
  int pending_muted;       // -1 none, 0 unmute, 1 mute
  int pending_close;       // 1 if closed before on_after_created
  int pending_inspect;     // 0 none, 1 open, 2 pick
  int pending_inspect_x;
  int pending_inspect_y;
  int has_pending_zoom;
  double pending_zoom;
  char *pending_url;       // strdup'd if navigate arrived before on_after_created
};

// Instrument points that belong to one tab. Each one is a single never-taken branch while MINI_CEF_STATS is off.
static inline void stats_count_resize(MiniClient *client) {
  if (__builtin_expect(g_stats_on, 0)) stats_add(&client->render->stats.resizes, 1);
}
static inline void stats_count_eval(MiniClient *client) {
  if (__builtin_expect(g_stats_on, 0)) stats_add(&client->render->stats.evals, 1);
}
// The person switched to this tab: the next delivered frame ends the "show to first frame" timer. Only a tab that was
// hidden starts the timer. A show on a tab that is already visible changes nothing on screen, so a static page that
// draws no frame afterwards cannot be credited with a huge time later.
static inline void stats_note_show(MiniClient *client, int was_hidden) {
  if (__builtin_expect(g_stats_on, 0) && was_hidden) stats_set(&client->render->stats.show_ns, stats_now_ns());
}

// Reads MINI_CEF_STATS once and starts the clock for the startup marks. Runs first in main, before any thread exists.
static void stats_init(void) {
  const char *on = getenv("MINI_CEF_STATS");
  g_stats_on = on && strcmp(on, "1") == 0;
  if (!g_stats_on) return;
  g_stats_log = os_log_create("app.mini.cef", OS_LOG_CATEGORY_POINTS_OF_INTEREST);
  STATS_MARK_ONCE(g_marks.main_start, "main-start");
}

// The tab with this page id, or NULL. Only the CEF UI thread reads g_tabs, and so does every caller.
static MiniClient *stats_client_for(const char *page_id) {
  if (!g_tabs || !page_id) return NULL;
  NSValue *tab = g_tabs[[NSString stringWithUTF8String:page_id]];
  return tab ? (MiniClient *)tab.pointerValue : NULL;
}

static void stats_mark_tab_loaded(const char *page_id) {
  MiniClient *client = stats_client_for(page_id);
  if (client && stats_get(&client->render->stats.first_loaded_ns) == 0) {
    stats_set(&client->render->stats.first_loaded_ns, stats_now_ns());
  }
}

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

DEFINE_REFCOUNT(rq, MiniRequestHandler)
static int CEF_CALLBACK rq_release(cef_base_ref_counted_t *base) {
  MiniRequestHandler *self = (MiniRequestHandler *)base;
  if (__c11_atomic_fetch_sub(&self->ref_count, 1, __ATOMIC_RELEASE) == 1) {
    __c11_atomic_thread_fence(__ATOMIC_ACQUIRE);
    free(self);
    return 1;
  }
  return 0;
}

DEFINE_REFCOUNT(jd, MiniJsDialogHandler)
static int CEF_CALLBACK jd_release(cef_base_ref_counted_t *base) {
  MiniJsDialogHandler *self = (MiniJsDialogHandler *)base;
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
    if (self->pending_url) free(self->pending_url);
    if (self->life) {
      self->life->owner = NULL;
      ls_release(&self->life->handler.base);
    }
    if (self->render) rh_release(&self->render->handler.base);
    if (self->display) dh_release(&self->display->handler.base);
    if (self->load) lh_release(&self->load->handler.base);
    if (self->request) rq_release(&self->request->handler.base);
    if (self->jsdialog) jd_release(&self->jsdialog->handler.base);
    free(self);
    return 1;
  }
  return 0;
}

// ---- O(1) Fibonacci-Hashed Open-Addressed Tab Table (1024 -> 16384+ slots) + 1-Slot MRU Cache ----
// Replaces the old 64-slot linear array that silently dropped tab #65+ and made pages stuck.

#define KEY_TAB_TOMBSTONE UINT64_MAX

typedef struct {
  uint64_t key;
  MiniClient *client;
} KeyTabSlot;

static KeyTabSlot *g_key_tab = NULL;
static uint32_t g_key_cap = 0;      // always a power of 2
static uint32_t g_key_count = 0;    // live entries
static uint32_t g_key_used = 0;     // live + tombstones
static uint32_t g_key_shift = 54;   // 64 - log2(cap)
static uint64_t g_mru_key = 0;
static MiniClient *g_mru_client = NULL;

static inline uint32_t key_hash_slot(uint64_t key, uint32_t shift) {
  return (uint32_t)((key * 11400714819323198485ULL) >> shift);
}

static void key_tab_grow(uint32_t new_cap) {
  uint32_t new_shift = 64;
  for (uint32_t c = new_cap; c > 1; c >>= 1) new_shift--;
  KeyTabSlot *next = (KeyTabSlot *)calloc(new_cap, sizeof(KeyTabSlot));
  if (!next) return;
  uint32_t mask = new_cap - 1;
  if (g_key_tab) {
    for (uint32_t i = 0; i < g_key_cap; i++) {
      uint64_t k = g_key_tab[i].key;
      if (k != 0 && k != KEY_TAB_TOMBSTONE && g_key_tab[i].client) {
        uint32_t idx = key_hash_slot(k, new_shift);
        while (next[idx].key != 0) idx = (idx + 1) & mask;
        next[idx] = g_key_tab[i];
      }
    }
    free(g_key_tab);
  }
  g_key_tab = next;
  g_key_cap = new_cap;
  g_key_shift = new_shift;
  g_key_used = g_key_count;
}

static void key_tab_set(uint64_t key, MiniClient *client) {
  if (key == 0 || key == KEY_TAB_TOMBSTONE) return;
  if (g_key_cap == 0) {
    key_tab_grow(1024);
  } else if ((g_key_used + 1) * 10 >= g_key_cap * 7) {
    uint32_t next_cap = (g_key_count * 2 >= g_key_cap) ? (g_key_cap * 2) : g_key_cap;
    key_tab_grow(next_cap);
  }
  if (!g_key_tab) return;
  uint32_t mask = g_key_cap - 1;
  uint32_t idx = key_hash_slot(key, g_key_shift);
  uint32_t first_tomb = UINT32_MAX;
  for (;;) {
    uint64_t k = g_key_tab[idx].key;
    if (k == key) {
      g_key_tab[idx].client = client;
      g_mru_key = key;
      g_mru_client = client;
      return;
    }
    if (k == 0) {
      uint32_t dst = (first_tomb != UINT32_MAX) ? first_tomb : idx;
      if (first_tomb == UINT32_MAX) g_key_used++;
      g_key_tab[dst].key = key;
      g_key_tab[dst].client = client;
      g_key_count++;
      g_mru_key = key;
      g_mru_client = client;
      return;
    }
    if (k == KEY_TAB_TOMBSTONE && first_tomb == UINT32_MAX) {
      first_tomb = idx;
    }
    idx = (idx + 1) & mask;
  }
}

static void key_tab_remove(uint64_t key) {
  if (key == 0 || key == KEY_TAB_TOMBSTONE || !g_key_tab) return;
  if (g_mru_key == key) {
    g_mru_key = 0;
    g_mru_client = NULL;
  }
  uint32_t mask = g_key_cap - 1;
  uint32_t idx = key_hash_slot(key, g_key_shift);
  for (;;) {
    uint64_t k = g_key_tab[idx].key;
    if (k == 0) return;
    if (k == key) {
      g_key_tab[idx].key = KEY_TAB_TOMBSTONE;
      g_key_tab[idx].client = NULL;
      if (g_key_count > 0) g_key_count--;
      return;
    }
    idx = (idx + 1) & mask;
  }
}

static inline MiniClient *key_tab_get(uint64_t key) {
  // 1-slot hot active-tab MRU cache: 99.99% of 120Hz mouse/wheel/key events hit in 1 register compare (~0.3ns).
  if (__builtin_expect(key == g_mru_key && g_mru_client != NULL, 1)) {
    return g_mru_client;
  }
  if (__builtin_expect(key == 0 || key == KEY_TAB_TOMBSTONE || !g_key_tab, 0)) return NULL;
  uint32_t mask = g_key_cap - 1;
  uint32_t idx = key_hash_slot(key, g_key_shift);
  for (;;) {
    uint64_t k = g_key_tab[idx].key;
    if (k == key) {
      MiniClient *c = g_key_tab[idx].client;
      g_mru_key = key;
      g_mru_client = c;
      return c;
    }
    if (k == 0) return NULL;
    idx = (idx + 1) & mask;
  }
}

// ---- DevTools helper ----

static void open_devtools_for(cef_browser_host_t *host, int x, int y, int with_point) {
  if (!host || !host->show_dev_tools) return;
  cef_window_info_t wi;
  memset(&wi, 0, sizeof(wi));
  wi.size = sizeof(wi);
  wi.runtime_style = CEF_RUNTIME_STYLE_ALLOY;
  cef_browser_settings_t bs;
  memset(&bs, 0, sizeof(bs));
  bs.size = sizeof(bs);
  cef_point_t pt;
  pt.x = x;
  pt.y = y;
  host->show_dev_tools(host, &wi, NULL, &bs, with_point ? &pt : NULL);
}

// ---- Render Handler (adaptive 1–120Hz owned IOSurface -> Mach port) ----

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

#include "cef_snapshot.h"

static void CEF_CALLBACK rh_on_accelerated_paint(
    cef_render_handler_t *self_base,
    cef_browser_t *browser,
    cef_paint_element_type_t type,
    size_t dirtyRectsCount,
    const cef_rect_t *dirtyRects,
    const cef_accelerated_paint_info_t *info) {
  (void)browser; (void)dirtyRectsCount; (void)dirtyRects;
  MiniRenderHandler *self = (MiniRenderHandler *)self_base;
  // Zero GPU/Mach overhead for hidden tabs: skip in ~1ns before touching IOSurface or kernel ports.
  if (__builtin_expect(__c11_atomic_load(&self->hidden, __ATOMIC_RELAXED) != 0, 0)) return;
  if (type != PET_VIEW || !info || !info->shared_texture_io_surface || g_mach_tx == MACH_PORT_NULL) return;
  IOSurfaceRef surface = mini_snapshot((IOSurfaceRef)info->shared_texture_io_surface);
  if (!surface) return;
  mach_port_t surf_port = IOSurfaceCreateMachPort(surface);
  if (surf_port == MACH_PORT_NULL) {
    CFRelease(surface);
    if (__builtin_expect(g_stats_on, 0)) stats_add(&self->stats.no_port, 1);
    return;
  }

  MiniCefFrameMsg msg;
  memset(&msg, 0, sizeof(msg));
  msg.header.msgh_bits = MACH_MSGH_BITS(MACH_MSG_TYPE_COPY_SEND, 0) | MACH_MSGH_BITS_COMPLEX;
  msg.header.msgh_size = sizeof(msg);
  msg.header.msgh_remote_port = g_mach_tx;
  msg.header.msgh_id = 0x4D434632; // "MCF2"
  msg.body.msgh_descriptor_count = 1;
  msg.surface_port.name = surf_port;
  msg.surface_port.disposition = MACH_MSG_TYPE_MOVE_SEND;
  msg.surface_port.type = MACH_MSG_PORT_DESCRIPTOR;
  msg.page_key = self->page_key;
  msg.width = (uint32_t)IOSurfaceGetWidth(surface);
  msg.height = (uint32_t)IOSurfaceGetHeight(surface);
  msg.scale_x100 = (uint32_t)(self->scale * 100.0f + 0.5f);
  msg.surface_id = IOSurfaceGetID(surface);
  CFRelease(surface); // The Mach port now owns the snapshot.
  // CEF may letterbox a new viewport into a previous-sized capture during resize.
  // Only content_rect excludes those bars. The dirty rect describes updates, not content.
  const cef_rect_t content = info->extra.content_rect;
  msg.content_rect[0] = content.x;
  msg.content_rect[1] = content.y;
  msg.content_rect[2] = content.width;
  msg.content_rect[3] = content.height;
  static int logged_crop = 0;
  if (!logged_crop && content.width > 0 && content.height > 0 &&
      (content.width < msg.width || content.height < msg.height)) {
    logged_crop = 1;
    fprintf(stderr, "mini-cef-helper: first padded frame %ux%u, content %dx%d at %d,%d\n",
            msg.width, msg.height, content.width, content.height, content.x, content.y);
  }

  uint64_t send_started_ns = __builtin_expect(g_stats_on, 0) ? stats_now_ns() : 0;
  kern_return_t kr = mach_msg(&msg.header, MACH_SEND_MSG | MACH_SEND_TIMEOUT, sizeof(msg), 0, MACH_PORT_NULL, 5, MACH_PORT_NULL);
  if (__builtin_expect(g_stats_on, 0)) stats_record_send(&self->stats, kr, send_started_ns);
  static int logged_gpu = 0;
  if (__builtin_expect(!logged_gpu, 0)) {
    logged_gpu = 1;
    fprintf(stderr, "mini-cef-helper: first accelerated IOSurface frame %ux%u id=%u key=%llu mach_kr=%d\n",
            msg.width, msg.height, msg.surface_id, (unsigned long long)msg.page_key, kr);
  }
  if (__builtin_expect(kr != KERN_SUCCESS, 0)) {
    mach_port_deallocate(mach_task_self(), surf_port);
  }
}

// ---- Display / Load / Request / LifeSpan Handlers ----

static void CEF_CALLBACK dh_on_address_change(cef_display_handler_t *self_base, cef_browser_t *browser, cef_frame_t *frame, const cef_string_t *url) {
  if (!frame || !frame->is_main(frame)) return;
  MiniDisplayHandler *self = (MiniDisplayHandler *)self_base;
  self->last_progress_step = -1;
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
  // Quantize to 5% steps (20 steps) so rapid subresource progress ticks don't flood IPC/shell renders.
  int step = (int)(progress * 20.0 + 0.5);
  if (step < 0) step = 0;
  if (step > 20) step = 20;
  if (step == self->last_progress_step && step > 0 && step < 20) return;
  self->last_progress_step = step;
  send_simple_progress_event(self->page_id, progress);
}

static void CEF_CALLBACK lh_on_loading_state_change(cef_load_handler_t *self_base, cef_browser_t *browser, int isLoading, int canGoBack, int canGoForward) {
  (void)browser;
  MiniLoadHandler *self = (MiniLoadHandler *)self_base;
  if (__builtin_expect(g_stats_on, 0) && !isLoading) {
    stats_mark_tab_loaded(self->page_id);
    STATS_MARK_ONCE(g_marks.first_loaded, "first-loaded");
  }
  send_simple_loading_event(self->page_id, isLoading, canGoBack, canGoForward);
}

static void CEF_CALLBACK lh_on_load_error(
    cef_load_handler_t *self_base,
    cef_browser_t *browser,
    cef_frame_t *frame,
    cef_errorcode_t errorCode,
    const cef_string_t *errorText,
    const cef_string_t *failedUrl) {
  // Ignore ERR_ABORTED (-3) caused by user stop/redirect and subframes.
  if (errorCode == -3 || !frame || !frame->is_main(frame)) return;
  MiniLoadHandler *self = (MiniLoadHandler *)self_base;
  send_event_json(@{
    @"event": @"loadError",
    @"id": [NSString stringWithUTF8String:self->page_id],
    @"errorCode": @((int)errorCode),
    @"error": ns_from_cef(errorText),
    @"url": ns_from_cef(failedUrl),
  });
  send_simple_loading_event(
      self->page_id,
      0,
      browser ? browser->can_go_back(browser) != 0 : 0,
      browser ? browser->can_go_forward(browser) != 0 : 0);
}

#if defined(CEF_VERSION_MAJOR) && CEF_VERSION_MAJOR >= 132
static void CEF_CALLBACK rq_on_render_process_terminated(
    cef_request_handler_t *self_base,
    cef_browser_t *browser,
    cef_termination_status_t status,
    int error_code,
    const cef_string_t *error_string) {
  (void)browser;
  MiniRequestHandler *self = (MiniRequestHandler *)self_base;
  (void)error_string; // May contain only the numeric signal. Keep errorCode for diagnostics.
  const char *reason = (status == TS_PROCESS_OOM) ? "out_of_memory"
                     : (status == TS_PROCESS_CRASHED) ? "crashed"
                     : (status == TS_PROCESS_WAS_KILLED) ? "killed"
                     : "terminated";
  send_event_json(@{
    @"event": @"loadError",
    @"id": [NSString stringWithUTF8String:self->page_id],
    @"crashed": @YES,
    @"reason": [NSString stringWithUTF8String:reason],
    @"errorCode": @(error_code),
    @"error": @"crashed",
  });
  send_simple_loading_event(self->page_id, 0, 0, 0);
}
#else
static void CEF_CALLBACK rq_on_render_process_terminated(
    cef_request_handler_t *self_base,
    cef_browser_t *browser,
    cef_termination_status_t status) {
  (void)browser;
  MiniRequestHandler *self = (MiniRequestHandler *)self_base;
  const char *reason = (status == TS_PROCESS_CRASHED) ? "crashed"
                     : (status == TS_PROCESS_WAS_KILLED) ? "killed"
                     : "terminated";
  send_event_json(@{
    @"event": @"loadError",
    @"id": [NSString stringWithUTF8String:self->page_id],
    @"crashed": @YES,
    @"reason": [NSString stringWithUTF8String:reason],
    @"error": [NSString stringWithUTF8String:reason],
  });
  send_simple_loading_event(self->page_id, 0, 0, 0);
}
#endif

// Intercept target="_blank" / window.open() so links open cleanly as Mini tabs instead of orphaned OSR popups.
#if defined(CEF_VERSION_MAJOR) && CEF_VERSION_MAJOR >= 132
static int CEF_CALLBACK ls_on_before_popup(
    cef_life_span_handler_t *self_base,
    cef_browser_t *browser,
    cef_frame_t *frame,
    int popup_id,
    const cef_string_t *target_url,
    const cef_string_t *target_frame_name,
    cef_window_open_disposition_t target_disposition,
    int user_gesture,
    const cef_popup_features_t *popupFeatures,
    cef_window_info_t *windowInfo,
    cef_client_t **client,
    cef_browser_settings_t *settings,
    cef_dictionary_value_t **extra_info,
    int *no_javascript_access) {
  (void)browser; (void)frame; (void)popup_id; (void)target_frame_name; (void)target_disposition;
  (void)user_gesture; (void)popupFeatures; (void)windowInfo; (void)client; (void)settings;
  (void)extra_info; (void)no_javascript_access;
  MiniLifeSpanHandler *self = (MiniLifeSpanHandler *)self_base;
  NSString *u = ns_from_cef(target_url);
  if (u.length > 0) {
    send_event_json(@{
      @"event": @"newWindow",
      @"id": [NSString stringWithUTF8String:self->page_id],
      @"url": u,
    });
  }
  return 1; // Cancel native OSR popup; Mini opens a managed tab cleanly.
}
#else
static int CEF_CALLBACK ls_on_before_popup(
    cef_life_span_handler_t *self_base,
    cef_browser_t *browser,
    cef_frame_t *frame,
    const cef_string_t *target_url,
    const cef_string_t *target_frame_name,
    cef_window_open_disposition_t target_disposition,
    int user_gesture,
    const cef_popup_features_t *popupFeatures,
    cef_window_info_t *windowInfo,
    cef_client_t **client,
    cef_browser_settings_t *settings,
    cef_dictionary_value_t **extra_info,
    int *no_javascript_access) {
  (void)browser; (void)frame; (void)target_frame_name; (void)target_disposition;
  (void)user_gesture; (void)popupFeatures; (void)windowInfo; (void)client; (void)settings;
  (void)extra_info; (void)no_javascript_access;
  MiniLifeSpanHandler *self = (MiniLifeSpanHandler *)self_base;
  NSString *u = ns_from_cef(target_url);
  if (u.length > 0) {
    send_event_json(@{
      @"event": @"newWindow",
      @"id": [NSString stringWithUTF8String:self->page_id],
      @"url": u,
    });
  }
  return 1;
}
#endif

// ---- Script results from the page (the `eval` and `cdp` ops) ----
//
// A script or a DevTools method is sent to the page with send_dev_tools_message. CEF answers later, on the UI thread,
// through the observer below, matched by the message id we chose. This is the only place that turns such an answer into
// the one `evalResult` event the host is waiting for:
//   {"event":"evalResult","reqId":N,"ok":true,"value":<json>}
//   {"event":"evalResult","reqId":N,"ok":false,"error":"<status>","message":"<text>"}
// where <status> is one of: exception (the script threw, or CEF refused the method), result_too_large, timeout,
// tab_closed. A request that cannot even start is answered by an `ack` with `ok:false` instead (bad_args, no_tab,
// not_ready), so every request gets exactly one reply.
//
// "Exactly one" holds because an answer is only ever sent by whoever removes the entry from g_dt_pending (dt_take): the
// observer, the deadline task, or the tab closing. Whoever comes second finds nothing and stays silent. All of it runs
// on the UI thread, so the map needs no lock.

// How long a request may wait for the page. A guess to be tuned from the E2 figure in 02a-baseline.md. The host waits a
// little longer (EVAL_REQUEST_TIMEOUT in cef.rs) so that this answer, which names the cause, arrives first.
#define MINI_EVAL_DEADLINE_MS 15000
// The most a result may weigh as the raw DevTools JSON. The host applies the same 1 MiB limit to the value it gets.
#define MINI_EVAL_RESULT_MAX_BYTES (1024 * 1024)
// The most of an exception text that is sent back.
#define MINI_EVAL_MESSAGE_MAX_CHARS 1024

// Message id -> {reqId, id (tab), kind ("eval" or "cdp")}. Message ids come from one counter for the whole helper, so a
// tab that is closed and revived under the same page id can never receive an old tab's late answer.
static NSMutableDictionary<NSNumber *, NSDictionary *> *g_dt_pending = nil;
static int g_dt_next_id = 0;

static NSDictionary *dt_take(NSNumber *msg_id) {
  NSDictionary *entry = g_dt_pending[msg_id];
  if (entry) [g_dt_pending removeObjectForKey:msg_id];
  return entry;
}

static void eval_reply_ok(NSNumber *req_id, id value) {
  send_event_json(@{@"event": @"evalResult", @"reqId": req_id, @"ok": @YES, @"value": value ?: [NSNull null]});
}

static void eval_reply_error(NSNumber *req_id, NSString *error, NSString *message) {
  NSMutableDictionary *event = [@{@"event": @"evalResult", @"reqId": req_id, @"ok": @NO, @"error": error} mutableCopy];
  if (message.length > 0) {
    event[@"message"] = message.length > MINI_EVAL_MESSAGE_MAX_CHARS ? [message substringToIndex:MINI_EVAL_MESSAGE_MAX_CHARS] : message;
  }
  send_event_json(event);
}

// Answers every request still waiting for this tab with `error`. Called when the tab closes (also on hibernation and on
// quit), because its browser will never answer them.
static void dt_fail_tab(NSString *page_id, NSString *error) {
  if (!g_dt_pending || g_dt_pending.count == 0) return;
  for (NSNumber *msg_id in [g_dt_pending allKeys]) {
    NSDictionary *entry = g_dt_pending[msg_id];
    if (![entry[@"id"] isEqual:page_id]) continue;
    [g_dt_pending removeObjectForKey:msg_id];
    eval_reply_error(entry[@"reqId"], error, nil);
  }
}

static NSString *dt_string(id value) { return [value isKindOfClass:[NSString class]] ? value : nil; }
static NSDictionary *dt_dict(id value) { return [value isKindOfClass:[NSDictionary class]] ? value : nil; }

typedef struct {
  cef_dev_tools_message_observer_t observer;
  _Atomic int ref_count;
} MiniDevToolsObserver;

DEFINE_REFCOUNT(dto, MiniDevToolsObserver)
static int CEF_CALLBACK dto_release(cef_base_ref_counted_t *base) {
  MiniDevToolsObserver *self = (MiniDevToolsObserver *)base;
  if (__c11_atomic_fetch_sub(&self->ref_count, 1, __ATOMIC_RELEASE) == 1) {
    __c11_atomic_thread_fence(__ATOMIC_ACQUIRE);
    free(self);
    return 1;
  }
  return 0;
}

// Not ours to consume: returning 0 lets CEF pass the message on to on_dev_tools_method_result.
static int CEF_CALLBACK dto_on_message(cef_dev_tools_message_observer_t *self, cef_browser_t *browser, const void *message,
                                       size_t message_size) {
  (void)self; (void)browser; (void)message; (void)message_size;
  return 0;
}

// Mini's theme for pages: 0 follows the system appearance, 1 is light, 2 is dark. Set by the "appearance" op.
static int g_color_scheme = 0;

// Tells one tab which `prefers-color-scheme` to report. Fire and forget: the answer has no g_pending entry, so
// dto_on_method_result drops it. An empty feature list clears the override (back to the system appearance).
// UI thread only (run_op and on_after_created).
static void apply_color_scheme(cef_browser_host_t *host) {
  if (!host) return;
  NSArray *features = g_color_scheme == 0
                          ? @[]
                          : @[ @{@"name": @"prefers-color-scheme", @"value": g_color_scheme == 2 ? @"dark" : @"light"} ];
  if (g_dt_next_id >= INT_MAX) g_dt_next_id = 0;
  NSDictionary *message =
      @{@"id": @(++g_dt_next_id), @"method": @"Emulation.setEmulatedMedia", @"params": @{@"features": features}};
  NSData *data = [NSJSONSerialization dataWithJSONObject:message options:0 error:nil];
  if (data) host->send_dev_tools_message(host, data.bytes, data.length);
}

static void CEF_CALLBACK dto_on_method_result(cef_dev_tools_message_observer_t *self, cef_browser_t *browser, int message_id,
                                              int success, const void *result, size_t result_size) {
  (void)self; (void)browser;
  NSDictionary *entry = dt_take(@(message_id));
  if (!entry) return;  // late (its deadline passed or its tab closed), or not a message this helper sent
  NSNumber *req_id = entry[@"reqId"];
  if (result_size > MINI_EVAL_RESULT_MAX_BYTES) {
    eval_reply_error(req_id, @"result_too_large", nil);
    return;
  }
  id parsed = nil;
  if (result && result_size > 0) {
    NSData *data = [NSData dataWithBytesNoCopy:(void *)result length:result_size freeWhenDone:NO];
    parsed = [NSJSONSerialization JSONObjectWithData:data options:NSJSONReadingFragmentsAllowed error:nil];
  }
  NSDictionary *body = dt_dict(parsed);
  if (!success) {
    // CEF refused the method (for example the page is between two documents): its own words are in "message".
    eval_reply_error(req_id, @"exception", dt_string(body[@"message"]) ?: @"The browser engine could not run that.");
    return;
  }
  if (![entry[@"kind"] isEqual:@"eval"]) {
    eval_reply_ok(req_id, body);  // a `cdp` method answers with its whole result object
    return;
  }
  // Runtime.evaluate: a script that threw answers with exceptionDetails; otherwise the value is result.value, which is
  // absent for `undefined` (that is null to the host, like the built-in engine).
  NSDictionary *details = dt_dict(body[@"exceptionDetails"]);
  if (details) {
    NSString *text = dt_string(dt_dict(details[@"exception"])[@"description"]) ?: dt_string(details[@"text"]);
    eval_reply_error(req_id, @"exception", text ?: @"The script failed.");
    return;
  }
  eval_reply_ok(req_id, dt_dict(body[@"result"])[@"value"]);
}

static void CEF_CALLBACK dto_on_event(cef_dev_tools_message_observer_t *self, cef_browser_t *browser, const cef_string_t *method,
                                      const void *params, size_t params_size) {
  (void)self; (void)browser; (void)method; (void)params; (void)params_size;
}
static void CEF_CALLBACK dto_on_agent_attached(cef_dev_tools_message_observer_t *self, cef_browser_t *browser) {
  (void)self; (void)browser;
}
static void CEF_CALLBACK dto_on_agent_detached(cef_dev_tools_message_observer_t *self, cef_browser_t *browser) {
  (void)self; (void)browser;
}

// Starts watching a browser's DevTools answers. Returns the registration the caller must hold for as long as the browser
// lives (NULL when CEF refused, in which case the tab cannot answer scripts and `eval` says not_ready).
static cef_registration_t *dto_register(cef_browser_host_t *host) {
  if (!host || !host->add_dev_tools_message_observer) return NULL;
  MiniDevToolsObserver *obs = calloc(1, sizeof(MiniDevToolsObserver));
  if (!obs) return NULL;
  obs->observer.base.size = sizeof(cef_dev_tools_message_observer_t);
  obs->observer.base.add_ref = dto_add_ref;
  obs->observer.base.release = dto_release;
  obs->observer.base.has_one_ref = dto_has_one_ref;
  obs->observer.base.has_at_least_one_ref = dto_has_at_least_one_ref;
  obs->observer.on_dev_tools_message = dto_on_message;
  obs->observer.on_dev_tools_method_result = dto_on_method_result;
  obs->observer.on_dev_tools_event = dto_on_event;
  obs->observer.on_dev_tools_agent_attached = dto_on_agent_attached;
  obs->observer.on_dev_tools_agent_detached = dto_on_agent_detached;
  obs->ref_count = 1;
  // The one reference we start with is handed to CEF by this call, like every other handler we pass in: CEF does not add
  // its own, and releases ours when the registration is destroyed (or at once if it refuses). Releasing it here would
  // free the observer while CEF still points at it.
  return host->add_dev_tools_message_observer(host, &obs->observer);
}

// The deadline of one request: a delayed UI-thread task that answers `timeout` if nothing else has answered by then.
typedef struct {
  cef_task_t task;
  _Atomic int ref_count;
  int msg_id;
} MiniEvalDeadlineTask;

DEFINE_REFCOUNT(edt, MiniEvalDeadlineTask)
static int CEF_CALLBACK edt_release(cef_base_ref_counted_t *base) {
  MiniEvalDeadlineTask *self = (MiniEvalDeadlineTask *)base;
  if (__c11_atomic_fetch_sub(&self->ref_count, 1, __ATOMIC_RELEASE) == 1) {
    __c11_atomic_thread_fence(__ATOMIC_ACQUIRE);
    free(self);
    return 1;
  }
  return 0;
}

static void CEF_CALLBACK edt_execute(cef_task_t *base) {
  @autoreleasepool {
    NSDictionary *entry = dt_take(@(((MiniEvalDeadlineTask *)base)->msg_id));
    if (entry) eval_reply_error(entry[@"reqId"], @"timeout", nil);
  }
}

// Returns whether the deadline is armed. Without one a page that never settles a promise would hold its entry forever.
static BOOL dt_arm_deadline(int msg_id) {
  MiniEvalDeadlineTask *t = calloc(1, sizeof(MiniEvalDeadlineTask));
  if (!t) return NO;
  t->task.base.size = sizeof(cef_task_t);
  t->task.base.add_ref = edt_add_ref;
  t->task.base.release = edt_release;
  t->task.base.has_one_ref = edt_has_one_ref;
  t->task.base.has_at_least_one_ref = edt_has_at_least_one_ref;
  t->task.execute = edt_execute;
  t->ref_count = 1;
  t->msg_id = msg_id;
  // The one reference we start with is handed to CEF by this call (CEF drops it after the task runs, or at once if it
  // refuses): releasing it here would free the task while CEF's timer still points at it, and the deadline would fire
  // through freed memory 15 s later.
  return p_cef_post_delayed_task(TID_UI, &t->task, MINI_EVAL_DEADLINE_MS) != 0;
}

static void CEF_CALLBACK ls_on_after_created(cef_life_span_handler_t *self_base, cef_browser_t *browser) {
  MiniLifeSpanHandler *self = (MiniLifeSpanHandler *)self_base;
  if (!browser) return;
  browser->base.add_ref(&browser->base);
  self->browser = browser;
  g_open_browsers++;
  STATS_MARK_ONCE(g_marks.first_browser, "first-browser");
  cef_browser_host_t *host = browser->get_host(browser);
  MiniClient *cl = self->owner;
  if (cl) {
    if (cl->pending_close) {
      if (host) {
        host->close_browser(host, 1);
        host->base.release(&host->base);
      }
      return;
    }
    if (host) {
      // Before anything can ask this tab to run a script (a request finds `devtools_reg` NULL until here: not_ready).
      self->devtools_reg = dto_register(host);
      if (!self->devtools_reg) fprintf(stderr, "mini-cef-helper: no DevTools observer for id=%s\n", self->page_id);
      // Mini's theme, not only the system's, before the first page asks for prefers-color-scheme.
      if (g_color_scheme != 0) apply_color_scheme(host);
      if (cl->pending_hidden == 1) {
        __c11_atomic_store(&cl->render->hidden, 1, __ATOMIC_RELAXED);
        host->set_windowless_frame_rate(host, 1);
        host->set_focus(host, 0);
        host->was_hidden(host, 1);
      } else {
        __c11_atomic_store(&cl->render->hidden, 0, __ATOMIC_RELAXED);
        host->set_windowless_frame_rate(host, cl->target_fps > 0 ? cl->target_fps : g_default_fps);
        host->was_hidden(host, 0);
        host->set_focus(host, 1);
      }
      if (cl->pending_muted >= 0) {
        host->set_audio_muted(host, cl->pending_muted);
      }
      if (cl->has_pending_zoom && cl->pending_zoom > 0.0) {
        host->set_zoom_level(host, log(cl->pending_zoom) / log(1.2));
      }
      host->was_resized(host);
      if (cl->pending_inspect > 0) {
        open_devtools_for(host, cl->pending_inspect_x, cl->pending_inspect_y, cl->pending_inspect == 2);
        cl->pending_inspect = 0;
      }
    }
    if (cl->pending_url) {
      cef_frame_t *frame = browser->get_main_frame(browser);
      if (frame) {
        cef_string_t u;
        cef_str_set_cstr(&u, cl->pending_url);
        frame->load_url(frame, &u);
        p_cef_string_utf16_clear(&u);
        frame->base.release(&frame->base);
      }
      free(cl->pending_url);
      cl->pending_url = NULL;
    }
  } else if (host) {
    host->set_focus(host, 1);
  }
  if (host) host->base.release(&host->base);
}

// What an op answers with (see "Request and acknowledge channel" below). Declared here because the held-dialog code
// uses it too.
typedef enum {
  OP_OK,         // The op ran, or its effect was queued for a browser that is still being created.
  OP_PENDING,    // The op answers later with its own event (only ops listed in op_is_async). No ack is sent.
  OP_UNKNOWN,    // The op name is not one this helper knows.
  OP_NO_TAB,     // The tab id is not in g_tabs.
  OP_NOT_READY,  // The tab exists but its browser (or the browser's host) does not exist yet.
  OP_BAD_ARGS,   // A required field is missing or has the wrong type.
  OP_GONE,       // The thing the op names (a held dialog) is not there any more: answered, cancelled or its tab closed.
} OpStatus;

// ---- Held dialogs (C8) ----
// When a page calls alert, confirm or prompt, its script stops until the dialog is answered. CEF gives this helper a
// callback to answer with and waits. The helper has no person to ask, so it keeps the callback in the table below,
// tells the host (a `dialog` event) and waits for the host's `resolveDialog` or `cancelPrompt`. The host owns the
// timer and the app-facing request id; this table only knows the callback, its tab and a number of its own (cbId).
//
// Rules that keep the page from being stuck and the callback from being used twice:
//  * Every entry is removed from g_held before its callback is used, so exactly one thing ever answers it.
//  * cbId comes from one counter for the whole helper and is never reused, so a late answer for an old dialog can
//    never reach a newer dialog, not even one on a revived tab with the same page id.
//  * A resolve must name the tab that owns the entry; another tab's answer is refused.
//  * When the tab closes (asked for, or by itself) or the helper quits, every held callback of it is cancelled
//    (cont with "no") so the page's script is released.
//  * A "Leave this page?" question (beforeunload) is held the same way, but giving up on it means "leave", never
//    "stay": a cancel, a closing tab, a full table or a host that cannot be told all let the navigation go ahead.
//  * When CEF says the dialog state was reset (a navigation, a crash) the callback is dropped without answering,
//    because CEF has already cancelled it. The host is told, so it forgets the request. CEF's "dialog closed" call is
//    ignored: every answer has already removed its own entry.
//  * If the host cannot be told about a new dialog, the dialog is refused at once, so the page never waits unseen.
// Everything here runs on the CEF UI thread, so there is no lock.
static const NSUInteger MAX_HELD_DIALOGS = 32;    // a page that opens more than this at once is suppressed
static const NSUInteger MAX_DIALOG_TEXT = 4000;   // characters of message or default text sent to the host
static NSMutableDictionary<NSNumber *, NSDictionary *> *g_held = nil;
static long long g_held_next_id = 0;

// A page's script can build a string with half an emoji in it (alert("\ud800"), or a slice that cuts an emoji). JSON
// cannot carry a lone surrogate, so every one becomes U+FFFD. Without this the event would fail to encode and the
// host would never hear about a dialog the page is waiting on.
static NSString *replace_lone_surrogates(NSString *text) {
  NSUInteger n = text.length;
  unichar *buf = malloc((n ? n : 1) * sizeof(unichar));
  if (!buf) return @"";
  [text getCharacters:buf range:NSMakeRange(0, n)];
  BOOL changed = NO;
  for (NSUInteger i = 0; i < n; i++) {
    unichar c = buf[i];
    if (c >= 0xD800 && c <= 0xDBFF && i + 1 < n && buf[i + 1] >= 0xDC00 && buf[i + 1] <= 0xDFFF) {
      i++;  // a proper pair
    } else if (c >= 0xD800 && c <= 0xDFFF) {
      buf[i] = 0xFFFD;
      changed = YES;
    }
  }
  NSString *out = changed ? [NSString stringWithCharacters:buf length:n] : text;
  free(buf);
  return out;
}

static NSString *clip_dialog_text(NSString *text) {
  if (!text) return @"";
  text = replace_lone_surrogates(text);
  if (text.length <= MAX_DIALOG_TEXT) return text;
  // Cut on a whole character, so an emoji is never split in half.
  NSRange keep = [text rangeOfComposedCharacterSequencesForRange:NSMakeRange(0, MAX_DIALOG_TEXT)];
  return [text substringWithRange:keep];
}

// Ends one removed entry. With `answer` the page's script gets the given answer ("no" for a cancel); without it the
// callback is only let go.
static void held_finish(NSDictionary *entry, BOOL answer, BOOL accept, NSString *text) {
  cef_jsdialog_callback_t *cb = (cef_jsdialog_callback_t *)[entry[@"cb"] pointerValue];
  if (!cb) return;
  if (answer) {
    cef_string_t input;
    cef_str_set_ns(&input, text ?: @"");
    cb->cont(cb, accept ? 1 : 0, &input);
    p_cef_string_utf16_clear(&input);
  }
  cb->base.release(&cb->base);
}

// The answer given when nobody answers a held dialog: "no" for a script dialog, "leave" for a leave-page question so a
// navigation or close is never stuck behind it.
static BOOL held_cancel_accept(NSDictionary *entry) {
  return [entry[@"beforeunload"] boolValue];
}

// Answers one held dialog for the host (`cancel` gives the cancel answer instead of `accept`). OP_GONE when it is no
// longer held (cancelled, answered, or the tab closed first), OP_BAD_ARGS when it belongs to another tab.
static OpStatus held_resolve(NSNumber *cb_id, NSString *tab, BOOL cancel, BOOL accept, NSString *text) {
  NSNumber *key = @(cb_id.longLongValue);
  NSDictionary *entry = g_held[key];
  if (!entry) return OP_GONE;
  if (![entry[@"id"] isEqualToString:tab]) return OP_BAD_ARGS;
  [g_held removeObjectForKey:key];
  held_finish(entry, YES, cancel ? held_cancel_accept(entry) : accept, text);
  return OP_OK;
}

// Removes every callback a tab holds. Returns the cbIds so a caller can tell the host. `answer` says whether the
// page is cancelled (the tab is going away) or the callback is only dropped (CEF already cancelled it).
static NSArray<NSNumber *> *held_remove_tab(NSString *tab, BOOL answer) {
  NSMutableArray<NSNumber *> *removed = [NSMutableArray new];
  if (!g_held || g_held.count == 0) return removed;
  for (NSNumber *key in [g_held allKeys]) {
    NSDictionary *entry = g_held[key];
    if (![entry[@"id"] isEqualToString:tab]) continue;
    [g_held removeObjectForKey:key];
    [removed addObject:key];
    held_finish(entry, answer, held_cancel_accept(entry), nil);
  }
  return removed;
}

static void held_cancel_all(void) {
  if (!g_held || g_held.count == 0) return;
  for (NSNumber *key in [g_held allKeys]) {
    NSDictionary *entry = g_held[key];
    [g_held removeObjectForKey:key];
    held_finish(entry, YES, held_cancel_accept(entry), nil);
  }
}

static int CEF_CALLBACK jd_on_jsdialog(cef_jsdialog_handler_t *self_base, cef_browser_t *browser,
                                       const cef_string_t *origin_url, cef_jsdialog_type_t dialog_type,
                                       const cef_string_t *message_text, const cef_string_t *default_prompt_text,
                                       cef_jsdialog_callback_t *callback, int *suppress_message) {
  (void)browser; (void)origin_url;
  MiniJsDialogHandler *self = (MiniJsDialogHandler *)self_base;
  // Never fall back to CEF's own dialog: it would open a native window nobody asked for. Refusing a dialog is done by
  // suppressing it (the page's script then sees "cancel"). Only a dialog that is really held clears this again below.
  if (suppress_message) *suppress_message = 1;
  if (!callback || g_quitting) return 0;
  if (!g_held) g_held = [NSMutableDictionary new];
  if (g_held.count >= MAX_HELD_DIALOGS) return 0;
  const char *kind = "alert";
  if (dialog_type == JSDIALOGTYPE_CONFIRM) kind = "confirm";
  else if (dialog_type == JSDIALOGTYPE_PROMPT) kind = "prompt";
  NSString *tab = [NSString stringWithUTF8String:self->page_id];
  if (!tab) return 0;
  long long cb_id = ++g_held_next_id;
  callback->base.add_ref(&callback->base);  // the callback is only borrowed for this call; keep it until answered
  NSNumber *key = @(cb_id);
  g_held[key] = @{@"id": tab, @"cb": [NSValue valueWithPointer:callback]};
  if (suppress_message) *suppress_message = 0;
  BOOL told_host = send_event_json(@{
    @"event": @"dialog",
    @"id": tab,
    @"cbId": @(cb_id),
    @"kind": @(kind),
    @"message": clip_dialog_text(ns_from_cef(message_text)),
    @"defaultText": dialog_type == JSDIALOGTYPE_PROMPT ? clip_dialog_text(ns_from_cef(default_prompt_text)) : @"",
  });
  if (!told_host) {
    // The host will never know about this dialog, so nobody could answer it and the page would wait for ever. Let the
    // callback go and refuse the dialog instead; the page's script then sees "cancel".
    [g_held removeObjectForKey:key];
    callback->base.release(&callback->base);
    if (suppress_message) *suppress_message = 1;
    return 0;
  }
  return 1;
}

// Answers a leave-page question with "leave" right away (one that cannot be held). The callback is only borrowed.
static void jd_leave_now(cef_jsdialog_callback_t *callback) {
  cef_string_t input;
  cef_str_set_ns(&input, @"");
  callback->cont(callback, 1, &input);
  p_cef_string_utf16_clear(&input);
}

// A page with an `onbeforeunload` handler (and a user click) asks "Leave this page?" before a navigation, reload or
// close. Held and told to the host exactly like a script dialog, kind "beforeunload": accept = leave, no = stay.
// Never returns 0: that would make CEF open its own native window. Anything that cannot be held leaves the page.
static int CEF_CALLBACK jd_on_before_unload_dialog(cef_jsdialog_handler_t *self_base, cef_browser_t *browser,
                                                   const cef_string_t *message_text, int is_reload,
                                                   cef_jsdialog_callback_t *callback) {
  (void)browser;
  MiniJsDialogHandler *self = (MiniJsDialogHandler *)self_base;
  if (!callback) return 1;
  NSString *tab = [NSString stringWithUTF8String:self->page_id];
  if (!g_held) g_held = [NSMutableDictionary new];
  if (g_quitting || !tab || g_held.count >= MAX_HELD_DIALOGS) {
    jd_leave_now(callback);
    return 1;
  }
  long long cb_id = ++g_held_next_id;
  callback->base.add_ref(&callback->base);  // the callback is only borrowed for this call; keep it until answered
  NSNumber *key = @(cb_id);
  g_held[key] = @{@"id": tab, @"cb": [NSValue valueWithPointer:callback], @"beforeunload": @YES};
  BOOL told_host = send_event_json(@{
    @"event": @"dialog",
    @"id": tab,
    @"cbId": @(cb_id),
    @"kind": @"beforeunload",
    @"message": clip_dialog_text(ns_from_cef(message_text)),
    @"isReload": @(is_reload != 0),
  });
  if (!told_host) {
    // Nobody could ever answer, so let the page go now instead of leaving the navigation stuck.
    [g_held removeObjectForKey:key];
    jd_leave_now(callback);
    callback->base.release(&callback->base);
  }
  return 1;
}

// CEF cancels the dialog itself (navigation, crash) and says so. The callback is dropped without an answer, and the
// host is told which requests are gone so it stops waiting for the person.
static void jd_forget_tab_dialogs(MiniJsDialogHandler *self) {
  NSString *tab = [NSString stringWithUTF8String:self->page_id];
  if (!tab) return;
  NSArray<NSNumber *> *gone = held_remove_tab(tab, NO);
  if (gone.count > 0) send_event_json(@{@"event": @"dialogReset", @"id": tab, @"cbIds": gone});
}

static void CEF_CALLBACK jd_on_reset_dialog_state(cef_jsdialog_handler_t *self_base, cef_browser_t *browser) {
  (void)browser;
  jd_forget_tab_dialogs((MiniJsDialogHandler *)self_base);
}

// Deliberately does nothing. CEF calls this after a dialog is answered, and every answer here already removed its own
// entry first. Dropping the tab's entries now could throw away a second dialog that is still open (two frames, or the
// page's next dialog registered before this call arrived) without the person ever seeing it.
static void CEF_CALLBACK jd_on_dialog_closed(cef_jsdialog_handler_t *self_base, cef_browser_t *browser) {
  (void)self_base; (void)browser;
}

static void CEF_CALLBACK ls_on_before_close(cef_life_span_handler_t *self_base, cef_browser_t *browser) {
  (void)browser;
  MiniLifeSpanHandler *self = (MiniLifeSpanHandler *)self_base;
  int requested = self->owner && self->owner->pending_close;
  if (self->devtools_reg) {
    // The browser is going away, so no answer can come any more. Requests still waiting were already answered
    // `tab_closed` by close_client_on_ui.
    self->devtools_reg->base.release(&self->devtools_reg->base);
    self->devtools_reg = NULL;
  }
  if (self->browser) {
    self->browser->base.release(&self->browser->base);
    self->browser = NULL;
  }
  // Host-initiated hibernation closes the renderer, but the logical tab
  // survives and may already have been revived with the same page id.
  if (!requested) {
    // The browser ended on its own, so nothing will answer what is still waiting. (A requested close answered those in
    // close_client_on_ui; doing it here too could fail the requests of a revived tab that reuses this page id.)
    @autoreleasepool {
      NSString *tab = [NSString stringWithUTF8String:self->page_id];
      dt_fail_tab(tab, @"tab_closed");
      // A page waiting on a dialog must not stay stuck: let its script go. (The host forgets the request when it sees
      // `closed`.)
      if (tab) held_remove_tab(tab, YES);
    }
    send_simple_closed_event(self->page_id);
  }
  if (g_open_browsers > 0) g_open_browsers--;
  shutdown_advance();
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
static cef_request_handler_t *CEF_CALLBACK cl_get_request_handler(cef_client_t *base) {
  MiniClient *self = (MiniClient *)base;
  rq_add_ref(&self->request->handler.base);
  return &self->request->handler;
}
static cef_life_span_handler_t *CEF_CALLBACK cl_get_life_span_handler(cef_client_t *base) {
  MiniClient *self = (MiniClient *)base;
  ls_add_ref(&self->life->handler.base);
  return &self->life->handler;
}

// ---- Keyboard: Command edit chords go to the page first ----
// The host sends Cmd+C/V/X/A/Z/Shift+Z as a raw keydown (CEF_BIN_KEY), so a web editor's own keydown listener can take
// it and call preventDefault. CEF calls on_key_event only for a keydown the page did not handle; this runs the native
// edit then, so a plain textarea still copies, selects all and undoes. The handler has no per-page state: one static
// instance serves every client, and its refcount is a no-op because it is never freed.
static void CEF_CALLBACK kb_add_ref(cef_base_ref_counted_t *base) { (void)base; }
static int CEF_CALLBACK kb_release(cef_base_ref_counted_t *base) { (void)base; return 0; }
static int CEF_CALLBACK kb_has_one_ref(cef_base_ref_counted_t *base) { (void)base; return 0; }
static int CEF_CALLBACK kb_has_at_least_one_ref(cef_base_ref_counted_t *base) { (void)base; return 1; }

static int CEF_CALLBACK kb_on_key_event(cef_keyboard_handler_t *self, cef_browser_t *browser,
                                        const cef_key_event_t *event, cef_event_handle_t os_event) {
  (void)self; (void)os_event;
  if (!browser || !event || event->type != KEYEVENT_RAWKEYDOWN) return 0;
  uint32_t m = event->modifiers;
  if (!(m & EVENTFLAG_COMMAND_DOWN) || (m & (EVENTFLAG_ALT_DOWN | EVENTFLAG_CONTROL_DOWN))) return 0;
  int shift = (m & EVENTFLAG_SHIFT_DOWN) != 0;
  int op = 0; // 1 copy, 2 paste, 3 cut, 4 select all, 5 undo, 6 redo (same subs as the EDIT bin op)
  switch (event->windows_key_code) {
    case 'C': op = shift ? 0 : 1; break;
    case 'V': op = shift ? 0 : 2; break;
    case 'X': op = shift ? 0 : 3; break;
    case 'A': op = shift ? 0 : 4; break;
    case 'Z': op = shift ? 6 : 5; break;
    default: return 0;
  }
  if (!op) return 0;
  cef_frame_t *frame = browser->get_focused_frame(browser);
  if (!frame) frame = browser->get_main_frame(browser);
  if (!frame) return 0;
  switch (op) {
    case 1: frame->copy(frame); break;
    case 2: frame->paste(frame); break;
    case 3: frame->cut(frame); break;
    case 4: frame->select_all(frame); break;
    case 5: frame->undo(frame); break;
    case 6: frame->redo(frame); break;
  }
  frame->base.release(&frame->base);
  return 1;
}

static cef_keyboard_handler_t g_keyboard_handler;
static dispatch_once_t g_keyboard_handler_once;

static cef_keyboard_handler_t *CEF_CALLBACK cl_get_keyboard_handler(cef_client_t *base) {
  (void)base;
  dispatch_once(&g_keyboard_handler_once, ^{
    g_keyboard_handler.base.size = sizeof(cef_keyboard_handler_t);
    g_keyboard_handler.base.add_ref = kb_add_ref;
    g_keyboard_handler.base.release = kb_release;
    g_keyboard_handler.base.has_one_ref = kb_has_one_ref;
    g_keyboard_handler.base.has_at_least_one_ref = kb_has_at_least_one_ref;
    g_keyboard_handler.on_key_event = kb_on_key_event;
  });
  return &g_keyboard_handler;
}

static cef_jsdialog_handler_t *CEF_CALLBACK cl_get_jsdialog_handler(cef_client_t *base) {
  MiniClient *self = (MiniClient *)base;
  jd_add_ref(&self->jsdialog->handler.base);
  return &self->jsdialog->handler;
}

static MiniClient *mini_client_create(const char *page_id, uint64_t page_key, int w, int h, float scale, int visible, int target_fps) {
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
  __c11_atomic_init(&rh->hidden, visible ? 0 : 1);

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
  dh->last_progress_step = -1;
  strlcpy(dh->page_id, page_id, sizeof(dh->page_id));

  MiniLoadHandler *lh = calloc(1, sizeof(MiniLoadHandler));
  lh->handler.base.size = sizeof(cef_load_handler_t);
  lh->handler.base.add_ref = lh_add_ref;
  lh->handler.base.release = lh_release;
  lh->handler.base.has_one_ref = lh_has_one_ref;
  lh->handler.base.has_at_least_one_ref = lh_has_at_least_one_ref;
  lh->handler.on_loading_state_change = lh_on_loading_state_change;
  lh->handler.on_load_error = lh_on_load_error;
  lh->ref_count = 1;
  strlcpy(lh->page_id, page_id, sizeof(lh->page_id));

  MiniRequestHandler *rq = calloc(1, sizeof(MiniRequestHandler));
  rq->handler.base.size = sizeof(cef_request_handler_t);
  rq->handler.base.add_ref = rq_add_ref;
  rq->handler.base.release = rq_release;
  rq->handler.base.has_one_ref = rq_has_one_ref;
  rq->handler.base.has_at_least_one_ref = rq_has_at_least_one_ref;
  rq->handler.on_render_process_terminated = rq_on_render_process_terminated;
  rq->ref_count = 1;
  strlcpy(rq->page_id, page_id, sizeof(rq->page_id));

  MiniJsDialogHandler *jd = calloc(1, sizeof(MiniJsDialogHandler));
  jd->handler.base.size = sizeof(cef_jsdialog_handler_t);
  jd->handler.base.add_ref = jd_add_ref;
  jd->handler.base.release = jd_release;
  jd->handler.base.has_one_ref = jd_has_one_ref;
  jd->handler.base.has_at_least_one_ref = jd_has_at_least_one_ref;
  jd->handler.on_jsdialog = jd_on_jsdialog;
  jd->handler.on_before_unload_dialog = jd_on_before_unload_dialog;
  jd->handler.on_reset_dialog_state = jd_on_reset_dialog_state;
  jd->handler.on_dialog_closed = jd_on_dialog_closed;
  jd->ref_count = 1;
  strlcpy(jd->page_id, page_id, sizeof(jd->page_id));

  MiniLifeSpanHandler *ls = calloc(1, sizeof(MiniLifeSpanHandler));
  ls->handler.base.size = sizeof(cef_life_span_handler_t);
  ls->handler.base.add_ref = ls_add_ref;
  ls->handler.base.release = ls_release;
  ls->handler.base.has_one_ref = ls_has_one_ref;
  ls->handler.base.has_at_least_one_ref = ls_has_at_least_one_ref;
  ls->handler.on_before_popup = ls_on_before_popup;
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
  cl->client.get_request_handler = cl_get_request_handler;
  cl->client.get_life_span_handler = cl_get_life_span_handler;
  cl->client.get_keyboard_handler = cl_get_keyboard_handler;
  cl->client.get_jsdialog_handler = cl_get_jsdialog_handler;
  cl->ref_count = 1;
  cl->render = rh;
  cl->display = dh;
  cl->load = lh;
  cl->request = rq;
  cl->jsdialog = jd;
  cl->life = ls;
  ls->owner = cl;
  strlcpy(cl->page_id, page_id, sizeof(cl->page_id));
  cl->page_key = page_key;
  cl->target_fps = target_fps > 0 ? target_fps : g_default_fps;
  cl->pending_hidden = visible ? 0 : 1;
  cl->pending_muted = -1;
  return cl;
}

static void close_client_on_ui(MiniClient *client, NSString *pageIdOpt) {
  if (!client) return;
  client->pending_close = 1;
  cef_browser_t *browser = client->life ? client->life->browser : NULL;
  cef_browser_host_t *host = browser ? browser->get_host(browser) : NULL;
  if (host) {
    if (host->has_dev_tools && host->has_dev_tools(host) && host->close_dev_tools) {
      host->close_dev_tools(host);
    }
    host->close_browser(host, 1);
    host->base.release(&host->base);
  }
  key_tab_remove(client->page_key);
  NSString *key = pageIdOpt ?: [NSString stringWithUTF8String:client->page_id];
  // The tab leaves the host's list now, so a script still waiting on it gets its answer now (not after the deadline).
  dt_fail_tab(key, @"tab_closed");
  // Same for a dialog the page is waiting on: its script is released now. The host drops the requests when it removes
  // or hibernates the tab.
  held_remove_tab(key, YES);
  if (g_tabs) [g_tabs removeObjectForKey:key];
  cl_release(&client->client.base);
}

// ---- Orderly shutdown ----
// The callback and the task below are static singletons: CEF only calls add_ref and release on them, so they ignore both.
static void CEF_CALLBACK st_add_ref(cef_base_ref_counted_t *base) { (void)base; }
static int CEF_CALLBACK st_release(cef_base_ref_counted_t *base) { (void)base; return 0; }
static int CEF_CALLBACK st_has_one_ref(cef_base_ref_counted_t *base) { (void)base; return 1; }
static int CEF_CALLBACK st_has_at_least_one_ref(cef_base_ref_counted_t *base) { (void)base; return 1; }

static void CEF_CALLBACK flush_on_complete(cef_completion_callback_t *self) {
  (void)self;
  g_flush_done = 1;
  shutdown_advance();
}

// Fires one second after "quit" no matter what is still pending, so the host's own wait always ends. Whatever has not
// finished by then is abandoned: the host kills the process group if this process is still alive.
static void CEF_CALLBACK shutdown_deadline_execute(cef_task_t *self) {
  (void)self;
  if (g_loop_quit) return;
  fprintf(stderr, "mini-cef-helper: shutdown deadline hit with %d browser(s) open\n", g_open_browsers);
  g_loop_quit = 1;
  p_cef_quit_message_loop();
}

static cef_completion_callback_t g_flush_callback = {
  .base = {
    .size = sizeof(cef_completion_callback_t),
    .add_ref = st_add_ref,
    .release = st_release,
    .has_one_ref = st_has_one_ref,
    .has_at_least_one_ref = st_has_at_least_one_ref,
  },
  .on_complete = flush_on_complete,
};

static cef_task_t g_shutdown_deadline_task = {
  .base = {
    .size = sizeof(cef_task_t),
    .add_ref = st_add_ref,
    .release = st_release,
    .has_one_ref = st_has_one_ref,
    .has_at_least_one_ref = st_has_at_least_one_ref,
  },
  .execute = shutdown_deadline_execute,
};

// Moves "quit" along: once every browser has closed, flush the cookie store, and once that is done leave the loop.
static void shutdown_advance(void) {
  if (!g_quitting || g_loop_quit || g_open_browsers > 0) return;
  if (!g_flush_started) {
    g_flush_started = 1;
    cef_cookie_manager_t *mgr = p_cef_cookie_manager_get_global_manager(NULL);
    int started = 0;
    if (mgr) {
      started = mgr->flush_store(mgr, &g_flush_callback);
      mgr->base.release(&mgr->base);
    }
    if (started) return;  // flush_on_complete carries on from here
    g_flush_done = 1;     // the store cannot be reached, so there is nothing to wait for
  }
  if (g_flush_done) {
    g_loop_quit = 1;
    p_cef_quit_message_loop();
  }
}

// ---- UI-thread JSON command execution via cef_post_task (cold path: create, navigate, eval, find, quit) ----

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

// ---- Request and acknowledgement channel ----
//
// The host may put an integer "reqId" on any JSON command. The helper then answers that command exactly once, so
// the host can tell "it ran" from "it failed" from "the helper never saw it":
//   {"event":"ack","reqId":N,"ok":true}
//   {"event":"ack","reqId":N,"ok":false,"error":"<status>"}
// where <status> is one of: unknown_op, no_tab, not_ready, bad_args, gone.
// A command without a "reqId" behaves exactly as it did before this channel existed and is never answered. The
// exceptions are `eval` and `cdp`, which exist only to be answered: without a "reqId" they are refused (bad_args).
// They answer with an `evalResult` event instead of the ack (see "Script results from the page").
//
// "reqId" belongs to the host-to-helper pair only. It is not the "requestId" the app sees on a dialog or permission
// event, and not the "cbId" this helper gives a held CEF callback (see "Held dialogs").

static const char *op_status_name(OpStatus status) {
  switch (status) {
    case OP_OK: return "ok";
    case OP_PENDING: return "pending";
    case OP_UNKNOWN: return "unknown_op";
    case OP_NO_TAB: return "no_tab";
    case OP_NOT_READY: return "not_ready";
    case OP_BAD_ARGS: return "bad_args";
    case OP_GONE: return "gone";
  }
  return "bad_args";
}

// Ops that must not get the automatic ack because they answer later with their own event (`evalResult`): `eval` and
// `cdp`. The rule for a member: it returns OP_PENDING only after it has arranged for exactly one later reply on every
// path (see "Script results from the page"), and it returns an error status (so an ack carries the failure) when it
// cannot start.
static BOOL op_is_async(NSString *op) {
  static NSSet<NSString *> *async_ops;
  static dispatch_once_t once;
  dispatch_once(&once, ^{
    async_ops = [NSSet setWithObjects:@"eval", @"cdp", nil];
  });
  return [async_ops containsObject:op];
}

// The "reqId" of a command, or nil when the command carries none (or carries something that is not a number).
static NSNumber *cmd_req_id(NSDictionary *cmd) {
  id value = cmd[@"reqId"];
  return [value isKindOfClass:[NSNumber class]] ? value : nil;
}

// Safe from any thread: send_event_json serialises writes with g_ctl_write_mu.
static NSNumber *stats_num(_Atomic uint64_t *slot) { return @(stats_get(slot)); }

// A moment on the system uptime clock as nanoseconds after `t0`, or 0 when it has not happened yet.
static uint64_t stats_since(uint64_t at, uint64_t t0) { return at != 0 && at >= t0 ? at - t0 : 0; }

// The numbers behind the "stats" op: {} while MINI_CEF_STATS is off, otherwise the startup marks (nanoseconds after
// main_start), `uptimeNs` (the clock the per-tab `firstFrameNs` and `lastFrameNs` are read against, so delivered fps is
// frames / ((lastFrameNs - firstFrameNs) / 1e9)) and one entry per open tab. A closed tab's counters go with it. Runs
// on the UI thread, like every op.
static NSDictionary *stats_snapshot(void) {
  if (!g_stats_on) return @{};
  uint64_t t0 = stats_get(&g_marks.main_start);
  NSMutableDictionary *startup = [NSMutableDictionary dictionary];
  struct { const char *name; _Atomic uint64_t *slot; } marks[] = {
    {"connected", &g_marks.connected}, {"initialized", &g_marks.initialized}, {"ready", &g_marks.ready},
    {"firstCreate", &g_marks.first_create}, {"firstBrowser", &g_marks.first_browser},
    {"firstFrame", &g_marks.first_frame}, {"firstLoaded", &g_marks.first_loaded},
  };
  for (size_t i = 0; i < sizeof(marks) / sizeof(marks[0]); i++) {
    uint64_t at = stats_get(marks[i].slot);
    if (at != 0) startup[@(marks[i].name)] = @(at - t0);  // a mark that has not happened yet is left out
  }
  NSMutableDictionary *tabs = [NSMutableDictionary dictionary];
  for (NSString *key in g_tabs) {
    MiniClient *client = (MiniClient *)g_tabs[key].pointerValue;
    if (!client || !client->render) continue;
    MiniTabStats *s = &client->render->stats;
    tabs[key] = @{
      @"frames": stats_num(&s->frames), @"machTimeouts": stats_num(&s->mach_timeouts),
      @"machErrors": stats_num(&s->mach_errors), @"machLastError": stats_num(&s->mach_last_error),
      @"noPort": stats_num(&s->no_port), @"machNsTotal": stats_num(&s->mach_ns_total),
      @"machNsMax": stats_num(&s->mach_ns_max), @"resizes": stats_num(&s->resizes), @"evals": stats_num(&s->evals),
      @"showCount": stats_num(&s->show_count), @"showNsTotal": stats_num(&s->show_ns_total),
      @"showNsLast": stats_num(&s->show_ns_last), @"showNsMax": stats_num(&s->show_ns_max),
      @"firstFrameNs": @(stats_since(stats_get(&s->first_frame_ns), t0)),
      @"lastFrameNs": @(stats_since(stats_get(&s->last_frame_ns), t0)),
      @"createdToFirstFrameNs": @(stats_get(&s->first_frame_ns) > stats_get(&s->created_ns) && stats_get(&s->created_ns)
          ? stats_get(&s->first_frame_ns) - stats_get(&s->created_ns) : 0),
      @"createdToLoadedNs": @(stats_get(&s->first_loaded_ns) > stats_get(&s->created_ns) && stats_get(&s->created_ns)
          ? stats_get(&s->first_loaded_ns) - stats_get(&s->created_ns) : 0),
    };
  }
  return @{@"startup": startup, @"uptimeNs": @(stats_since(stats_now_ns(), t0)), @"tabs": tabs};
}

// One last `mini-cef-stats {...}` line on stderr when the helper is told to quit, in the same shape the host logs while
// it runs, so the numbers of the final seconds are not lost.
static void stats_log_final(void) {
  NSData *data = [NSJSONSerialization dataWithJSONObject:stats_snapshot() options:0 error:nil];
  if (!data) return;
  fprintf(stderr, "mini-cef-stats %.*s\n", (int)data.length, (const char *)data.bytes);
}

static void send_ack(NSNumber *req_id, OpStatus status, NSDictionary *extra) {
  if (!req_id) return;
  if (status == OP_OK) {
    NSMutableDictionary *ack = [@{@"event": @"ack", @"reqId": req_id, @"ok": @YES} mutableCopy];
    if (extra) ack[@"stats"] = extra;
    send_event_json(ack);
  } else {
    send_event_json(@{@"event": @"ack", @"reqId": req_id, @"ok": @NO, @"error": @(op_status_name(status))});
  }
}

// The DevTools methods the `cdp` op may call. A page's own script cannot reach this op, but the host can be asked by an
// app, so the list is deliberately short: a later phase adds the one method it needs, with its own review. The names are
// the ones the plan gives for capture (C41) and history (C49); Browser.getVersion is the harmless one a check can call.
static BOOL cdp_method_allowed(NSString *method) {
  static NSSet<NSString *> *allowed;
  static dispatch_once_t once;
  dispatch_once(&once, ^{
    allowed = [NSSet setWithObjects:@"Browser.getVersion", @"Page.getNavigationHistory", @"Page.navigateToHistoryEntry",
                                    @"Page.captureScreenshot", @"Page.getLayoutMetrics", nil];
  });
  return [allowed containsObject:method];
}

// Sends one DevTools method to a tab and arranges its single later reply. Returns OP_PENDING when the request is on its
// way (the observer, the deadline or the tab closing will answer it), or the status that tells why it could not start
// (then nothing is left behind and the ack answers). Runs on the UI thread.
static OpStatus dt_start(cef_browser_host_t *host, NSString *page_id, NSNumber *req_id, NSString *kind, NSString *method,
                         NSDictionary *params) {
  if (!host || !host->send_dev_tools_message) return OP_NOT_READY;
  if (!g_dt_pending) g_dt_pending = [NSMutableDictionary new];
  if (g_dt_next_id >= INT_MAX) g_dt_next_id = 0;  // after two billion requests; an entry never outlives its deadline
  int msg_id = ++g_dt_next_id;
  NSDictionary *message = @{@"id": @(msg_id), @"method": method, @"params": params ?: @{}};
  // The script text comes from the page's owner, so refuse what cannot be written as JSON instead of letting it throw.
  if (![NSJSONSerialization isValidJSONObject:message]) return OP_BAD_ARGS;
  NSData *data = [NSJSONSerialization dataWithJSONObject:message options:0 error:nil];
  if (!data) return OP_BAD_ARGS;
  g_dt_pending[@(msg_id)] = @{@"reqId": req_id, @"id": page_id, @"kind": kind};
  // Arm the deadline before sending: if it cannot be armed, nothing has been sent and nothing can leak.
  if (!dt_arm_deadline(msg_id)) {
    [g_dt_pending removeObjectForKey:@(msg_id)];
    return OP_NOT_READY;
  }
  if (!host->send_dev_tools_message(host, data.bytes, data.length)) {
    [g_dt_pending removeObjectForKey:@(msg_id)];  // the deadline task will find nothing and stay silent
    return OP_NOT_READY;
  }
  return OP_PENDING;
}

// Runs one JSON command on the CEF UI thread and says how it went. It never sends an ack itself: tk_execute does that
// once, from the returned status, so no path can answer twice or not at all.
static OpStatus run_op(NSDictionary *cmd) {
  NSString *op = [cmd[@"op"] isKindOfClass:[NSString class]] ? cmd[@"op"] : nil;
  NSString *pageId = [cmd[@"id"] isKindOfClass:[NSString class]] ? cmd[@"id"] : nil;
  if (!op) return OP_BAD_ARGS;
  if (!g_tabs) g_tabs = [NSMutableDictionary new];

  @autoreleasepool {
    if ([op isEqualToString:@"create"]) {
      if (!pageId) return OP_BAD_ARGS;
      if (g_quitting) return OP_NOT_READY;  // the helper is shutting down
      int w = [cmd[@"w"] intValue] ?: 1280;
      int h = [cmd[@"h"] intValue] ?: 800;
      float scale = [cmd[@"scale"] floatValue];
      if (scale <= 0.0f) scale = 2.0f;
      uint64_t pageKey = [cmd[@"pageKey"] unsignedLongLongValue];
      NSString *urlStr = cmd[@"url"] ?: @"about:blank";
      STATS_MARK_ONCE(g_marks.first_create, "first-create");
      int visible = cmd[@"visible"] ? ([cmd[@"visible"] boolValue] ? 1 : 0) : 1;
      int fps = [cmd[@"fps"] intValue];
      if (fps <= 0) fps = g_default_fps;

      MiniClient *client = mini_client_create(pageId.UTF8String, pageKey, w, h, scale, visible, fps);
      g_tabs[pageId] = [NSValue valueWithPointer:client];
      key_tab_set(pageKey, client);
      if (__builtin_expect(g_stats_on, 0)) stats_set(&client->render->stats.created_ns, stats_now_ns());

      cef_window_info_t wi;
      memset(&wi, 0, sizeof(wi));
      wi.size = sizeof(wi);
      wi.windowless_rendering_enabled = 1;
      wi.shared_texture_enabled = 1;
      wi.runtime_style = CEF_RUNTIME_STYLE_ALLOY;

      cef_browser_settings_t bs;
      memset(&bs, 0, sizeof(bs));
      bs.size = sizeof(bs);
      // Hidden tabs start at 1 FPS immediately to keep CPU/GPU near 0% on 1GB devices.
      bs.windowless_frame_rate = visible ? fps : 1;
      // What shows before the page paints: the host sends Mini's theme colour (RGB, made opaque here) so a dark Mini does not
      // flash white. Pages with their own background still paint over it.
      NSNumber *bg = [cmd[@"bg"] isKindOfClass:[NSNumber class]] ? cmd[@"bg"] : nil;
      bs.background_color = bg ? (cef_color_t)(0xFF000000u | ([bg unsignedIntValue] & 0x00FFFFFFu)) : 0xFFFFFFFF;

      cef_string_t url_cef;
      cef_str_set_ns(&url_cef, urlStr);
      cl_add_ref(&client->client.base);
      int ok = p_cef_browser_host_create_browser(&wi, &client->client, &url_cef, &bs, NULL, NULL);
      if (!ok) {
        fprintf(stderr, "mini-cef-helper: create_browser FAILED id=%s url=%s\n", pageId.UTF8String, urlStr.UTF8String);
        send_event_json(@{@"event": @"loadError", @"id": pageId, @"error": @"Browser creation failed"});
        send_simple_loading_event(pageId.UTF8String, 0, 0, 0);
      }
      p_cef_string_utf16_clear(&url_cef);
      // CEF refused to start creating the browser, so the engine is not ready to hold this tab.
      return ok ? OP_OK : OP_NOT_READY;
    }

    if ([op isEqualToString:@"stats"]) return OP_OK;  // answered by tk_execute, which adds the numbers to the ack

    // Mini's theme for every page, open and future: "light", "dark" or "system" (follow the OS appearance).
    if ([op isEqualToString:@"appearance"]) {
      NSString *scheme = [cmd[@"scheme"] isKindOfClass:[NSString class]] ? cmd[@"scheme"] : nil;
      int next;
      if ([scheme isEqualToString:@"light"]) next = 1;
      else if ([scheme isEqualToString:@"dark"]) next = 2;
      else if ([scheme isEqualToString:@"system"]) next = 0;
      else return OP_BAD_ARGS;
      g_color_scheme = next;
      for (NSString *key in [g_tabs allKeys]) {
        MiniClient *c = (MiniClient *)[g_tabs[key] pointerValue];
        cef_browser_t *b = (c && c->life) ? c->life->browser : NULL;
        if (!b) continue;  // not created yet: on_after_created applies the stored scheme
        cef_browser_host_t *host = b->get_host(b);
        apply_color_scheme(host);
        if (host) host->base.release(&host->base);
      }
      return OP_OK;
    }

    if ([op isEqualToString:@"quit"]) {
      if (!g_quitting) {
        g_quitting = 1;
        if (g_stats_on) stats_log_final();  // before the tabs close, because their counters go with them
        // Closing a client removes it from g_tabs, so walk a copy of the keys.
        for (NSString *key in [g_tabs allKeys]) {
          NSValue *tab = g_tabs[key];
          if (tab) close_client_on_ui((MiniClient *)tab.pointerValue, key);
        }
        held_cancel_all();  // normally empty by now; this also covers an entry whose tab was already gone
        p_cef_post_delayed_task(TID_UI, &g_shutdown_deadline_task, 1000);
        shutdown_advance();
      }
      return OP_OK;
    }

    if ([op isEqualToString:@"preconnect"]) {
      NSString *origin = cmd[@"origin"];
      if (!origin || origin.length < 10 || origin.length > 256) return OP_BAD_ARGS;
      const char *o = origin.UTF8String;
      if (!o || (strncmp(o, "https://", 8) != 0 && strncmp(o, "http://", 7) != 0)) return OP_BAD_ARGS;
      // Reject any quote, backslash, control, or whitespace character so JS injection is impossible.
      for (const char *p = o; *p; p++) {
        unsigned char ch = (unsigned char)*p;
        if (ch <= 0x20 || ch >= 0x7F || ch == '\'' || ch == '"' || ch == '\\' || ch == '<' || ch == '>') return OP_BAD_ARGS;
      }
      // Pick the currently active/MRU live browser to trigger Chromium NetworkService DNS + TLS/QUIC preconnect.
      MiniClient *target = (g_mru_client && g_mru_client->life && g_mru_client->life->browser) ? g_mru_client : NULL;
      if (!target && g_key_tab) {
        for (uint32_t i = 0; i < g_key_cap; i++) {
          uint64_t k = g_key_tab[i].key;
          MiniClient *c = g_key_tab[i].client;
          if (k != 0 && k != KEY_TAB_TOMBSTONE && c && c->life && c->life->browser) {
            target = c;
            if (!__c11_atomic_load(&c->render->hidden, __ATOMIC_RELAXED)) break;
          }
        }
      }
      if (target && target->life && target->life->browser) {
        cef_frame_t *frame = target->life->browser->get_main_frame(target->life->browser);
        if (frame) {
          char jsbuf[512];
          int n = snprintf(
              jsbuf, sizeof(jsbuf),
              "(function(u){try{var h=document.head;if(!h)return;"
              "var a=document.createElement('link');a.rel='preconnect';a.href=u;a.crossOrigin='anonymous';h.appendChild(a);"
              "var b=document.createElement('link');b.rel='dns-prefetch';b.href=u;h.appendChild(b);"
              "setTimeout(function(){a.remove();b.remove();},8000);}catch(e){}})('%s');",
              o);
          if (n > 0 && (size_t)n < sizeof(jsbuf)) {
            cef_string_t js = {0}, url = {0};
            p_cef_string_utf8_to_utf16(jsbuf, (size_t)n, &js);
            p_cef_string_utf8_to_utf16("about:blank", 11, &url);
            frame->execute_java_script(frame, &js, &url, 0);
            p_cef_string_utf16_clear(&js);
            p_cef_string_utf16_clear(&url);
          }
          frame->base.release(&frame->base);
        }
      }
      return OP_OK;
    }

    // Every op below works on one existing tab.
    if (!pageId) return OP_BAD_ARGS;
    NSValue *val = g_tabs[pageId];
    if (!val) return OP_NO_TAB;
    MiniClient *client = (MiniClient *)val.pointerValue;
    cef_browser_t *browser = client->life->browser;
    cef_browser_host_t *host = browser ? browser->get_host(browser) : NULL;
    // Ops that only record state (show, hide, zoom, mute, inspect, navigate, resize) succeed while the browser is
    // still being created: the state is applied when the browser appears. Ops that need a live browser answer
    // OP_NOT_READY instead of silently doing nothing.
    OpStatus status = OP_OK;

    if ([op isEqualToString:@"resize"]) {
      int w = [cmd[@"w"] intValue];
      int h = [cmd[@"h"] intValue];
      float scale = [cmd[@"scale"] floatValue];
      if (w > 0) client->render->width = w;
      if (h > 0) client->render->height = h;
      if (scale > 0.0f) client->render->scale = scale;
      stats_count_resize(client);
      if (host) {
        host->notify_screen_info_changed(host);
        host->was_resized(host);
      }
    } else if ([op isEqualToString:@"navigate"]) {
      NSString *uStr = cmd[@"url"] ?: @"about:blank";
      if (browser) {
        if (host && !__c11_atomic_load(&client->render->hidden, __ATOMIC_RELAXED)) {
          host->set_windowless_frame_rate(host, client->target_fps);
        }
        cef_frame_t *frame = browser->get_main_frame(browser);
        if (frame) {
          cef_string_t u;
          cef_str_set_ns(&u, uStr);
          frame->load_url(frame, &u);
          p_cef_string_utf16_clear(&u);
          frame->base.release(&frame->base);
        } else {
          status = OP_NOT_READY;
        }
      } else {
        if (client->pending_url) free(client->pending_url);
        client->pending_url = strdup(uStr.UTF8String ?: "about:blank");
      }
    } else if ([op isEqualToString:@"show"]) {
      int was_hidden = __c11_atomic_load(&client->render->hidden, __ATOMIC_RELAXED) != 0;
      client->pending_hidden = 0;
      __c11_atomic_store(&client->render->hidden, 0, __ATOMIC_RELAXED);
      stats_note_show(client, was_hidden);
      if (host) {
        host->set_windowless_frame_rate(host, client->target_fps);
        host->was_hidden(host, 0);
        host->set_focus(host, 1);
        host->invalidate(host, PET_VIEW);
      }
    } else if ([op isEqualToString:@"hide"]) {
      client->pending_hidden = 1;
      __c11_atomic_store(&client->render->hidden, 1, __ATOMIC_RELAXED);
      if (host) {
        host->set_focus(host, 0);
        host->was_hidden(host, 1);
        host->set_windowless_frame_rate(host, 1);
      }
    } else if ([op isEqualToString:@"back"]) {
      if (browser) browser->go_back(browser); else status = OP_NOT_READY;
    } else if ([op isEqualToString:@"forward"]) {
      if (browser) browser->go_forward(browser); else status = OP_NOT_READY;
    } else if ([op isEqualToString:@"reload"]) {
      if (browser) browser->reload(browser); else status = OP_NOT_READY;
    } else if ([op isEqualToString:@"stop"]) {
      if (browser) browser->stop_load(browser); else status = OP_NOT_READY;
    } else if ([op isEqualToString:@"zoom"]) {
      double factor = [cmd[@"factor"] doubleValue];
      if (factor > 0.0) {
        client->has_pending_zoom = 1;
        client->pending_zoom = factor;
        if (host) host->set_zoom_level(host, log(factor) / log(1.2));
      } else {
        status = OP_BAD_ARGS;
      }
    } else if ([op isEqualToString:@"mute"]) {
      int m = [cmd[@"muted"] boolValue] ? 1 : 0;
      client->pending_muted = m;
      if (host) host->set_audio_muted(host, m);
    } else if ([op isEqualToString:@"inspect"]) {
      int close_dt = [cmd[@"close"] boolValue] ? 1 : 0;
      int pick = [cmd[@"pick"] boolValue] ? 1 : 0;
      int ix = [cmd[@"x"] intValue];
      int iy = [cmd[@"y"] intValue];
      if (close_dt) {
        client->pending_inspect = 0;
        if (host && host->close_dev_tools) host->close_dev_tools(host);
      } else if (host) {
        open_devtools_for(host, ix, iy, pick);
      } else {
        client->pending_inspect = pick ? 2 : 1;
        client->pending_inspect_x = ix;
        client->pending_inspect_y = iy;
      }
    } else if ([op isEqualToString:@"resolveDialog"] || [op isEqualToString:@"cancelPrompt"]) {
      // The host answers (or gives up on) a dialog this helper holds. `cancelPrompt` gives the cancel answer: "no" for
      // a script dialog, "leave" for a leave-page question.
      NSNumber *cb_id = [cmd[@"cbId"] isKindOfClass:[NSNumber class]] ? cmd[@"cbId"] : nil;
      BOOL answers = [op isEqualToString:@"resolveDialog"];
      if (!cb_id) {
        status = OP_BAD_ARGS;
      } else {
        NSString *text = [cmd[@"text"] isKindOfClass:[NSString class]] ? cmd[@"text"] : @"";
        status = held_resolve(cb_id, pageId, !answers, [cmd[@"accept"] boolValue], answers ? text : @"");
      }
    } else if ([op isEqualToString:@"find"]) {
      if (!host) {
        status = OP_NOT_READY;
      } else {
        NSString *text = cmd[@"text"] ?: @"";
        if (text.length == 0) {
          host->stop_finding(host, 1);
        } else {
          cef_string_t q;
          cef_str_set_ns(&q, text);
          host->find(host, &q, [cmd[@"backwards"] boolValue] ? 0 : 1, 0, 1);
          p_cef_string_utf16_clear(&q);
        }
      }
    } else if ([op isEqualToString:@"ime"]) {
      // Composed text from the system's text input (a dead key, an accent, an input method), sent by the view in
      // place of the keys that made it. "compose" shows text that is not final yet (selStart/selEnd: the selection
      // inside it, UTF-16 offsets), "commit" types final text over it, "cancel" drops it, "finish" keeps it as typed.
      NSString *kind = [cmd[@"kind"] isKindOfClass:[NSString class]] ? cmd[@"kind"] : @"";
      NSString *text = [cmd[@"text"] isKindOfClass:[NSString class]] ? cmd[@"text"] : @"";
      if (!host) {
        status = OP_NOT_READY;
      } else if ([kind isEqualToString:@"compose"] || [kind isEqualToString:@"commit"]) {
        // An invalid range means "the current composition, or the caret".
        cef_range_t none;
        none.from = UINT32_MAX;
        none.to = UINT32_MAX;
        cef_string_t t;
        cef_str_set_ns(&t, text);
        if ([kind isEqualToString:@"compose"]) {
          cef_range_t sel;
          sel.from = [cmd[@"selStart"] unsignedIntValue];
          sel.to = [cmd[@"selEnd"] unsignedIntValue];
          host->ime_set_composition(host, &t, 0, NULL, &none, &sel);
        } else {
          host->ime_commit_text(host, &t, &none, 0);
        }
        p_cef_string_utf16_clear(&t);
      } else if ([kind isEqualToString:@"cancel"]) {
        host->ime_cancel_composition(host);
      } else if ([kind isEqualToString:@"finish"]) {
        host->ime_finish_composing_text(host, 0);
      } else {
        status = OP_BAD_ARGS;
      }
    } else if ([op isEqualToString:@"eval"]) {
      // Runs the script in the page's main world (not an isolated one) and answers with what it computed, through
      // `evalResult`. awaitPromise lets a script return a promise; returnByValue sends a plain JSON value, not a handle.
      // A script that never settles is answered `timeout` by its deadline. Needs a "reqId": with none there is nobody to
      // answer, so it is refused rather than run (the host always sends one).
      NSString *script = [cmd[@"script"] isKindOfClass:[NSString class]] ? cmd[@"script"] : nil;
      NSNumber *req_id = cmd_req_id(cmd);
      if (!script || !req_id) {
        status = OP_BAD_ARGS;
      } else if (!host || !client->life->devtools_reg) {
        status = OP_NOT_READY;
      } else {
        status = dt_start(host, pageId, req_id, @"eval", @"Runtime.evaluate",
                          @{@"expression": script, @"returnByValue": @YES, @"awaitPromise": @YES});
        if (status == OP_PENDING) stats_count_eval(client);
      }
    } else if ([op isEqualToString:@"cdp"]) {
      // One allow-listed DevTools method; answers with the method's whole result object through `evalResult`.
      NSString *method = [cmd[@"method"] isKindOfClass:[NSString class]] ? cmd[@"method"] : nil;
      id params = cmd[@"params"];
      NSNumber *req_id = cmd_req_id(cmd);
      if (!method || !req_id || !cdp_method_allowed(method) || (params && ![params isKindOfClass:[NSDictionary class]])) {
        status = OP_BAD_ARGS;
      } else if (!host || !client->life->devtools_reg) {
        status = OP_NOT_READY;
      } else {
        status = dt_start(host, pageId, req_id, @"cdp", method, params);
      }
    } else if ([op isEqualToString:@"close"]) {
      if (host) {
        host->base.release(&host->base);
        host = NULL;
      }
      // After this call `client` may be freed: nothing below may touch it.
      close_client_on_ui(client, pageId);
    } else {
      status = OP_UNKNOWN;
    }

    if (host) host->base.release(&host->base);
    return status;
  }
}

static void CEF_CALLBACK tk_execute(cef_task_t *base) {
  @autoreleasepool {
    MiniCmdTask *self = (MiniCmdTask *)base;
    NSDictionary *cmd = (__bridge NSDictionary *)self->cmd_dict;
    NSNumber *req_id = cmd_req_id(cmd);
    OpStatus status = run_op(cmd);
    if (status == OP_PENDING) {
      // The op promised its own later reply. Only the ops in op_is_async may do that.
      if (!op_is_async(cmd[@"op"])) {
        fprintf(stderr, "mini-cef-helper: op %s returned pending but is not an async op\n",
                [[cmd[@"op"] description] UTF8String]);
      }
      return;
    }
    // An async op that returned plain ok broke its rule (pending, or an error). The ack still goes out so the host
    // does not wait for a reply that will never come.
    if (status == OP_OK && op_is_async(cmd[@"op"])) {
      fprintf(stderr, "mini-cef-helper: async op %s returned ok instead of pending\n", [[cmd[@"op"] description] UTF8String]);
    }
    // The ack goes out here, at the very end of the UI-thread block, so that the op's effect is already visible
    // when the host hears about it.
    send_ack(req_id, status, [cmd[@"op"] isEqual:@"stats"] ? stats_snapshot() : nil);
  }
}

// Hands one JSON command to the UI thread. When the command cannot even be queued (no memory, or the UI thread no
// longer takes tasks), a command that carries a "reqId" is answered at once with `not_ready`, so the host does not
// wait for its whole deadline. This runs on the control-socket thread, which is why send_ack must work from any thread.
static void post_cmd_dict(NSDictionary *dict) {
  MiniCmdTask *t = calloc(1, sizeof(MiniCmdTask));
  if (!t) {
    send_ack(cmd_req_id(dict), OP_NOT_READY, nil);
    return;
  }
  t->task.base.size = sizeof(cef_task_t);
  t->task.base.add_ref = tk_add_ref;
  t->task.base.release = tk_release;
  t->task.base.has_one_ref = tk_has_one_ref;
  t->task.base.has_at_least_one_ref = tk_has_at_least_one_ref;
  t->task.execute = tk_execute;
  t->ref_count = 1;
  t->cmd_dict = CFRetain((__bridge CFTypeRef)dict);
  // The one reference we start with is handed to CEF by this call. When CEF refuses the task it drops that reference
  // itself, which frees the task and its copy of the command, so it must not be released (or touched) again here.
  if (!p_cef_post_task(TID_UI, &t->task)) {
    send_ack(cmd_req_id(dict), OP_NOT_READY, nil);
  }
}

// ---- Zero-Allocation Lock-Free SPSC Binary Ring Buffer + Coalescing UI Drain ----
// 32-byte packed wire commands (matching `cef.rs::encode_bin_cmd` little-endian layout):
//   op=1  WHEEL      (x, y, dx, dy, modifiers)
//   op=2  MOUSE      (sub: 0=move,1=down,2=up; button: 0=L,1=M,2=R; clicks in mods[31:28])
//   op=3  KEY        (sub: 0=rawkeydown,1=keyup,2=char; x=vk, y=nk, dx=ch, dy=uch, modifiers)
//   op=4  FOCUS      (sub: 0=blur, 1=focus)
//   op=5  EDIT       (sub: 1=copy,2=paste,3=cut,4=select_all,5=undo,6=redo,7=del)
//   op=6  NAV        (sub: 1=back,2=forward,3=reload,4=reload_ignore_cache,5=stop)
//   op=7  RESIZE     (x=w, y=h, dx=scale_x100)
//   op=8  VISIBILITY (sub: 0=hide, 1=show; dx=target_fps)
//   op=9  ZOOM       (dx=factor_x10000)
//   op=10 MUTE       (sub: 0=unmute, 1=mute)
//   op=11 INSPECT    (sub: 0=open, 1=close, 2=pick; x, y = point)
//   op=12 MEM_TRIM   (sub: 0=normal, 1=warning, 2=critical)
//   op=13 CLOSE      (page_key)

typedef struct __attribute__((packed)) {
  uint8_t magic;      // 0x01
  uint8_t op;
  uint8_t sub;
  uint8_t button;
  uint64_t page_key;
  int32_t x;
  int32_t y;
  int32_t dx;
  int32_t dy;
  uint32_t modifiers;
} MiniCefBinCmd;

_Static_assert(sizeof(MiniCefBinCmd) == 32, "MiniCefBinCmd must be exactly 32 bytes");

#define BIN_RING_CAP 4096u
#define BIN_RING_MASK (BIN_RING_CAP - 1u)

static MiniCefBinCmd g_bin_ring[BIN_RING_CAP];
static _Atomic uint32_t g_bin_head = 0; // written by ctl_reader_thread
static _Atomic uint32_t g_bin_tail = 0; // written by TID_UI
static _Atomic int g_bin_wake_pending = 0;

// Persistent static drain task — 0 malloc, 0 free for the entire process lifetime!
typedef struct {
  cef_task_t task;
  _Atomic int ref_count;
} MiniBinDrainTask;

static void CEF_CALLBACK bd_add_ref(cef_base_ref_counted_t *base) {
  MiniBinDrainTask *self = (MiniBinDrainTask *)base;
  __c11_atomic_fetch_add(&self->ref_count, 1, __ATOMIC_RELAXED);
}
static int CEF_CALLBACK bd_release(cef_base_ref_counted_t *base) {
  MiniBinDrainTask *self = (MiniBinDrainTask *)base;
  __c11_atomic_fetch_sub(&self->ref_count, 1, __ATOMIC_RELEASE);
  return 0; // static singleton, never freed
}
static int CEF_CALLBACK bd_has_one_ref(cef_base_ref_counted_t *base) {
  MiniBinDrainTask *self = (MiniBinDrainTask *)base;
  return __c11_atomic_load(&self->ref_count, __ATOMIC_ACQUIRE) == 1 ? 1 : 0;
}
static int CEF_CALLBACK bd_has_at_least_one_ref(cef_base_ref_counted_t *base) {
  MiniBinDrainTask *self = (MiniBinDrainTask *)base;
  return __c11_atomic_load(&self->ref_count, __ATOMIC_ACQUIRE) >= 1 ? 1 : 0;
}

static void exec_one_bin_cmd(const MiniCefBinCmd *c) {
  if (c->op == 12) { // MEM_TRIM + dynamic CPU/RAM adaptive FPS (sub=level 0..2, dx=adaptive_fps cap or 0)
    if (!g_key_tab) return;
    int level = (int)c->sub;
    int dyn_fps = c->dx;
    for (uint32_t i = 0; i < g_key_cap; i++) {
      uint64_t k = g_key_tab[i].key;
      MiniClient *cl = g_key_tab[i].client;
      if (k == 0 || k == KEY_TAB_TOMBSTONE || !cl) continue;
      cef_browser_t *b = cl->life ? cl->life->browser : NULL;
      cef_browser_host_t *h = b ? b->get_host(b) : NULL;
      if (!h) continue;
      if (__c11_atomic_load(&cl->render->hidden, __ATOMIC_RELAXED) != 0) {
        h->set_windowless_frame_rate(h, 1);
        h->was_hidden(h, 1);
      } else if (dyn_fps > 0) {
        int eff = dyn_fps < cl->target_fps ? dyn_fps : cl->target_fps;
        if (eff < 15) eff = 15;
        h->set_windowless_frame_rate(h, eff);
      } else if (level >= 2) {
        h->set_windowless_frame_rate(h, cl->target_fps < 60 ? cl->target_fps : 60);
      } else if (level == 0) {
        h->set_windowless_frame_rate(h, cl->target_fps);
      }
      h->base.release(&h->base);
    }
    return;
  }

  MiniClient *client = key_tab_get(c->page_key);
  if (!client) return;

  if (c->op == 13) { // CLOSE
    close_client_on_ui(client, nil);
    return;
  }

  cef_browser_t *browser = client->life ? client->life->browser : NULL;
  cef_browser_host_t *host = browser ? browser->get_host(browser) : NULL;

  if (c->op == 7) { // RESIZE (zero-alloc 32-byte binary resize!)
    int changed = 0;
    if (c->x > 0 && client->render->width != c->x) { client->render->width = c->x; changed = 1; }
    if (c->y > 0 && client->render->height != c->y) { client->render->height = c->y; changed = 1; }
    int scale_changed = 0;
    if (c->dx > 0) {
      float s = (float)c->dx / 100.0f;
      if (fabsf(client->render->scale - s) > 0.005f) {
        client->render->scale = s;
        scale_changed = 1;
        changed = 1;
      }
    }
    if (host && changed) {
      stats_count_resize(client);  // the app sends resizes as this binary op, not as the JSON "resize" op
      if (scale_changed) host->notify_screen_info_changed(host);
      host->was_resized(host);
    }
    if (host) host->base.release(&host->base);
    return;
  }

  if (c->op == 8) { // VISIBILITY (sub: 0=hide, 1=show; dx=target_fps)
    int show = c->sub != 0 ? 1 : 0;
    if (c->dx > 0) client->target_fps = c->dx;
    int was_hidden = __c11_atomic_load(&client->render->hidden, __ATOMIC_RELAXED) != 0;
    client->pending_hidden = show ? 0 : 1;
    __c11_atomic_store(&client->render->hidden, show ? 0 : 1, __ATOMIC_RELAXED);
    if (show) stats_note_show(client, was_hidden);  // the app sends show and hide as this binary op, not as JSON
    if (host) {
      if (show) {
        host->set_windowless_frame_rate(host, client->target_fps);
        host->was_hidden(host, 0);
        host->set_focus(host, 1);
        host->invalidate(host, PET_VIEW);
      } else {
        host->set_focus(host, 0);
        host->was_hidden(host, 1);
        host->set_windowless_frame_rate(host, 1);
      }
      host->base.release(&host->base);
    }
    return;
  }

  if (c->op == 9) { // ZOOM (dx=factor_x10000)
    double factor = (double)c->dx / 10000.0;
    if (factor > 0.0) {
      client->has_pending_zoom = 1;
      client->pending_zoom = factor;
      if (host) host->set_zoom_level(host, log(factor) / log(1.2));
    }
    if (host) host->base.release(&host->base);
    return;
  }

  if (c->op == 10) { // MUTE (sub: 0/1)
    int m = c->sub != 0 ? 1 : 0;
    client->pending_muted = m;
    if (host) {
      host->set_audio_muted(host, m);
      host->base.release(&host->base);
    }
    return;
  }

  if (c->op == 11) { // INSPECT / DEVTOOLS (sub: 0=open, 1=close, 2=pick; x,y=point)
    if (c->sub == 1) {
      client->pending_inspect = 0;
      if (host && host->close_dev_tools) host->close_dev_tools(host);
    } else if (host) {
      open_devtools_for(host, c->x, c->y, c->sub == 2);
    } else {
      client->pending_inspect = (c->sub == 2) ? 2 : 1;
      client->pending_inspect_x = c->x;
      client->pending_inspect_y = c->y;
    }
    if (host) host->base.release(&host->base);
    return;
  }

  if (!browser || !host) {
    if (host) host->base.release(&host->base);
    return;
  }

  if (c->op == 1) { // WHEEL
    cef_mouse_event_t ev;
    ev.x = c->x;
    ev.y = c->y;
    ev.modifiers = c->modifiers;
    host->send_mouse_wheel_event(host, &ev, c->dx, c->dy);
  } else if (c->op == 2) { // MOUSE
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
  } else if (c->op == 3) { // KEY (typing, backspace, delete, repeat, arrows, shortcuts)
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
  } else if (c->op == 4) { // FOCUS
    host->set_focus(host, c->sub != 0 ? 1 : 0);
  } else if (c->op == 5) { // EDIT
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
        case 7: frame->del(frame); break;
        default: break;
      }
      frame->base.release(&frame->base);
    }
  } else if (c->op == 6) { // NAV (1=back, 2=forward, 3=reload, 4=reload_ignore_cache, 5=stop)
    switch (c->sub) {
      case 1: browser->go_back(browser); break;
      case 2: browser->go_forward(browser); break;
      case 3: browser->reload(browser); break;
      case 4: browser->reload_ignore_cache(browser); break;
      case 5: browser->stop_load(browser); break;
      default: break;
    }
  }
  host->base.release(&host->base);
}

static void CEF_CALLBACK bd_execute(cef_task_t *base) {
  (void)base;
  __c11_atomic_store(&g_bin_wake_pending, 0, __ATOMIC_RELEASE);

  uint32_t tail = __c11_atomic_load(&g_bin_tail, __ATOMIC_RELAXED);
  uint32_t head = __c11_atomic_load(&g_bin_head, __ATOMIC_ACQUIRE);

  while (tail != head) {
    MiniCefBinCmd cur = g_bin_ring[tail & BIN_RING_MASK];
    tail++;

    // Coalesce consecutive mouse moves, wheels, and resizes for the exact same page_key in-place!
    // Cuts redundant Chromium layout/paint/hit-test work by 90-99% during 120Hz drags & fast scrolls.
    if (cur.op == 1) { // WHEEL: sum dx/dy for same page_key & modifiers
      while (tail != head) {
        const MiniCefBinCmd *nxt = &g_bin_ring[tail & BIN_RING_MASK];
        if (nxt->op == 1 && nxt->page_key == cur.page_key && nxt->modifiers == cur.modifiers) {
          cur.x = nxt->x;
          cur.y = nxt->y;
          cur.dx += nxt->dx;
          cur.dy += nxt->dy;
          tail++;
        } else {
          break;
        }
      }
    } else if (cur.op == 2 && cur.sub == 0 && cur.button == 0) { // MOUSE MOVE: keep only latest x,y
      while (tail != head) {
        const MiniCefBinCmd *nxt = &g_bin_ring[tail & BIN_RING_MASK];
        if (nxt->op == 2 && nxt->sub == 0 && nxt->button == 0 && nxt->page_key == cur.page_key && nxt->modifiers == cur.modifiers) {
          cur.x = nxt->x;
          cur.y = nxt->y;
          tail++;
        } else {
          break;
        }
      }
    } else if (cur.op == 7) { // RESIZE: keep only latest w,h,scale
      while (tail != head) {
        const MiniCefBinCmd *nxt = &g_bin_ring[tail & BIN_RING_MASK];
        if (nxt->op == 7 && nxt->page_key == cur.page_key) {
          cur = *nxt;
          tail++;
        } else {
          break;
        }
      }
    }

    __c11_atomic_store(&g_bin_tail, tail, __ATOMIC_RELEASE);
    exec_one_bin_cmd(&cur);
    head = __c11_atomic_load(&g_bin_head, __ATOMIC_ACQUIRE);
  }
}

static MiniBinDrainTask g_bin_drain_task = {
  .task = {
    .base = {
      .size = sizeof(cef_task_t),
      .add_ref = bd_add_ref,
      .release = bd_release,
      .has_one_ref = bd_has_one_ref,
      .has_at_least_one_ref = bd_has_at_least_one_ref,
    },
    .execute = bd_execute,
  },
  .ref_count = 1,
};

static inline void schedule_bin_drain(void) {
  if (__c11_atomic_exchange(&g_bin_wake_pending, 1, __ATOMIC_ACQ_REL) == 0) {
    bd_add_ref(&g_bin_drain_task.task.base);
    if (!p_cef_post_task(TID_UI, &g_bin_drain_task.task)) {
      __c11_atomic_store(&g_bin_wake_pending, 0, __ATOMIC_RELEASE);
      bd_release(&g_bin_drain_task.task.base);
    }
  }
}

static inline void push_bin_cmd(const uint8_t *raw32) {
  uint32_t head = __c11_atomic_load(&g_bin_head, __ATOMIC_RELAXED);
  uint32_t tail = __c11_atomic_load(&g_bin_tail, __ATOMIC_ACQUIRE);
  if (__builtin_expect((head - tail) >= BIN_RING_CAP, 0)) {
    // Ring full under extreme burst: drop stale mouse-move/wheel packets rather than stalling or leaking.
    uint8_t op = raw32[1];
    uint8_t sub = raw32[2];
    if ((op == 2 && sub == 0) || op == 1) {
      schedule_bin_drain();
      return;
    }
    // Wait briefly for UI thread to drain critical commands (key, click, close, resize).
    for (int tries = 0; tries < 50 && (head - __c11_atomic_load(&g_bin_tail, __ATOMIC_ACQUIRE)) >= BIN_RING_CAP; tries++) {
      schedule_bin_drain();
      usleep(200);
    }
    if ((head - __c11_atomic_load(&g_bin_tail, __ATOMIC_ACQUIRE)) >= BIN_RING_CAP) return;
  }
  memcpy(&g_bin_ring[head & BIN_RING_MASK], raw32, 32);
  __c11_atomic_store(&g_bin_head, head + 1, __ATOMIC_RELEASE);
}

// ---- Control Socket Reader Thread (dynamic growable buffer up to 16 MB; never chokes on big evals) ----

static void *ctl_reader_thread(void *arg) {
  (void)arg;
  size_t cap = 65536;
  const size_t max_cap = 16u * 1024u * 1024u;
  uint8_t *buf = (uint8_t *)malloc(cap);
  if (!buf) {
    post_cmd_dict(@{@"op": @"quit"});
    return NULL;
  }
  size_t len = 0;
  for (;;) {
    if (len == cap) {
      if (cap >= max_cap) {
        // Line exceeded 16 MB cap: discard corrupted stream segment instead of crashing helper.
        len = 0;
      } else {
        size_t next_cap = cap * 2;
        if (next_cap > max_cap) next_cap = max_cap;
        uint8_t *nb = (uint8_t *)realloc(buf, next_cap);
        if (!nb) break;
        buf = nb;
        cap = next_cap;
      }
    }
    ssize_t n = read(g_ctl_fd, buf + len, cap - len);
    if (n <= 0) break;
    len += (size_t)n;
    size_t pos = 0;
    int pushed_bin = 0;
    while (pos < len) {
      if (buf[pos] == 0x01) {
        if (len - pos < 32) break;
        push_bin_cmd(buf + pos);
        pushed_bin = 1;
        pos += 32;
      } else {
        uint8_t *nl = memchr(buf + pos, '\n', len - pos);
        if (!nl) break;
        // Flush queued binary events before a JSON command to preserve strict ordering.
        if (pushed_bin) {
          schedule_bin_drain();
          pushed_bin = 0;
        }
        size_t line_len = (size_t)(nl - (buf + pos));
        if (line_len > 0) {
          @autoreleasepool {
            NSData *line = [NSData dataWithBytesNoCopy:buf + pos length:line_len freeWhenDone:NO];
            id obj = [NSJSONSerialization JSONObjectWithData:line options:0 error:nil];
            if ([obj isKindOfClass:[NSDictionary class]]) {
              post_cmd_dict((NSDictionary *)obj);
            }
          }
        }
        pos += line_len + 1;
      }
    }
    if (pushed_bin) {
      schedule_bin_drain();
    }
    if (pos > 0) {
      if (pos < len) memmove(buf, buf + pos, len - pos);
      len -= pos;
    }
  }
  free(buf);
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
    stats_init();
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
    const char *fps_arg = arg_val(argc, argv, "--mini-fps=");
    const char *rdp_arg = arg_val(argc, argv, "--mini-devtools-port=");
    if (fps_arg && atoi(fps_arg) > 0) {
      g_default_fps = atoi(fps_arg);
    }

    if (mach_name && *mach_name) {
      kern_return_t kr = bootstrap_look_up(bootstrap_port, mach_name, &g_mach_tx);
      if (kr != KERN_SUCCESS) {
        fprintf(stderr, "mini-cef-helper: bootstrap_look_up(%s) failed: %d\n", mach_name, kr);
      }
    }

    if (ctl_path && *ctl_path) {
      int fd = socket(AF_UNIX, SOCK_STREAM, 0);
      int rcvbuf = 262144;
      setsockopt(fd, SOL_SOCKET, SO_RCVBUF, &rcvbuf, sizeof(rcvbuf));
      struct sockaddr_un addr;
      memset(&addr, 0, sizeof(addr));
      addr.sun_family = AF_UNIX;
      strlcpy(addr.sun_path, ctl_path, sizeof(addr.sun_path));
      if (connect(fd, (struct sockaddr *)&addr, sizeof(addr)) == 0) {
        // The first line on the socket is the launch token from the environment, which tells the host this really is
        // the process it started. The token is dropped from the environment so renderers and the GPU process never see it.
        const char *token = getenv("MINI_CEF_TOKEN");
        size_t token_len = token ? strlen(token) : 0;
        BOOL sent = token_len > 0;
        for (size_t off = 0; sent && off < token_len;) {
          ssize_t n = write(fd, token + off, token_len - off);
          if (n <= 0) sent = NO;
          else off += (size_t)n;
        }
        sent = sent && write(fd, "\n", 1) == 1;
        unsetenv("MINI_CEF_TOKEN");
        if (!sent) {
          close(fd);
          fprintf(stderr, "mini-cef-helper: could not send the launch token\n");
          return 2;
        }
        g_ctl_fd = fd;
        STATS_MARK_ONCE(g_marks.connected, "connected");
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
    settings.log_severity = LOGSEVERITY_FATAL;
    settings.persist_session_cookies = 1;
    if (rdp_arg && atoi(rdp_arg) > 0) {
      settings.remote_debugging_port = atoi(rdp_arg);
    }
    if (cache_dir) cef_str_set_ns(&settings.root_cache_path, [NSString stringWithUTF8String:cache_dir]);
    if (subproc) cef_str_set_ns(&settings.browser_subprocess_path, [NSString stringWithUTF8String:subproc]);
    if (fw_dir) cef_str_set_ns(&settings.framework_dir_path, [NSString stringWithUTF8String:fw_dir]);

    if (!p_cef_initialize(&main_args, &settings, NULL, NULL)) {
      fprintf(stderr, "mini-cef-helper: cef_initialize failed\n");
      return 3;
    }
    STATS_MARK_ONCE(g_marks.initialized, "initialized");

    send_event_json(@{@"event": @"ready"});
    STATS_MARK_ONCE(g_marks.ready, "ready");

    pthread_t th;
    pthread_create(&th, NULL, ctl_reader_thread, NULL);
    pthread_detach(th);

    p_cef_run_message_loop();
    p_cef_shutdown();
    if (g_key_tab) {
      free(g_key_tab);
      g_key_tab = NULL;
    }
    if (g_cef_dl) dlclose(g_cef_dl);
    return 0;
  }
}
