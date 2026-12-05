(module
  ;; AMROF PolyForge3D High-Performance IEEE-754 f64 Geometry Kernel (WebAssembly)
  ;; Linear memory: 64 pages (4 MiB) initial, 1024 pages (64 MiB) max (<68 MiB budget)
  (memory (export "memory") 64 1024)

  ;; Bump allocator state (starts at 4096 to keep page 0 scratch safe)
  (global $heap_base (mut i32) (i32.const 4096))
  (global $heap_ptr  (mut i32) (i32.const 4096))

  ;; Kernel version: 100 = 1.0.0
  (func (export "pf_kernel_version") (result i32)
    (i32.const 100)
  )

  ;; Reset linear scratch heap
  (func (export "pf_reset_heap")
    (global.set $heap_ptr (global.get $heap_base))
  )

  ;; Current allocated heap bytes
  (func (export "pf_heap_used") (result i32)
    (i32.sub (global.get $heap_ptr) (global.get $heap_base))
  )

  ;; 8-byte aligned allocator (grows memory automatically if needed)
  (func (export "pf_alloc") (param $size i32) (result i32)
    (local $aligned i32)
    (local $ptr i32)
    (local $end i32)
    (local $mem_bytes i32)
    (local $pages_needed i32)
    (local.set $aligned (i32.and (i32.add (local.get $size) (i32.const 7)) (i32.const -8)))
    (local.set $ptr (global.get $heap_ptr))
    (local.set $end (i32.add (local.get $ptr) (local.get $aligned)))
    (local.set $mem_bytes (i32.shl (memory.size) (i32.const 16)))
    (if (i32.gt_u (local.get $end) (local.get $mem_bytes))
      (then
        (local.set $pages_needed
          (i32.add
            (i32.shr_u (i32.sub (local.get $end) (local.get $mem_bytes)) (i32.const 16))
            (i32.const 2)
          )
        )
        (if (i32.eq (memory.grow (local.get $pages_needed)) (i32.const -1))
          (then (return (i32.const 0)))
        )
      )
    )
    (global.set $heap_ptr (local.get $end))
    (local.get $ptr)
  )

  ;; No-op dealloc for bump arena (use pf_reset_heap per kernel call)
  (func (export "pf_dealloc") (param $ptr i32) (param $size i32)
    (nop)
  )

  ;; Pure WASM f64 sine with range reduction to [-pi, pi] and 11th-order Taylor polynomial
  (func $sin_f64 (param $x f64) (result f64)
    (local $two_pi f64)
    (local $pi f64)
    (local $k f64)
    (local $r f64)
    (local $r2 f64)
    (local $term f64)
    (local $sum f64)
    (local.set $pi (f64.const 3.14159265358979323846))
    (local.set $two_pi (f64.const 6.28318530717958647692))
    (local.set $k (f64.nearest (f64.div (local.get $x) (local.get $two_pi))))
    (local.set $r (f64.sub (local.get $x) (f64.mul (local.get $k) (local.get $two_pi))))
    ;; Fold [-pi, pi] into [-pi/2, pi/2] for ultra-high precision
    (if (f64.gt (local.get $r) (f64.const 1.5707963267948966))
      (then (local.set $r (f64.sub (local.get $pi) (local.get $r))))
    )
    (if (f64.lt (local.get $r) (f64.const -1.5707963267948966))
      (then (local.set $r (f64.sub (f64.neg (local.get $pi)) (local.get $r))))
    )
    (local.set $r2 (f64.mul (local.get $r) (local.get $r)))
    ;; Horner's form for r - r^3/6 + r^5/120 - r^7/5040 + r^9/362880 - r^11/39916800 + r^13/6227020800
    (local.set $sum (f64.const 1.6059043836821613e-10))
    (local.set $sum (f64.add (f64.const -2.505210838544172e-8) (f64.mul (local.get $sum) (local.get $r2))))
    (local.set $sum (f64.add (f64.const 2.7557319223985893e-6) (f64.mul (local.get $sum) (local.get $r2))))
    (local.set $sum (f64.add (f64.const -0.0001984126984126984) (f64.mul (local.get $sum) (local.get $r2))))
    (local.set $sum (f64.add (f64.const 0.008333333333333333) (f64.mul (local.get $sum) (local.get $r2))))
    (local.set $sum (f64.add (f64.const -0.16666666666666666) (f64.mul (local.get $sum) (local.get $r2))))
    (local.set $sum (f64.add (f64.const 1.0) (f64.mul (local.get $sum) (local.get $r2))))
    (f64.mul (local.get $r) (local.get $sum))
  )

  ;; Pure WASM f64 cosine via sin(x + pi/2)
  (func $cos_f64 (param $x f64) (result f64)
    (call $sin_f64 (f64.add (local.get $x) (f64.const 1.5707963267948966)))
  )

  ;; ============================================================================
  ;; 1. Origin-Shifted Signed Volume, Surface Area, AABB, Compactness, NaN/Degen
  ;; out_ptr[0..11]: [minX, minY, minZ, maxX, maxY, maxZ, vol, area, compact, nanCnt, degenCnt, 0]
  ;; ============================================================================
  (func (export "pf_mesh_invariants_f64")
    (param $verts_ptr i32) (param $num_verts i32)
    (param $tris_ptr i32)  (param $num_tris i32)
    (param $out_ptr i32)
    (local $i i32) (local $vp i32) (local $tp i32)
    (local $x f64) (local $y f64) (local $z f64)
    (local $minx f64) (local $miny f64) (local $minz f64)
    (local $maxx f64) (local $maxy f64) (local $maxz f64)
    (local $ox f64) (local $oy f64) (local $oz f64)
    (local $i0 i32) (local $i1 i32) (local $i2 i32)
    (local $p0 i32) (local $p1 i32) (local $p2 i32)
    (local $x0 f64) (local $y0 f64) (local $z0 f64)
    (local $x1 f64) (local $y1 f64) (local $z1 f64)
    (local $x2 f64) (local $y2 f64) (local $z2 f64)
    (local $ax f64) (local $ay f64) (local $az f64)
    (local $bx f64) (local $by f64) (local $bz f64)
    (local $cx f64) (local $cy f64) (local $cz f64)
    (local $e1x f64) (local $e1y f64) (local $e1z f64)
    (local $e2x f64) (local $e2y f64) (local $e2z f64)
    (local $crx f64) (local $cry f64) (local $crz f64)
    (local $area2 f64)
    (local $vol6 f64)
    (local $area_sum f64)
    (local $nan_cnt i32)
    (local $degen_cnt i32)
    (local $vol f64)
    (local $compact f64)

    (local.set $minx (f64.const 1e308))
    (local.set $miny (f64.const 1e308))
    (local.set $minz (f64.const 1e308))
    (local.set $maxx (f64.const -1e308))
    (local.set $maxy (f64.const -1e308))
    (local.set $maxz (f64.const -1e308))

    ;; Pass 1: AABB + NaN scan
    (local.set $i (i32.const 0))
    (block $break_v
      (loop $loop_v
        (br_if $break_v (i32.ge_u (local.get $i) (local.get $num_verts)))
        (local.set $vp (i32.add (local.get $verts_ptr) (i32.mul (local.get $i) (i32.const 24))))
        (local.set $x (f64.load (local.get $vp)))
        (local.set $y (f64.load offset=8 (local.get $vp)))
        (local.set $z (f64.load offset=16 (local.get $vp)))
        (if (i32.or (f64.ne (local.get $x) (local.get $x))
              (i32.or (f64.ne (local.get $y) (local.get $y)) (f64.ne (local.get $z) (local.get $z))))
          (then
            (local.set $nan_cnt (i32.add (local.get $nan_cnt) (i32.const 1)))
          )
          (else
            (if (f64.lt (local.get $x) (local.get $minx)) (then (local.set $minx (local.get $x))))
            (if (f64.lt (local.get $y) (local.get $miny)) (then (local.set $miny (local.get $y))))
            (if (f64.lt (local.get $z) (local.get $minz)) (then (local.set $minz (local.get $z))))
            (if (f64.gt (local.get $x) (local.get $maxx)) (then (local.set $maxx (local.get $x))))
            (if (f64.gt (local.get $y) (local.get $maxy)) (then (local.set $maxy (local.get $y))))
            (if (f64.gt (local.get $z) (local.get $maxz)) (then (local.set $maxz (local.get $z))))
          )
        )
        (local.set $i (i32.add (local.get $i) (i32.const 1)))
        (br $loop_v)
      )
    )

    (if (i32.eq (local.get $num_verts) (i32.const 0))
      (then
        (local.set $minx (f64.const 0)) (local.set $miny (f64.const 0)) (local.set $minz (f64.const 0))
        (local.set $maxx (f64.const 0)) (local.set $maxy (f64.const 0)) (local.set $maxz (f64.const 0))
      )
    )

    ;; Origin shift to bbox center
    (local.set $ox (f64.mul (f64.add (local.get $minx) (local.get $maxx)) (f64.const 0.5)))
    (local.set $oy (f64.mul (f64.add (local.get $miny) (local.get $maxy)) (f64.const 0.5)))
    (local.set $oz (f64.mul (f64.add (local.get $minz) (local.get $maxz)) (f64.const 0.5)))

    ;; Pass 2: Origin-shifted signed volume & surface area
    (local.set $i (i32.const 0))
    (block $break_t
      (loop $loop_t
        (br_if $break_t (i32.ge_u (local.get $i) (local.get $num_tris)))
        (local.set $tp (i32.add (local.get $tris_ptr) (i32.mul (local.get $i) (i32.const 12))))
        (local.set $i0 (i32.load (local.get $tp)))
        (local.set $i1 (i32.load offset=4 (local.get $tp)))
        (local.set $i2 (i32.load offset=8 (local.get $tp)))

        (local.set $p0 (i32.add (local.get $verts_ptr) (i32.mul (local.get $i0) (i32.const 24))))
        (local.set $p1 (i32.add (local.get $verts_ptr) (i32.mul (local.get $i1) (i32.const 24))))
        (local.set $p2 (i32.add (local.get $verts_ptr) (i32.mul (local.get $i2) (i32.const 24))))

        (local.set $x0 (f64.load (local.get $p0)))
        (local.set $y0 (f64.load offset=8 (local.get $p0)))
        (local.set $z0 (f64.load offset=16 (local.get $p0)))

        (local.set $x1 (f64.load (local.get $p1)))
        (local.set $y1 (f64.load offset=8 (local.get $p1)))
        (local.set $z1 (f64.load offset=16 (local.get $p1)))

        (local.set $x2 (f64.load (local.get $p2)))
        (local.set $y2 (f64.load offset=8 (local.get $p2)))
        (local.set $z2 (f64.load offset=16 (local.get $p2)))

        ;; Shifted coords a, b, c
        (local.set $ax (f64.sub (local.get $x0) (local.get $ox)))
        (local.set $ay (f64.sub (local.get $y0) (local.get $oy)))
        (local.set $az (f64.sub (local.get $z0) (local.get $oz)))

        (local.set $bx (f64.sub (local.get $x1) (local.get $ox)))
        (local.set $by (f64.sub (local.get $y1) (local.get $oy)))
        (local.set $bz (f64.sub (local.get $z1) (local.get $oz)))

        (local.set $cx (f64.sub (local.get $x2) (local.get $ox)))
        (local.set $cy (f64.sub (local.get $y2) (local.get $oy)))
        (local.set $cz (f64.sub (local.get $z2) (local.get $oz)))

        ;; vol6 += dot(a, cross(b, c))
        (local.set $vol6
          (f64.add (local.get $vol6)
            (f64.add
              (f64.mul (local.get $ax) (f64.sub (f64.mul (local.get $by) (local.get $cz)) (f64.mul (local.get $bz) (local.get $cy))))
              (f64.add
                (f64.mul (local.get $ay) (f64.sub (f64.mul (local.get $bz) (local.get $cx)) (f64.mul (local.get $bx) (local.get $cz))))
                (f64.mul (local.get $az) (f64.sub (f64.mul (local.get $bx) (local.get $cy)) (f64.mul (local.get $by) (local.get $cx))))
              )
            )
          )
        )

        ;; e1 = v1 - v0, e2 = v2 - v0
        (local.set $e1x (f64.sub (local.get $x1) (local.get $x0)))
        (local.set $e1y (f64.sub (local.get $y1) (local.get $y0)))
        (local.set $e1z (f64.sub (local.get $z1) (local.get $z0)))
        (local.set $e2x (f64.sub (local.get $x2) (local.get $x0)))
        (local.set $e2y (f64.sub (local.get $y2) (local.get $y0)))
        (local.set $e2z (f64.sub (local.get $z2) (local.get $z0)))

        (local.set $crx (f64.sub (f64.mul (local.get $e1y) (local.get $e2z)) (f64.mul (local.get $e1z) (local.get $e2y))))
        (local.set $cry (f64.sub (f64.mul (local.get $e1z) (local.get $e2x)) (f64.mul (local.get $e1x) (local.get $e2z))))
        (local.set $crz (f64.sub (f64.mul (local.get $e1x) (local.get $e2y)) (f64.mul (local.get $e1y) (local.get $e2x))))

        (local.set $area2
          (f64.sqrt
            (f64.add
              (f64.mul (local.get $crx) (local.get $crx))
              (f64.add (f64.mul (local.get $cry) (local.get $cry)) (f64.mul (local.get $crz) (local.get $crz)))
            )
          )
        )
        (if (f64.le (local.get $area2) (f64.const 1e-18))
          (then (local.set $degen_cnt (i32.add (local.get $degen_cnt) (i32.const 1))))
        )
        (local.set $area_sum (f64.add (local.get $area_sum) (f64.mul (local.get $area2) (f64.const 0.5))))

        (local.set $i (i32.add (local.get $i) (i32.const 1)))
        (br $loop_t)
      )
    )

    (local.set $vol (f64.div (local.get $vol6) (f64.const 6.0)))
    (if (f64.gt (local.get $area_sum) (f64.const 1e-18))
      (then
        (local.set $compact
          (f64.div (local.get $vol) (f64.mul (local.get $area_sum) (f64.sqrt (local.get $area_sum))))
        )
      )
      (else (local.set $compact (f64.const 0.0)))
    )

    (f64.store offset=0  (local.get $out_ptr) (local.get $minx))
    (f64.store offset=8  (local.get $out_ptr) (local.get $miny))
    (f64.store offset=16 (local.get $out_ptr) (local.get $minz))
    (f64.store offset=24 (local.get $out_ptr) (local.get $maxx))
    (f64.store offset=32 (local.get $out_ptr) (local.get $maxy))
    (f64.store offset=40 (local.get $out_ptr) (local.get $maxz))
    (f64.store offset=48 (local.get $out_ptr) (local.get $vol))
    (f64.store offset=56 (local.get $out_ptr) (local.get $area_sum))
    (f64.store offset=64 (local.get $out_ptr) (local.get $compact))
    (f64.store offset=72 (local.get $out_ptr) (f64.convert_i32_u (local.get $nan_cnt)))
    (f64.store offset=80 (local.get $out_ptr) (f64.convert_i32_u (local.get $degen_cnt)))
    (f64.store offset=88 (local.get $out_ptr) (f64.const 0.0))
  )

  ;; ============================================================================
  ;; 2. Batch Affine Vertex Transform (Scale -> 3x3 Rotation Matrix -> Translate)
  ;; ============================================================================
  (func (export "pf_transform_verts_f64")
    (param $verts_ptr i32) (param $num_verts i32)
    (param $mat_ptr i32)
    (param $tx f64) (param $ty f64) (param $tz f64)
    (param $sx f64) (param $sy f64) (param $sz f64)
    (local $i i32) (local $vp i32)
    (local $m00 f64) (local $m01 f64) (local $m02 f64)
    (local $m10 f64) (local $m11 f64) (local $m12 f64)
    (local $m20 f64) (local $m21 f64) (local $m22 f64)
    (local $x f64) (local $y f64) (local $z f64)

    (local.set $m00 (f64.load offset=0  (local.get $mat_ptr)))
    (local.set $m01 (f64.load offset=8  (local.get $mat_ptr)))
    (local.set $m02 (f64.load offset=16 (local.get $mat_ptr)))
    (local.set $m10 (f64.load offset=24 (local.get $mat_ptr)))
    (local.set $m11 (f64.load offset=32 (local.get $mat_ptr)))
    (local.set $m12 (f64.load offset=40 (local.get $mat_ptr)))
    (local.set $m20 (f64.load offset=48 (local.get $mat_ptr)))
    (local.set $m21 (f64.load offset=56 (local.get $mat_ptr)))
    (local.set $m22 (f64.load offset=64 (local.get $mat_ptr)))

    (local.set $i (i32.const 0))
    (block $brk
      (loop $lp
        (br_if $brk (i32.ge_u (local.get $i) (local.get $num_verts)))
        (local.set $vp (i32.add (local.get $verts_ptr) (i32.mul (local.get $i) (i32.const 24))))
        (local.set $x (f64.mul (f64.load offset=0 (local.get $vp)) (local.get $sx)))
        (local.set $y (f64.mul (f64.load offset=8 (local.get $vp)) (local.get $sy)))
        (local.set $z (f64.mul (f64.load offset=16 (local.get $vp)) (local.get $sz)))

        (f64.store offset=0 (local.get $vp)
          (f64.add (local.get $tx)
            (f64.add (f64.mul (local.get $m00) (local.get $x))
              (f64.add (f64.mul (local.get $m01) (local.get $y)) (f64.mul (local.get $m02) (local.get $z)))))
        )
        (f64.store offset=8 (local.get $vp)
          (f64.add (local.get $ty)
            (f64.add (f64.mul (local.get $m10) (local.get $x))
              (f64.add (f64.mul (local.get $m11) (local.get $y)) (f64.mul (local.get $m12) (local.get $z)))))
        )
        (f64.store offset=16 (local.get $vp)
          (f64.add (local.get $tz)
            (f64.add (f64.mul (local.get $m20) (local.get $x))
              (f64.add (f64.mul (local.get $m21) (local.get $y)) (f64.mul (local.get $m22) (local.get $z)))))
        )
        (local.set $i (i32.add (local.get $i) (i32.const 1)))
        (br $lp)
      )
    )
  )

  ;; ============================================================================
  ;; 3. Nonlinear Deformers: Twist, Taper, Arc-Length-Preserving Bend (along Z)
  ;; ============================================================================
  (func (export "pf_deform_twist_f64")
    (param $verts_ptr i32) (param $num_verts i32)
    (param $z_min f64) (param $z_span f64) (param $total_rad f64)
    (local $i i32) (local $vp i32)
    (local $x f64) (local $y f64) (local $z f64)
    (local $t f64) (local $ang f64) (local $c f64) (local $s f64)

    (if (f64.le (local.get $z_span) (f64.const 1e-12)) (then (return)))
    (local.set $i (i32.const 0))
    (block $brk
      (loop $lp
        (br_if $brk (i32.ge_u (local.get $i) (local.get $num_verts)))
        (local.set $vp (i32.add (local.get $verts_ptr) (i32.mul (local.get $i) (i32.const 24))))
        (local.set $x (f64.load offset=0 (local.get $vp)))
        (local.set $y (f64.load offset=8 (local.get $vp)))
        (local.set $z (f64.load offset=16 (local.get $vp)))
        (local.set $t (f64.sub (f64.div (f64.sub (local.get $z) (local.get $z_min)) (local.get $z_span)) (f64.const 0.5)))
        (local.set $ang (f64.mul (local.get $t) (local.get $total_rad)))
        (local.set $c (call $cos_f64 (local.get $ang)))
        (local.set $s (call $sin_f64 (local.get $ang)))
        (f64.store offset=0 (local.get $vp) (f64.sub (f64.mul (local.get $x) (local.get $c)) (f64.mul (local.get $y) (local.get $s))))
        (f64.store offset=8 (local.get $vp) (f64.add (f64.mul (local.get $x) (local.get $s)) (f64.mul (local.get $y) (local.get $c))))
        (local.set $i (i32.add (local.get $i) (i32.const 1)))
        (br $lp)
      )
    )
  )

  (func (export "pf_deform_taper_f64")
    (param $verts_ptr i32) (param $num_verts i32)
    (param $z_min f64) (param $z_span f64) (param $factor f64)
    (local $i i32) (local $vp i32)
    (local $x f64) (local $y f64) (local $z f64)
    (local $t f64) (local $sc f64)

    (if (f64.le (local.get $z_span) (f64.const 1e-12)) (then (return)))
    (local.set $i (i32.const 0))
    (block $brk
      (loop $lp
        (br_if $brk (i32.ge_u (local.get $i) (local.get $num_verts)))
        (local.set $vp (i32.add (local.get $verts_ptr) (i32.mul (local.get $i) (i32.const 24))))
        (local.set $x (f64.load offset=0 (local.get $vp)))
        (local.set $y (f64.load offset=8 (local.get $vp)))
        (local.set $z (f64.load offset=16 (local.get $vp)))
        (local.set $t (f64.div (f64.sub (local.get $z) (local.get $z_min)) (local.get $z_span)))
        (local.set $sc (f64.add (f64.const 1.0) (f64.mul (f64.sub (local.get $t) (f64.const 0.5)) (local.get $factor))))
        (if (f64.lt (local.get $sc) (f64.const 0.05)) (then (local.set $sc (f64.const 0.05))))
        (f64.store offset=0 (local.get $vp) (f64.mul (local.get $x) (local.get $sc)))
        (f64.store offset=8 (local.get $vp) (f64.mul (local.get $y) (local.get $sc)))
        (local.set $i (i32.add (local.get $i) (i32.const 1)))
        (br $lp)
      )
    )
  )

  ;; Arc-length-preserving bend in XZ plane around center Z (R = z_span / rad)
  (func (export "pf_deform_bend_f64")
    (param $verts_ptr i32) (param $num_verts i32)
    (param $z_min f64) (param $z_span f64) (param $total_rad f64)
    (local $i i32) (local $vp i32)
    (local $x f64) (local $z f64) (local $z_mid f64)
    (local $R f64) (local $theta f64) (local $rad_eff f64)
    (local $c f64) (local $s f64)

    (if (f64.le (local.get $z_span) (f64.const 1e-12)) (then (return)))
    (if (f64.lt (f64.abs (local.get $total_rad)) (f64.const 1e-6)) (then (return)))
    (local.set $R (f64.div (local.get $z_span) (local.get $total_rad)))
    (local.set $z_mid (f64.add (local.get $z_min) (f64.mul (local.get $z_span) (f64.const 0.5))))

    (local.set $i (i32.const 0))
    (block $brk
      (loop $lp
        (br_if $brk (i32.ge_u (local.get $i) (local.get $num_verts)))
        (local.set $vp (i32.add (local.get $verts_ptr) (i32.mul (local.get $i) (i32.const 24))))
        (local.set $x (f64.load offset=0 (local.get $vp)))
        (local.set $z (f64.load offset=16 (local.get $vp)))
        (local.set $theta (f64.div (f64.sub (local.get $z) (local.get $z_mid)) (local.get $R)))
        (local.set $rad_eff (f64.sub (local.get $R) (local.get $x)))
        (local.set $c (call $cos_f64 (local.get $theta)))
        (local.set $s (call $sin_f64 (local.get $theta)))
        (f64.store offset=0 (local.get $vp) (f64.sub (local.get $R) (f64.mul (local.get $rad_eff) (local.get $c))))
        (f64.store offset=16 (local.get $vp) (f64.add (local.get $z_mid) (f64.mul (local.get $rad_eff) (local.get $s))))
        (local.set $i (i32.add (local.get $i) (i32.const 1)))
        (br $lp)
      )
    )
  )

  ;; ============================================================================
  ;; 4. Möller-Trumbore Ray Parity Kernel (returns -1 graze, 0 outside, 1 inside)
  ;; ============================================================================
  (func (export "pf_ray_parity_f64")
    (param $ox f64) (param $oy f64) (param $oz f64)
    (param $dx f64) (param $dy f64) (param $dz f64)
    (param $verts_ptr i32) (param $tris_ptr i32) (param $num_tris i32)
    (result i32)
    (local $i i32) (local $tp i32)
    (local $p0 i32) (local $p1 i32) (local $p2 i32)
    (local $x0 f64) (local $y0 f64) (local $z0 f64)
    (local $e1x f64) (local $e1y f64) (local $e1z f64)
    (local $e2x f64) (local $e2y f64) (local $e2z f64)
    (local $px f64) (local $py f64) (local $pz f64)
    (local $det f64) (local $inv_det f64)
    (local $tx f64) (local $ty f64) (local $tz f64)
    (local $qx f64) (local $qy f64) (local $qz f64)
    (local $u f64) (local $v f64) (local $w f64) (local $t f64)
    (local $hits i32)

    (local.set $i (i32.const 0))
    (block $brk
      (loop $lp
        (br_if $brk (i32.ge_u (local.get $i) (local.get $num_tris)))
        (local.set $tp (i32.add (local.get $tris_ptr) (i32.mul (local.get $i) (i32.const 12))))
        (local.set $p0 (i32.add (local.get $verts_ptr) (i32.mul (i32.load offset=0 (local.get $tp)) (i32.const 24))))
        (local.set $p1 (i32.add (local.get $verts_ptr) (i32.mul (i32.load offset=4 (local.get $tp)) (i32.const 24))))
        (local.set $p2 (i32.add (local.get $verts_ptr) (i32.mul (i32.load offset=8 (local.get $tp)) (i32.const 24))))

        (local.set $x0 (f64.load offset=0 (local.get $p0)))
        (local.set $y0 (f64.load offset=8 (local.get $p0)))
        (local.set $z0 (f64.load offset=16 (local.get $p0)))

        (local.set $e1x (f64.sub (f64.load offset=0  (local.get $p1)) (local.get $x0)))
        (local.set $e1y (f64.sub (f64.load offset=8  (local.get $p1)) (local.get $y0)))
        (local.set $e1z (f64.sub (f64.load offset=16 (local.get $p1)) (local.get $z0)))

        (local.set $e2x (f64.sub (f64.load offset=0  (local.get $p2)) (local.get $x0)))
        (local.set $e2y (f64.sub (f64.load offset=8  (local.get $p2)) (local.get $y0)))
        (local.set $e2z (f64.sub (f64.load offset=16 (local.get $p2)) (local.get $z0)))

        ;; P = D x E2
        (local.set $px (f64.sub (f64.mul (local.get $dy) (local.get $e2z)) (f64.mul (local.get $dz) (local.get $e2y))))
        (local.set $py (f64.sub (f64.mul (local.get $dz) (local.get $e2x)) (f64.mul (local.get $dx) (local.get $e2z))))
        (local.set $pz (f64.sub (f64.mul (local.get $dx) (local.get $e2y)) (f64.mul (local.get $dy) (local.get $e2x))))

        (local.set $det
          (f64.add (f64.mul (local.get $e1x) (local.get $px))
            (f64.add (f64.mul (local.get $e1y) (local.get $py)) (f64.mul (local.get $e1z) (local.get $pz))))
        )

        (if (f64.gt (f64.abs (local.get $det)) (f64.const 1e-11))
          (then
            (local.set $inv_det (f64.div (f64.const 1.0) (local.get $det)))
            (local.set $tx (f64.sub (local.get $ox) (local.get $x0)))
            (local.set $ty (f64.sub (local.get $oy) (local.get $y0)))
            (local.set $tz (f64.sub (local.get $oz) (local.get $z0)))

            (local.set $u
              (f64.mul (local.get $inv_det)
                (f64.add (f64.mul (local.get $tx) (local.get $px))
                  (f64.add (f64.mul (local.get $ty) (local.get $py)) (f64.mul (local.get $tz) (local.get $pz)))))
            )
            (if (i32.and (f64.ge (local.get $u) (f64.const -1e-6)) (f64.le (local.get $u) (f64.const 1.000001)))
              (then
                ;; Q = T x E1
                (local.set $qx (f64.sub (f64.mul (local.get $ty) (local.get $e1z)) (f64.mul (local.get $tz) (local.get $e1y))))
                (local.set $qy (f64.sub (f64.mul (local.get $tz) (local.get $e1x)) (f64.mul (local.get $tx) (local.get $e1z))))
                (local.set $qz (f64.sub (f64.mul (local.get $tx) (local.get $e1y)) (f64.mul (local.get $ty) (local.get $e1x))))

                (local.set $v
                  (f64.mul (local.get $inv_det)
                    (f64.add (f64.mul (local.get $dx) (local.get $qx))
                      (f64.add (f64.mul (local.get $dy) (local.get $qy)) (f64.mul (local.get $dz) (local.get $qz)))))
                )
                (local.set $w (f64.sub (f64.const 1.0) (f64.add (local.get $u) (local.get $v))))
                (if (i32.and (f64.ge (local.get $v) (f64.const -1e-6)) (f64.ge (local.get $w) (f64.const -1e-6)))
                  (then
                    (local.set $t
                      (f64.mul (local.get $inv_det)
                        (f64.add (f64.mul (local.get $e2x) (local.get $qx))
                          (f64.add (f64.mul (local.get $e2y) (local.get $qy)) (f64.mul (local.get $e2z) (local.get $qz)))))
                    )
                    (if (f64.gt (local.get $t) (f64.const -1e-6))
                      (then
                        ;; Graze check near origin or triangle edge
                        (if (i32.or (f64.lt (local.get $t) (f64.const 1e-6))
                              (i32.or (f64.lt (local.get $u) (f64.const 1e-6))
                                (i32.or (f64.lt (local.get $v) (f64.const 1e-6)) (f64.lt (local.get $w) (f64.const 1e-6)))))
                          (then (return (i32.const -1)))
                        )
                        (local.set $hits (i32.add (local.get $hits) (i32.const 1)))
                      )
                    )
                  )
                )
              )
            )
          )
        )
        (local.set $i (i32.add (local.get $i) (i32.const 1)))
        (br $lp)
      )
    )
    (i32.and (local.get $hits) (i32.const 1))
  )

  ;; ============================================================================
  ;; 5. Taubin Smoothing Pass (lambda=0.2863, mu=-0.3008) in Linear Memory
  ;; ============================================================================
  (func (export "pf_taubin_step_f64")
    (param $verts_ptr i32) (param $num_verts i32)
    (param $tris_ptr i32)  (param $num_tris i32)
    (param $acc_ptr i32)   (param $cnt_ptr i32)
    (param $factor f64)
    (local $i i32) (local $tp i32) (local $vp i32) (local $ap i32) (local $cp i32)
    (local $i0 i32) (local $i1 i32) (local $i2 i32)
    (local $p0 i32) (local $p1 i32) (local $p2 i32)
    (local $x0 f64) (local $y0 f64) (local $z0 f64)
    (local $x1 f64) (local $y1 f64) (local $z1 f64)
    (local $x2 f64) (local $y2 f64) (local $z2 f64)
    (local $c f64) (local $inv_c f64)

    ;; Zero accumulators
    (local.set $i (i32.const 0))
    (block $bz
      (loop $lz
        (br_if $bz (i32.ge_u (local.get $i) (local.get $num_verts)))
        (local.set $ap (i32.add (local.get $acc_ptr) (i32.mul (local.get $i) (i32.const 24))))
        (f64.store offset=0  (local.get $ap) (f64.const 0.0))
        (f64.store offset=8  (local.get $ap) (f64.const 0.0))
        (f64.store offset=16 (local.get $ap) (f64.const 0.0))
        (f64.store (i32.add (local.get $cnt_ptr) (i32.mul (local.get $i) (i32.const 8))) (f64.const 0.0))
        (local.set $i (i32.add (local.get $i) (i32.const 1)))
        (br $lz)
      )
    )

    ;; Accumulate triangle neighbors
    (local.set $i (i32.const 0))
    (block $bt
      (loop $lt
        (br_if $bt (i32.ge_u (local.get $i) (local.get $num_tris)))
        (local.set $tp (i32.add (local.get $tris_ptr) (i32.mul (local.get $i) (i32.const 12))))
        (local.set $i0 (i32.load offset=0 (local.get $tp)))
        (local.set $i1 (i32.load offset=4 (local.get $tp)))
        (local.set $i2 (i32.load offset=8 (local.get $tp)))

        (local.set $p0 (i32.add (local.get $verts_ptr) (i32.mul (local.get $i0) (i32.const 24))))
        (local.set $p1 (i32.add (local.get $verts_ptr) (i32.mul (local.get $i1) (i32.const 24))))
        (local.set $p2 (i32.add (local.get $verts_ptr) (i32.mul (local.get $i2) (i32.const 24))))

        (local.set $x0 (f64.load offset=0 (local.get $p0)))
        (local.set $y0 (f64.load offset=8 (local.get $p0)))
        (local.set $z0 (f64.load offset=16 (local.get $p0)))
        (local.set $x1 (f64.load offset=0 (local.get $p1)))
        (local.set $y1 (f64.load offset=8 (local.get $p1)))
        (local.set $z1 (f64.load offset=16 (local.get $p1)))
        (local.set $x2 (f64.load offset=0 (local.get $p2)))
        (local.set $y2 (f64.load offset=8 (local.get $p2)))
        (local.set $z2 (f64.load offset=16 (local.get $p2)))

        ;; i0 += v1 + v2
        (local.set $ap (i32.add (local.get $acc_ptr) (i32.mul (local.get $i0) (i32.const 24))))
        (f64.store offset=0  (local.get $ap) (f64.add (f64.load offset=0  (local.get $ap)) (f64.add (local.get $x1) (local.get $x2))))
        (f64.store offset=8  (local.get $ap) (f64.add (f64.load offset=8  (local.get $ap)) (f64.add (local.get $y1) (local.get $y2))))
        (f64.store offset=16 (local.get $ap) (f64.add (f64.load offset=16 (local.get $ap)) (f64.add (local.get $z1) (local.get $z2))))
        (local.set $cp (i32.add (local.get $cnt_ptr) (i32.mul (local.get $i0) (i32.const 8))))
        (f64.store (local.get $cp) (f64.add (f64.load (local.get $cp)) (f64.const 2.0)))

        ;; i1 += v0 + v2
        (local.set $ap (i32.add (local.get $acc_ptr) (i32.mul (local.get $i1) (i32.const 24))))
        (f64.store offset=0  (local.get $ap) (f64.add (f64.load offset=0  (local.get $ap)) (f64.add (local.get $x0) (local.get $x2))))
        (f64.store offset=8  (local.get $ap) (f64.add (f64.load offset=8  (local.get $ap)) (f64.add (local.get $y0) (local.get $y2))))
        (f64.store offset=16 (local.get $ap) (f64.add (f64.load offset=16 (local.get $ap)) (f64.add (local.get $z0) (local.get $z2))))
        (local.set $cp (i32.add (local.get $cnt_ptr) (i32.mul (local.get $i1) (i32.const 8))))
        (f64.store (local.get $cp) (f64.add (f64.load (local.get $cp)) (f64.const 2.0)))

        ;; i2 += v0 + v1
        (local.set $ap (i32.add (local.get $acc_ptr) (i32.mul (local.get $i2) (i32.const 24))))
        (f64.store offset=0  (local.get $ap) (f64.add (f64.load offset=0  (local.get $ap)) (f64.add (local.get $x0) (local.get $x1))))
        (f64.store offset=8  (local.get $ap) (f64.add (f64.load offset=8  (local.get $ap)) (f64.add (local.get $y0) (local.get $y1))))
        (f64.store offset=16 (local.get $ap) (f64.add (f64.load offset=16 (local.get $ap)) (f64.add (local.get $z0) (local.get $z1))))
        (local.set $cp (i32.add (local.get $cnt_ptr) (i32.mul (local.get $i2) (i32.const 8))))
        (f64.store (local.get $cp) (f64.add (f64.load (local.get $cp)) (f64.const 2.0)))

        (local.set $i (i32.add (local.get $i) (i32.const 1)))
        (br $lt)
      )
    )

    ;; Apply displacement p = p + factor * (avg - p)
    (local.set $i (i32.const 0))
    (block $bu
      (loop $lu
        (br_if $bu (i32.ge_u (local.get $i) (local.get $num_verts)))
        (local.set $c (f64.load (i32.add (local.get $cnt_ptr) (i32.mul (local.get $i) (i32.const 8)))))
        (if (f64.gt (local.get $c) (f64.const 0.0))
          (then
            (local.set $inv_c (f64.div (f64.const 1.0) (local.get $c)))
            (local.set $vp (i32.add (local.get $verts_ptr) (i32.mul (local.get $i) (i32.const 24))))
            (local.set $ap (i32.add (local.get $acc_ptr) (i32.mul (local.get $i) (i32.const 24))))
            (local.set $x0 (f64.load offset=0 (local.get $vp)))
            (local.set $y0 (f64.load offset=8 (local.get $vp)))
            (local.set $z0 (f64.load offset=16 (local.get $vp)))
            (f64.store offset=0 (local.get $vp)
              (f64.add (local.get $x0) (f64.mul (local.get $factor) (f64.sub (f64.mul (f64.load offset=0 (local.get $ap)) (local.get $inv_c)) (local.get $x0)))))
            (f64.store offset=8 (local.get $vp)
              (f64.add (local.get $y0) (f64.mul (local.get $factor) (f64.sub (f64.mul (f64.load offset=8 (local.get $ap)) (local.get $inv_c)) (local.get $y0)))))
            (f64.store offset=16 (local.get $vp)
              (f64.add (local.get $z0) (f64.mul (local.get $factor) (f64.sub (f64.mul (f64.load offset=16 (local.get $ap)) (local.get $inv_c)) (local.get $z0)))))
          )
        )
        (local.set $i (i32.add (local.get $i) (i32.const 1)))
        (br $lu)
      )
    )
  )

  ;; ============================================================================
  ;; 6. DFM Printability Kernel: Volumetric CoM, Bed Contact, Overhangs & Heatmap
  ;; out_ptr[0..7]: [comX, comY, comZ, bedArea, overhangArea, ceilingArea, overhangCnt, vol]
  ;; face_flags_ptr[t]: 0=pass, 1=warn_overhang, 2=steep_overhang, 3=ceiling_bridge
  ;; ============================================================================
  (func (export "pf_dfm_metrics_f64")
    (param $verts_ptr i32) (param $tris_ptr i32) (param $num_tris i32)
    (param $z_min f64) (param $bed_tol f64) (param $sin_limit f64) (param $sin_warn f64)
    (param $out_ptr i32) (param $flags_ptr i32)
    (local $i i32) (local $tp i32)
    (local $p0 i32) (local $p1 i32) (local $p2 i32)
    (local $x0 f64) (local $y0 f64) (local $z0 f64)
    (local $x1 f64) (local $y1 f64) (local $z1 f64)
    (local $x2 f64) (local $y2 f64) (local $z2 f64)
    (local $e1x f64) (local $e1y f64) (local $e1z f64)
    (local $e2x f64) (local $e2y f64) (local $e2z f64)
    (local $crx f64) (local $cry f64) (local $crz f64)
    (local $len f64) (local $area f64) (local $nz f64)
    (local $tvol6 f64) (local $vol6_sum f64)
    (local $comx f64) (local $comy f64) (local $comz f64)
    (local $bed_area f64) (local $ovh_area f64) (local $ceil_area f64)
    (local $ovh_cnt i32)
    (local $bed_z f64) (local $tri_min_z f64)
    (local $flag i32)

    (local.set $bed_z (f64.add (local.get $z_min) (local.get $bed_tol)))
    (local.set $i (i32.const 0))
    (block $brk
      (loop $lp
        (br_if $brk (i32.ge_u (local.get $i) (local.get $num_tris)))
        (local.set $tp (i32.add (local.get $tris_ptr) (i32.mul (local.get $i) (i32.const 12))))
        (local.set $p0 (i32.add (local.get $verts_ptr) (i32.mul (i32.load offset=0 (local.get $tp)) (i32.const 24))))
        (local.set $p1 (i32.add (local.get $verts_ptr) (i32.mul (i32.load offset=4 (local.get $tp)) (i32.const 24))))
        (local.set $p2 (i32.add (local.get $verts_ptr) (i32.mul (i32.load offset=8 (local.get $tp)) (i32.const 24))))

        (local.set $x0 (f64.load offset=0 (local.get $p0)))
        (local.set $y0 (f64.load offset=8 (local.get $p0)))
        (local.set $z0 (f64.load offset=16 (local.get $p0)))
        (local.set $x1 (f64.load offset=0 (local.get $p1)))
        (local.set $y1 (f64.load offset=8 (local.get $p1)))
        (local.set $z1 (f64.load offset=16 (local.get $p1)))
        (local.set $x2 (f64.load offset=0 (local.get $p2)))
        (local.set $y2 (f64.load offset=8 (local.get $p2)))
        (local.set $z2 (f64.load offset=16 (local.get $p2)))

        ;; Tetrahedron signed 6*vol around origin -> CoM accumulation
        (local.set $tvol6
          (f64.add
            (f64.mul (local.get $x0) (f64.sub (f64.mul (local.get $y1) (local.get $z2)) (f64.mul (local.get $z1) (local.get $y2))))
            (f64.add
              (f64.mul (local.get $y0) (f64.sub (f64.mul (local.get $z1) (local.get $x2)) (f64.mul (local.get $x1) (local.get $z2))))
              (f64.mul (local.get $z0) (f64.sub (f64.mul (local.get $x1) (local.get $y2)) (f64.mul (local.get $y1) (local.get $x2))))
            )
          )
        )
        (local.set $vol6_sum (f64.add (local.get $vol6_sum) (local.get $tvol6)))
        (local.set $comx (f64.add (local.get $comx) (f64.mul (local.get $tvol6) (f64.add (local.get $x0) (f64.add (local.get $x1) (local.get $x2))))))
        (local.set $comy (f64.add (local.get $comy) (f64.mul (local.get $tvol6) (f64.add (local.get $y0) (f64.add (local.get $y1) (local.get $y2))))))
        (local.set $comz (f64.add (local.get $comz) (f64.mul (local.get $tvol6) (f64.add (local.get $z0) (f64.add (local.get $z1) (local.get $z2))))))

        ;; Face normal & area
        (local.set $e1x (f64.sub (local.get $x1) (local.get $x0)))
        (local.set $e1y (f64.sub (local.get $y1) (local.get $y0)))
        (local.set $e1z (f64.sub (local.get $z1) (local.get $z0)))
        (local.set $e2x (f64.sub (local.get $x2) (local.get $x0)))
        (local.set $e2y (f64.sub (local.get $y2) (local.get $y0)))
        (local.set $e2z (f64.sub (local.get $z2) (local.get $z0)))

        (local.set $crx (f64.sub (f64.mul (local.get $e1y) (local.get $e2z)) (f64.mul (local.get $e1z) (local.get $e2y))))
        (local.set $cry (f64.sub (f64.mul (local.get $e1z) (local.get $e2x)) (f64.mul (local.get $e1x) (local.get $e2z))))
        (local.set $crz (f64.sub (f64.mul (local.get $e1x) (local.get $e2y)) (f64.mul (local.get $e1y) (local.get $e2x))))
        (local.set $len (f64.sqrt (f64.add (f64.mul (local.get $crx) (local.get $crx)) (f64.add (f64.mul (local.get $cry) (local.get $cry)) (f64.mul (local.get $crz) (local.get $crz))))))
        (local.set $area (f64.mul (local.get $len) (f64.const 0.5)))
        (local.set $flag (i32.const 0))

        (if (f64.gt (local.get $len) (f64.const 1e-15))
          (then
            (local.set $nz (f64.div (local.get $crz) (local.get $len)))
            (local.set $tri_min_z (f64.min (local.get $z0) (f64.min (local.get $z1) (local.get $z2))))
            ;; Check bed contact: all 3 verts <= bed_z and downward facing
            (if (i32.and (f64.lt (local.get $nz) (f64.const -0.95))
                  (i32.and (f64.le (local.get $z0) (local.get $bed_z))
                    (i32.and (f64.le (local.get $z1) (local.get $bed_z)) (f64.le (local.get $z2) (local.get $bed_z)))))
              (then
                (local.set $bed_area (f64.add (local.get $bed_area) (local.get $area)))
              )
              (else
                ;; Elevated downward-facing surface
                (if (f64.gt (local.get $tri_min_z) (local.get $bed_z))
                  (then
                    (if (f64.lt (local.get $nz) (f64.const -0.98))
                      (then
                        (local.set $ceil_area (f64.add (local.get $ceil_area) (local.get $area)))
                        (local.set $flag (i32.const 3))
                      )
                      (else
                        (if (f64.lt (local.get $nz) (f64.neg (local.get $sin_limit)))
                          (then
                            (local.set $ovh_area (f64.add (local.get $ovh_area) (local.get $area)))
                            (local.set $ovh_cnt (i32.add (local.get $ovh_cnt) (i32.const 1)))
                            (local.set $flag (i32.const 2))
                          )
                          (else
                            (if (f64.lt (local.get $nz) (f64.neg (local.get $sin_warn)))
                              (then (local.set $flag (i32.const 1)))
                            )
                          )
                        )
                      )
                    )
                  )
                )
              )
            )
          )
        )

        (i32.store8 (i32.add (local.get $flags_ptr) (local.get $i)) (local.get $flag))
        (local.set $i (i32.add (local.get $i) (i32.const 1)))
        (br $lp)
      )
    )

    (if (f64.gt (f64.abs (local.get $vol6_sum)) (f64.const 1e-18))
      (then
        (local.set $comx (f64.div (local.get $comx) (f64.mul (local.get $vol6_sum) (f64.const 4.0))))
        (local.set $comy (f64.div (local.get $comy) (f64.mul (local.get $vol6_sum) (f64.const 4.0))))
        (local.set $comz (f64.div (local.get $comz) (f64.mul (local.get $vol6_sum) (f64.const 4.0))))
      )
      (else
        (local.set $comx (f64.const 0)) (local.set $comy (f64.const 0)) (local.set $comz (f64.const 0))
      )
    )

    (f64.store offset=0  (local.get $out_ptr) (local.get $comx))
    (f64.store offset=8  (local.get $out_ptr) (local.get $comy))
    (f64.store offset=16 (local.get $out_ptr) (local.get $comz))
    (f64.store offset=24 (local.get $out_ptr) (local.get $bed_area))
    (f64.store offset=32 (local.get $out_ptr) (local.get $ovh_area))
    (f64.store offset=40 (local.get $out_ptr) (local.get $ceil_area))
    (f64.store offset=48 (local.get $out_ptr) (f64.convert_i32_u (local.get $ovh_cnt)))
    (f64.store offset=56 (local.get $out_ptr) (f64.div (local.get $vol6_sum) (f64.const 6.0)))
  )
)
