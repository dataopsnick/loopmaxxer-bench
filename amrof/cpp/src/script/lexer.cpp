#include "polyforge/script/lexer.hpp"

#include <cctype>
#include <cstdlib>

namespace pf {

std::vector<Token> lex(const std::string& src) {
  std::vector<Token> out;
  size_t i = 0;
  const size_t n = src.size();
  while (i < n) {
    char c = src[i];
    if (c == ' ' || c == '\t' || c == '\r') { ++i; continue; }
    if (c == '\n') { out.push_back({Token::Newline, "\n"}); ++i; continue; }
    if (c == '#') { while (i < n && src[i] != '\n') ++i; continue; }
    if (c == ';') { out.push_back({Token::Semicolon, ";"}); ++i; continue; }
    if (c == '(') { out.push_back({Token::LParen, "("}); ++i; continue; }
    if (c == ')') { out.push_back({Token::RParen, ")"}); ++i; continue; }
    if (c == ',') { out.push_back({Token::Comma, ","}); ++i; continue; }
    if (c == '+') { out.push_back({Token::Plus, "+"}); ++i; continue; }
    if (c == '-') { out.push_back({Token::Minus, "-"}); ++i; continue; }
    if (c == '*') { out.push_back({Token::Star, "*"}); ++i; continue; }
    if (c == '/') { out.push_back({Token::Slash, "/"}); ++i; continue; }
    if (c == '=') { out.push_back({Token::Assign, "="}); ++i; continue; }
    if (c == '<') { out.push_back({Token::LT, "<"}); ++i; continue; }
    if (c == '>') { out.push_back({Token::GT, ">"}); ++i; continue; }
    if (std::isdigit(static_cast<unsigned char>(c)) || c == '.') {
      size_t s = i;
      while (i < n && (std::isdigit(static_cast<unsigned char>(src[i])) || src[i] == '.' ||
                       src[i] == 'e' || src[i] == 'E' || src[i] == '-' || src[i] == '+'))
        ++i;
      std::string t = src.substr(s, i - s);
      double d = std::strtod(t.c_str(), nullptr);
      out.push_back({Token::Num, t, d});
      continue;
    }
    if (std::isalpha(static_cast<unsigned char>(c)) || c == '_') {
      size_t s = i;
      while (i < n && (std::isalnum(static_cast<unsigned char>(src[i])) || src[i] == '_')) ++i;
      out.push_back({Token::Ident, src.substr(s, i - s)});
      continue;
    }
    ++i;  // skip unknown
  }
  out.push_back({Token::End, ""});
  return out;
}

}  // namespace pf