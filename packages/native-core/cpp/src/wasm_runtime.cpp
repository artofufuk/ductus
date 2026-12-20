// Minimal runtime for the freestanding wasm32 build: a scratch region at the
// start of the heap that JavaScript reuses for every call, and the memory
// intrinsics the compiler may emit for struct copies. Not part of native builds.
#if !defined(__wasm__)
#error "wasm_runtime.cpp is only built for wasm32"
#endif

#include <stddef.h>
#include <stdint.h>

extern "C" {

extern unsigned char __heap_base;

// Returns a 16-byte aligned scratch region of at least `bytes` bytes, growing
// linear memory when needed, or 0 when the memory cannot grow. Every call
// returns the same base address; growing detaches JavaScript views of memory.
__attribute__((export_name("dt_scratch"))) uint8_t* dt_scratch(uint32_t bytes) {
  const uintptr_t base = (reinterpret_cast<uintptr_t>(&__heap_base) + 15u) & ~static_cast<uintptr_t>(15u);
  const uint64_t needed = static_cast<uint64_t>(base) + bytes;
  if (needed > 0xffffffffull) return nullptr;
  const uint64_t have = static_cast<uint64_t>(__builtin_wasm_memory_size(0)) * 65536u;
  if (needed > have) {
    const uint64_t pages = (needed - have + 65535u) / 65536u;
    if (__builtin_wasm_memory_grow(0, static_cast<size_t>(pages)) == static_cast<size_t>(-1)) return nullptr;
  }
  return reinterpret_cast<uint8_t*>(base);
}

void* memcpy(void* dst, const void* src, size_t n) {
  auto* d = static_cast<unsigned char*>(dst);
  const auto* s = static_cast<const unsigned char*>(src);
  while (n--) *d++ = *s++;
  return dst;
}

void* memmove(void* dst, const void* src, size_t n) {
  auto* d = static_cast<unsigned char*>(dst);
  const auto* s = static_cast<const unsigned char*>(src);
  if (d < s) {
    while (n--) *d++ = *s++;
  } else {
    d += n;
    s += n;
    while (n--) *--d = *--s;
  }
  return dst;
}

void* memset(void* dst, int value, size_t n) {
  auto* d = static_cast<unsigned char*>(dst);
  while (n--) *d++ = static_cast<unsigned char>(value);
  return dst;
}

}  // extern "C"
