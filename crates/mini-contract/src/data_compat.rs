//! Check a stored-data sample against the JSON pointers and JSON types a previous reader needs.
use serde_json::Value;

/// Returns a diagnostic for each missing or differently typed value. Array indices refer to
/// specific sample elements. The caller chooses representative samples and exercises the reader.
pub fn check_read_fields(sample: &Value, required: &[(&str, &str)]) -> Vec<String> {
    let mut errors = Vec::new();
    for &(pointer, expected) in required {
        let actual = match sample.pointer(pointer) {
            Some(Value::Null) => "null",
            Some(Value::Bool(_)) => "boolean",
            Some(Value::Number(_)) => "number",
            Some(Value::String(_)) => "string",
            Some(Value::Array(_)) => "array",
            Some(Value::Object(_)) => "object",
            None => {
                errors.push(format!("{pointer} is missing"));
                continue;
            }
        };
        if actual != expected {
            errors.push(format!("{pointer} requires {expected}, found {actual}"));
        }
    }
    errors
}
