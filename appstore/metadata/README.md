# App Store listing and release

Invertr is published under the owner's personal Apple Developer account. Nothing secret (team ID, certificates, profiles, API keys) is committed; the build scripts read it from the environment.

## Listing text

| File | App Store Connect field | Limit |
| --- | --- | --- |
| `name.txt` | Name | 30 characters |
| `subtitle.txt` | Subtitle | 30 characters |
| `keywords.txt` | Keywords | 100 characters |
| `promotional.txt` | Promotional Text | 170 characters |
| `description.txt` | Description | 1,200 characters (our own limit) |
| `privacy.md` | App Privacy | Data Not Collected |
| `review-notes.md` | App Review Information, Notes | |
| `iap.md` | In-App Purchase fields | |
| `app-information.md` | Categories, age rating, copyright, URLs | |

`appstore/site/` holds the privacy policy and support pages, published with `npx wrangler deploy` from `appstore/` (Cloudflare, Worker `invertr`); `appstore/screenshots/` holds the Mac (2880 by 1800) and iPad (2752 by 2064) screenshots.

Check the limits with `wc -m appstore/metadata/*.txt`.

## Steps, once, on the owner's personal account

1. Enroll in the Apple Developer Program as an individual ($99 a year) at developer.apple.com/programs, if not already enrolled. Note the Team ID (Membership details); it is `APPLE_TEAM_ID`.
2. In Certificates, Identifiers & Profiles, register the explicit App ID `com.filmnegativeguide.fng` with the In-App Purchase capability and the Increased Memory Limit capability (iPad).
3. In App Store Connect, create the app record: New App, platforms macOS and iOS, name `Invertr – Negative Converter`, bundle ID `com.filmnegativeguide.fng`, SKU of your choice. One record with one bundle ID on both platforms makes it a universal purchase. The iOS build runs on iPad only (its device family is iPad).
4. In the app record, In-App Purchases: create a Non-Consumable with product ID `com.filmnegativeguide.fng.unlock`, reference name "Invertr Unlock", price $19.99 (the 19.99 USD tier), display name and description for the store, and a review screenshot of the Export screen. Submit it with the first version.
5. Pricing and Availability: the app itself is Free.
6. Create the Mac certificates ("Mac App Distribution", shown as 3rd Party Mac Developer Application, and "Mac Installer Distribution", shown as 3rd Party Mac Developer Installer) and install them in the login keychain.
7. Create the Mac App Store provisioning profile for `com.filmnegativeguide.fng` (Distribution, Mac App Store Connect), download it, and set `APPLE_PROVISIONING_PROFILE_MAC` to its path.
8. For iPad, sign in to Xcode with the same Apple Account (Xcode, Settings, Accounts); `scripts/appstore/build-ipad.sh` lets Xcode sign automatically with that team.
9. In App Store Connect, Users and Access, Integrations: create an App Store Connect API key (App Manager role) and keep the `.p8` file outside the repository. Transporter and `xcrun altool` can use it; Transporter also accepts the Apple Account sign-in.
10. Build: `APPLE_TEAM_ID=... APPLE_PROVISIONING_PROFILE_MAC=... scripts/appstore/build-mac.sh` writes `dist-appstore/Invertr.pkg`; `APPLE_TEAM_ID=... scripts/appstore/build-ipad.sh` writes `dist-appstore/Invertr.ipa`.
11. Upload both with Transporter (Mac App Store), then choose the builds in the macOS and iOS versions, paste the listing text, add screenshots, and submit for review.
