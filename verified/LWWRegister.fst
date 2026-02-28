module LWWRegister

module U32 = FStar.UInt32
module B = LowStar.Buffer
module HST = FStar.HyperStack.ST

open FStar.HyperStack.ST
open LowStar.BufferOps

(** LWW-Register in Low*: value + timestamp + replica_id, all uint32.
    Stored as a 3-element buffer: [value, timestamp, replica_id]. *)

inline_for_extraction let idx_value : U32.t = 0ul
inline_for_extraction let idx_timestamp : U32.t = 1ul
inline_for_extraction let idx_replica_id : U32.t = 2ul

type lww_register = B.lbuffer U32.t 3

val get_value: r:lww_register -> Stack U32.t
  (requires fun h -> B.live h r)
  (ensures fun h0 v h1 -> h0 == h1 /\ v == B.get h0 r 0)
let get_value r = r.(idx_value)

val get_timestamp: r:lww_register -> Stack U32.t
  (requires fun h -> B.live h r)
  (ensures fun h0 v h1 -> h0 == h1 /\ v == B.get h0 r 1)
let get_timestamp r = r.(idx_timestamp)

val get_replica_id: r:lww_register -> Stack U32.t
  (requires fun h -> B.live h r)
  (ensures fun h0 v h1 -> h0 == h1 /\ v == B.get h0 r 2)
let get_replica_id r = r.(idx_replica_id)

(** Merge src into dst: higher timestamp wins, replica_id breaks ties *)
val merge: dst:lww_register -> src:lww_register -> Stack unit
  (requires fun h -> B.live h dst /\ B.live h src /\ B.disjoint dst src)
  (ensures fun h0 _ h1 ->
    B.modifies (B.loc_buffer dst) h0 h1 /\
    B.live h1 dst /\
    (let dt = B.get h0 dst 1 in
     let st = B.get h0 src 1 in
     let dr = B.get h0 dst 2 in
     let sr = B.get h0 src 2 in
     if U32.v st > U32.v dt then
       B.get h1 dst 0 == B.get h0 src 0 /\
       B.get h1 dst 1 == B.get h0 src 1 /\
       B.get h1 dst 2 == B.get h0 src 2
     else if U32.v dt > U32.v st then
       B.get h1 dst 0 == B.get h0 dst 0 /\
       B.get h1 dst 1 == B.get h0 dst 1 /\
       B.get h1 dst 2 == B.get h0 dst 2
     else if U32.v sr > U32.v dr then
       B.get h1 dst 0 == B.get h0 src 0 /\
       B.get h1 dst 1 == B.get h0 src 1 /\
       B.get h1 dst 2 == B.get h0 src 2
     else
       B.get h1 dst 0 == B.get h0 dst 0 /\
       B.get h1 dst 1 == B.get h0 dst 1 /\
       B.get h1 dst 2 == B.get h0 dst 2))
let merge dst src =
  let dt = dst.(idx_timestamp) in
  let st = src.(idx_timestamp) in
  if U32.gt st dt then begin
    dst.(idx_value) <- src.(idx_value);
    dst.(idx_timestamp) <- src.(idx_timestamp);
    dst.(idx_replica_id) <- src.(idx_replica_id)
  end else if U32.lt st dt then
    ()
  else begin
    let dr = dst.(idx_replica_id) in
    let sr = src.(idx_replica_id) in
    if U32.gt sr dr then begin
      dst.(idx_value) <- src.(idx_value);
      dst.(idx_timestamp) <- src.(idx_timestamp);
      dst.(idx_replica_id) <- src.(idx_replica_id)
    end
  end

(** Update register value *)
val update: r:lww_register -> v:U32.t -> ts:U32.t -> rid:U32.t -> Stack unit
  (requires fun h -> B.live h r)
  (ensures fun h0 _ h1 ->
    B.modifies (B.loc_buffer r) h0 h1 /\
    B.get h1 r 0 == v /\
    B.get h1 r 1 == ts /\
    B.get h1 r 2 == rid)
let update r v ts rid =
  r.(idx_value) <- v;
  r.(idx_timestamp) <- ts;
  r.(idx_replica_id) <- rid
