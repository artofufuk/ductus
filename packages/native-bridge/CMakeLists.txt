cmake_minimum_required(VERSION 3.20)
project(ductus_native_bridge VERSION 0.1.0 LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

option(DUCTUS_WITH_GLYPHOMETRY "Link against installed artofufuk/glyphometry C++20 library" OFF)
option(DUCTUS_WITH_ILLUSTRATOR_SDK "Build native Adobe Illustrator C++ SDK plugin (.aip)" OFF)

add_library(ductus_bridge STATIC
  src/bridge.cpp
)

target_include_directories(ductus_bridge
  PUBLIC
    $<BUILD_INTERFACE:${CMAKE_CURRENT_SOURCE_DIR}/include>
)

if(DUCTUS_WITH_GLYPHOMETRY)
  find_package(glyphometry 0.37 CONFIG REQUIRED COMPONENTS core)
  target_link_libraries(ductus_bridge PUBLIC glyphometry::glyphometry)
  target_compile_definitions(ductus_bridge PUBLIC DUCTUS_HAS_GLYPHOMETRY=1)
endif()

if(DUCTUS_WITH_ILLUSTRATOR_SDK)
  if(NOT DEFINED ILLUSTRATOR_SDK_DIR)
    message(FATAL_ERROR "Set -DILLUSTRATOR_SDK_DIR=/path/to/AdobeIllustratorSDK when DUCTUS_WITH_ILLUSTRATOR_SDK=ON")
  endif()
  target_include_directories(ductus_bridge PRIVATE
    "${ILLUSTRATOR_SDK_DIR}/illustratorapi/illustrator"
    "${ILLUSTRATOR_SDK_DIR}/illustratorapi/pica_sp"
  )
  target_compile_definitions(ductus_bridge PUBLIC DUCTUS_HAS_ILLUSTRATOR_SDK=1)
endif()
