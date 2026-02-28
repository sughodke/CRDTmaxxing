module PNCounter

module B = LowStar.Buffer
module HST = FStar.HyperStack.ST
module U32 = FStar.UInt32

open FStar.HyperStack.ST
open LowStar.BufferOps

(** PN-Counter in Low*: two GCounter buffers (pos and neg). *)

noeq type pncounter = {
  pos: GCounter.gcounter;
  neg: GCounter.gcounter;
}

(** Increment positive counter for a node *)
val increment: c:pncounter -> node:U32.t{U32.v node < U32.v GCounter.max_nodes} -> Stack unit
  (requires fun h ->
    B.live h c.pos /\ B.live h c.neg /\ B.disjoint c.pos c.neg /\
    U32.v (B.get h c.pos (U32.v node)) < UInt.max_int 32)
  (ensures fun h0 _ h1 ->
    B.modifies (B.loc_buffer c.pos) h0 h1 /\
    B.live h1 c.pos /\
    B.get h1 c.pos (U32.v node) == U32.add (B.get h0 c.pos (U32.v node)) 1ul)
let increment c node =
  GCounter.increment c.pos node

(** Decrement (increment negative counter) *)
val decrement: c:pncounter -> node:U32.t{U32.v node < U32.v GCounter.max_nodes} -> Stack unit
  (requires fun h ->
    B.live h c.pos /\ B.live h c.neg /\ B.disjoint c.pos c.neg /\
    U32.v (B.get h c.neg (U32.v node)) < UInt.max_int 32)
  (ensures fun h0 _ h1 ->
    B.modifies (B.loc_buffer c.neg) h0 h1 /\
    B.live h1 c.neg /\
    B.get h1 c.neg (U32.v node) == U32.add (B.get h0 c.neg (U32.v node)) 1ul)
let decrement c node =
  GCounter.increment c.neg node

(** Merge both components *)
val merge: dst:pncounter -> src:pncounter -> Stack unit
  (requires fun h ->
    B.live h dst.pos /\ B.live h dst.neg /\
    B.live h src.pos /\ B.live h src.neg /\
    B.disjoint dst.pos src.pos /\
    B.disjoint dst.neg src.neg /\
    B.disjoint dst.pos dst.neg /\
    B.disjoint src.pos src.neg /\
    B.disjoint dst.pos src.neg /\
    B.disjoint dst.neg src.pos)
  (ensures fun h0 _ h1 ->
    B.modifies (B.loc_union (B.loc_buffer dst.pos) (B.loc_buffer dst.neg)) h0 h1 /\
    B.live h1 dst.pos /\ B.live h1 dst.neg /\
    (forall (i:nat). i < U32.v GCounter.max_nodes ==>
      B.get h1 dst.pos i == GCounter.max32 (B.get h0 dst.pos i) (B.get h0 src.pos i)) /\
    (forall (i:nat). i < U32.v GCounter.max_nodes ==>
      B.get h1 dst.neg i == GCounter.max32 (B.get h0 dst.neg i) (B.get h0 src.neg i)))
let merge dst src =
  GCounter.merge dst.pos src.pos;
  GCounter.merge dst.neg src.neg

(** Compute value at a node: pos[node] - neg[node], as int32.
    Returns signed result. Requires both counts fit in int31 range. *)
val value_at: c:pncounter -> node:U32.t{U32.v node < U32.v GCounter.max_nodes} -> Stack FStar.Int32.t
  (requires fun h -> B.live h c.pos /\ B.live h c.neg /\
    U32.v (B.get h c.pos (U32.v node)) <= FStar.Int.max_int 32 /\
    U32.v (B.get h c.neg (U32.v node)) <= FStar.Int.max_int 32)
  (ensures fun h0 r h1 -> h0 == h1 /\
    FStar.Int32.v r == U32.v (B.get h0 c.pos (U32.v node)) - U32.v (B.get h0 c.neg (U32.v node)))
let value_at c node =
  let p = GCounter.get_count c.pos node in
  let n = GCounter.get_count c.neg node in
  FStar.Int32.sub (FStar.Int.Cast.uint32_to_int32 p) (FStar.Int.Cast.uint32_to_int32 n)
