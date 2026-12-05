// Clean-room authored language reference (original text).
#pragma once

#include <string>

namespace pf {

// Empty topic returns the general reference; otherwise a topic-specific page.
std::string grammar_reference(const std::string& topic);

}  // namespace pf