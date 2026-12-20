//! The Invertr unlock: one non-consumable in-app purchase over StoreKit 2.
//!
//! On Apple targets every call goes to the `StoreBridge` Swift package (linked by `build.rs`
//! through swift-rs). Those calls block until StoreKit answers, so callers run them on the
//! blocking pool, never on the main thread. Every other target is always unlocked.

/// The App Store product identifier of the unlock.
pub const PRODUCT_ID: &str = "com.filmnegativeguide.fng.unlock";

/// Debug builds only: `1` unlocks and `0` locks without asking StoreKit.
const OVERRIDE_VAR: &str = "FNG_UNLOCKED";

/// How a purchase ended when it did not fail.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PurchaseResult {
    Purchased,
    Canceled,
    Pending,
}

#[cfg(debug_assertions)]
fn unlock_override() -> Option<bool> {
    match std::env::var(OVERRIDE_VAR).as_deref() {
        Ok("1") => Some(true),
        Ok("0") => Some(false),
        _ => None,
    }
}

#[cfg(not(debug_assertions))]
fn unlock_override() -> Option<bool> {
    None
}

/// Whether the unlock is owned (a verified, unrevoked transaction of `PRODUCT_ID`).
pub fn unlocked() -> bool {
    unlock_override().unwrap_or_else(platform::unlocked)
}

/// The unlock's localized price, StoreKit's `displayPrice`; `None` when the product cannot be loaded.
pub fn price_label() -> Option<String> {
    platform::price_label()
}

/// Starts the App Store purchase sheet and waits for it to end.
pub fn purchase() -> Result<PurchaseResult, String> {
    platform::purchase()
}

/// Syncs with the App Store (`AppStore.sync()`), then reports whether the unlock is owned.
pub fn restore() -> Result<bool, String> {
    platform::restore()
}

#[cfg(target_vendor = "apple")]
mod platform {
    use super::PurchaseResult;
    use swift_rs::{Bool, Int, SRString, swift};

    swift!(fn store_unlocked() -> Bool);
    swift!(fn store_price() -> Option<SRString>);
    swift!(fn store_purchase() -> Int);
    swift!(fn store_restore() -> Int);
    swift!(fn store_last_error() -> SRString);

    fn last_error() -> String {
        // SAFETY: the Swift function takes no arguments and returns an owned string.
        let message = unsafe { store_last_error() }.to_string();
        if message.is_empty() {
            "The App Store did not answer.".to_string()
        } else {
            message
        }
    }

    pub fn unlocked() -> bool {
        // SAFETY: no arguments; the Swift side blocks until StoreKit answers.
        unsafe { store_unlocked() }
    }

    pub fn price_label() -> Option<String> {
        // SAFETY: as above.
        unsafe { store_price() }.map(|price| price.to_string())
    }

    pub fn purchase() -> Result<PurchaseResult, String> {
        // SAFETY: as above.
        match unsafe { store_purchase() } {
            0 => Ok(PurchaseResult::Purchased),
            1 => Ok(PurchaseResult::Canceled),
            2 => Ok(PurchaseResult::Pending),
            _ => Err(last_error()),
        }
    }

    pub fn restore() -> Result<bool, String> {
        // SAFETY: as above.
        match unsafe { store_restore() } {
            1 => Ok(true),
            0 => Ok(false),
            _ => Err(last_error()),
        }
    }
}

#[cfg(not(target_vendor = "apple"))]
mod platform {
    use super::PurchaseResult;

    pub fn unlocked() -> bool {
        true
    }

    pub fn price_label() -> Option<String> {
        None
    }

    pub fn purchase() -> Result<PurchaseResult, String> {
        Ok(PurchaseResult::Purchased)
    }

    pub fn restore() -> Result<bool, String> {
        Ok(true)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Mutex;

    // The override is process-wide environment, so the tests that set it run one at a time.
    static ENV: Mutex<()> = Mutex::new(());

    fn with_override<T>(value: Option<&str>, body: impl FnOnce() -> T) -> T {
        let _guard = ENV.lock().unwrap_or_else(|e| e.into_inner());
        // SAFETY: every test that reads or writes FNG_UNLOCKED holds ENV.
        unsafe {
            match value {
                Some(v) => std::env::set_var(OVERRIDE_VAR, v),
                None => std::env::remove_var(OVERRIDE_VAR),
            }
        }
        let out = body();
        unsafe { std::env::remove_var(OVERRIDE_VAR) };
        out
    }

    #[test]
    fn product_id_is_the_unlock() {
        assert_eq!(PRODUCT_ID, "com.filmnegativeguide.fng.unlock");
    }

    #[cfg(debug_assertions)]
    #[test]
    fn override_one_unlocks_without_storekit() {
        assert!(with_override(Some("1"), unlocked));
    }

    #[cfg(debug_assertions)]
    #[test]
    fn override_zero_locks_without_storekit() {
        assert!(!with_override(Some("0"), unlocked));
    }

    #[cfg(not(target_vendor = "apple"))]
    #[test]
    fn off_apple_always_unlocked_with_no_price() {
        assert!(with_override(None, unlocked));
        assert_eq!(price_label(), None);
        assert_eq!(purchase(), Ok(PurchaseResult::Purchased));
        assert_eq!(restore(), Ok(true));
    }
}
