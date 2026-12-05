// PolyForge DSL lexer.
#pragma once

#include <string>
#include <vector>

namespace pf {

struct Token {
  enum Kind {
    End, Num, Ident, LParen, RParen, Comma, Plus, Minus, Star, Slash,
    Assign, Newline, Semicolon, EQ, LT, GT
  };
  Kind kind = End;
  std::string text;
  double num = 0.0;
};

std::vector<Token> lex(const std::string& src);

}  // namespace pf