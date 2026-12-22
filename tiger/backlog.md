# Tiger backlog

## Approved, not landed
- (none)

## Kept, not chosen
- scan-engine S3 impact grounding (P03): report impact claims the fetched facts do not support. [run](hunts/2026-11-25-scan-engine/)
- scan-engine P13/P20: no-code-change demand discovery. [run](hunts/2026-11-25-scan-engine/)
- triage-inbox P10 decision ledger / CRA register (after Dec 22). [run](hunts/2026-11-25-triage-inbox/)

## Found while building
- Skill delivery check finds commits only by issue/external ref, not by fp - campaign cards read "no commit".
- Rule retired locally is not sent to Forge; Learning tab has no retire button; Settings does not show `learned`.
- L1 done-checks and the "already fixed" flag do not reach Forge (needs a forge-mcp-2 change).
- Public sample: the one remaining run-2 card (40d75352) says "the SEC review page" in its predicted_why (mock world, named in words, not by ref); kept.
- Shadow refuter: one priority-1 probe read `cannot-tell` in 1 of 2 runs (cart-lost-session, the excerpt does not show where cart rows live).
- Done roles: 7 of 29 accepted cards are keep-only under the judge rule (no delivery state); delivery cannot say resolved for absence-type gaps (SBOM, a setting).
- Live-unmeasured: inbox S1 duplicate recall, L2 deciding time, S2 on the dev site.
