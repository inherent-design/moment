import Base
import ./collections.bend as Text

# Adapted from the Apache-2.0 Rules common publication/freshness model.
# See docs/development/rule-provenance.md for source identities and scope.
type Version is Data:
  Version{key: String, revision: String}

def publish(allowed: Bool, old: String, candidate: String) -> String:
  Bool.pick(String, allowed, candidate, old)

def guards(left: Bool, right: Bool) -> Bool:
  Bool.and(left, right)

def has_key(+key: String, versions: +List<Version>) -> Bool:
  match versions:
    case Nil{}:
      False{}
    case Con{Version{actual, revision}, tail}:
      Bool.or(String.eq(key, actual), has_key(key, tail))

def consistent(+key: String, +revision: String, versions: +List<Version>) -> Bool:
  match versions:
    case Nil{}:
      True{}
    case Con{Version{actual, value}, tail}:
      Bool.and(Bool.or(Bool.not(String.eq(key, actual)), String.eq(revision, value)), consistent(key, revision, tail))

def one_current(+key: String, +revision: String, +versions: +List<Version>) -> Bool:
  Bool.and(has_key(key, versions), consistent(key, revision, versions))

def fresh(required: +List<Version>, +actual: +List<Version>) -> Bool:
  match required:
    case Nil{}:
      True{}
    case Con{Version{key, revision}, tail}:
      Bool.and(one_current(key, revision, actual), fresh(tail, actual))
