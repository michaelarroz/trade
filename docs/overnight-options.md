# Overnight options strategy policy

This is a technical execution policy, not a named alert service. A provider must implement the documented API and signed webhook contract. An API key alone does not establish compatibility.

These settings belong only to `overnight-condor-v1`. The framework must not apply them to another strategy. Selecting a future strategy will require that adapter's own settings schema, execution policies, provider contract and tests. No such strategies are currently selectable.

## Decision and allocation

Use the authorized API's exact `action=TRADE`, never `appAction`. No sublevel reconstruction, hardcoded strategy classification, loss progression, VIX threshold or discretionary override is permitted. Base Level 2 is supported when the provider says TRADE; other known base levels follow the same rule. `supportedLevels` is a schema compatibility allowlist, not a trade filter. New configurations accept Levels 1–4, including the documented Level 3/4 signals. Existing installations retain their saved list: review and update it through `preview`/`configure`; an upgrade never silently edits member settings. Unknown levels fail closed for the entire pair and require a reviewed compatibility update. Do not copy the provider's current level-to-TRADE rules into this bot; those rules can change independently, and `action` remains authoritative.

## Member key and instructions

Select this strategy and run `npm run cli -- strategy-guide`. Set your provider’s HTTPS origin through `npm run cli -- secret TRADE_ALERT_API_ORIGIN` and your individual key through `npm run cli -- secret TRADE_ALERT_API_KEY`, then restart the receiver and run `npm run cli -- provider-check`. Follow [setup.md](setup.md) for baseline and signed callback verification. The API supplies shared strategy alerts, not your broker credentials, account, sizing or configuration instructions. This repository supplies the setup instructions for your agent. No member needs the original owner's app, chats or private files. These requirements belong to this strategy; future providers must define their own credential and onboarding contracts.

Resolve both latest records with the same `alertDate` and `expirationDate`. Null, missing, stale or mismatched counterpart data is unresolved, even when that index's configured quantity is zero. Valid matching SKIP or an explicit zero quantity excludes that index. Invalid schema, dates or connectivity never enlarge the other side.

| SPX/RUT base | Provider actions | Final SPX/RUT |
|---|---|---|
| 8/8 | TRADE/TRADE | 4/4 |
| 5/3 | TRADE/TRADE | 2/1 |
| 1/1 | TRADE/TRADE | 0/0 |
| 8/0 | TRADE/TRADE | 8/0 |
| 8/8 | TRADE/SKIP | 8/0 |
| 8/8 | SKIP/TRADE | 0/8 |

If both qualify, halve each base independently and round down. Do not reevaluate eligibility after rounding. If only one qualifies, it retains its full base. This allocates contracts, not equal dollars of risk. Quantities are nonnegative integers, each representing a complete four-leg condor.

Freeze pair, eligibility, quantities and configuration revision atomically before submissions. A later denial, rejection, delay, partial fill, zero setting or SKIP cannot transfer allocation to the other side. Setting changes affect future unclaimed plans only. One strategy-level expiration/index guard and one provider source guard survive account/broker changes.

## Execution settings for this strategy

| Selected broker | Overnight Options execution policy |
|---|---|
| Tradier | One four-leg **Day market** order. No limit-price option and no guaranteed minimum credit. |
| tastytrade | One four-leg **Day net-credit limit**, with a persisted step-down ladder. No market fallback. |

The proposed tastytrade settings, requiring member review, are:

```json
{
  "kind": "LADDER",
  "start": 1.95,
  "decrement": 0.05,
  "intervalSeconds": 5,
  "floors": { "SPX": 1.40, "RUT": 1.35 }
}
```

These are under `strategySettings.pricing`, never framework-wide defaults. Tradier's corresponding value is `{"kind":"MARKET"}`. `UNSET` is the safe initial value for either broker. After member activation, the live adapter submits the selected type to that member’s production account. Development tests use mocked HTTP.

A ladder lowers the requested credit by one step only after current status, fills, authorization, quotes and preview are checked. Five seconds is a scheduling target. The provider's minimum refetch interval can slow replacements to 30 seconds or longer; it takes precedence over the target. Scheduling delays never justify several rushed replacements. At the floor, leave the remaining order until its approved cancellation deadline. A limit order can remain unfilled.

Replacement lineage and remaining quantity are persisted before a mutation. Late fills still consume the original allocation. Unknown or ambiguous outcomes are reconciled and may require review; they never permit a blind retry. The live tastytrade adapter uses native PUT cancel/replace, retaining the original legs, quantity and wire correlation while persisting each new broker ID and parent link. It does not perform cancel-then-POST replacement. After any partial fill, live repricing stops: the remainder stays at the current price until filled or canceled. Synthetic tests also exercise remaining-quantity budgeting independently of this broker constraint.

## Timing and contracts

Use America/New_York dates and an explicit session calendar. Enter on the alert date for the next trading session's expiration; never catch up on expiration morning. A Friday/Monday or holiday gap can be valid. Require known early-close/DST behavior. API `generatedAt` is response generation time, not publication time; `expiresAt` does not extend the entry window.

The member must choose entry-open, last-entry and unfilled-cancellation offsets relative to alert-day cash close. The hard cancellation deadline must follow or equal the entry cutoff. LIVE obtains cash-session dates and early closes from the selected broker calendar and checks listed contracts and fresh quotes. This adapter is restricted to regular-session Day routing, bounded by cash close plus 15 minutes (and tastytrade instrument stops-trading-at). Curb and GTH routing are not enabled. Confirm the intended window with the broker; no live timing defaults are chosen for the member. Fixture dates and times are simulation-only.

Each condor has buy-to-open `putBuy`, sell-to-open `putSell`, sell-to-open `callSell`, buy-to-open `callBuy`, all with equal quantity and the exact expiry. Require positive ordered distinct strikes and broker-listed PM-settled SPXW/RUTW contracts. Do not synthesize live symbols, substitute AM products, choose another expiration, split legs, or change the supplied widths.

## Preflight and position lifecycle

Require verified option permissions, exact instruments and tick rules, current valid bid/ask evidence, real-time quote entitlement and valid timestamps, buying power and existing positions/orders. Missing data blocks the full plan; zero/invented quotes are prohibited. Reserve combined buying power for both allocations and never shrink quantities automatically. Preview/dry-run must expose usable fee and margin evidence.

For a credit limit, the modeled defined loss is `(maximum wing width − credit) × 100 × quantity + estimated fees`; ladder budgeting uses the floor. Broker margin is authoritative. For a market order, the simulation reserves full wing width plus fees as a conservative **model**, not a guaranteed maximum: unfavorable execution, including a net debit, can exceed it. A market order has no guaranteed credit floor; live preflight uses actual broker preview margin/fees and reserves the combined plan cost; a market fill still has no guaranteed credit or loss cap.

Pause prevents new entry/repricing but preserves broker reads and previously approved deadline cancellation. A new SKIP is not an exit command. Filled positions remain subject to the broker and expiration lifecycle. There is no automated take-profit, stop-loss, roll, breach strategy or discretionary exit. Time passing alone is not settlement evidence. Simulation reserves remain conservative. Live reserves are released only after expiration, stable terminal order evidence and two broker position reads at least five minutes apart confirming the exact legs are absent. This records position absence, not settlement cash or P&L.

### Built-in market calendar

The runtime reads the fixed official [Cboe options holiday CSV](https://www.cboe.com/us/options/holidays/csv/) directly and checks it against the selected broker's cash-session calendar. This is built into the bot and is independent of the alert API. No member supplies a holiday list, calendar API key, Git calendar package, or annual date update. The Cboe request receives no member credentials.

Weekend/holiday entries, missing coverage years, conflicting cash-close or next-session dates, malformed exports and unavailable expired calendar data block new entries. The cached Cboe schedule expires after six hours or at the next New York date, whichever comes first, and refreshes automatically on the next calendar check. Broker sessions are read again for preflight. New York timezone conversion handles daylight saving. This is demand-driven verification, not permanent alert polling or a guarantee that every unscheduled exchange event is immediately reflected in published data.

The regular-session bound is cash close plus 15 minutes on normal days. On an early-close day, this version conservatively bounds entry/cancellation at cash close itself: the holiday schedule alone does not verify a post-close RTH extension. With a close-to-plus-15 window, that produces `NO_PERMITTED_ENTRY_WINDOW` and no new order. Curb/GTH remains disabled. Broker-listed PM contracts, current quotes, previews and any earlier instrument stop must still pass preflight. This schedule check does not establish live order acceptance or fills.

`calendar-check` is an agent-operated, read-only setup diagnostic. Do not ask members to configure or approve routine calendar refreshes, and do not add calendar explanations to ordinary setup messages unless asked. Report a concrete blocking failure when necessary. Member approval still applies to the strategy entry window and quantities, which are distinct from exchange hours.

There is no separate member-configured contract cap, modeled-loss cap, fee cap, cash reserve or maximum quote age. The member approves base quantities, timing and order pricing. Quote requests still use broker real-time data with valid nonfuture timestamps, but there is no elapsed-age cutoff. Broker previews, combined plan reservations, exact instrument validation and duplicate/recovery guards remain in effect. Modeled loss and fees are accounting estimates, not member-selected loss limits or automatic exit rules.
