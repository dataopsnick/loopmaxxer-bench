// polyforge-mcp — minimal JSON-RPC 2.0 stdio server.
#include <iostream>
#include <string>

#include "polyforge/core/scene.hpp"
#include "polyforge/script/evaluator.hpp"

using namespace pf;

int main() {
  Scene scene;
  std::string line;
  while (std::getline(std::cin, line)) {
    if (line.empty()) continue;
    std::string response;
    if (line.find("\"initialize\"") != std::string::npos) {
      response =
          "{\"jsonrpc\":\"2.0\",\"id\":0,\"result\":{\"protocolVersion\":\"2024-11-05\","
          "\"capabilities\":{\"tools\":{}}}}";
    } else if (line.find("tools/list") != std::string::npos) {
      response =
          "{\"jsonrpc\":\"2.0\",\"id\":0,\"result\":{\"tools\":["
          "{\"name\":\"build\",\"description\":\"Evaluate a modeling script\"},"
          "{\"name\":\"query\",\"description\":\"Return scene summary\"},"
          "{\"name\":\"write\",\"description\":\"Export a part\"}]}}";
    } else if (line.find("tools/call") != std::string::npos) {
      std::string script;
      size_t p = line.find("\"script\"");
      if (p != std::string::npos) {
        p = line.find(":", p);
        p = line.find('"', p + 1);
        if (p != std::string::npos) {
          ++p;
          size_t q = line.find('"', p);
          script = line.substr(p, q - p);
        }
      }
      EvalResult r = evaluate_scene(scene, script);
      std::string text = r.ok ? scene.summary() : r.error;
      response =
          "{\"jsonrpc\":\"2.0\",\"id\":0,\"result\":{\"content\":[{\"type\":\"text\",\"text\":\"" +
          text + "\"}]}}";
    } else {
      response = "{\"jsonrpc\":\"2.0\",\"id\":0,\"result\":{}}";
    }
    std::cout << response << "\n" << std::flush;
  }
  return 0;
}