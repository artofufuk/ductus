cmake_minimum_required(VERSION 3.20)
project(ductus_native_bridge VERSION 0.2.0 LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

option(DUCTUS_WITH_GLYPHOMETRY "Check the node layout against an installed glyphometry" OFF)
option(DUCTUS_BRIDGE_TESTS "Build the bridge tests" ON)

add_library(ductus_bridge STATIC
  src/bridge.cpp
)

target_include_directories(ductus_bridge
  PUBLIC
    $<BUILD_INTERFACE:${CMAKE_CURRENT_SOURCE_DIR}/include>
)

if(CMAKE_CXX_COMPILER_ID MATCHES "Clang|GNU")
  target_compile_options(ductus_bridge PRIVATE -Wall -Wextra -Wpedantic -Wshadow -Wconversion -Werror)
elseif(MSVC)
  target_compile_options(ductus_bridge PRIVATE /W4 /WX)
endif()

if(DUCTUS_BRIDGE_TESTS)
  enable_testing()
  add_executable(ductus_bridge_tests tests/bridge_tests.cpp)
  target_link_libraries(ductus_bridge_tests PRIVATE ductus_bridge)
  if(DUCTUS_WITH_GLYPHOMETRY)
    find_package(glyphometry 0.37 CONFIG REQUIRED COMPONENTS core)
    target_link_libraries(ductus_bridge_tests PRIVATE glyphometry::glyphometry)
    target_compile_definitions(ductus_bridge_tests PRIVATE DUCTUS_HAS_GLYPHOMETRY=1)
  endif()
  add_test(NAME ductus_bridge_tests COMMAND ductus_bridge_tests)
endif()
