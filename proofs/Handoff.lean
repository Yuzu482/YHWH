-- SPDX-License-Identifier: Apache-2.0
import Std

/-!
Structural model for YHWH host handoff. Verify with Lean 4.36.0:
    lean proofs/Handoff.lean

The host supplies the authorized data universe, dependency edges, actual
measurements, and validated contiguous receipts. This model does not decide
authority, establish trust in a digest, or verify JavaScript or model prose.
-/
namespace Yhwh.Handoff

section Retention
variable {Field : Type} (required : Field → Prop) (depends : Field → Field → Prop)

/-- Include a dependency even if it is not a direct root. Edges may be cyclic. -/
inductive Retained : Field → Prop
  | root {x} : required x → Retained x
  | dep {x y} : Retained x → depends x y → Retained y

theorem required_retained {x : Field} (h : required x) : Retained required depends x :=
  .root h

theorem dependencies_retained {x y : Field}
    (hx : Retained required depends x) (edge : depends x y) :
    Retained required depends y := .dep hx edge

theorem least_closed (keep : Field → Prop)
    (includes : ∀ f, required f → keep f)
    (closed : ∀ a b, keep a → depends a b → keep b)
    {x : Field} (h : Retained required depends x) : keep x := by
  induction h with
  | root hx => exact includes _ hx
  | dep _ edge ih => exact closed _ _ ih edge

/-- An eviction order can change, but every removed field must be optional. -/
theorem protected_survives (evict : Field → Prop)
    (authorized : ∀ f, evict f → ¬ Retained required depends f)
    {x : Field} (hx : Retained required depends x) : ¬ evict x := by
  intro h
  exact authorized x h hx
end Retention

section Sequence
/-- Single consumer. seq is one-based. Duplicate and out-of-order
acknowledgements cannot advance the consumed prefix. -/
def advance (consumed seq : Nat) := if seq = consumed + 1 then seq else consumed

theorem acknowledgement_idempotent (consumed seq : Nat) :
    advance (advance consumed seq) seq = advance consumed seq := by
  unfold advance
  by_cases h : seq = consumed + 1
  · simp [h]
  · simp [h]

theorem acknowledgement_contiguous (consumed seq : Nat) :
    consumed ≤ advance consumed seq ∧ advance consumed seq ≤ consumed + 1 := by
  unfold advance
  split <;> omega

theorem checkpoint_does_not_cover_pending {frozen ack delivered generated : Nat}
    (hf : frozen ≤ ack) (ha : ack ≤ delivered) (hd : delivered ≤ generated) :
    frozen ≤ generated ∧ ∀ n, ack < n → frozen < n := by
  constructor
  · omega
  · intro n h
    omega

variable {Event : Type}

/-- A frozen cut remains valid for the original prefix when messages arrive.
The order and contents of the unconsumed suffix are preserved. -/
theorem late_messages_preserved (events late : List Event) (cut : Nat)
    (bound : cut ≤ events.length) :
    (events ++ late).take cut = events.take cut ∧
    (events ++ late).drop cut = events.drop cut ++ late := by
  induction cut generalizing events with
  | zero => simp
  | succ n ih =>
      cases events with
      | nil => simp at bound
      | cons event rest =>
          have h := ih rest (by simpa using bound)
          simp [h.1, h.2]

theorem incremental_suffix (events : List Event) {old new : Nat} (h : old ≤ new) :
    (events.drop old).drop (new - old) = events.drop new := by
  rw [List.drop_drop, Nat.add_sub_of_le h]

/-- The working view keeps unresolved originals in the consumed prefix and
every original in the suffix, including material received during compaction. -/
def visible (pinned : Event → Bool) (events : List Event) (cut : Nat) :=
  (events.take cut).filter pinned ++ events.drop cut

theorem pins_preserved (pinned : Event → Bool) (events : List Event) (cut : Nat) :
    (visible pinned events cut).filter pinned = events.filter pinned := by
  unfold visible
  rw [List.filter_append, List.filter_filter]
  simp only [Bool.and_self]
  rw [← List.filter_append, List.take_append_drop]

theorem visible_after_append (pinned : Event → Bool) (events late : List Event)
    (cut : Nat) (bound : cut ≤ events.length) :
    visible pinned (events ++ late) cut = visible pinned events cut ++ late := by
  have h := late_messages_preserved events late cut bound
  unfold visible
  rw [h.1, h.2, List.append_assoc]
end Sequence

section Dictionary
/-- Consider only slots declared dictionary-eligible in the authorized
projection. A reference is emitted only when its value matches exactly. -/
inductive Slot
  | literal (text : String)
  | ref (index : Nat)

variable (table : List String) (lookup : String → Option Nat)
def encode (value : String) : Slot :=
  match lookup value with
  | none => .literal value
  | some i => if table[i]? = some value then .ref i else .literal value

def decode : Slot → Option String
  | .literal s => some s
  | .ref i => table[i]?

@[simp] theorem slot_round_trip (s : String) :
    decode table (encode table lookup s) = some s := by
  unfold encode
  cases lookup s with
  | none => rfl
  | some i =>
      simp only
      split
      · assumption
      · rfl

theorem projection_round_trip (authorized : List String) :
    (authorized.map (encode table lookup)).map (decode table) = authorized.map some := by
  induction authorized with
  | nil => rfl
  | cons _ _ ih => simp [ih]
end Dictionary

section Authorization
/-- Abstract normalized path segments. The production host is responsible
for canonicalization, workspace membership, freshness and actual permissions. -/
abbrev ScopePath := List String

def inScope (files trees : List ScopePath) (path : ScopePath) : Bool :=
  files.contains path || trees.any (fun dir => dir.isPrefixOf path)

def permitted (files trees sources : List ScopePath) : Bool :=
  !sources.isEmpty && sources.all (inScope files trees)

theorem all_sources_in_scope {files trees sources : List ScopePath}
    (h : permitted files trees sources = true) :
    sources ≠ [] ∧ ∀ path ∈ sources, inScope files trees path = true := by
  simpa [permitted] using h

theorem mixed_sources_rejected {files trees sources : List ScopePath}
    {path : ScopePath} (member : path ∈ sources) (denied : inScope files trees path = false) :
    permitted files trees sources = false := by
  cases h : permitted files trees sources with
  | false => rfl
  | true =>
      have allowed := (all_sources_in_scope h).2 path member
      simp [denied] at allowed
end Authorization

def fits (input reserve model role : Nat) : Bool :=
  decide (input + reserve ≤ min model role)

/-- The measured hard-budget decision uses the smaller of two caps.
A diagnostic shadow run makes no claim about the selected input fitting. -/
theorem admitted_within_both_limits (input reserve model role : Nat)
    (admitted : fits input reserve model role = true) :
    input + reserve ≤ model ∧ input + reserve ≤ role := by
  simp only [fits, decide_eq_true_eq] at admitted
  omega

end Yhwh.Handoff
