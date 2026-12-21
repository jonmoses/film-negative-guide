// StoreKit 2 calls for the Invertr unlock, exposed to Rust with @_cdecl.
//
// Each function starts its async StoreKit call in a Task and blocks on a DispatchSemaphore until
// it finishes. Rust calls these only from the blocking pool, never from the main thread, so the
// wait cannot deadlock the main actor.

import Foundation
import StoreKit
import SwiftRs

private let productID = "com.filmnegativeguide.fng.unlock"

private final class Box<T>: @unchecked Sendable {
    var value: T
    init(_ value: T) { self.value = value }
}

private let errorLock = NSLock()
private var lastError = ""

private func setLastError(_ message: String) {
    errorLock.lock()
    lastError = message
    errorLock.unlock()
}

/// Runs `body` in a Task and waits for its result.
private func blocking<T>(_ fallback: T, _ body: @escaping @Sendable () async -> T) -> T {
    let box = Box(fallback)
    let done = DispatchSemaphore(value: 0)
    Task.detached {
        box.value = await body()
        done.signal()
    }
    done.wait()
    return box.value
}

/// True when a verified, unrevoked transaction of the unlock is among the current entitlements.
private func ownsUnlock() async -> Bool {
    for await result in Transaction.currentEntitlements {
        if case .verified(let transaction) = result,
           transaction.productID == productID,
           transaction.revocationDate == nil {
            return true
        }
    }
    return false
}

private func loadProduct() async throws -> Product? {
    try await Product.products(for: [productID]).first
}

@_cdecl("store_unlocked")
public func storeUnlocked() -> Bool {
    blocking(false) { await ownsUnlock() }
}

@_cdecl("store_price")
public func storePrice() -> SRString? {
    let price: String? = blocking(nil) {
        do {
            guard let product = try await loadProduct() else {
                setLastError("The unlock is not available from the App Store right now.")
                return nil
            }
            return product.displayPrice
        } catch {
            setLastError(error.localizedDescription)
            return nil
        }
    }
    return price.map { SRString($0) }
}

/// 0 purchased, 1 canceled, 2 pending, -1 error (see store_last_error).
@_cdecl("store_purchase")
public func storePurchase() -> Int {
    blocking(-1) {
        do {
            guard let product = try await loadProduct() else {
                setLastError("The unlock is not available from the App Store right now.")
                return -1
            }
            switch try await product.purchase() {
            case .success(let verification):
                switch verification {
                case .verified(let transaction):
                    await transaction.finish()
                    return 0
                case .unverified(_, let error):
                    setLastError("The App Store could not verify the purchase: \(error.localizedDescription)")
                    return -1
                }
            case .userCancelled:
                return 1
            case .pending:
                return 2
            @unknown default:
                setLastError("The App Store returned an unknown purchase result.")
                return -1
            }
        } catch {
            setLastError(error.localizedDescription)
            return -1
        }
    }
}

/// 1 owned, 0 not owned, -1 error (see store_last_error).
@_cdecl("store_restore")
public func storeRestore() -> Int {
    blocking(-1) {
        do {
            try await AppStore.sync()
        } catch {
            setLastError(error.localizedDescription)
            return -1
        }
        return await ownsUnlock() ? 1 : 0
    }
}

@_cdecl("store_last_error")
public func storeLastError() -> SRString {
    errorLock.lock()
    defer { errorLock.unlock() }
    return SRString(lastError)
}
