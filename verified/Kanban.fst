module Kanban

module B = LowStar.Buffer
module HST = FStar.HyperStack.ST
module U32 = FStar.UInt32

open FStar.HyperStack.ST
open FStar.Mul
open LowStar.BufferOps

(** Kanban board CRDT in Low*: an array of LWW-Registers assigning each
    card to a column, plus a GCounter for card ID allocation.

    Each card slot is 3 × uint32: [column, timestamp, replica_id].
    Column values: 0 = unassigned, 1 = todo, 2 = doing, 3 = done.

    Buffer layout: 256 cards × 3 fields = 768 uint32 values.
    Merge uses per-slot LWW semantics: higher timestamp wins,
    higher replica_id breaks ties — identical to LWWRegister. *)

inline_for_extraction let max_cards : U32.t = 256ul
inline_for_extraction let buf_len : U32.t = 768ul

inline_for_extraction let col_none : U32.t = 0ul
inline_for_extraction let col_todo : U32.t = 1ul
inline_for_extraction let col_doing : U32.t = 2ul
inline_for_extraction let col_done : U32.t = 3ul

type card_columns = B.lbuffer U32.t (U32.v buf_len)

noeq type kanban = {
  columns: card_columns;
  counter: GCounter.gcounter;
}

(** Helper: compute base offset for a card's 3-element slot.
    card_id < 256  ⇒  card_id × 3 ≤ 765  ⇒  +2 < 768 = buf_len. *)
inline_for_extraction
let card_base (card_id: U32.t{U32.v card_id < U32.v max_cards})
  : Tot (b:U32.t{U32.v b + 2 < U32.v buf_len})
  = U32.mul card_id 3ul

(** Read a card's column assignment *)
val get_column: k:kanban -> card_id:U32.t{U32.v card_id < U32.v max_cards} -> Stack U32.t
  (requires fun h -> B.live h k.columns)
  (ensures fun h0 r h1 -> h0 == h1 /\
    r == B.get h0 k.columns (U32.v card_id * 3))
let get_column k card_id =
  let b = card_base card_id in
  k.columns.(b)

(** Read a card's timestamp *)
val get_timestamp: k:kanban -> card_id:U32.t{U32.v card_id < U32.v max_cards} -> Stack U32.t
  (requires fun h -> B.live h k.columns)
  (ensures fun h0 r h1 -> h0 == h1 /\
    r == B.get h0 k.columns (U32.v card_id * 3 + 1))
let get_timestamp k card_id =
  let b = card_base card_id in
  k.columns.(U32.add b 1ul)

(** Assign a card to a column with the given timestamp and replica id *)
val assign_card: k:kanban
  -> card_id:U32.t{U32.v card_id < U32.v max_cards}
  -> col:U32.t -> ts:U32.t -> rid:U32.t -> Stack unit
  (requires fun h -> B.live h k.columns)
  (ensures fun h0 _ h1 ->
    B.modifies (B.loc_buffer k.columns) h0 h1 /\
    B.live h1 k.columns /\
    B.get h1 k.columns (U32.v card_id * 3)     == col /\
    B.get h1 k.columns (U32.v card_id * 3 + 1) == ts  /\
    B.get h1 k.columns (U32.v card_id * 3 + 2) == rid)
let assign_card k card_id col ts rid =
  let b = card_base card_id in
  k.columns.(b) <- col;
  k.columns.(U32.add b 1ul) <- ts;
  k.columns.(U32.add b 2ul) <- rid

(** Merge one card slot using LWW semantics:
    higher timestamp wins; equal timestamps broken by higher replica_id. *)
val merge_slot: dst:card_columns -> src:card_columns
  -> b:U32.t{U32.v b + 2 < U32.v buf_len} -> Stack unit
  (requires fun h -> B.live h dst /\ B.live h src /\ B.disjoint dst src)
  (ensures fun h0 _ h1 ->
    B.modifies (B.loc_buffer dst) h0 h1 /\
    B.live h1 dst /\
    (let dt = B.get h0 dst (U32.v b + 1) in
     let st = B.get h0 src (U32.v b + 1) in
     let dr = B.get h0 dst (U32.v b + 2) in
     let sr = B.get h0 src (U32.v b + 2) in
     if U32.v st > U32.v dt then
       B.get h1 dst (U32.v b)     == B.get h0 src (U32.v b)     /\
       B.get h1 dst (U32.v b + 1) == B.get h0 src (U32.v b + 1) /\
       B.get h1 dst (U32.v b + 2) == B.get h0 src (U32.v b + 2)
     else if U32.v dt > U32.v st then
       B.get h1 dst (U32.v b)     == B.get h0 dst (U32.v b)     /\
       B.get h1 dst (U32.v b + 1) == B.get h0 dst (U32.v b + 1) /\
       B.get h1 dst (U32.v b + 2) == B.get h0 dst (U32.v b + 2)
     else if U32.v sr > U32.v dr then
       B.get h1 dst (U32.v b)     == B.get h0 src (U32.v b)     /\
       B.get h1 dst (U32.v b + 1) == B.get h0 src (U32.v b + 1) /\
       B.get h1 dst (U32.v b + 2) == B.get h0 src (U32.v b + 2)
     else
       B.get h1 dst (U32.v b)     == B.get h0 dst (U32.v b)     /\
       B.get h1 dst (U32.v b + 1) == B.get h0 dst (U32.v b + 1) /\
       B.get h1 dst (U32.v b + 2) == B.get h0 dst (U32.v b + 2)))
let merge_slot dst src b =
  let b1 = U32.add b 1ul in
  let b2 = U32.add b 2ul in
  let dt = dst.(b1) in
  let st = src.(b1) in
  if U32.gt st dt then begin
    dst.(b)  <- src.(b);
    dst.(b1) <- src.(b1);
    dst.(b2) <- src.(b2)
  end else if U32.lt st dt then
    ()
  else begin
    let dr = dst.(b2) in
    let sr = src.(b2) in
    if U32.gt sr dr then begin
      dst.(b)  <- src.(b);
      dst.(b1) <- src.(b1);
      dst.(b2) <- src.(b2)
    end
  end

(** Merge loop: iterate over all card slots *)
val merge_columns_loop: dst:card_columns -> src:card_columns
  -> i:U32.t{U32.v i <= U32.v max_cards} -> Stack unit
  (requires fun h -> B.live h dst /\ B.live h src /\ B.disjoint dst src)
  (ensures fun h0 _ h1 ->
    B.modifies (B.loc_buffer dst) h0 h1 /\
    B.live h1 dst)
  (decreases (U32.v max_cards - U32.v i))

let rec merge_columns_loop dst src i =
  if U32.lt i max_cards then begin
    merge_slot dst src (U32.mul i 3ul);
    merge_columns_loop dst src (U32.add i 1ul)
  end

(** Full merge: merge all card column assignments + card counter *)
val merge: dst:kanban -> src:kanban -> Stack unit
  (requires fun h ->
    B.live h dst.columns /\ B.live h src.columns /\
    B.live h dst.counter /\ B.live h src.counter /\
    B.disjoint dst.columns src.columns /\
    B.disjoint dst.counter src.counter /\
    B.disjoint dst.columns dst.counter /\
    B.disjoint src.columns src.counter /\
    B.disjoint dst.columns src.counter /\
    B.disjoint dst.counter src.columns)
  (ensures fun h0 _ h1 ->
    B.modifies (B.loc_union (B.loc_buffer dst.columns) (B.loc_buffer dst.counter)) h0 h1 /\
    B.live h1 dst.columns /\ B.live h1 dst.counter)
let merge dst src =
  merge_columns_loop dst.columns src.columns 0ul;
  GCounter.merge dst.counter src.counter
