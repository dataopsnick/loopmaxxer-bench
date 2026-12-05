add_executable(test_phase1 test_phase1.cpp)
target_link_libraries(test_phase1 PRIVATE polyforge_core)
add_test(NAME phase1 COMMAND test_phase1)

add_executable(test_phase2 test_phase2.cpp)
target_link_libraries(test_phase2 PRIVATE polyforge_core polyforge_script)
add_test(NAME phase2 COMMAND test_phase2)