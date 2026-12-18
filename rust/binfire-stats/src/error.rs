//! Why a method could not give a result. Methods return this; they do not panic on data.

#[derive(Clone, Debug, PartialEq)]
pub enum StatError {
    /// Fewer observations than the method needs.
    TooFewObservations { needed: usize, got: usize },
    /// Inputs that must have matching sizes do not.
    SizeMismatch(String),
    /// A variable has the same value everywhere, so nothing can be tested.
    Constant(String),
    /// A matrix cannot be used as required (singular, not positive definite, ...).
    Singular(String),
    /// An iteration did not settle.
    NotConverged(String),
    /// Anything else, in plain words.
    Invalid(String),
}

impl std::fmt::Display for StatError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            StatError::TooFewObservations { needed, got } => write!(f, "Needs at least {needed} observations, got {got}."),
            StatError::SizeMismatch(m) | StatError::Constant(m) | StatError::Singular(m) | StatError::NotConverged(m) | StatError::Invalid(m) => f.write_str(m),
        }
    }
}

impl std::error::Error for StatError {}

pub type Result<T> = std::result::Result<T, StatError>;
