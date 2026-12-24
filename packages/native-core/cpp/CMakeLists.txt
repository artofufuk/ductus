cmake_minimum_required(VERSION 3.20)
project(ductus_native_core VERSION 0.2.0 LANGUAGES CXX)

# Native build of the kernels that @ductus/native-core also ships as wasm32.
# Used for unit and randomized tests, sanitizers and native hosts.

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

option(DUCTUS_CORE_TESTS "Build the native-core tests" ON)
option(DUCTUS_CORE_SANITIZE "Build with AddressSanitizer and UndefinedBehaviorSanitizer" OFF)

# Before the targets: they take the options that are set when they are added.
if(DUCTUS_CORE_SANITIZE)
  add_compile_options(-fsanitize=address,undefined -fno-sanitize-recover=all -fno-omit-frame-pointer)
  add_link_options(-fsanitize=address,undefined)
endif()

add_library(ductus_core STATIC
  src/truetype.cpp
  src/geometry.cpp
  src/intersections.cpp
  src/cff.cpp
  src/variation.cpp
)
add_library(ductus::core ALIAS ductus_core)
target_include_directories(ductus_core PUBLIC
  $<BUILD_INTERFACE:${CMAKE_CURRENT_SOURCE_DIR}/include>
  $<INSTALL_INTERFACE:include>)

# The kernels must round exactly like the TypeScript reference: no fused
# multiply-add (Apple clang contracts by default on arm64) and no fast-math.
if(CMAKE_CXX_COMPILER_ID MATCHES "Clang|GNU")
  target_compile_options(ductus_core PRIVATE -ffp-contract=off -fno-fast-math
    -fno-exceptions -fno-rtti -Wall -Wextra -Wpedantic -Wshadow -Wconversion -Wsign-conversion
    -Wold-style-cast -Wcast-align -Wcast-qual -Wdouble-promotion -Wimplicit-fallthrough
    -Wnull-dereference -Wundef -Werror)
elseif(MSVC)
  target_compile_options(ductus_core PRIVATE /fp:precise /W4 /WX)
endif()

if(DUCTUS_CORE_TESTS)
  enable_testing()
  add_executable(ductus_core_tests tests/core_tests.cpp)
  target_link_libraries(ductus_core_tests PRIVATE ductus_core)
  if(CMAKE_CXX_COMPILER_ID MATCHES "Clang|GNU")
    target_compile_options(ductus_core_tests PRIVATE -ffp-contract=off -Wall -Wextra)
  endif()
  add_test(NAME ductus_core_tests COMMAND ductus_core_tests)
endif()
