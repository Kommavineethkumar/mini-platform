// CEF loans the accelerated buffer only for the duration of OnAcceleratedPaint.
// A Mach send right retains storage, not its pixels. The renderer can write
// the next viewport into that storage while the old one is still on screen.
// Publish only an independent, fully copied surface, including on allocation
// or lock failures (the receiver keeps its previous image on a dropped paint).
#pragma once

#ifdef __APPLE__
static IOSurfaceRef mini_new_surface(size_t width, size_t height, uint32_t format) {
  return IOSurfaceCreate((__bridge CFDictionaryRef)@{
    (__bridge NSString *)kIOSurfaceWidth: @(width),
    (__bridge NSString *)kIOSurfaceHeight: @(height),
    (__bridge NSString *)kIOSurfaceBytesPerElement: @4,
    (__bridge NSString *)kIOSurfacePixelFormat: @(format)
  });
}
#endif

static IOSurfaceRef mini_snapshot(IOSurfaceRef source) {
  const size_t width = IOSurfaceGetWidth(source);
  const size_t height = IOSurfaceGetHeight(source);
  const size_t bpp = IOSurfaceGetBytesPerElement(source);
  if (!width || !height || bpp != 4 || IOSurfaceGetPlaneCount(source) != 0 ||
      width > SIZE_MAX / bpp) return NULL;
  const size_t bytes = width * bpp;
  const size_t input_stride = IOSurfaceGetBytesPerRow(source);
  if (input_stride < bytes || height > IOSurfaceGetAllocSize(source) / input_stride) return NULL;

  IOSurfaceRef copy = mini_new_surface(width, height, IOSurfaceGetPixelFormat(source));
  if (!copy) return NULL;
  const size_t output_stride = IOSurfaceGetBytesPerRow(copy);
  if (output_stride < bytes || height > IOSurfaceGetAllocSize(copy) / output_stride ||
      IOSurfaceLock(source, kIOSurfaceLockReadOnly, NULL) != 0) {
    CFRelease(copy);
    return NULL;
  }
  int ok = 0;
  if (IOSurfaceLock(copy, 0, NULL) == 0) {
    const uint8_t *src = IOSurfaceGetBaseAddress(source);
    uint8_t *dst = IOSurfaceGetBaseAddress(copy);
    if (src && dst) {
      if (input_stride == bytes && output_stride == bytes) {
        memcpy(dst, src, bytes * height);
      } else {
        for (size_t y = 0; y < height; ++y)
          memcpy(dst + y * output_stride, src + y * input_stride, bytes);
      }
      ok = 1;
    }
    if (IOSurfaceUnlock(copy, 0, NULL) != 0) ok = 0;
  }
  if (IOSurfaceUnlock(source, kIOSurfaceLockReadOnly, NULL) != 0) ok = 0;
  if (!ok) {
    CFRelease(copy);
    return NULL;
  }
  return copy;
}
