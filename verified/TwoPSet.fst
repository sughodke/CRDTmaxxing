module TwoPSet

module B = LowStar.Buffer
module HST = FStar.HyperStack.ST
module U8 = FStar.UInt8
module U32 = FStar.UInt32

open FStar.HyperStack.ST
open LowStar.BufferOps

(** 2P-Set in Low*: two boolean arrays (added/removed). *)

inline_for_extraction
let max_elems : U32.t = 256ul

noeq type twopset = {
  added: B.lbuffer U8.t (U32.v max_elems);
  removed: B.lbuffer U8.t (U32.v max_elems);
}

(** Lookup: in added and not in removed *)
val lookup: s:twopset -> e:U32.t{U32.v e < U32.v max_elems} -> Stack bool
  (requires fun h -> B.live h s.added /\ B.live h s.removed)
  (ensures fun h0 r h1 -> h0 == h1 /\
    r == (U8.v (B.get h0 s.added (U32.v e)) <> 0 &&
          U8.v (B.get h0 s.removed (U32.v e)) = 0))
let lookup s e =
  let a = s.added.(e) in
  let r = s.removed.(e) in
  a <> 0uy && r = 0uy

(** Add element *)
val add_elem: s:twopset -> e:U32.t{U32.v e < U32.v max_elems} -> Stack unit
  (requires fun h -> B.live h s.added)
  (ensures fun h0 _ h1 ->
    B.modifies (B.loc_buffer s.added) h0 h1 /\
    B.get h1 s.added (U32.v e) == 1uy)
let add_elem s e =
  s.added.(e) <- 1uy

(** Remove element *)
val remove_elem: s:twopset -> e:U32.t{U32.v e < U32.v max_elems} -> Stack unit
  (requires fun h -> B.live h s.removed)
  (ensures fun h0 _ h1 ->
    B.modifies (B.loc_buffer s.removed) h0 h1 /\
    B.get h1 s.removed (U32.v e) == 1uy)
let remove_elem s e =
  s.removed.(e) <- 1uy

(** Merge: union both arrays *)
val merge: dst:twopset -> src:twopset -> Stack unit
  (requires fun h ->
    B.live h dst.added /\ B.live h dst.removed /\
    B.live h src.added /\ B.live h src.removed /\
    B.disjoint dst.added src.added /\
    B.disjoint dst.removed src.removed /\
    B.disjoint dst.added dst.removed /\
    B.disjoint src.added src.removed /\
    B.disjoint dst.added src.removed /\
    B.disjoint dst.removed src.added)
  (ensures fun h0 _ h1 ->
    B.modifies (B.loc_union (B.loc_buffer dst.added) (B.loc_buffer dst.removed)) h0 h1)
let merge dst src =
  GrowSet.merge dst.added src.added;
  GrowSet.merge dst.removed src.removed
