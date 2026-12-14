// From this directory:
// macOS: clang -x objective-c -fobjc-arc -framework Cocoa -framework IOSurface cef_snapshot.c -o /tmp/cef-test
// Linux: cc -std=c11 -Wall -Wextra -Werror cef_snapshot.c -o /tmp/cef-test
#include <assert.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>

#ifdef __APPLE__
#import <Cocoa/Cocoa.h>
#import <mach/mach.h>
#import <IOSurface/IOSurface.h>
#else
// Deliberately give the input and output different row alignments.
typedef struct {
  size_t width, height, stride;
  uint32_t format;
  int locked;
  uint8_t pixels[];
} *IOSurfaceRef;
#define IOSurfaceGetWidth(s) ((s)->width)
#define IOSurfaceGetHeight(s) ((s)->height)
#define IOSurfaceGetBytesPerElement(s) 4
#define IOSurfaceGetPlaneCount(s) 0
#define IOSurfaceGetBytesPerRow(s) ((s)->stride)
#define IOSurfaceGetAllocSize(s) ((s)->stride * (s)->height)
#define IOSurfaceGetPixelFormat(s) ((s)->format)
#define IOSurfaceGetBaseAddress(s) ((s)->pixels)
#define kIOSurfaceLockReadOnly 1
#define IOSurfaceLock(s, flags, seed) ((s)->locked++ != 0)
#define IOSurfaceUnlock(s, flags, seed) (--(s)->locked)
static int fail, padding, live;
static IOSurfaceRef mini_new_surface(size_t w, size_t h, uint32_t format) {
  if (fail == 1) return NULL;
  size_t stride = 4 * w + padding;
  IOSurfaceRef s = calloc(1, sizeof(*s) + stride * h);
  assert(s);
  ++live;
  s->width = w;
  s->height = h;
  s->format = format;
  s->stride = stride;
  s->locked = fail == 2;
  return s;
}
static void CFRelease(IOSurfaceRef s) { --live; free(s); }
#endif
#include "../src/engines/cef_snapshot.h"

static void check(size_t w, size_t h) {
  IOSurfaceRef src = mini_new_surface(w, h, 0x42475241); // BGRA
  assert(src && IOSurfaceLock(src, 0, NULL) == 0);
  uint8_t *pixels = IOSurfaceGetBaseAddress(src);
  for (size_t y = 0; y < h; ++y)
    memset(pixels + y * IOSurfaceGetBytesPerRow(src), y % 251, 4 * w);
  assert(IOSurfaceUnlock(src, 0, NULL) == 0);
#ifndef __APPLE__
  padding = padding ? 0 : 64;
  for (fail = 1; fail <= 2; ++fail) {
    assert(!mini_snapshot(src));
    assert(!src->locked && live == 1);
  }
  fail = 0;
#endif
  IOSurfaceRef held = mini_snapshot(src);
  assert(held && held != src);
#ifdef __APPLE__
  mach_port_t port = IOSurfaceCreateMachPort(held);
  CFRelease(held);
  held = IOSurfaceLookupFromMachPort(port);
  mach_port_deallocate(mach_task_self(), port);
  assert(held);
#endif
  // Reuse the borrowed frame for a white viewport before the receiver paints.
  assert(IOSurfaceLock(src, 0, NULL) == 0);
  memset(IOSurfaceGetBaseAddress(src), 255, IOSurfaceGetAllocSize(src));
  assert(IOSurfaceUnlock(src, 0, NULL) == 0);
  CFRelease(src);
  assert(IOSurfaceLock(held, kIOSurfaceLockReadOnly, NULL) == 0);
  pixels = IOSurfaceGetBaseAddress(held);
  for (size_t y = 0; y < h; ++y)
    for (size_t x = 0; x < 4 * w; ++x)
      assert(pixels[y * IOSurfaceGetBytesPerRow(held) + x] == y % 251);
  assert(IOSurfaceUnlock(held, kIOSurfaceLockReadOnly, NULL) == 0);
  CFRelease(held);
#ifndef __APPLE__
  assert(!live);
#endif
}

int main(void) {
  for (size_t i = 0; i < 1024; ++i) check(100 + i % 177, 37);
  check(2514, 2150);
  check(3150, 2150);
}
