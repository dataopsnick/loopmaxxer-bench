cmake_minimum_required(VERSION 3.24)
project(polyforge VERSION 0.1.0 LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

if(NOT CMAKE_BUILD_TYPE)
  set(CMAKE_BUILD_TYPE Release)
endif()

option(POLYFORGE_BUILD_TESTS "Build unit tests" ON)
option(POLYFORGE_BUILD_CLI "Build polyforge CLI" ON)
option(POLYFORGE_BUILD_MCP "Build polyforge-mcp stdio server" ON)
option(POLYFORGE_BUILD_HTTPD "Build polyforge-httpd microservice" ON)

# Clean-room toolchain gates (no RTTI; C++20 standard library only).
add_compile_options(-fno-rtti)

# CI-grade warning set. -Werror is intentionally gateable so development can
# iterate; enable it in release validation via POLYFORGE_WERROR.
option(POLYFORGE_WERROR "Promote warnings to errors" OFF)
set(POLYFORGE_WARNINGS -Wall -Wextra -Wpedantic -Wshadow -Wconversion)
if(POLYFORGE_WERROR)
  list(APPEND POLYFORGE_WARNINGS -Werror)
endif()

function(polyforge_apply_warnings target)
  target_compile_options(${target} PRIVATE ${POLYFORGE_WARNINGS})
endfunction()

add_library(polyforge_core STATIC
  src/core/mesh_ops.cpp
  src/core/primitives.cpp
  src/core/bvh.cpp
  src/core/csg.cpp
  src/core/modifiers.cpp
  src/core/remesh.cpp
  src/core/uv.cpp
  src/core/features.cpp
  src/core/render.cpp
  src/core/png.cpp
  src/core/exporters.cpp
  src/core/importers.cpp
  src/core/scene.cpp
)
target_include_directories(polyforge_core PUBLIC ${CMAKE_CURRENT_SOURCE_DIR}/include)
polyforge_apply_warnings(polyforge_core)

add_library(polyforge_script STATIC
  src/script/lexer.cpp
  src/script/parser.cpp
  src/script/evaluator.cpp
  src/script/grammar.cpp
)
target_include_directories(polyforge_script PUBLIC ${CMAKE_CURRENT_SOURCE_DIR}/include)
target_link_libraries(polyforge_script PUBLIC polyforge_core)
polyforge_apply_warnings(polyforge_script)

if(POLYFORGE_BUILD_CLI)
  add_executable(polyforge apps/cli/main.cpp)
  target_link_libraries(polyforge PRIVATE polyforge_script polyforge_core)
  polyforge_apply_warnings(polyforge)
endif()

if(POLYFORGE_BUILD_MCP)
  add_executable(polyforge-mcp apps/mcp/main.cpp)
  target_link_libraries(polyforge-mcp PRIVATE polyforge_script polyforge_core)
  polyforge_apply_warnings(polyforge-mcp)
endif()

if(POLYFORGE_BUILD_HTTPD)
  add_executable(polyforge-httpd apps/httpd/main.cpp)
  target_link_libraries(polyforge-httpd PRIVATE polyforge_script polyforge_core)
  polyforge_apply_warnings(polyforge-httpd)
endif()

if(POLYFORGE_BUILD_TESTS)
  enable_testing()
  add_subdirectory(tests)
endif()