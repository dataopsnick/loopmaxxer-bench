// SmallVec<T,N>: inline-buffer vector that avoids heap allocation until size > N.
// Handles both trivially copyable and non-trivial (e.g. std::string) element types.
#pragma once

#include <cstddef>
#include <cstdint>
#include <initializer_list>
#include <new>
#include <utility>

namespace pf {

template <typename T, std::size_t N>
class SmallVec {
 public:
  using value_type = T;

  SmallVec() = default;
  SmallVec(std::initializer_list<T> il) { for (const auto& v : il) push_back(v); }
  SmallVec(const SmallVec& o) { for (std::size_t i = 0; i < o.size_; ++i) push_back(o[i]); }
  SmallVec& operator=(const SmallVec& o) {
    if (this == &o) return *this;
    clear();
    for (std::size_t i = 0; i < o.size_; ++i) push_back(o[i]);
    return *this;
  }
  SmallVec(SmallVec&& o) noexcept { *this = std::move(o); }
  SmallVec& operator=(SmallVec&& o) noexcept {
    if (this == &o) return *this;
    clear();
    for (std::size_t i = 0; i < o.size_; ++i) push_back(std::move(o[i]));
    o.clear();
    return *this;
  }
  ~SmallVec() { clear(); }

  T* begin() { return data(); }
  T* end() { return data() + size_; }
  const T* begin() const { return data(); }
  const T* end() const { return data() + size_; }

  std::size_t size() const { return size_; }
  std::size_t capacity() const { return cap_; }
  bool empty() const { return size_ == 0; }

  T* data() { return heap_ ? heap_ : inl(); }
  const T* data() const { return heap_ ? heap_ : inl(); }

  T& operator[](std::size_t i) { return data()[i]; }
  const T& operator[](std::size_t i) const { return data()[i]; }
  T& back() { return data()[size_ - 1]; }
  const T& back() const { return data()[size_ - 1]; }

  void push_back(const T& v) { reserve(size_ + 1); new (data() + size_) T(v); ++size_; }
  void push_back(T&& v) {
    reserve(size_ + 1);
    new (data() + size_) T(std::move(v));
    ++size_;
  }
  void pop_back() { if (size_) { data()[size_ - 1].~T(); --size_; } }

  void clear() {
    for (std::size_t i = 0; i < size_; ++i) data()[i].~T();
    if (heap_) { ::operator delete(heap_); heap_ = nullptr; }
    size_ = 0;
    cap_ = N;
  }

  void reserve(std::size_t n) {
    if (n <= cap_) return;
    std::size_t nc = cap_ ? cap_ : N;
    while (nc < n) nc *= 2;
    T* nh = static_cast<T*>(::operator new(nc * sizeof(T)));
    for (std::size_t i = 0; i < size_; ++i) new (nh + i) T(std::move(data()[i]));
    for (std::size_t i = 0; i < size_; ++i) data()[i].~T();
    if (heap_) ::operator delete(heap_);
    heap_ = nh;
    cap_ = nc;
  }

  void resize(std::size_t n, const T& v = T{}) {
    if (n < size_) {
      for (std::size_t i = n; i < size_; ++i) data()[i].~T();
      size_ = n;
      return;
    }
    reserve(n);
    for (std::size_t i = size_; i < n; ++i) new (data() + i) T(v);
    size_ = n;
  }

  void erase(std::size_t i) {
    if (i >= size_) return;
    for (std::size_t k = i + 1; k < size_; ++k) data()[k - 1] = std::move(data()[k]);
    data()[size_ - 1].~T();
    --size_;
  }

 private:
  T* inl() { return reinterpret_cast<T*>(&inl_raw_[0]); }
  const T* inl() const { return reinterpret_cast<const T*>(&inl_raw_[0]); }

  alignas(T) unsigned char inl_raw_[N * sizeof(T)]{};
  T* heap_ = nullptr;
  std::size_t size_ = 0;
  std::size_t cap_ = N;
};

}  // namespace pf