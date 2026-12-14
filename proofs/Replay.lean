-- SPDX-License-Identifier: Apache-2.0
-- Developer-only driver, built and run by check.mjs in an isolated directory.
import Handoff
import Lean.Data.Json
import Lean.Elab.Command
import Lean.Util.CollectAxioms

open Lean Yhwh.Handoff

-- Inspect the compiled module, including auxiliary theorems, rather than
-- guessing theorem names from source lines or accepting a successful build.
run_cmd do
  let env ← getEnv
  let some idx := env.getModuleIdx? `Handoff | throwError "Handoff module missing"
  for info in env.header.moduleData[idx.toNat]!.constants do
    if let .axiomInfo _ := info then
      throwError "Unexpected project axiom {info.name}"
    if let .thmInfo _ := info then
      let deps ← collectAxioms info.name
      if deps.contains `sorryAx then
        throwError "Found sorryAx in {info.name}"
      if info.name.getPrefix == `Yhwh.Handoff then
        IO.println s!"theorem {info.name}"

structure BudgetCase where
  input : Nat
  reserve : Nat
  model : Nat
  role : Nat
  expected : Bool
  deriving FromJson

structure ScopeCase where
  files : List ScopePath
  trees : List ScopePath
  sources : List ScopePath
  expected : Bool
  deriving FromJson

structure DictionaryCase where
  slots : List String
  expected : List Int
  deriving FromJson

structure Vectors where
  version : Nat
  budgets : List BudgetCase
  scopes : List ScopeCase
  dictionaries : List DictionaryCase
  deriving FromJson

/-- Each symbol stands for one eligible long literal. Length and padding
heuristics are tested separately in the JS implementation. -/
def indices (slots : List String) : List Int :=
  let table := slots.eraseDups.filter (fun s => slots.count s > 1)
  slots.map fun s =>
    match encode table (fun t => table.idxOf? t) s with
    | .literal _ => -1
    | .ref i => Int.ofNat i

def main (args : List String) : IO Unit := do
  let [file] := args | throw (IO.userError "Expected one vector file")
  let data ← IO.FS.readFile file
  let vectors : Vectors ← IO.ofExcept (Json.parse data >>= fromJson?)
  unless vectors.version == 1 do throw (IO.userError "Unexpected vector version")
  for b in vectors.budgets do
    let result := fits b.input b.reserve b.model b.role
    unless result == b.expected do throw (IO.userError "Budget mismatch")
    IO.println s!"budget {result}"
  for s in vectors.scopes do
    let result := permitted s.files s.trees s.sources
    unless result == s.expected do throw (IO.userError "Scope mismatch")
    IO.println s!"scope {result}"
  for d in vectors.dictionaries do
    let result := indices d.slots
    unless result == d.expected do throw (IO.userError "Dictionary mismatch")
    IO.println s!"dictionary {result}"
  for n in [0:7] do
    let journal := (List.range n).map (· + 1)
    for cut in [0:n+1] do
      for mask in [0:2^n] do
        let pins := fun i : Nat => mask.testBit (i - 1)
        IO.println s!"view [{n},{cut},{mask},{visible pins journal cut},{journal.drop cut}]"
  for consumed in [0:7] do
    for seq in [1:7] do
      IO.println s!"ack [{consumed},{seq},{advance consumed seq}]"
