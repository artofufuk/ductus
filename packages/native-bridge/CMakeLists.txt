cmake_minimum_required(VERSION 3.20)
project(glyphometry_studio_native_bridge VERSION 0.1.0 LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

option(GS_WITH_GLYPHOMETRY "Link against installed artofufuk/glyphometry C++20 library" OFF)
option(GS_WITH_ILLUSTRATOR_SDK "Build native Adobe Illustrator C++ SDK plugin (.aip)" OFF)

add_library(glyphometry_studio_bridge STATIC
  src/bridge.cpp
)

target_include_directories(glyphometry_studio_bridge
  PUBLIC
    $<BUILD_INTERFACE:${CMAKE_CURRENT_SOURCE_DIR}/include>
)

if(GS_WITH_GLYPHOMETRY)
  find_package(glyphometry 0.37 CONFIG REQUIRED COMPONENTS core)
  target_link_libraries(glyphometry_studio_bridge PUBLIC glyphometry::glyphometry)
  target_compile_definitions(glyphometry_studio_bridge PUBLIC GS_HAS_GLYPHOMETRY=1)
endif()

if(GS_WITH_ILLUSTRATOR_SDK)
  if(NOT DEFINED ILLUSTRATOR_SDK_DIR)
    message(FATAL_ERROR "Set -DILLUSTRATOR_SDK_DIR=/path/to/AdobeIllustratorSDK when GS_WITH_ILLUSTRATOR_SDK=ON")
  endif()
  target_include_directories(glyphometry_studio_bridge PRIVATE
    "${ILLUSTRATOR_SDK_DIR}/illustratorapi/illustrator"
    "${ILLUSTRATOR_SDK_DIR}/illustratorapi/pica_sp"
  )
  target_compile_definitions(glyphometry_studio_bridge PUBLIC GS_HAS_ILLUSTRATOR_SDK=1)
endif()
