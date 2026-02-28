module GrowSet

module B = LowStar.Buffer
module HST = FStar.HyperStack.ST
module U8 = FStar.UInt8
module U32 = FStar.UInt32

open FStar.HyperStack.ST
open LowStar.BufferOps

(** G-Set in Low*: a fixed-size boolean array (0 = absent, 1 = present). *)

inline_for_extraction
let max_elems : U32.t = 256ul

type gset = B.lbuffer U8.t (U32.v max_elems)

(** Check membership *)
val lookup: s:gset -> e:U32.t{U32.v e < U32.v max_elems} -> Stack bool
  (requires fun h -> B.live h s)
  (ensures fun h0 r h1 -> h0 == h1 /\ r == (U8.v (B.get h0 s (U32.v e)) <> 0))
let lookup s e =
  let v = s.(e) in
  v <> 0uy

(** Add an element (idempotent) *)
val add: s:gset -> e:U32.t{U32.v e < U32.v max_elems} -> Stack unit
  (requires fun h -> B.live h s)
  (ensures fun h0 _ h1 ->
    B.modifies (B.loc_buffer s) h0 h1 /\
    B.live h1 s /\
    B.get h1 s (U32.v e) == 1uy /\
    (forall (i:nat). i < U32.v max_elems /\ i <> U32.v e ==>
      B.get h1 s i == B.get h0 s i))
let add s e =
  s.(e) <- 1uy

(** Pure OR helper *)
inline_for_extraction
let bor (a b: U8.t) : Tot U8.t =
  if a <> 0uy || b <> 0uy then 1uy else 0uy

(** Merge helper: recursive loop *)
val merge_loop: dst:gset -> src:gset -> i:U32.t{U32.v i <= U32.v max_elems} -> Stack unit
  (requires fun h -> B.live h dst /\ B.live h src /\ B.disjoint dst src)
  (ensures fun h0 _ h1 ->
    B.modifies (B.loc_buffer dst) h0 h1 /\
    B.live h1 dst /\
    (forall (j:nat). j < U32.v i ==>
      B.get h1 dst j == B.get h0 dst j) /\
    (forall (j:nat). U32.v i <= j /\ j < U32.v max_elems ==>
      B.get h1 dst j == bor (B.get h0 dst j) (B.get h0 src j)))
  (decreases (U32.v max_elems - U32.v i))

let rec merge_loop dst src i =
  if U32.lt i max_elems then begin
    let d = dst.(i) in
    let s = src.(i) in
    dst.(i) <- bor d s;
    merge_loop dst src (U32.add i 1ul)
  end

(** Merge src into dst: dst[i] = dst[i] | src[i] *)
val merge: dst:gset -> src:gset -> Stack unit
  (requires fun h -> B.live h dst /\ B.live h src /\ B.disjoint dst src)
  (ensures fun h0 _ h1 ->
    B.modifies (B.loc_buffer dst) h0 h1 /\
    B.live h1 dst /\
    (forall (i:nat). i < U32.v max_elems ==>
      B.get h1 dst i == bor (B.get h0 dst i) (B.get h0 src i)))
let merge dst src =
  merge_loop dst src 0ul
