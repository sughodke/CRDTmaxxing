module GCounter

module B = LowStar.Buffer
module HST = FStar.HyperStack.ST
module U32 = FStar.UInt32

open FStar.HyperStack.ST
open LowStar.BufferOps

(** G-Counter in Low*: a fixed-size array of uint32, one entry per node. *)

inline_for_extraction
let max_nodes : U32.t = 16ul

type gcounter = B.lbuffer U32.t (U32.v max_nodes)

(** Read a node's count *)
val get_count: c:gcounter -> node:U32.t{U32.v node < U32.v max_nodes} -> Stack U32.t
  (requires fun h -> B.live h c)
  (ensures fun h0 r h1 -> h0 == h1 /\ r == B.get h0 c (U32.v node))
let get_count c node =
  c.(node)

(** Increment a node's count in-place *)
val increment: c:gcounter -> node:U32.t{U32.v node < U32.v max_nodes} -> Stack unit
  (requires fun h -> B.live h c /\ U32.v (B.get h c (U32.v node)) < UInt.max_int 32)
  (ensures fun h0 _ h1 ->
    B.modifies (B.loc_buffer c) h0 h1 /\
    B.live h1 c /\
    B.get h1 c (U32.v node) == U32.add (B.get h0 c (U32.v node)) 1ul /\
    (forall (i:nat). i < U32.v max_nodes /\ i <> U32.v node ==>
      B.get h1 c i == B.get h0 c i))
let increment c node =
  let v = c.(node) in
  c.(node) <- U32.add v 1ul

(** Pure max *)
inline_for_extraction
let max32 (a b: U32.t) : Tot U32.t =
  if U32.gte a b then a else b

(** Merge src into dst in-place: dst[i] = max(dst[i], src[i]) using a
    recursive helper that KaRaMeL will compile to a for loop. *)

val merge_loop: dst:gcounter -> src:gcounter -> i:U32.t{U32.v i <= U32.v max_nodes} -> Stack unit
  (requires fun h ->
    B.live h dst /\ B.live h src /\ B.disjoint dst src)
  (ensures fun h0 _ h1 ->
    B.modifies (B.loc_buffer dst) h0 h1 /\
    B.live h1 dst /\
    (forall (j:nat). j < U32.v i ==> B.get h1 dst j == B.get h0 dst j) /\
    (forall (j:nat). U32.v i <= j /\ j < U32.v max_nodes ==>
      B.get h1 dst j == max32 (B.get h0 dst j) (B.get h0 src j)))
  (decreases (U32.v max_nodes - U32.v i))

let rec merge_loop dst src i =
  if U32.lt i max_nodes then begin
    let d = dst.(i) in
    let s = src.(i) in
    dst.(i) <- max32 d s;
    merge_loop dst src (U32.add i 1ul)
  end

val merge: dst:gcounter -> src:gcounter -> Stack unit
  (requires fun h -> B.live h dst /\ B.live h src /\ B.disjoint dst src)
  (ensures fun h0 _ h1 ->
    B.modifies (B.loc_buffer dst) h0 h1 /\
    B.live h1 dst /\
    (forall (i:nat). i < U32.v max_nodes ==>
      B.get h1 dst i == max32 (B.get h0 dst i) (B.get h0 src i)))
let merge dst src =
  merge_loop dst src 0ul

(** --- Semilattice lemmas (pure, pointwise) --- *)

let max32_comm (a b: U32.t) : Lemma (max32 a b == max32 b a) = ()
let max32_assoc (a b c: U32.t) : Lemma (max32 (max32 a b) c == max32 a (max32 b c)) = ()
let max32_idem (a: U32.t) : Lemma (max32 a a == a) = ()
