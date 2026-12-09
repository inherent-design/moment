import Base
import ./collections.bend as Text
import ./accounting.bend as Budget
import ./captures.bend as Capture

type Decision is Data:
  HousekeepingKeepProtected{}
  HousekeepingKeepSelected{}
  HousekeepingKeepActive{}
  HousekeepingKeepRequired{}
  HousekeepingDeferClassification{}
  HousekeepingDeferCoverage{}
  HousekeepingDeferPolicy{}
  HousekeepingDeferEvidence{}
  HousekeepingDeferReaders{}
  HousekeepingDeferLoss{}
  HousekeepingCandidate{}

def protected_role(role: String) -> Bool:
  Text.contains(Con{"source", Con{"world", Con{"state", Con{"recovery", Con{"private", Con{"release", Nil{}}}}}}}, role)

def reducible_role(role: String) -> Bool:
  Text.contains(Con{"environment", Con{"staging", Con{"intermediate", Nil{}}}}, role)

def index_root(+role: String, selected: Bool, terminal: Bool, obligation: Bool) -> Bool:
  Bool.or(obligation, Bool.or(Bool.not(terminal), Bool.or(Text.contains(Con{"result", Con{"witness", Con{"shared-input", Nil{}}}}, role), Bool.and(selected, String.eq(role, "environment")))))

def use_root(+use: String) -> Bool:
  Bool.or(String.eq(use, "support"), String.eq(use, "pin"))

# A candidate still needs the existing native preservation/authority boundary.
def decision(+role: String, protected: Bool, selected: Bool, terminal: Bool, sealed: Bool, coverage: Bool, required: Bool, readers: Bool, policy: Bool, evidence: Bool, loss: Bool) -> Decision:
  Bool.pick(Decision, Bool.or(protected, protected_role(role)), HousekeepingKeepProtected{},
    Bool.pick(Decision, required, HousekeepingKeepRequired{},
      Bool.pick(Decision, Bool.and(selected, String.eq(role, "environment")), HousekeepingKeepSelected{},
        Bool.pick(Decision, Bool.not(terminal), HousekeepingKeepActive{},
          Bool.pick(Decision, Bool.not(reducible_role(role)), HousekeepingDeferClassification{},
            Bool.pick(Decision, Bool.not(Bool.and(sealed, evidence)), HousekeepingDeferEvidence{},
              Bool.pick(Decision, Bool.not(coverage), HousekeepingDeferCoverage{},
                Bool.pick(Decision, Bool.not(policy), HousekeepingDeferPolicy{},
                  Bool.pick(Decision, readers, HousekeepingDeferReaders{},
                    Bool.pick(Decision, loss, HousekeepingCandidate{}, HousekeepingDeferLoss{}))))))))))

def capacity_total(available: Budget.Count, total: Budget.Amount) -> Bool:
  match total:
    case Budget.BudgetOverflow{}:
      False{}
    case Budget.BudgetFinite{total}:
      Budget.le(total, available)

def capacity(available: Budget.Count, reservations: +List<Budget.Count>) -> Bool:
  capacity_total(available, Capture.sum(reservations))

def acquire(held: Bool, writer: Bool, retiring: Bool, write: Bool) -> Bool:
  Bool.and(Bool.not(retiring), Bool.and(Bool.not(writer), Bool.not(Bool.and(write, held))))

# Hysteresis reports pressure; it grants no retirement or task authority.
def pressure(active: Bool, +available: Budget.Count, low: Budget.Count, target: Budget.Count) -> Bool:
  Bool.pick(Bool, Budget.le(available, low), True{},
    Bool.pick(Bool, Budget.le(target, available), False{}, active))
