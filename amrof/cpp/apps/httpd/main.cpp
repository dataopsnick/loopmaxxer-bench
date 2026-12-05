// polyforge-httpd — minimal zero-dependency HTTP/1.1 microservice.
#include <cstdio>
#include <cstring>
#include <string>

#include <arpa/inet.h>
#include <netinet/in.h>
#include <sys/socket.h>
#include <unistd.h>

#include "polyforge/core/scene.hpp"
#include "polyforge/script/evaluator.hpp"
#include "polyforge/script/grammar.hpp"

using namespace pf;

namespace {

std::string json_escape(const std::string& s) {
  std::string o;
  for (char c : s)
    if (c == '"') o += "\\\"";
    else if (c == '\\') o += "\\\\";
    else o += c;
  return o;
}

void respond(int fd, int code, const std::string& body, const std::string& ctype) {
  std::string hdr = "HTTP/1.1 " + std::to_string(code) + " OK\r\n"
                    "Content-Type: " + ctype + "\r\n"
                    "Content-Length: " + std::to_string(body.size()) + "\r\n"
                    "Connection: close\r\n\r\n";
  std::string resp = hdr + body;
  ::send(fd, resp.data(), resp.size(), 0);
}

}  // namespace

int main(int argc, char** argv) {
  int port = argc > 1 ? std::stoi(argv[1]) : 8080;
  int srv = ::socket(AF_INET, SOCK_STREAM, 0);
  if (srv < 0) return 1;
  int reuse = 1;
  setsockopt(srv, SOL_SOCKET, SO_REUSEADDR, &reuse, sizeof(reuse));
  sockaddr_in addr{};
  addr.sin_family = AF_INET;
  addr.sin_addr.s_addr = INADDR_ANY;
  addr.sin_port = htons(static_cast<uint16_t>(port));
  if (::bind(srv, reinterpret_cast<sockaddr*>(&addr), sizeof(addr)) < 0) return 1;
  if (::listen(srv, 16) < 0) return 1;

  for (;;) {
    int c = ::accept(srv, nullptr, nullptr);
    if (c < 0) continue;
    char buf[65536];
    ssize_t n = ::recv(c, buf, sizeof(buf) - 1, 0);
    if (n <= 0) { ::close(c); continue; }
    buf[n] = 0;
    std::string req(buf, static_cast<size_t>(n));
    std::string method = req.substr(0, req.find(' '));
    std::string path = req.substr(req.find(' ') + 1);
    path = path.substr(0, path.find(' '));

    if (method == "GET" && path == "/health") {
      respond(c, 200, "{\"status\":\"ok\",\"version\":\"0.1.0\"}", "application/json");
    } else if (method == "GET" && path.rfind("/grammar", 0) == 0) {
      respond(c, 200, grammar_reference(""), "text/plain");
    } else if (method == "POST" && path == "/v1/build") {
      size_t bodyoff = req.find("\r\n\r\n");
      std::string body = bodyoff == std::string::npos ? "" : req.substr(bodyoff + 4);
      Scene scene;
      EvalResult r = evaluate_scene(scene, body);
      std::string result = r.ok ? scene.summary() : r.error;
      respond(c, r.ok ? 200 : 400,
              "{\"ok\":" + std::string(r.ok ? "true" : "false") +
                  ",\"summary\":\"" + json_escape(result) + "\"}",
              "application/json");
    } else {
      respond(c, 404, "not found", "text/plain");
    }
    ::close(c);
  }
  return 0;
}